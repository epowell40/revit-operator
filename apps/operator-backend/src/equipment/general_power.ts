import {insideRoom, type XY} from "./fire_alarm.js";

type Region={id:string;loops:XY[][]};
const finite=(p:XY)=>Number.isFinite(p.x)&&Number.isFinite(p.y);
const dist=(p:XY,q:XY)=>Math.hypot(q.x-p.x,q.y-p.y);

// Receptacle origins can land exactly on a finish. Test the side suggested
// by the physical body. Do not give the same unit to both neighboring rooms.
// Calibrate on a known host first. The box of a recessed family projects
// behind its plate. Never pass the displaced center of the plan symbol.
export function roomSide(rooms:Region[],origin:XY,body?:XY,sense:"toward"|"recessed"="toward"){
  if(sense!=="toward"&&sense!=="recessed")throw Error("invalid body direction");
  if(!finite(origin)||body&&!finite(body))throw Error("invalid device point");
  const depth=body?dist(origin,body):0;
  const matches=(p:XY)=>rooms.filter(r=>insideRoom(p,r.loops)).map(r=>r.id);
  if(body&&depth>.005&&depth<.5){
    const signedDepth=sense==="recessed"?-depth:depth;
    const hits=[.1,.25].map(step=>matches({x:origin.x+(body.x-origin.x)*step/signedDepth,y:origin.y+(body.y-origin.y)*step/signedDepth}));
    if(hits.every(a=>a.length===1&&a[0]===hits[0][0]))return {room:hits[0][0],basis:"body"};
    if(hits.some(a=>a.length))return {room:null,basis:"conflicting probes"};
  }
  const probes=[{x:.08,y:0},{x:-.08,y:0},{x:0,y:.08},{x:0,y:-.08}].map(d=>matches({x:origin.x+d.x,y:origin.y+d.y}));
  const ids=new Set(probes.flat());
  if(ids.size===1&&probes.every(a=>a.length===1))return {room:probes[0][0],basis:"inside"};
  return {room:null,basis:ids.size?"unresolved side":"outside"};
}

export function nearestEdge(room:Region,p:XY){
  if(!finite(p))throw Error("invalid point");
  let best:{point:XY;distance:number;length:number;along:number;loop:number;edge:number}|null=null;
  for(const [loop,ring] of room.loops.entries())for(const [edge,a] of ring.entries()){
    const b=ring[(edge+1)%ring.length],length=dist(a,b);
    if(!finite(a)||!finite(b))throw Error("invalid boundary");
    if(length<1e-6)continue;
    const ux=(b.x-a.x)/length,uy=(b.y-a.y)/length;
    const along=Math.max(0,Math.min(length,(p.x-a.x)*ux+(p.y-a.y)*uy));
    const point={x:a.x+along*ux,y:a.y+along*uy};
    const distance=dist(p,point);
    if(!best||distance<best.distance)best={point,distance,length,along,loop,edge};
  }
  return best;
}

// Walking distance along caller-verified segments. Undirected, in feet.
// The caller must split at physical barriers and account for the lead from
// each actual outlet. Never jump between two nearby but disconnected paths.
export function routeDistances(nodes:XY[],edges:[number,number][],sources:{node:number;lead:number}[]){
  const adj=nodes.map(()=>[] as number[]),best=nodes.map(()=>Infinity);
  const check=(j:number)=>{if(!Number.isSafeInteger(j)||j<0||j>=nodes.length)throw Error("invalid route index")};
  if(!nodes.every(finite))throw Error("invalid route point");
  for(const [i,j] of edges){check(i);check(j);adj[i].push(j);adj[j].push(i)}
  const heap:{i:number;cost:number}[]=[];
  function relax(i:number,cost:number){
    if(cost>=best[i])return;
    best[i]=cost;
    let k=heap.length;
    heap.push({i,cost});
    while(k>0){
      const parent=(k-1)>>1;
      if(heap[parent].cost<=cost)break;
      heap[k]=heap[parent];k=parent;
    }
    heap[k]={i,cost};
  }
  for(const {node,lead} of sources){
    check(node);
    if(!Number.isFinite(lead)||lead<0)throw Error("invalid lead");
    relax(node,lead);
  }
  while(heap.length){
    const {i,cost}=heap[0],last=heap.pop()!;
    if(heap.length){
      let j=0;
      while(2*j+1<heap.length){
        let child=2*j+1;
        if(child+1<heap.length&&heap[child+1].cost<heap[child].cost)child++;
        if(heap[child].cost>=last.cost)break;
        heap[j]=heap[child];j=child;
      }
      heap[j]=last;
    }
    if(cost===best[i])for(const k of adj[i])relax(k,cost+dist(nodes[i],nodes[k]));
  }
  return best;
}

