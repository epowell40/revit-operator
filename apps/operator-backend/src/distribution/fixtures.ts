import { pair,typeKey,key } from "./fixture_pairs.js";
import { fixtureInput,type FixtureRequest } from "./fixture_schema.js";
const label=(s:string)=>s.trim().toUpperCase().replace(/\s*-\s*/g,"-").replace(/\s+/g," ");
type Marker=FixtureRequest["markers"][number];

function types(q:FixtureRequest){
  const evidence=new Map(q.types?.map(t=>[typeKey(t),t]));
  const slots=new Map(q.schedule?.map(r=>[label(r.designation),r]));
  if(slots.size!==(q.schedule??[]).length||evidence.size!==(q.types??[]).length)
    throw Error("Keep one scope per source type and exact designation. Resolve alternate schedules first.");
  const entries=new Map<string,Marker[]>();
  for(const part of q.markers){
    const k=typeKey(part),list=entries.get(k)??[];
    list.push(part);
    entries.set(k,list);
  }
  return [...entries].sort(([a],[b])=>a.localeCompare(b)).map(([id,items])=>{
    const signs=new Set(items.map(t=>label(t.designation??"")));
    const names=new Set(items.map(t=>label(t.type??"")));
    const observed=evidence.get(id);
    const tag=signs.size===1?[...signs][0]:"";
    const name=names.size===1?[...names][0]:"";
    const alternative=name.replace(/ (\d+)$/,"-$1");
    const flags:string[]=[];
    if(!tag)flags.push("confirm_designation");
    if(names.size>1||signs.size>1)flags.push("check_type_identity");
    // An extra numeric token in a family name may be a copied type or a
    // different schedule row. Never assume either interpretation.
    const suffix=!!tag&&name!==tag&&(slots.has(name)||alternative!==tag&&slots.has(alternative));
    if(suffix)flags.push("ambiguous_suffix");
    const row=tag&&!suffix&&names.size===1?slots.get(tag):undefined;
    if(!row)flags.push("verify_schedule");
    function status(side:"cold"|"hot"){
      const sign=observed?.[side],rough=row?.[side==="cold"?"coldRoughIn":"hotRoughIn"];
      const runout=row?.[side==="cold"?"coldRunoutIn":"hotRunoutIn"];
      const conflict=!!((sign?.port||sign?.field==="positive"||sign?.rough==="positive"||rough||runout)&&
        (rough===null||sign?.rough==="dash"||sign?.field==="dash"));
      if(conflict)flags.push(side+"_service_conflict");
      if(rough&&rough.length>1)flags.push(side+"_multiple_inlets");
      if(rough&&runout===null)flags.push(side+"_verify_runout");
      if(rough&&sign?.port===false)flags.push(side+"_no_matching_port");
      return {intent:conflict?"review":rough?"scheduled":rough===null?"dash":"unknown",
        roughIn:rough,runoutIn:runout,port:sign?.port};
    }
    const cold=status("cold"),hot=status("hot");
    return {id,instances:items.length,designation:tag||null,scheduled:row?.ref??null,
      ...(observed?{typeRef:observed.ref}:{}),cold,hot,review:flags};
  });
}
// One planning location per observed service, with both its host and linked identities.
// A projected conflict can be counted once but never picks one of several competing ports.
function serviceSites(items:ReturnType<typeof pair>["markers"],catalog:ReturnType<typeof types>,q:FixtureRequest){
  const grouped=new Map<string,typeof items>();
  for(const m of items){
    const id=m.assembly?"linked:"+m.assembly:"marker:"+m.id;
    const prior=grouped.get(id)??[]; prior.push(m);grouped.set(id,prior);
  }
  const typesByKey=new Map(catalog.map(r=>[r.id,r]));
  const host=new Map(q.markers.map(r=>[key(r),r]));
  const ports=new Set<string>();
  for(const m of q.markers){
    if(!m.coldPort)continue;
    if(ports.has(m.coldPort.id))throw Error("Use a unique source and port key for each observation.");
    ports.add(m.coldPort.id);
  }
  return [...grouped].sort(([a],[b])=>a.localeCompare(b)).map(([id,group])=>{
    const marks=group.flatMap(x=>x.members),members=marks.map(k=>host.get(k)!);
    const readings=members.map(m=>m.coldPort),first=readings[0];
    const rows=members.map(m=>typesByKey.get(typeKey(m))!);
    const review=new Set(group.flatMap(s=>s.review).concat(rows.flatMap(t=>t.review)));
    const same=first&&readings.every(v=>v&&v.pointFt.every((x,j)=>Math.abs(x-first.pointFt[j])<=1e-6));
    if(readings.some(r=>!r))review.add("missing_cold_inlet");
    if(!same&&readings.length>1)review.add("distinct_or_unconfirmed_inlets");
    const rooms=new Set(members.map(m=>m.roomKey)),role=new Set(group.map(m=>m.kind));
    const agree=group.length===1&&same&&rooms.size===1&&role.size===1;
    const coldConflict=rows.some(t=>["review","dash"].includes(t.cold.intent)||t.cold.port===false);
    const multiple=rows.some(t=>(t.cold.roughIn?.length??0)>1);
    if(coldConflict)review.add("confirm_cold_service");
    if(multiple)review.add("resolve_inlet_count");
    if(rooms.size!==1||!members[0].roomKey)review.add("confirm_room");
    const use=!!agree&&!coldConflict&&!multiple;
    const hot=rows.every(t=>t.hot.intent==="scheduled"&&t.hot.port!==false&&t.hot.roughIn?.length===1)?"also_hot":"verify";
    return {id,kind:group[0].kind,room:rooms.size===1?members[0].roomKey:undefined,
      markers:marks,ports:readings.flatMap(t=>t?[t.id]:[]),status:use?"candidate":"hold",
      coldPointFt:use?first!.pointFt:null,hot,review:[...review]};
  });
}

