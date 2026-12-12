import {insideRoom, type XY} from "./fire_alarm.js";

type Region={id:string;loops:XY[][]};
const finite=(p:XY)=>Number.isFinite(p.x)&&Number.isFinite(p.y);
const dist=(p:XY,q:XY)=>Math.hypot(q.x-p.x,q.y-p.y);

// Receptacle origins can land exactly on a finish. Test the side suggested
// by the physical body. Do not give the same unit to both neighboring rooms.
// Body point must be a physical proxy, never the displaced plan symbol.
export function roomSide(rooms:Region[],origin:XY,body?:XY){
  if(!finite(origin)||body&&!finite(body))throw Error("invalid device point");
  const depth=body?dist(origin,body):0;
  const matches=(p:XY)=>rooms.filter(r=>insideRoom(p,r.loops)).map(r=>r.id);
  if(body&&depth>.005&&depth<.5){
    const hits=[.1,.25].map(step=>matches({x:origin.x+(body.x-origin.x)*step/depth,y:origin.y+(body.y-origin.y)*step/depth}));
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

export function generalPowerGuidance(request:string){
  if(!/\b(?:general power|power plans?|power outlets?|power layouts?|electrical outlets?|convenience outlets?|housekeeping outlets?|receptacles?)\b/i.test(request)||
     !/\b(?:layout|lay out|design\w*|draft\w*|plan\w*|place\w*|provid\w*|review\w*|evaluat\w*|audit\w*|add|assess\w*|propos\w*)\b/i.test(request))return "";
  return "For the requested receptacle scope, separate equipment connections, workstation and display power, convenience, flexibility, housekeeping and clinical duties. Read the legend, enlarged plans and peer rooms. Distinguish physical devices, load placeholders and actual circuit membership. Inspect linked architectural fixture types in host coordinates, elevation symbols, casework notes and equipment. Deduplicate overlapping extracts by link and source ID, verify the level and check the type for non-power uses. Separate requests from installed devices. Verify actual height independently of family origins and tags. For layout requests, use typical details to design individual 3D instances in every applicable room, adapting to handedness, furniture and wall hosts. Preserve the physical layout when simplifying sheet graphics. Reconcile existing instances and proxy loads before any circuit edits to avoid duplicates. Never count a proxy as a receptacle or infer an omission from the floor view alone. Confirm the served wall face and check the actual projected location against doors, windows and equipment. Keep uncertain purpose explicit. Check housekeeping reach along accessible routes with a supplied reach assumption. Preserve clinical headwall, source and branch requirements for project-specific verification. Never fill every wall by default or circuit a device without authorization.";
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