const discretionaryPower=[
  "After the explicit duties, compare the remaining general-purpose service with similar completed rooms by use, seats, accessible wall length and area. Separate individually drawn devices from grouped loads. If ordinary access is sparse, test a bounded second pass on clear wall runs or underserved seating. Use a documented project assumption for cord reach and a conservative cap from independent peers. Keep housekeeping reach separate. Avoid equipment, occupied outlets, doors including full sliding assemblies, and glazing. Compare the shortfall and surplus by room, plus the fraction of reachable service points, before changing quantities. Keep meeting room and floor outlet requirements for applicable project review. Never import a dwelling spacing rule or fill rooms just to hit a quota.",
  "Check both faces of short partitions even when room boundaries omit them. Use a cabinet or floor feed only where supported. Distinguish floor boxes, poke-throughs and furniture feeds from wall outlets. A recessed box body can point into the wall. Verify the actual served direction. For known face points preview in absolute_model with maxHostProjectionFt where supported. For explicit hosts use expectedFaceNormal in model XYZ and, for vertical faces with confirmed Y-up families, faceOrientation local_y_up. Check faceAxesVerified and after apply faceAxesPostCommitVerified. Compare all three requested and observed coordinates, even when absoluteModelLocationVerified confirms the projected host point. Distinguish a saved model from a legible plan. Report explicit duty coverage, discretionary count, remaining gaps and surpluses separately. Stop after one verified reconciliation. Reopen only specific failures with new evidence."
].join(" ");

const serviceEvidence=[
  "Read the applicable printed legend before interpreting symbols. If it confirms two prongs for duplex, three prongs for quad and a transverse crossbar for above-counter, retain that intent separately from measured model height. Keep explicit height tags and actual counter clearance. Flag contradictions. At displays reconcile mounting points with adjacent data and furniture. Distinguish height tags from a modeled default. Do not derive two low outlets from conflicting model elevations.",
  "Where an established workstation standard calls for a quad below and a duplex above, reconcile both at each staffed position. Resolve a generic low marker into the supported role once. Preserve explicit exceptions, source and branch constraints. Check the served side, casework and glazing before placement.",
  "For vendor power plans register the sheet to model anchors, check the room revision, interpret quantity callouts and repeated equipment, trace each leader to its symbol and schedule row, and count separate convenience callouts. Reconcile the list one to one with proposed and existing devices, including specials. Retain raw 115 and 120 labels even where nominally equivalent. Distinguish plug from receptacle. Verify phase, NEMA type, load and mounting height independently. Voltage alone cannot specify a connector. Keep verified locations in the draft with unresolved specifications flagged. Separate designer extras from vendor coverage and verify the actual placed type and location."
].join(" ");

