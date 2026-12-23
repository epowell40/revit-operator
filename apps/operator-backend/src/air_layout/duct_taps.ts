import {coversRoute,wallRoute,wallWindow,checkWallBand} from "./wall_pass.js";
import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const feet=z.number().min(-1e7).max(1e7);
const xyz=z.tuple([feet,feet,feet]);
const length=z.number().min(0).max(1e5);
const inches=z.number().positive().max(240);
const profile=z.enum(["round","rectangular"]).optional();
const port=z.strictObject({id,port:z.int().nonnegative(),at:xyz,profile,widthIn:inches.max(44),heightIn:inches.max(44)});
const duct=z.strictObject({id,a:xyz,b:xyz,profile,widthIn:inches,heightIn:inches,occupiedFt:z.array(length).max(256)});
const box=z.tuple([id,z.int().min(0).max(3),feet,feet,feet,feet,feet,feet]);
const input=z.strictObject({
  ...wallWindow,
  source:z.literal("host_bounds"),service:z.enum(["supply","return","exhaust"]),
  bandFt:z.tuple([feet,feet]),
  tapProjectionIn:z.number().min(0).max(60).optional().describe("Measured fitting reach beyond the main face. Omit to screen against the face only and verify the takeoff separately."),
  main:duct,levelId:id.optional(),phaseId:id.optional(),
  devices:z.array(port).min(1).max(6),
  boxes:z.array(box).max(512).describe("Host boxes as [id, kind, minimum XYZ, maximum XYZ]. Kind 0 fixed or unknown, 1 major service, 2 small pressure pipe, 3 wall."),
  held:z.array(id).max(6)
});
type Request=z.output<typeof input>;
type XYZ=z.output<typeof xyz>;
type Box=z.output<typeof box>;
type Port=z.output<typeof port>;
const show=(v:number)=>Math.round(v*1e5)/1e5;
const distance=(a:XYZ,b:XYZ)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const slack=1e-5;
const overlaps=(a:Box,b:Box)=>a[2]<=b[5]&&b[2]<=a[5]&&a[3]<=b[6]&&b[3]<=a[6]&&a[4]<=b[7]&&b[4]<=a[7];
function envelope(owner:number,a:XYZ,b:XYZ,r:number,start:boolean):Box {
  return [owner,1,Math.min(a[0],b[0])-r,Math.min(a[1],b[1])-r,Math.min(a[2],b[2])-(start?0:r),
    Math.max(a[0],b[0])+r,Math.max(a[1],b[1])+r,Math.max(a[2],b[2])+r];
}

function frame(q:Request){
  const {a,b,occupiedFt}=q.main,[lo,hi]=q.bandFt;
  const len=distance(a,b),x=b[0]-a[0],y=b[1]-a[1];
  if(Math.abs(a[2]-b[2])>slack||Math.min(Math.abs(x),Math.abs(y))>slack||len<.5||
    hi<=lo||hi-lo>100||a[2]<lo||a[2]>hi||occupiedFt.some(k=>k>len+slack))
    throw Error("Use one straight level X or Y main with occupied tap stations in the measured band.");
  // Replays from older surveys lack shape and host scope. Equal opening
  // dimensions alone cannot distinguish a square from a round collar.
  if([q.main,...q.devices].some(d=>d.profile==="round"&&Math.abs(d.widthIn-d.heightIn)>slack))
    throw Error("Check measured round diameters.");
  const ids=[q.main.id,...q.held,...q.devices.map(d=>d.id)];
  for(const k of [q.levelId,q.phaseId])if(k!==undefined)ids.push(k);
  if(q.devices.length+q.held.length>6||new Set(ids).size!==ids.length||
      new Set(q.boxes.map(a=>a[0])).size!==q.boxes.length||
      q.boxes.some(([i,,x,y,z,u,v,w])=>i===q.main.id||x>u||y>v||z>w)||
      q.devices.some(d=>d.at[2]<lo-slack||d.at[2]>hi+slack||!q.boxes.some(b=>b[0]===d.id)))
    throw Error("Verify distinct main, terminals and ordered obstacle bounds in a single host.");
  const u=Math.abs(x)>Math.abs(y)?Math.sign(x):0,v=u===0?Math.sign(y):0;
  const station=(p:XYZ)=>(p[0]-a[0])*u+(p[1]-a[1])*v;
  const lateral=(p:XYZ)=>(p[1]-a[1])*u-(p[0]-a[0])*v;
  const at=(s:number,w:number,h:number):XYZ=>[a[0]+s*u-w*v,a[1]+s*v+w*u,h];
  return {station,lateral,at,len,z:a[2],axis:u===0?1:0};
}

