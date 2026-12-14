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
  return routedNetwork(nodes,edges)(sources);
}

/** Reuse the same undirected, unobstructed edges for independent sources. */
export function routedNetwork(nodes:XY[],edges:[number,number][]){
  const adj=nodes.map(()=>[] as number[]);
  const check=(j:number)=>{if(!Number.isSafeInteger(j)||j<0||j>=nodes.length)throw Error("invalid route index")};
  if(!nodes.every(finite))throw Error("invalid route point");
  for(const [i,j] of edges){check(i);check(j);adj[i].push(j);adj[j].push(i)}
  return (sources:{node:number;lead:number}[],limit=Infinity)=>{
    if(!(limit>=0))throw Error("invalid distance limit");
    const best=nodes.map(()=>Infinity);
    const heap:{i:number;cost:number}[]=[];
    function relax(i:number,cost:number){
      if(cost>limit||cost>=best[i])return;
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
  };
}

const discretionaryPower=[
  "After the explicit duties, compare the remaining general-purpose service with similar completed rooms by use, seats, accessible wall length and area. Separate individually drawn devices from grouped loads. If ordinary access is sparse, test a bounded second pass on clear wall runs or underserved seating. Use a documented project assumption for cord reach and a conservative cap from independent peers. Show the incremental reach of extras separately from count and location agreement. A shorter housekeeping target is discretionary when the supplied cord already reaches. Avoid equipment, occupied outlets, doors including full sliding assemblies, and glazing. Compare the shortfall and surplus by room, plus the fraction of reachable service points, before changing quantities. Keep meeting room and floor outlet requirements for applicable project review. Never import a dwelling spacing rule or fill rooms just to hit a quota.",
  "Check both faces of short partitions even when room boundaries omit them. Use a cabinet or floor feed only where supported. Distinguish floor boxes, poke-throughs and furniture feeds from wall outlets. A recessed box body can point into the wall. Verify the actual served direction. For known face points preview in absolute_model with maxHostProjectionFt where supported. For explicit hosts use expectedFaceNormal in model XYZ and, for vertical faces with confirmed Y-up families, faceOrientation local_y_up. Check faceAxesVerified and after apply faceAxesPostCommitVerified. Keep full precision on angled hosts. Compare all three requested and observed coordinates and check print offsets on stacked plates, even when absoluteModelLocationVerified confirms the projected point. Distinguish a saved model from a legible plan. Report explicit duty coverage, discretionary count, remaining gaps and surpluses separately. Stop after one verified reconciliation. Reopen only specific failures with new evidence."
].join(" ");

const serviceEvidence=[
  "Use the issued phase and level as well as the room number. Compare use and geometry before transferring a room across revisions. Read type-level service flags. A duplex data plate and a quad-size switch are not power. For a verified upright marker, test origin Z plus the family's placement height against the physical lower edge plus half the plate height. The USB legend may extend above the plate. Count a nested plate once and distinguish the headwall or raceway assembly from its individual services. Resolve conflicting detail bubbles against actual graphics, quantity and handedness. Preserve unresolved conflicts.",
  "Read the applicable printed legend before interpreting symbols. If it confirms two prongs for duplex, three prongs for quad and a transverse crossbar for above-counter, retain that intent separately from measured model height. Keep explicit height tags and actual counter clearance. Flag contradictions. At displays reconcile mounting points with adjacent data and furniture. Distinguish height tags from a modeled default. Do not derive two low outlets from conflicting model elevations.",
  "For a power strip or prewired raceway, check the detail for pitch, channel order, data separation and stagger. A simplified architectural array can stand for the entire run. Follow leader extensions to the housing instead of using displaced plan symbols as physical coordinates. Confirm the actual panel on each served side and match handedness, solid backing and openings before transferring to repeated furniture. Preserve local variations in equipment or source. Count run length, inserts and unresolved feeds separately. Never stack conventional wall plates on an integrated channel. For a separately documented empty casework channel, compare opposing power and data rows, return pairs, plate centers and facing. Preserve the accessory footprint, hand and height. Require measured host geometry or label any space reservation as provisional. A missing support in a model does not cancel the requests. Check the full backing, end caps, nearby equipment and approach before suggesting a location.",
  "Where an established workstation standard calls for a quad below and a duplex above, reconcile both at each staffed position. Resolve a generic low marker into the supported role once. Check connected desk returns for existing power before adding service behind a screen. Compare a complete group relative to a reserved appliance, including tiers and USB. Preserve separate printer power and verify lead travel on adjustable desks. Preserve explicit exceptions, source and branch constraints. Check the served side, casework and glazing before placement. Cross-check powered PCs against the IT legend, furniture and equipment sheets at local room anchors. A generic data symbol alone establishes no power duty. Resolve revision or handedness conflicts explicitly. Check a shared island feed, schedule, furniture connections and available capacity before adding individual points.",
  "For vendor power plans register the sheet to model anchors, check the room revision, interpret quantity callouts and repeated equipment, trace each leader to its symbol and full schedule item including suffix, and count separate convenience callouts. Keep direct feeds, prewired children and shared outlets distinct. Do not turn every scheduled load into another receptacle. An absent modeled connector is inconclusive. Reconcile the list one to one with proposed and existing devices, including specials. Check drawn symbols against ratings before selecting a device. Retain raw 115 and 120 labels even where nominally equivalent. Distinguish plug from receptacle. Verify phase, NEMA type, load and mounting height independently. Voltage alone cannot specify a connector. Keep verified locations in the draft with unresolved specifications flagged. Separate designer extras from vendor coverage and verify the actual placed type and location."
].join(" ");

export function generalPowerGuidance(request:string){
  // A short natural request often names a building scope instead of a sheet.
  const task=request.replace(/\s+/g," ");
  const action=/\b(?:layout|lay out|improv\w*|design\w*|draft\w*|plan\w*|place\w*|provid\w*|review\w*|evaluat\w*|audit\w*|add|assess\w*|propos\w*)\b/i.test(task);
  if(!action)return "";
  const explicitScope=/\b(?:general power|power density|clinical power|power design|power plans?|power outlets?|power layouts?|(?:elec(?:trical)? (?:rooms?|closets?) power)|(?:kitchen|food ?service|vendor|rack|server|patient lift|ceiling lift) power|vendor electrical connections?|workstation outlets?|electrical outlets?|convenience outlets?|housekeeping outlets?|receptacles?)\b/i.test(task);
  const target=/\b(?:the )?power (?:for|on|in|at|throughout) (?:[\w-]+ ){0,4}(?:rooms?|closets?|floors?|levels?|wings?|departments?|suites?|workstations?|desks?|headwalls?|clinics?|hospitals?|lobbies|corridors?|bays?|islands?|racks?)\b/i;
  if(!explicitScope&&!target.test(task))return "";
  const clinical=/\b(?:clinical|hospitals?|infusion|(?:exam|examination|procedure) rooms?|recovery|headwalls?|patient|pacu|prep bays?)\b/i.test(task)
    ? " For clinical layouts inventory by room and equipment first. Group comparable bays by use, recliner versus stretcher, connected toilet, headwall, monitor, computer and sink. A guest chair is not a patient recliner. Missing furniture alone cannot settle the use. Keep uncertain variants provisional. Distinguish wall services from integrated headwall and boom loads. For a supplied headwall elevation inspect the whole page in operator_read_attachment mode=vector and the detail pixels. Check headwall_elevation when present. On power details, verify height_brackets against the marks they enclose. A plus label can apply to multiple outlets. Keep nearby data and clock tags separate. Resolve different heights on the same wall by equipment function and current elevations. Retain explicit requests and flag any conflict. Match room use and isolation status to the title before repeating a modeled type. Separate patient and reverse footwall faces, night lights and USB markings. Report conflicting scopes once per type. Compare repeated rooms in local wall coordinates allowing reflection. For exam rooms orient the supplied typical to the actual table, entry, guest chair, monitor and diagnostic set. Test a supported return if the head end is glazed. Keep opposing boxes clear where possible and report uncertain backing. Before placing procedure groups identify the work wall, equipment wall, counters and fixed anchors. Apply the room program to these roles before choosing wall positions. Use the supplied criteria or supported peers. Check mounting heights by use against consistent project examples, including lavatories. Merge matching architectural markers into that layout once and fill only missing duties, including in unmarked rooms. Do not assume branch, rating or isolation from proximity. Batch similar rooms, confirm placement once and report held rooms separately. Treat housekeeping as secondary to required power. Exclude reserved equipment from any allowance. Label straight-line samples as estimates and check routed gaps when relevant."
    : "";
  const integrated=/\b(?:lifts?|ceiling hoists?|care stations?|workstations?|millwork|casework|clinical|hospitals?|patient|floors?|levels?|buildings?)\b/i.test(task)
    ? " Check equipment descriptions and elevation, even for a family named floor box. A high marker on a ceiling patient lift can indicate a charger connection. Match in the same room at the equipment datum. Use consistent offsets in the signed local frames of two other rooms of the same type only for a review point. Keep ordinary outlets separate. Fit an integrated strip across the continuous usable section of its own panel at every channel. Preserve its length, document small slides, check the other side and avoid duplicating its desk service."
    : "";
  const technical=/\b(?:rack\w*|telecom\w*|servers?|technology|idf|mdf|tdr|distribution|elec(?:trical)?|hospital\w*|clinical|floors?|levels?|buildings?|departments?)\b/i.test(task) ? " In technology spaces, separate wall access from power over rack rows. Derive bodies and facing from reliable dimensions and axes, excluding clearance boxes. Check row size, wall end, intervening obstacles and grouped versus isolated cabinets. Use only applicable project schedules or a supported example for individual roles. Hold ambiguous rows, support elevations and circuit assignments. In storage, test the accessible latch side and opposite aisle before adding wall coverage. Trace blank electrical rooms to enlarged plans before treating a missing symbol as zero. Count distinct plates across views. Compare complete examples from separate floors for room service, retaining explicit zeros and holding missing details apart. Keep the supply mix provisional. Confirm switchgear and working space from actual equipment before placing in electrical rooms." : "";
  return "For the requested receptacle scope, separate equipment connections, workstation and display power, convenience, flexibility, housekeeping and clinical duties. Read the legend, enlarged plans and peer rooms. Distinguish physical devices, load placeholders and actual circuit membership. Inspect linked architectural fixture types in host coordinates, elevation symbols, casework notes and equipment. Deduplicate overlapping extracts by link and source ID, verify the level and check the type for non-power uses. Separate requests from installed devices. Verify actual height independently of family origins and tags. For layout requests, use typical details to design individual 3D instances in every applicable room, adapting to handedness, furniture and wall hosts. Use the local faces of a repeated pod, counter or charging rack as anchors. Where examples disagree, compare distinct rooms, keep confirmed local requests and leave unsupported service or branch choices open. Check the actual solid panel, casework tier and accessory clearance after each transformation. Preserve the physical layout when simplifying sheet graphics. Reconcile existing instances and proxy loads before any circuit edits to avoid duplicates. Match native system and panel IDs, all shared members, circuit number and true and apparent loads. Check actual connector voltage, poles, load and classification before circuiting. Preserve branch labels and retarget dependent graphics. Hold incomplete replacements. In a floor study, account for every space and separate model visibility from plan presentation. Never count a proxy as a receptacle or infer an omission from the floor view alone. Confirm the served wall face and check the actual projected location against doors, windows and equipment. Keep uncertain purpose explicit. Check housekeeping reach along accessible routes with a supplied reach assumption. Keep reserved power out and include mounting height and obstacles. Resolve specified service and equipment before discretionary coverage. Compare shorter runs and access to a second location only for an explicit corridor study. Add optional convenience power only for a measured gap, favoring plain walls. Preserve clinical headwall, source and branch requirements for project-specific verification. Never fill every wall by default or circuit a device without authorization. "+serviceEvidence+" "+discretionaryPower+clinical+technical+integrated;
}

// Narrow type rules. A family called "Electrical Receptacle" can include
// switches, low-voltage devices and thermostats. Retain the original type
// and source ID separately. A cue never establishes circuit membership.
export type OutletEvidence = Partial<Record<
  "normal" | "emergency" | "duplex" | "quad" | "usb" | "data" | "lightSwitch" |
  "blank" | "panicButton" | "junctionBox" | "otherService", boolean
>>;

// Interpret the type, not the family name. One family can contain both
// power and data. Box size alone does not establish the service.
export function architecturalOutlet(type:string, flags:OutletEvidence={}) {
  const t=type.trim().toLowerCase().replace(/[-_()\/]+/g," ").replace(/\s+/g," ").trim();
  const named=/^(?:duplex|quad|double duplex)(?: (?:receptacle|outlet|dbl|usb|emergency|normal|countertop backsplash|floor|fb|pt))*$/.test(t);
  if(!Object.values(flags).every(value=>typeof value==="boolean"))return null;
  if(flags.data||flags.lightSwitch||flags.blank||flags.panicButton||flags.junctionBox||flags.otherService)return null;
  const pairedFlags=(flags.duplex===true)!==(flags.quad===true);
  if(!named&&(!/^(?:power )?(?:outlet|receptacle)$/.test(t)||!pairedFlags||!(flags.normal||flags.emergency)))return null;
  const quad=named?/\b(?:double|dbl|quad)\b/.test(t):!!flags.quad;
  if((quad && (flags.duplex||flags.quad===false))||(!quad&&(flags.quad||flags.duplex===false)))return null;
  const normal=/\bnormal\b/.test(t)||flags.normal===true;
  const emergency=/\bemergency\b/.test(t)||flags.emergency===true;
  const usb=/\busb\b/.test(t)||flags.usb===true;
  if((normal&&emergency)||(normal&&flags.normal===false)||(emergency&&flags.emergency===false)||
     (usb&&flags.usb===false)||(flags.normal===false&&flags.emergency===false))return null;
  return {
    kind:quad?"quad" as const:"duplex" as const,
    emergencyHint:emergency,normalHint:normal,
    floorHint:/\b(?:floor|fb|pt)\b/.test(t),
    usbHint:usb
  };
}

export type PlateDatum = {
  originZFt:number; floorZFt?:number; bottomZFt:number; topZFt:number;
  // The linked family must have a verified, upright local vertical axis.
  axisZ:number; placementHeightFt:number; plateHeightFt:number;
};

// Some markers have a built-in lift from their insertion point. Confirm
// the offset against the plate body. A USB label above a plate can inflate
// its bounds, so the middle of the whole box is not an independent check.
export function verifiedPlateHeight(d:PlateDatum) {
  const {originZFt,floorZFt,bottomZFt,topZFt,axisZ,placementHeightFt,plateHeightFt}=d;
  if(![originZFt,bottomZFt,topZFt,axisZ,placementHeightFt,plateHeightFt].every(Number.isFinite)||
     (floorZFt!==undefined&&!Number.isFinite(floorZFt))||
     Math.abs(axisZ-1)>1e-5||plateHeightFt<=0||topZFt<=bottomZFt)return null;
  const z=originZFt+placementHeightFt;
  const slack=1/96; // one eighth of an inch, in feet
  if(Math.abs(z-bottomZFt-plateHeightFt/2)>slack||z+plateHeightFt/2>topZFt+slack)return null;
  if(floorZFt!==undefined&&z<floorZFt)return null;
  return {zFt:z,affIn:floorZFt===undefined?null:(z-floorZFt)*12};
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

// Draft inserts on an already verified, continuous face. There is no default
// pitch or circuit choice. The caller provides the project detail and confirms
// the backing, end clearances, served side and usable length up front.
type RacewayChannel = {
  index:number;
  affIn:number;
  use:"normal"|"emergency"|"unassigned"|"data";
};
export type RacewayRun = {
  start:XY; end:XY; inward:XY; levelModelZFt:number;
  pitchIn:number; endSetbackIn:number;
  pattern:"staggered"|"parallel";
  channels:readonly RacewayChannel[];
};
export function draftRaceway(run:RacewayRun){
  const {start,end,inward,levelModelZFt,pitchIn,endSetbackIn,channels,pattern}=run;
  const length=dist(start,end);
  if(![start,end,inward].every(finite)||!Number.isFinite(length)||length<1e-5||
    ![levelModelZFt,pitchIn,endSetbackIn].every(Number.isFinite)||pitchIn<=0||endSetbackIn<=0||
    Math.abs(Math.hypot(inward.x,inward.y)-1)>1e-6||
    Math.abs(((end.x-start.x)*inward.x+(end.y-start.y)*inward.y)/length)>1e-5||
    !["staggered","parallel"].includes(pattern))throw Error("invalid raceway geometry");
  if(!Array.isArray(channels)||channels.length===0||channels.length>16||
    channels.some(q=>!Number.isSafeInteger(q.index)||q.index<1||!Number.isFinite(q.affIn)||q.affIn<=0||
      !["normal","emergency","unassigned","data"].includes(q.use))||
    new Set(channels.map(c=>c.index)).size!==channels.length||
    new Set(channels.map(c=>c.affIn)).size!==channels.length)throw Error("invalid raceway channels");
  const power=channels.filter(q=>q.use!=="data");
  const available=length*12-2*endSetbackIn;
  if(!power.length||available< -1e-6)return [];
  const steps=1+Math.floor(Math.max(0,available)/pitchIn+1e-8);
  if(!Number.isSafeInteger(steps)||steps*(pattern==="parallel"?power.length:1)>256)
    throw Error("check raceway length and pitch");
  const lead=(length*12-(steps-1)*pitchIn)/2;
  const result:{x:number;y:number;z:number;affIn:number;channel:number;use:RacewayChannel["use"];alongIn:number}[]=[];
  for(let i=0;i<steps;i++){
    const alongIn=lead+i*pitchIn, f=alongIn/(length*12);
    for(const c of (pattern==="parallel"?power:[power[i%power.length]])){
      const x=(1-f)*start.x+f*end.x,y=(1-f)*start.y+f*end.y,z=levelModelZFt+c.affIn/12;
      if(![x,y,z,alongIn].every(Number.isFinite)||Math.min(alongIn,length*12-alongIn)<endSetbackIn-1e-6)
        throw Error("invalid raceway bounds");
      result.push({x,y,z,affIn:c.affIn,channel:c.index,use:c.use,alongIn});
    }
  }
  return result;
}

// Learn relative positions only from comparable authored examples. A room
// with many repeated racks must not outvote every other room on the floor.
// Use a common physical orientation along the served face (inches).
type ServiceSample = {
  alongIn:number;
  affIn:number;
  kind:"duplex"|"quad";
  hint:"normal"|"emergency"|"unknown";
};
export type ServiceExample = {
  room:string;
  object:string;
  familyType:string;
  use:string;
  points:readonly ServiceSample[];
};
export function typicalServiceOffsets(
  target:Pick<ServiceExample,"room"|"familyType"|"use">,
  examples:readonly ServiceExample[],
){
  const nonempty=(v:string)=>typeof v==="string"&&v.trim().length>0;
  if(![target.room,target.familyType,target.use].every(nonempty)||!Array.isArray(examples))
    throw Error("missing service context");
  const groups=new Map<string,ServiceSample[][]>();
  const ids=new Set<string>();
  const overlap=(p:ServiceSample,q:ServiceSample)=>Math.abs(p.affIn-q.affIn)<4.5&&
    Math.abs(p.alongIn-q.alongIn)<(p.kind==="quad"?2.25:1.375)+(q.kind==="quad"?2.25:1.375);
  const order=(a:ServiceSample,b:ServiceSample)=>
    Number(a.affIn>=32)-Number(b.affIn>=32)||a.alongIn-b.alongIn||a.affIn-b.affIn;
  for(const ex of examples as readonly ServiceExample[]){
    if(![ex.room,ex.object,ex.familyType,ex.use].every(nonempty))throw Error("invalid service exemplar");
    if(ex.room===target.room||ex.use!==target.use||ex.familyType!==target.familyType)continue;
    if(ids.has(ex.object))throw Error("duplicate exemplar");
    ids.add(ex.object);
    if(!Array.isArray(ex.points)||!ex.points.length||ex.points.length>128)
      throw Error("exemplar requires measured service points");
    const pts=[...ex.points].sort(order);
    for(const [i,p] of pts.entries()){
      if(!Number.isFinite(p.alongIn)||!Number.isFinite(p.affIn)||p.affIn<=0||
         !["duplex","quad"].includes(p.kind)||!["unknown","normal","emergency"].includes(p.hint))
        throw Error("invalid measured service point");
      if(pts.slice(0,i).some(q=>overlap(p,q)))
        throw Error("overlapping measured plates");
    }
    if(!groups.has(ex.room))groups.set(ex.room,[]);
    groups.get(ex.room)!.push(pts);
  }
  const median=(xs:number[])=>{
    const sorted=xs.sort((a,b)=>a-b);
    return sorted[Math.floor((xs.length-1)/2)]/2+sorted[Math.floor(xs.length/2)]/2;
  };
  // Even positions from unlike rooms cannot be combined to manufacture
  // an example. Require one consistent complete profile in a room.
  function consensus(rows:ServiceSample[][]):ServiceSample[]|null{
    if(!rows.length||rows.some(ps=>ps.length!==rows[0]!.length))return null;
    const result:ServiceSample[]=[];
    for(const [i,p] of rows[0]!.entries()){
      const samples=rows.map(ps=>ps[i]!);
      const alongIn=median(samples.map(q=>q.alongIn)),affIn=median(samples.map(q=>q.affIn));
      if(samples.some(q=>q.kind!==p.kind||Math.abs(q.alongIn-alongIn)>8||Math.abs(q.affIn-affIn)>3))return null;
      const hint=samples.every(q=>q.hint===p.hint)?p.hint:"unknown";
      result.push({kind:p.kind,alongIn,affIn,hint});
    }
    // Do not interpolate two clear examples into an overlapping proposal.
    if(result.some((p,i)=>result.slice(0,i).some(q=>overlap(p,q))))return null;
    return result;
  }
  const votes=new Map<string,{room:string; profile:ServiceSample[]}[]>();
  for(const [room,rows]of groups){
    const profile=consensus(rows);
    if(!profile)continue;
    const key=profile.map(p=>p.kind).join("/");
    if(!votes.has(key))votes.set(key,[]);
    votes.get(key)!.push({room,profile});
  }
  for(const vote of votes.values()){
    if(vote.length<2||3*vote.length<2*groups.size)continue;
    const points=consensus(vote.map(q=>q.profile));
    if(points)return {points,rooms:vote.map(q=>q.room).sort(),observedRooms:groups.size};
  }
  return null;
}
