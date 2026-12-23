import {z} from "zod";

const id=z.int().positive(),source=z.int().nonnegative();
const role=z.enum(["supply","return"]);
const ref=z.string().trim().min(1).max(160);
const feet=z.number().min(-1e7).max(1e7);
const xyz=z.tuple([feet,feet,feet]);
const inches=z.number().nonnegative().max(12000);
const point={source,id,role,pointFt:xyz,ref};
const input=z.strictObject({
  source,terminalId:id,connectorId:z.int().nonnegative(),role,
  direction:z.enum(["In","Out","Bidirectional","unknown"]),
  state:z.enum(["open","connected","unknown"]).describe("Physical connection at this collar. Check its reciprocal peer."),
  centerFt:xyz.describe("Verified owner rotation center in host coordinates."),
  originFt:xyz.describe("Side HVAC connector origin in the same host feet."),
  outward:xyz.describe("Unit connector normal out of the owner, independent of airflow. Never infer from family facing."),
  portRef:ref.describe("Current measurement of owner, connector, service and state."),
  target:z.union([
    z.strictObject({...point,kind:z.enum(["assigned_station","supply_outlet","unassigned"])}),
    z.strictObject({...point,kind:z.literal("assigned_run"),endFt:xyz})
  ]).optional().describe("Use a specific branch station with service evidence. A finite run or unit discharge gives context only. Mark proximity or room guesses unassigned."),
  straight:z.strictObject({
    requiredIn:inches.positive(),currentIn:inches.optional(),turnedIn:inches.optional(),ref
  }).optional().describe("Cite the applicable straight requirement and measured unobstructed inches from each collar position. Leave unverified lengths absent.")
});
type Query=z.output<typeof input>;
type XYZ=z.output<typeof xyz>;
const rounded=(v:number)=>Math.round(v*1e4)/1e4||0;

function calculate(q:Query){
  const [x,y,z]=q.outward,[cx,cy]=q.centerFt,[px,py,pz]=q.originFt;
  const t=q.target,rule=q.straight;
  const identity={source:q.source,terminalId:q.terminalId,connectorId:q.connectorId,role:q.role,state:q.state};
  const preserve=q.state==="connected";
  const stop=(reason:string)=>({...identity,action:preserve?"preserve_connected":"hold",
    reason,current:null,turned:null});
  const norm=Math.hypot(x,y);
  if(Math.abs(norm-1)>.001||Math.abs(z)>.001||(px-cx)*x+(py-cy)*y<=.001)
    return stop("check_horizontal_outward_side_port_and_center");
  if(q.direction!==(q.role==="supply"?"In":"Out"))return stop("check_service_and_flow_direction");
  if(!t||t.kind==="unassigned")return stop("identify_assigned_branch");
  if(t.source!==q.source||t.id===q.terminalId||t.role!==q.role||t.kind==="supply_outlet"&&q.role!=="supply")
    return stop("check_source_owner_and_service");
  const points=t.kind==="assigned_run"?[t.pointFt,t.endFt]:[t.pointFt];
  if(t.kind==="assigned_run"&&Math.hypot(t.endFt[0]-t.pointFt[0],t.endFt[1]-t.pointFt[1])<.001)
    return stop("select_an_actual_station");
  function inspect(origin:XYZ,sign:number,freeIn?:number){
    const ux=sign*x/norm,uy=sign*y/norm;
    // For a finite run the two signed endpoints bound every possible
    // station. A nearest point can hide a useful station on the other side.
    const values=points.map(([a,b,c])=>{
      const dx=a-origin[0],dy=b-origin[1];
      const along=dx*ux+dy*uy;
      // Conservative triage near the collar or almost perpendicular.
      // Neither tolerance is a minimum straight length.
      const band=Math.max(.5,.1*Math.hypot(dx,dy));
      return {along,left:ux*dy-uy*dx,rise:c-origin[2],band};
    });
    const relation=values.every(v=>v.along>v.band)?"ahead":
      values.every(v=>v.along< -v.band)?"opposed":"uncertain";
    const straight=!rule||freeIn===undefined?"unknown":freeIn<rule.requiredIn?"obstructed":
      values.some(v=>12*v.along<rule.requiredIn)?"short_projection":"room_reported";
    return {originFt:origin.map(rounded),relation,straight,
      offsetsFt:values.map(v=>({forward:rounded(v.along),left:rounded(v.left),rise:rounded(v.rise)}))};
  }
  const current=inspect(q.originFt,1,rule?.currentIn);
  const row={...identity,targetId:t.id,basis:t.kind,current};
  if(preserve)return {...row,action:"preserve_connected",turned:null,reason:"trace_actual_first_leg_and_junction"};
  if(q.state!=="open")return {...row,action:"hold",turned:null,reason:"confirm_open_collar"};
  // Rotate the offset collar around the owner's vertical axis. Merely
  // reversing the old normal overstates the available straight distance.
  const turned=inspect([2*cx-px,2*cy-py,pz],-1,rule?.turnedIn);
  if(t.kind!=="assigned_station")return {...row,turned,action:"hold",reason:"confirm_actual_branch_station"};
  if(current.relation==="ahead"&&current.straight==="room_reported")
    return {...row,turned,action:"retain_side",reason:"verify_full_route_and_clearance"};
  if(current.relation==="opposed"&&turned.relation==="ahead"&&turned.straight==="room_reported")
    return {...row,turned,action:"review_half_turn",
      reason:"Compare a different station first. Recheck the host, center, outlet, straight run, obstacles, tags and dimensions."};
  return {...row,turned,action:"hold",reason:"resolve_bearing_straight_room_or_route"};
}

export const slotApproachStudy={
  input,calculate,maxBatch:16,
  note:"One side-inlet slot per row using caller-supplied measurements in host XYZ feet. Use source-local IDs from one current document. Compare the collar to its assigned supply or return branch. Offsets are forward, left and vertical from the indicated collar. Within 6 in of its transverse plane or 10% of plan distance, bearing is uncertain. These are screening tolerances. A half-turn is a same-center study only. Preserve attached devices. Check bends, access, ceiling host, annotations and fresh connector evidence before accepting any change."
};

export function slotApproachGuidance(text:string){
  const s=text.toLowerCase().replace(/[_\-\u2010-\u2015]/g," ").replace(/\s+/g," ");
  if(!/\b(?:linear slots?|(?:supply|return)(?: air)? slots?|slot (?:diffusers?|registers?|grilles?)|(?:linear|side inlet) (?:diffusers?|registers?|grilles?))\b/.test(s)||
    !/\b(?:backwards?|wrong way|opposite|revers\w*|rotat\w*|turn\w*|flip\w*|orient\w*|fac(?:e|es|ing)|point\w*|approach|side inlet|connect\w*|rout\w*)\b/.test(s))return "";
  return "For side-inlet linear slots use operator_design_study slot_approach with the actual outward HVAC port, owner center and evidenced branch station. A room name or nearest main cannot assign service. Preserve connected slots. For open slots compare routing and straight room before considering a same-center half-turn. Recheck host, obstacles and tags.";
}