// A rectangular opening follows the elbows. Transport the collar's host X/Y
// dimensions through each square turn, assuming no twist or size change.
// The last leg determines the available span across the tapped surface.
function tapScreen(f:ReturnType<typeof frame>,main:Request["main"],device:Port,path:XYZ[],station:number,projection:number){
  const dims=[device.widthIn,device.heightIn,0];
  const straight=path.slice(1).map((p,i)=>12*distance(p,path[i]));
  const radii:number[]=[];
  let normal=2;
  for(let i=1;i<path.length;i++){
    const from=path[i-1],to=path[i];
    const next=Math.abs(from[0]-to[0])>slack?0:Math.abs(from[1]-to[1])>slack?1:2;
    if(next!==normal){
      // Tangent setback of the 90-degree elbow, in its own bend plane.
      const radius=1.5*dims[next];
      if(i<2)return;
      straight[i-2]-=radius;straight[i-1]-=radius;
      radii.push(show(radius));
      dims[normal]=dims[next];dims[next]=0;
      normal=next;
    }
  }
  if(normal===f.axis)return;
  const face=normal!==2?"side":path[path.length-2][2]>f.z?"top":"bottom";
  const along=dims[f.axis],across=dims[3-f.axis-normal];
  const span=normal===2?main.widthIn:main.heightIn;
  const edge=(span-across)/2,end=Math.min(station,f.len-station)*12-along/2;
  // Preserve the earlier one inch envelope plus three inches of end reserve.
  // Existing tap sizes and fitting flanges need a separate check.
  if(edge< -slack||end<4-slack)return;
  // Stop at the actual main face. A real tap can project beyond it.
  straight[straight.length-1]-=(normal===2?main.heightIn:main.widthIn)/2+projection;
  const below=straight.filter(n=>n<12-1e-6).length;
  const clearance={radiiIn:radii,straightIn:straight.map(show),short:below};
  return {clearance,face,alongIn:along,acrossIn:across,spanIn:span,edgeIn:show(Math.max(0,edge)),endIn:show(end)};
}
type Route={station:number,r:number,ft:number,path:XYZ[],sweeps:Box[],hits:Box[],rank:number[],
  wallPlan:ReturnType<typeof wallRoute>,clearance:NonNullable<ReturnType<typeof tapScreen>>["clearance"],
  fit:Omit<NonNullable<ReturnType<typeof tapScreen>>,"clearance">|null};