export function generalPowerGuidance(request:string){
  if(!/\b(?:general power|power density|clinical power|power design|power plans?|power outlets?|power layouts?|(?:kitchen|food ?service|vendor) power|vendor electrical connections?|workstation outlets?|electrical outlets?|convenience outlets?|housekeeping outlets?|receptacles?)\b/i.test(request)||
     !/\b(?:layout|lay out|improv\w*|design\w*|draft\w*|plan\w*|place\w*|provid\w*|review\w*|evaluat\w*|audit\w*|add|assess\w*|propos\w*)\b/i.test(request))return "";
  const clinical=/\b(?:clinical|hospital|infusion|procedure rooms?|recovery|headwalls?|patient|pacu|prep bays?)\b/i.test(request)
    ? " For clinical layouts inventory by room and equipment first. Group comparable bays by use, recliner versus stretcher, connected toilet, headwall, monitor, computer and sink. A guest chair is not a patient recliner. Missing furniture alone cannot settle the use. Keep uncertain variants provisional. Distinguish wall services from integrated headwall and boom loads. Compare repeated rooms in local wall coordinates allowing reflection. Before placing procedure groups identify the work wall, equipment wall, counters and fixed anchors. Apply the room program to these roles before choosing wall positions. Use the supplied criteria or supported peers. Check mounting heights by use against consistent project examples, including lavatories. Merge matching architectural markers into that layout once and fill only missing duties, including in unmarked rooms. Do not assume branch, rating or isolation from proximity. Batch similar rooms, confirm placement once and report held rooms separately. For corridor coverage distinguish usable low housekeeping outlets from reserved equipment power. Label straight-line samples as estimates. Check routed gaps and redundant coverage before adding outlets."
    : "";
  return "For the requested receptacle scope, separate equipment connections, workstation and display power, convenience, flexibility, housekeeping and clinical duties. Read the legend, enlarged plans and peer rooms. Distinguish physical devices, load placeholders and actual circuit membership. Inspect linked architectural fixture types in host coordinates, elevation symbols, casework notes and equipment. Deduplicate overlapping extracts by link and source ID, verify the level and check the type for non-power uses. Separate requests from installed devices. Verify actual height independently of family origins and tags. For layout requests, use typical details to design individual 3D instances in every applicable room, adapting to handedness, furniture and wall hosts. Preserve the physical layout when simplifying sheet graphics. Reconcile existing instances and proxy loads before any circuit edits to avoid duplicates. Match native system and panel IDs, all shared members, circuit number and true and apparent loads. Check actual connector voltage, poles, load and classification before circuiting. Preserve branch labels and retarget dependent graphics. Hold incomplete replacements. In a floor study, account for every space and separate model visibility from plan presentation. Never count a proxy as a receptacle or infer an omission from the floor view alone. Confirm the served wall face and check the actual projected location against doors, windows and equipment. Keep uncertain purpose explicit. Check housekeeping reach along accessible routes with a supplied reach assumption. Preserve clinical headwall, source and branch requirements for project-specific verification. Never fill every wall by default or circuit a device without authorization. "+serviceEvidence+" "+discretionaryPower+clinical;
}

// Narrow type rules. A family called "Electrical Receptacle" can include
// switches, low-voltage devices and thermostats. Retain the original type
// and source ID separately. A cue never establishes circuit membership.
export function architecturalOutlet(type:string){
 const t=type.trim().toLowerCase().replace(/[-_()\/]+/g," ").replace(/\s+/g," ").trim();
 if(!/^(?:duplex|quad|double duplex)(?: (?:receptacle|outlet|dbl|usb|emergency|floor|fb|pt))*$/.test(t))return null;
 return {
  kind:/\b(?:double|dbl|quad)\b/.test(t)?"quad":"duplex",
  emergencyHint:/\bemergency\b/.test(t),
  floorHint:/\b(?:floor|fb|pt)\b/.test(t),
  usbHint:/\busb\b/.test(t)
 };
}

// Probe a transformed link marker against finish faces. A family origin
// on the datum does not supply the device height. Ambiguous sides stay open.
export function markerWall(rooms:Region[],p:XY,toleranceFt:number){
 if(!finite(p)||!Number.isFinite(toleranceFt)||toleranceFt<0)throw Error("invalid marker");
 const candidates=rooms.flatMap(room=>{
  const edge=nearestEdge(room,p);
  if(!edge||edge.distance>toleranceFt)return [];
  return [{room:room.id,...edge}];
 });
 return candidates.length===1?candidates[0]:null;
}

