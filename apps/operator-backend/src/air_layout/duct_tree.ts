import {ductRouteIntent} from "./duct_route_intent.js";
import {z} from "zod";
import {wallLines,wallCheck} from "./wall_pass.js";
import {ductRuns} from "./rectangular_runs.js";
import {rigidSectionRaw} from "./runout.js";

const name=z.string().trim().min(1).max(36);
const coord=z.number().min(-1e6).max(1e6);
const point=z.tuple([coord,coord,coord]);
const inch=z.number().min(1).max(240);
const size=z.union([z.tuple([inch]),z.tuple([inch,inch])]);
const node=z.strictObject({
  id:name.describe("Station at end of this straight section. Split at every tee, tap, bend, load or size change."),
  parent:name.describe("Immediate preceding station toward fan, including on return/exhaust. Use the stated root for the first section."),
  endFt:point,
  spaceIn:z.tuple([inch,inch]).optional().describe("Optional clear inside width and height limits after allowing for insulation and access."),
  sizeIn:size.describe("Inside dimensions of this section. [round diameter] or [width,height]."),
  load:z.strictObject({id:name,cfm:z.number().positive().max(1e6)}).optional()
    .describe("A single independently verified peak at this station. Omit at a through station. Never enter a subtotal and its children."),
  connection:z.enum(["outlet","terminal_inlet"]).optional().describe("Only on a final short connection. Review separately from main sizing.")
});
const input=z.strictObject({
  source:z.string().trim().min(1).max(160),
  root:name.describe("Fan-side reference station. End points progress away from it for all air services."),
  startFt:point,wallsFt:wallLines.optional(),
  duty:z.enum(["supply","return","exhaust"]),
  pressure:z.enum(["medium","low"]).describe("Medium defaults to 1,500 fpm and 0.18 in. w.g. per 100 ft. Low defaults to 0.10 in. w.g. per 100 ft without a separate velocity limit."),
  sizing:z.strictObject({
    totalCfm:z.number().positive().max(1e8).describe("Independent full design demand for this tree, including unconnected loads."),
    profilesIn:z.array(size).min(1).max(160).describe("Permitted inside profiles, round [diameter] or rectangular [width,height]. No automatic rotation.")
  }).optional(),
  maxFpm:z.number().positive().max(12000).optional(),
  maxFriction:z.number().positive().max(5).optional(),
  sections:z.array(node).min(1).max(48)
});

type Row=z.output<typeof node>;
type XYZ=Row["endFt"];
const round=(v:number)=>Math.round(v*1e5)/1e5;
function dims([w,h]:Row["sizeIn"]){
  return h===undefined?{area:Math.PI*w*w/4,d:w}:{area:w*h,d:2*w*h/(w+h)};
}
// Optional design comparison. Keep it separate from measured losses. A full
// duty is required so unfinished work cannot silently drive downsizing.
function sizePlan(q:z.output<typeof input>,order:Row[],next:Map<string,Row[]>,through:Map<string,number>,friction:number,velocity:number|null){
  const plan=q.sizing;
  if(!plan)return;
  const total=through.get(q.root)!;
  if(Math.abs(total-plan.totalCfm)>1e-6)return {state:"reconcile_demand",statedCfm:plan.totalCfm,
    unallocatedCfm:round(plan.totalCfm-total),rows:[]};
  const picks=new Map<string,{area:number,profile:Row["sizeIn"]}>();
  const byRow=new Map<string,object>();
  for(const e of [...order].reverse()){
    const kids=next.get(e.id)??[];
    const flow=through.get(e.id)!;
    const hold=(issue:string)=>byRow.set(e.id,{id:e.id,hold:issue});
    if(kids.some(k=>!picks.has(k.id))){hold("resolve_child_sections");continue;}
    const childArea=Math.max(0,...kids.map(k=>picks.get(k.id)!.area));
    if(e.connection){
      // A short connector is local evidence, never a reason to increase
      // the rest of the path without a separate transition review.
      picks.set(e.id,{area:0,profile:e.sizeIn});
      byRow.set(e.id,{id:e.id,connection:e.connection,check:"confirm_short_connection",sizeIn:e.sizeIn});
      continue;
    }
    const options=plan.profilesIn.filter(p=>p.length===e.sizeIn.length).map(profile=>{
      const {area,d}=dims(profile),fpm=flow*144/area;
      return {area,profile,fpm,rate:rigidSectionRaw(fpm,d).frictionInWgPer100Ft};
    }).filter(o=>o.area+1e-5>=childArea&&o.fpm<=Math.min(12000,velocity??12000)&&o.rate!==null&&o.rate<=friction);
    const fits=options.filter(o=>!e.spaceIn||(o.profile[0]<=e.spaceIn[0]&&(o.profile[1]??o.profile[0])<=e.spaceIn[1]));
    if(!fits.length){hold(options.length?"check_space_or_split":"no_profile_meets_section_and_downstream_area");continue;}
    // Prefer matching section geometry at equal area. Preserve input order
    // as the tie-breaker to allow project-specific aspect preferences.
    const same=(p:Row["sizeIn"])=>p[0]===e.sizeIn[0]&&p[1]===e.sizeIn[1];
    const o=fits.sort((a,b)=>a.area-b.area||Number(same(b.profile))-Number(same(a.profile)))[0];
    picks.set(e.id,o);
    byRow.set(e.id,{id:e.id,sizeIn:o.profile,fpm:round(o.fpm),rate:round(o.rate!),matches:same(o.profile)});
  }
  return {state:picks.size===order.length?"options":"review",statedCfm:plan.totalCfm,
    rows:order.map(e=>byRow.get(e.id))};
}