function compare(a:Route,b:Route){
  for(let i=0;i<a.rank.length;i++)if(a.rank[i]!==b.rank[i])return a.rank[i]-b.rank[i];
  return a.station-b.station;
}
function candidates(q:Request,f:ReturnType<typeof frame>,device:Port){
  const options:Route[]=[];
  const {at,len,z}=f;
  const center=f.station(device.at),off=f.lateral(device.at),span=Math.abs(off);
  // Use the larger opening dimension throughout and one inch of screening
  // space on both sides. This planning envelope cannot size a fitting.
  const width=Math.max(device.widthIn,device.heightIn)/12,r=width/2+1/12;
  const turn=width+.25,half=q.main.widthIn/24;
  if(span<half+turn||z>q.bandFt[1]+slack||z<q.bandFt[0]-slack)return options;
  const scope=q.boxes.filter(b=>b[0]!==device.id);
  const known=!!device.profile&&!!q.main.profile;
  const sidePossible=Math.min(device.widthIn,device.heightIn)<=q.main.heightIn+slack;
  const endReserve=known ? .25 : r+.25;
  const available=(s:number)=>s>=endReserve&&s<=len-endReserve&&
    !q.main.occupiedFt.some(k=>Math.abs(k-s)<turn);
  function test(path:XYZ[],s:number){
    // Reject only the alternate that leaves the measured corridor.
    // A distant offset must not invalidate a fully surveyed direct path.
    if(!coversRoute(path,r,q.wallAreaFt))return;
    const screen=tapScreen(f,q.main,device,path,s,q.tapProjectionIn??0);
    if(!screen)return;
    const {clearance,...fit}=screen;
    const sweeps:Box[]=[],hits:Box[]=[];
    let ft=0,fixed=0,major=0,small=0,walls=0;
    for(let i=1;i<path.length;i++){
      const b=envelope(device.id,path[i-1],path[i],r,i===1);
      if(path[i][2]<q.bandFt[0]-slack||path[i][2]>q.bandFt[1]+slack)return;
      sweeps.push(b);ft+=distance(path[i-1],path[i]);
    }
    for(const b of scope)if(sweeps.some(s=>overlaps(s,b)||b[1]===3&&s[2]<=b[5]&&b[2]<=s[5]&&s[3]<=b[6]&&b[3]<=s[6])){
      hits.push(b);
      if(b[1]===0)fixed++;
      else if(b[1]===1)major++;
      else if(b[1]===2)small++;
      else walls++;
    }
    // A movable pipe is a coordination item. Avoid consuming the whole
    // plenum or adding several elbows to evade one small branch.
    const bends=path.length-2;
    const height=q.service==="supply"?0:Math.max(0,z-path[1][2]);
    const wallPlan=wallRoute(q.wallsFt,path,24*r,clearance.radiiIn,q.wallAreaFt,
      (fit.face==="side"?q.main.widthIn:q.main.heightIn)/2+(q.tapProjectionIn??0));
    const rank=[fixed,major,wallPlan?.alongOrSkew??0,wallPlan?.issues??0,walls,wallPlan?.square??0,Number(known&&fit.edgeIn<1),ft+6*bends+12*clearance.short+2*small+.15*height,small];
    options.push({wallPlan,station:s,ft,r,path,sweeps,hits,rank,clearance,fit:known?fit:null});
  }
  const min=device.at[2]+turn;
  if(min>q.bandFt[1]+slack)return options;
  // Centerline stations extend at most 8 ft either side of the perpendicular
  // projection, including for devices beyond the end of a finite main.
  for(let i=-16;i<=16;i++){
    const shift=i*.5,s=center+shift;
    if(shift!==0&&Math.abs(shift)<turn||!available(s))continue;
    const end=at(s,0,z);
    function initial(h:number){
      const route=[device.at,at(center,off,h)];
      if(shift!==0)route.push(at(s,off,h));
      return route;
    }
    // An underside or top approach can use the broad face of a shallow
    // trunk. Keep the device rise clear of the main and turn outside it.
    if(known&&q.main.profile==="rectangular"&&span>=2*turn&&
        Math.max(device.widthIn,device.heightIn)>q.main.heightIn-2+slack){
      for(const sign of [-1,1])for(const drop of new Set([0,1,2,1.5*width+1+(q.tapProjectionIn??0)/12-turn])){
        const h=z+sign*(q.main.heightIn/24+turn+drop);
        if(h<min||h>q.bandFt[1]+slack)continue;
        test([...initial(h),at(s,0,h),end],s);
      }
    }
    if(!sidePossible)continue;
    if(z>=min)test([...initial(z),end],s);
    // Two additional elbows can bypass an obstruction. Preserve the
    // perpendicular tap and avoid returning past the main or the device.
    for(const sign of [-1,1])for(const add of new Set([0,1,2,3*width+1-turn])){
      const h=z+sign*(turn+add);
      if(h<min||h>q.bandFt[1]+slack)continue;
      for(const inset of new Set([half+turn,half+1.5*width+1+(q.tapProjectionIn??0)/12,span/2])){
        if(inset<half+turn||span-inset<turn)continue;
        const side=Math.sign(off)*inset;
        test([...initial(h),at(s,side,h),at(s,side,z),end],s);
      }
    }
  }
  // If a long run to a displaced tap encounters a body in the plenum,
  // try changing elevation before reaching the tap station. Stop after
  // the first additional family of offsets. No recursive model search.
  if(sidePossible&&!options.some(p=>p.rank[0]===0&&p.rank[1]===0&&!p.wallPlan?.issues)){
    for(let i=-16;i<=16;i++){
      const shift=i*.5,s=center+shift;
      if(Math.abs(shift)<turn||!available(s))continue;
      const end=at(s,0,z);
      for(const h of new Set([min,min+.5,min+1,z-turn,z-turn-1])){
        if(h<min||h+turn>z)continue;
        if(span>=half+2*turn)for(const inset of [half+turn,span/2,span-turn]){
          if(inset<half+turn||span-inset<turn)continue;
          const w=Math.sign(off)*inset;
          test([device.at,at(center,off,h),at(center,w,h),at(center,w,z),at(s,w,z),end],s);
        }
        for(const d of new Set([turn,Math.abs(shift)/2,Math.abs(shift)-turn])){
          if(d<turn||Math.abs(shift)-d<turn)continue;
          const pivot=center+Math.sign(shift)*d;
          test([device.at,at(center,off,h),at(pivot,off,h),at(pivot,off,z),at(s,off,z),end],s);
        }
      }
    }
  }
  return options.sort(compare);
}