// Compare native membership, not labels. Demand and load classification
// remain separate engineering checks. This function authorizes no writes.
export type PowerSnapshot={
  systemUniqueId:string; panelUniqueId:string; circuitNumber:string;
  memberElementIds:number[]; apparentLoadInternal:number; trueLoadInternal:number; complete:boolean
};
export function checkProxyReplacement(before:PowerSnapshot,after:PowerSnapshot,proxy:number,targets:number[]){
 const valid=(ids:number[])=>ids.length>0&&new Set(ids).size===ids.length&&ids.every(i=>Number.isSafeInteger(i)&&i>0);
 const failures:string[]=[];
 if(!before.complete||!after.complete||!before.systemUniqueId||!before.panelUniqueId||!before.circuitNumber||
    before.systemUniqueId!==after.systemUniqueId||before.panelUniqueId!==after.panelUniqueId||
    before.circuitNumber!==after.circuitNumber)failures.push("identity");
 const expected=new Set([...before.memberElementIds.filter(i=>i!==proxy),...targets]);
 if(!valid(before.memberElementIds)||!valid(after.memberElementIds)||!valid(targets)||
    !before.memberElementIds.includes(proxy)||targets.some(i=>before.memberElementIds.includes(i))||
    after.memberElementIds.length!==expected.size||after.memberElementIds.some(i=>!expected.has(i)))failures.push("membership");
 for(const key of ["apparentLoadInternal","trueLoadInternal"] as const){
  if(!Number.isFinite(before[key])||!Number.isFinite(after[key])||before[key]<0||after[key]<0||
     Math.abs(before[key]-after[key])>1e-7*Math.max(1,before[key]))failures.push(key);
 }
 return {verified:failures.length===0,failures};
}

// Family direction has to be calibrated in the linked model first.
// Allow a small in-room standoff, not a search across a partition.
export function offsetMarkerWall(rooms:Region[],p:XY,towardWall:XY,limitFt:number){
 if(!finite(p)||!finite(towardWall)||!Number.isFinite(limitFt)||limitFt<=0)throw Error("invalid offset evidence");
 const length=Math.hypot(towardWall.x,towardWall.y);
 if(length<.99||length>1.01)return null;
 const owners=rooms.filter(r=>insideRoom(p,r.loops));
 if(owners.length!==1)return null;
 const owner=owners[0],edge=nearestEdge(owner,p);
 if(!edge||edge.distance<.01||edge.distance>limitFt)return null;
 const direction={x:(edge.point.x-p.x)/edge.distance,y:(edge.point.y-p.y)/edge.distance};
 if((towardWall.x*direction.x+towardWall.y*direction.y)/length<.98)return null;
 if(!insideRoom({x:edge.point.x-.1*direction.x,y:edge.point.y-.1*direction.y},owner.loops))return null;
 return {room:owner.id,...edge};
}

export function replacementRatings(proxies:string[],devices:string[]){
 const parse=(labels:string[])=>labels.map(label=>{
  const match=/^\s*(\d+(?:\.\d+)?)\s*V\s*\/\s*(\d+)\s*-\s*(\d+(?:\.\d+)?)\s*VA\s*$/i.exec(label);
  if(!match)return null;
  const [volts,phase,va]=match.slice(1).map(Number);
  if(![volts,phase,va].every(v=>v>0&&Number.isFinite(v)))return null;
  return {volts,phase,va};
 });
 const a=parse(proxies),b=parse(devices);
 if(!a.length||!b.length||!a[0]||[...a,...b].some(i=>!i))return {matched:false,reason:"missing or ambiguous rating"};
 const ref=a[0];
 if([...a,...b].some(i=>i?.volts!==ref.volts||i.phase!==ref.phase))return {matched:false,reason:"voltage or phase mismatch"};
 const total=(items:typeof a)=>items.reduce((sum,v)=>sum+(v?.va??0),0);
 const before=total(a),proposed=total(b);
 return {matched:Math.abs(before-proposed)<.001,reason:Math.abs(before-proposed)<.001?"equal stated ratings":"VA mismatch",before,proposed};
}