function review(q:z.output<typeof input>){
  const defaultFpm=q.pressure==="medium"?1500:null,defaultFriction=q.pressure==="medium" ? .18 : .1;
  const maxFpm=q.maxFpm??defaultFpm,maxFriction=q.maxFriction??defaultFriction;
  const relaxedFrom={
    ...(defaultFpm!==null&&maxFpm!==null&&maxFpm>defaultFpm?{maxFpm:defaultFpm}:{}),
    ...(maxFriction>defaultFriction?{maxFriction:defaultFriction}:{})
  };
  const aboveDefaults=Object.keys(relaxedFrom).length?{velocityOnly:0,frictionOnly:0,both:0,rateUnresolved:0}:null;
  const stations=new Map<string,Row>(),loads=new Set<string>(),next=new Map<string,Row[]>();
  for(const e of q.sections){
    if(e.id===q.root||stations.has(e.id))throw Error("Station names must be unique and distinct from the root.");
    stations.set(e.id,e);
    if(!next.has(e.parent))next.set(e.parent,[]);
    next.get(e.parent)!.push(e);
    if(e.load){
      if(loads.has(e.load.id))throw Error("Account for each load once.");
      loads.add(e.load.id);
    }
  }
  const order=[...(next.get(q.root)??[])];
  for(const e of order){
    const children=next.get(e.id);
    if(!children&&!e.load)throw Error("Supply the verified terminal load at "+e.id+" or hold the incomplete path.");
    if(e.connection&&children)throw Error("A final connection cannot carry other branches.");
    if(children)order.push(...children);
  }
  if(order.length!==stations.size)throw Error("Check for loops, reversed parents or sections disconnected from the root.");

  const through=new Map<string,number>();
  for(let i=order.length-1;i>=0;i--){
    const e=order[i];
    const flow=(through.get(e.id)??0)+(e.load?.cfm??0);
    through.set(e.id,flow);
    through.set(e.parent,(through.get(e.parent)??0)+flow);
  }
  const paths=new Map<string,{length:number;plan:number;friction:number|null;legs:{x:number;y:number;id:string}[]}>();
  let total=0;
  const pos=(s:string):XYZ=>stations.get(s)?.endFt??q.startFt;
  const sections=order.map(e=>{
    const prior=stations.get(e.parent),base=paths.get(e.parent);
    const a=pos(e.parent),b=e.endFt;
    const [x,y,z]=b.map((n,i)=>n-a[i]),ft=Math.hypot(x,y,z),plan=Math.hypot(x,y);
    if(ft<1e-5)throw Error("Merge coincident branch stations or resolve zero lengths.");
    const flow=through.get(e.id)!;
    const {area,d}=dims(e.sizeIn),velocity=flow*144/area;
    const loss=rigidSectionRaw(velocity,d).frictionInWgPer100Ft;
    const rate=velocity>12000?null:loss;
    // Compare unrounded values. Keep the chosen limits, checks and sizing separate.
    if(aboveDefaults){
      const fast=defaultFpm!==null&&velocity>defaultFpm;
      if(rate===null)aboveDefaults.rateUnresolved++;
      else if(rate>defaultFriction)aboveDefaults[fast?"both":"frictionOnly"]++;
      else if(fast)aboveDefaults.velocityOnly++;
    }
    const checks:string[]=[];
    if(prior){
      const prev=dims(prior.sizeIn);
      if(area>prev.area+1e-5){
        // Area alone can be misleading across rectangular aspect changes.
        const upstream=rigidSectionRaw(flow*144/prev.area,prev.d).frictionInWgPer100Ft;
        checks.push(upstream!==null&&rate!==null&&rate<upstream?"larger_downstream":"check_shape_change");
      }
    }
    if(maxFpm!==null&&velocity>maxFpm)checks.push("velocity");
    if(rate===null)checks.push("rate_unresolved");
    else if(rate>maxFriction)checks.push("friction");
    const legs=base?.legs??[];
    // Ignore vertical rises and small jogs. An opposed leg can be deliberate.
    const against=plan>=.5?legs.slice().reverse().find(v=>v.x*x+v.y*y<=-.95*plan):undefined;
    if(against)checks.push("opposing_plan_leg");
    if(e.connection&&checks.length)checks.push("check_local_exception");
    const friction=rate===null||base?.friction===null?null:(base?.friction??0)+ft*rate/100;
    const length=(base?.length??0)+ft,horizontal=(base?.plan??0)+plan;
    paths.set(e.id,{length,plan:horizontal,friction,legs:plan>=.5?[...legs,{x:x/plan,y:y/plan,id:e.id}]:legs});
    total+=ft;
    return {id:e.id,cfm:round(flow),ft:round(ft),fpm:round(velocity),rate:rate===null?null:round(rate),
      ...(against?{opposes:against.id}:{}),...(e.load?{pathFt:round(length),
        planFt:round(horizontal),
        straightLoss:friction===null?null:round(friction)}:{}),checks};
  });
  const sizing=sizePlan(q,order,next,through,maxFriction,maxFpm);
  const legs=order.map(e=>({
    id:e.id,parent:e.parent,a:pos(e.parent),b:e.endFt,size:e.sizeIn,pickup:!!e.load
  }));
  const {reserves,...runs}=ductRuns(legs);
  const walls=wallCheck(q.wallsFt,legs,runs.fabrication.elbows,reserves);
  return {source:q.source,duty:q.duty,pressure:q.pressure,maxFpm,maxFriction,...runs,...(walls?{walls}:{}),...(sizing?{sizing}:{}),
    ...(aboveDefaults?{relaxedFrom,aboveDefaults}:{}),
    connectedCfm:round(through.get(q.root)!),loads:loads.size,totalFt:round(total),sections};
}