// Use each station at most once and keep the swept volumes of the proposals
// separate. A held option must not reserve space against usable branches.
function review(q:Request){
  const f=frame(q),taken:Route[]=[];
  checkWallBand(q,q.bandFt[0],q.bandFt[1]);
  const plans=q.devices.map(d=>{
    const choices=candidates(q,f,d);
    return {d,choices,options:choices.filter(x=>x.rank[0]===0&&x.rank[1]===0)};
  });
  const rows=plans.sort((a,b)=>a.options.length-b.options.length||a.d.id-b.d.id).map(({d,choices,options})=>{
    const chosen=options.find(p=>taken.every(prior=>
      Math.abs(p.station-prior.station)>=p.r+prior.r+.25&&
      !p.sweeps.some(a=>prior.sweeps.some(b=>overlaps(a,b)))));
    const sample=chosen??choices[0];
    const common={id:d.id,port:d.port,screened:choices.length,
      collar:{profile:d.profile??null,widthIn:d.widthIn,heightIn:d.heightIn}};
    if(!sample)return {...common,status:"hold",reason:"no_geometry_within_band_and_tap_limits",
      check:"Check face, port orientation, end spacing and the full wall survey extent including branch width. For a final pickup, check whether a free trunk end can feed a transition and elbow. Confirm downstream loads and fitting room first."};
    const hits=sample.hits.map(x=>[x[0],x[1]]).sort((a,b)=>a[1]-b[1]||a[0]-b[0]);
    const collisions={hits:hits.slice(0,8),hitCount:hits.length,
      ...(sample.wallPlan?{wallPlan:sample.wallPlan,heldWalls:!!q.wallHeld}:{})};
    if(!chosen)return {...common,status:"hold",reason:options.length?"competes_with_branch":"review_fixed_or_major_bound",
      ...(options.length?{}:{nearestScreen:collisions})};
    taken.push(chosen);
    const tight=chosen.fit&&chosen.fit.edgeIn<1;
    const short=chosen.clearance.short>0;
    return {...common,status:hits.length||tight||short||q.wallHeld||chosen.wallPlan?.issues||chosen.wallPlan?.square?"coordinate":"sketch",...collisions,tapFt:show(chosen.station),
      straightCheck:chosen.clearance,
      ...(short?{shortCheck:"Less than 12 inches nominal straight. Try moving the tap or main before adding offsets. Check actual takeouts."}:{}),
      tapFit:chosen.fit,...(tight?{check:"Less than one inch nominal edge. Verify the fitting or compare a free end transition."}:{}),
      ft:show(chosen.ft),elbows:chosen.path.length-2,waypointsFt:chosen.path.map(p=>p.map(show)),
      rigidExample:{segments:chosen.path.length-1,takeoffs:1}};
  });
  return {source:q.source,mainId:q.main.id,service:q.service,rows,held:q.held,planned:taken.length,
    scope:{tapProjectionIn:q.tapProjectionIn??null,levelId:q.levelId??null,phaseId:q.phaseId??null,main:{a:q.main.a,b:q.main.b,
      profile:q.main.profile??null,widthIn:q.main.widthIn,heightIn:q.main.heightIn}},
    geometry:"Collars face up. Collar dimensions follow host X/Y, main dimensions lateral/vertical. Host XYZ in feet, tap from a. Nulls require measurement. Rigid counts assume constant section, one elbow per bend and no accessories. tapFit uses the final approach without twist. edgeIn is nominal clearance across the face, endIn the nearer end margin. straightCheck uses 1.5W radius elbows in the local turn plane and deducts the tapProjectionIn beyond the main face when supplied. If null, subtract actual tap projection and verify at least 12 inches on each straight. Round mains use diameter only. Check actual fitting and adjacent openings.",
    ...(taken.length?{next:"For authorized rigid spans, batch compatible rows in one native apply. Recheck open ports, service, size, axis, station, fit and existing neighbors. Size segments, regenerate, reacquire ports, join device and elbows, then NewTakeoffFitting from the last duct port onto the assigned main. Throw on local mismatch. Return all intended segment and fitting IDs by device. Verify reciprocal joins and neighbors after the last edit."}:{}),
    limits:"Host bounding boxes and optional story axes. Check all openings. For linked walls use readOperationIds [duct_taps,duct_walls,...]. Check other links, structure, ceilings, rated penetrations, insulation, fittings, flex, access and exact solids before relying on the sketch. Kinds 0 fixed or unknown, 1 major service, 2 small pressure pipe, 3 wall. Coordinate conflicts without moving other trades. No size, connection or clearance proof."};
}
export const ductTapsStudy={
  input,calculate:review,maxBatch:1,
  note:"Screen up to six nearby upward air ports against one assigned level trunk using operator_survey_design duct_taps, then pass its readOperationId or same-revision readOperationIds [duct_taps,duct_walls,...] to cross full and partial walls at right angles alone with method duct_taps. Paths start at the actual collar and finish at the main centerline, including returns. No new loads or branches inferred. Working in host feet, compare direct routes, half-foot tap shifts up to eight feet and local offsets. Use the loaded fitting projection beyond the main face when known. Check the actual elbow family radius before relying on 1.5W. Only fixed and major bounds are excluded automatically. Treat all results as schematic. Check pressure, actual duties, fittings, clearance and other-trade coordination."
};