// Classify an already scoped infusion bay. Missing furniture is not proof of
// a stretcher. Only compare area against a supplied project-specific band.
export function infusionBayEvidence(input:{
  name:string; families:string[]; areaSqFt:number; privateToilet:boolean;
},stretcherBand?:readonly [number,number]){
  const {name,families,areaSqFt,privateToilet}=input;
  const label=name.replace(/[_-]+/g," ");
  if(!/\bINFUSION\b|\bINF\.?\s*\d+\b/i.test(label)||
     /\b(?:NURSE|RECEPTION|WAITING|CORRIDOR|STAFF|WORKROOM|TOILET|TLT|STORAGE|MGR|MANAGER|OFFICE|OFF|DESK|LOUNGE)\b/i.test(label))return null;
  const chair=families.some(f=>/recliner|infusion[ _-]*chair/i.test(f))||/\b(?:RECLINER|CHAIR)\b/i.test(label);
  const stretcher=families.some(f=>/stretcher(?![ _-]*(?:accessory|bracket|cover|holder))/i.test(f))||/\bSTRETCHER\b/i.test(label);
  const services=families.some(f=>/computer|workstation/i.test(f))&&families.some(f=>/tv[ _-]*monitor|television/i.test(f));
  if(stretcherBand&&(!stretcherBand.every(Number.isFinite)||stretcherBand[0]<=0||stretcherBand[1]<stretcherBand[0]))
    throw Error("invalid project area band");
  const inferred=!chair&&!stretcher&&services&&stretcherBand&&areaSqFt>=stretcherBand[0]&&areaSqFt<=stretcherBand[1];
  if(chair&&stretcher)return {variant:"unresolved",basis:"conflicting furniture"} as const;
  if(chair)return {variant:"chair",basis:"explicit"} as const;
  if(stretcher||inferred)return {variant:privateToilet?"stretcher with toilet":"stretcher",
    basis:stretcher?"explicit":"provisional peer"} as const;
  return {variant:"unresolved",basis:"insufficient evidence"} as const;
}

// Each route footprint must already account for walls, obstacles, usable
// outlet type and the cord lead. Keep dedicated equipment out of this set.
// Greedy coverage with a reverse deletion pass. No optimality assumption.
export function selectReachCoverage(samples:number, footprints:readonly (readonly number[])[],
                                    fixed:readonly number[]=[]){
  if(!Number.isSafeInteger(samples)||samples<0)throw Error("invalid sample count");
  const validate=(ids:readonly number[])=>{
    if(ids.some(i=>!Number.isSafeInteger(i)||i<0||i>=samples))throw Error("invalid sample index");
    return [...new Set(ids)];
  };
  const counts=new Uint32Array(samples),selected:number[]=[];
  const options=footprints.map(validate);
  for(const i of validate(fixed))counts[i]=1;
  while(true){
    let best=-1,gain=0;
    for(const [j,points] of options.entries()){
      let next=0;
      for(const p of points)if(!counts[p])next++;
      if(next>gain){best=j;gain=next}
    }
    if(best<0)break;
    selected.push(best);
    for(const i of options[best])counts[i]++;
  }
  for(let j=selected.length-1;j>=0;j--){
    const points=options[selected[j]];
    if(points.every(p=>counts[p]>1)){
      for(const p of points)counts[p]--;
      selected.splice(j,1);
    }
  }
  const missing:number[]=[];
  counts.forEach((count,i)=>{if(!count)missing.push(i)});
  return {selected,missing};
}

type OutletIntent=XY & {kind:string;aff:number;emergency?:boolean};
// Supply a single room at a time. One architectural request can account
// for at most one duty, even in a dense group of identical devices.
export function reconcileOutletRoles(roles:readonly OutletIntent[],requests:readonly OutletIntent[],radius:number){
  if(!Number.isFinite(radius)||radius<0||[...roles,...requests].some(p=>!finite(p)||!Number.isFinite(p.aff)||!p.kind))
    throw Error("invalid outlet intent");
  const owners=new Map<number,number>();
  const choices=roles.map(a=>requests.map((b,j)=>({j,b,d:dist(a,b)}))
    .filter(({b,d})=>d<=radius&&a.kind===b.kind&&Math.abs(a.aff-b.aff)<=3&&
      (a.emergency===undefined||b.emergency===undefined||a.emergency===b.emergency))
    .sort((a,b)=>a.d-b.d));
  function assign(i:number,seen:Set<number>):boolean{
    for(const {j} of choices[i]){
      if(seen.has(j))continue;
      seen.add(j);
      if(!owners.has(j)||assign(owners.get(j)!,seen)){owners.set(j,i);return true}
    }
    return false;
  }
  for(let i=0;i<roles.length;i++)assign(i,new Set());
  const matched=new Map([...owners].map(([j,i])=>[i,j]));
  return {requestByRole:roles.map((_,i)=>matched.get(i)??null),
    unmatched:requests.flatMap((_,j)=>owners.has(j)?[]:[j])};
}