export function fixtureRegister(q:FixtureRequest){
  const {assemblies,markers}=pair(q),catalog=types(q);
  const seen=new Set(catalog.filter(t=>t.review.length>0).map(t=>t.id));
  for(const a of assemblies)if(a.example&&seen.has(a.example.type)){
    delete a.example;
    a.action="review";a.review.push("verify_example_schedule");
  }
  const sites=serviceSites(markers,catalog,q);
  const summary={planningSites:sites.length,candidateColdSites:sites.filter(s=>s.status==='candidate').length,linkedRows:q.architecture.length,markerRows:q.markers.length,markerSites:markers.length,
    coincidentSites:markers.filter(s=>s.members.length>1).length,markerCandidates:markers.filter(s=>s.assembly).length,
    assemblies:assemblies.length,withMarker:assemblies.filter(a=>a.markers.length).length,
    offsetReviews:markers.filter(m=>m.offsetReview).length,
    packages:new Set(assemblies.map(a=>a.package).filter(Boolean)).size,
    packageCandidates:assemblies.filter(a=>a.package).length,reviewTypes:seen.size};
  return {summary,markers,assemblies,sites,types:catalog};
}
function inspect(q:FixtureRequest){
  const res=fixtureRegister(q),view=q.report??"summary",start=q.start??0;
  const data=view==="summary"?[]:res[view];
  if(start>data.length)throw Error("Choose an existing result range.");
  let end=start,used=0;
  const limit=Math.min(start+(view==="types"?12:18),data.length);
  while(end<limit){
    used+=Buffer.byteLength(JSON.stringify(data[end]))+1;
    if(used>21*1024)break;
    end++;
  }
  if(start<data.length&&end===start)throw Error("A complete group exceeds the page limit. Use shorter IDs or a smaller scope with all related evidence.");
  return {frame:q.frame,summary:res.summary,report:view,start,next:end<data.length?end:null,total:data.length,
    rows:data.slice(start,end),scope:"Candidates only. Verify wall side, exact type, finish, package and service. Preserve host and link identities. An unconnected marker can be intentional. A dash cannot establish absence. No additions, deletions or schedule changes."};
}
export const fixtureStudy={
  note:"Reconcile architectural fixtures, plumbing markers and optional project schedule evidence. Retain one aligned floor or independent room group. Check room, mounted side and class before distance. Use the same inputs for report assemblies, markers, types or sites and page with start. Include nested parents and duplicate markers. For sites, supply measured coldPort on each applicable host marker. Never route a hold or count coincident representations as confirmed separate loads. Offset reviews need roomBasis side_probe and body. Keep these separate from matches and verify service. Do not treat the marker inventory as a connection graph.",
  input:fixtureInput,calculate:inspect,single:true
};
