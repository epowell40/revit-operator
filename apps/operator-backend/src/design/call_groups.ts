import {isDeepStrictEqual} from "node:util";
import {callPlan} from "../clinical_call/plan.js";
import {prepareCallRooms} from "./space_input.js";

type Prepared=ReturnType<typeof prepareCallRooms>;
type Room=Prepared["context"]["rooms"][number];
type Decision=ReturnType<typeof callPlan.calculate>;
const conflict=()=>Error("Use disjoint call room surveys on one source, level, phase and floor. Resolve overlapping anchors or conflicting identities first.");

// Only the service decision is shared. Each room keeps its own anchor IDs,
// positions, adjacency and review findings. A second bed receives a second
// slot. A missing fixture never inherits a location from a similar room.
function describe(d:Decision,r:Room,survey:number,attention:string[]){
  const slots=new Map([[r.room,"room"]]);
  const counts=new Map<string,number>();
  const anchors=Object.fromEntries(r.anchors.map(({id,at,xyFt})=>{
    const index=(counts.get(at)??0)+1;
    counts.set(at,index);
    const key=at+"/"+index;
    slots.set(id,key);
    return [key,{id,xyFt}];
  }));
  function slot(id:string){
    const value=slots.get(id);
    if(!value)throw conflict();
    return value;
  }
  const {room,stations,serviceList,...decision}=d;
  const profile={
    ...decision,attention,
    stations:stations.map(s=>({...s,anchor:slot(s.anchor)})),
    ...(serviceList?{serviceList:serviceList.map(s=>({...s,anchor:s.anchor===null?null:slot(s.anchor)}))}:{})
  };
  const member={survey,room,name:r.name,number:r.number,anchors,
    ...(r.connectedPatientRoom?{connectedPatientRoom:r.connectedPatientRoom}:{})};
  return {profile,member};
}

type Entry=ReturnType<typeof describe>;
export function groupedCallPlan(values:unknown[],shared:Record<string,unknown>){
  if(values.length<2||values.length>8)throw conflict();
  const parts=values.map(value=>prepareCallRooms(value,shared));
  const first=parts[0].survey;
  const {source,level,phase,floorFt,focus}=first;
  const measured=new Set<number>(),names=new Map<number,string>(),objects=new Map<number,unknown>();
  const claimed=new Set<string>();
  let size=0;
  for(const {survey:s,input} of parts){
    if(s.source!==source||s.level!==level||s.phase!==phase||s.floorFt!==floorFt||s.focus!==focus)throw conflict();
    for(const {id,name} of [...s.rooms,...s.adjacent]){
      if(objects.has(id)||names.has(id)&&names.get(id)!==name)throw conflict();
      names.set(id,name);
    }
    for(const {id} of s.rooms){
      if(measured.has(id))throw conflict();
      measured.add(id);
    }
    for(const item of s.instances){
      if(names.has(item.id)||objects.has(item.id)&&!isDeepStrictEqual(objects.get(item.id),item))throw conflict();
      objects.set(item.id,item);
    }
    for(const item of input.items){
      size+=Buffer.byteLength(JSON.stringify({...shared,...item}));
      for(const a of item.anchors){
        if(claimed.has(a.id))throw conflict();
        claimed.add(a.id);
      }
    }
  }
  if(measured.size>64||size>256*1024)throw Error("Reduce call intake to at most 64 rooms and 256 KiB expanded");
  const groups=new Map<string,Entry["profile"]&{members:Entry["member"][]}>();
  const stats={rooms:measured.size,stationPositions:0,markDecisions:0,futureDecisions:0};
  const surveys=parts.map(({context,input},survey)=>{
    const {rooms,review,duplicates,other,excluded,screened,outside,withoutEdgeOwners,centerOnly}=context;
    for(const [i,r] of rooms.entries()){
      const parsed=callPlan.input.safeParse({...shared,...input.items[i]});
      if(!parsed.success)throw Error("Check shared call criteria, legend, marks and retained anchors for survey "+survey+". "+parsed.error.issues[0]?.message.slice(0,180));
      const d=callPlan.calculate(parsed.data);
      stats.stationPositions+=d.stations.length;
      for(const m of d.serviceList??[]){
        if(m.form==="future")stats.futureDecisions++;
        else stats.markDecisions++;
      }
      const attention=review.filter(v=>v.id===r.room||r.anchors.some(a=>a.id===v.id)).map(v=>v.reason).sort();
      const {profile,member}=describe(d,r,survey,attention);
      const key=JSON.stringify(profile);
      const found=groups.get(key);
      if(found)found.members.push(member);
      else groups.set(key,{...profile,members:[member]});
    }
    return {review,duplicates,other,excluded,screened,outside,withoutEdgeOwners,centerOnly,
      ...("sideEvidence" in context&&context.sideEvidence?{sideEvidence:context.sideEvidence}:{})};
  });
  return {method:"call_plan" as const,stats,groups:[...groups.values()],
    context:{source,level,phase,floorFt,focus,surveys,limits:parts[0].context.limits+" Side evidence corroborates room association only."},
    scope:"Preliminary service decisions. Survey indexes start at 0 in readOperationIds. Resolve station and mark anchor keys inside each member, room means the member itself. Mark counts include holds and exceptions. No placements or verified service. Check every survey for omissions and unresolved sides before repeating a detail."};
}