export function ductTreeGuidance(s:string){
  if(!ductRouteIntent(s))return "";
  const airReturn=/\b(?:returns?|returning|exhausts?|extract|RA|EA|grilles?)\b/i.test(s);
  const pending=airReturn?" For returns and exhaust, check air_floor with shared.report upstream and shared.pins [{source,id,service}] at measured ReturnAir or ExhaustAir ducts. Compare physicalPins, opposed and needsBidirectional against open devices. Recheck with the same pins after edits. For incomplete return or exhaust use return_tree. Separate the two services. Split sections at each tap. Give attached loads, proposed pickups by station and the full independent total for the same branch. Compare overloaded lengths and upstream split options. Keep unresolved loads visible.":"";
  return "For a duct tree confirm phase and active shaft tap. Do not count pass-throughs or future services. Compare total design CFM with connected and unresolved loads before reducing a common header. Use operator_design_study duct_tree at each split, fan toward loads even on returns. Check duty, reversals and size increases. Use terminal_feed at VAV inlets. Before drawing groups, survey duct_sketch for the open grilles and reuse its readOperationId in study duct_sketch with shared guide lines and peak CFM. Account for every pickup and check service before sizing, then draft outward in measured batches. For straight main placement, survey duct_band for 1-4 nearby runs and pass its readOperationId to study duct_band. Compare positions outside Revit. Check links and solids before editing. Carry rectangular sizes for 5 ft through taps where practical. For all rigid shapes leave at least 12 inches straight after fittings. Minimize fittings and reserve 1.5W radius elbows. Cross even part-height walls at right angles. Compare nearby routes with adjustFt. Use same-revision readOperationIds [duct_sketch,duct_walls,...] with up to seven areas covering a rectangle. Do the same with duct_band or duct_taps first. Keep branches square to low walls even overhead. Check links for supports, structure, ratings and special openings."+pending;
}
export const ductTreeStudy={
  input,calculate:review,maxBatch:1,
  note:"One measured or proposed rigid duct tree or complete subtree. Orient it from fan side toward loads, even on returns. Use one pressure class. Use only direct loads, one per key, with no diversity. Split a long main at each actual tap so its flow steps down by station. Compare plan reversals, size changes, velocities and friction before rerouting. Rate in inches of water per 100 ft at standard air, roughness 0.0003 ft. Straight path loss in inches of water. No fitting, flex, device or system pressure allowance. No connectivity, fit or clearance proof. Criteria are editable preliminary preferences. Sizing applies all active limits. If either criterion is permitted, identify the governing one and report the other separately. Explain any relaxed limit. The aboveDefaults counts compare sections with the pressure defaults and separate unresolved rates. With sizing, reconcile full duty and compare least-area profiles per station. No area increases except local ends. Check transitions, acoustics, clearance and actual project size availability. An adequate existing larger run can stay. Fabrication checks use input sizes. Rerun on selected profiles before drafting. Verify short end exceptions with terminal_feed or air_runout."
};
