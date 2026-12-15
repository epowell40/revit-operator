import {splitOverhead} from "./ceiling_input.js";
import {isDeepStrictEqual} from "node:util";
import type {z} from "zod";
import {circulation,vestibule} from "../clinical_call/entry.js";
import {prepareCallRooms,roomSurvey} from "./space_input.js";

type Packet=z.output<typeof roomSurvey>;
type Room=Packet["rooms"][number];
type Instance=Packet["instances"][number];
const fail=()=>Error("Measure the patient room and any connecting vestibule doors in complete call surveys. Use a restricted read only to add the joined corridor outline from a previously surveyed door.");

// A busy hallway can exceed the full instance survey. Its measured footprint
// may supplement a prior survey, but a selected door cannot establish that
// the patient or anteroom has only one entry or change a prior door join.
export function callEntryFromRooms(values:unknown[],criteria?:unknown){
  if(!values.length||values.length>8)throw fail();
  const support=splitOverhead(values,criteria);
  const packets=support.rooms.map(value=>{
    const result=roomSurvey.safeParse(value);
    if(!result.success||result.data.focus==="data")throw fail();
    return result.data;
  });
  const {source,level,phase,floorFt}=packets[0];
  const key=(id:number)=>source+":"+id;
  const names=new Map<number,string>(),rooms=new Map<number,Room>(),seen=new Map<number,Instance>();
  const doors:Instance[]=[],targets:{roomId:string,entryIds:string[]}[]=[];
  const checks=[];
  const nonEntryAnchors=new Set<string>();
  for(const p of packets){
    if(p.source!==source||p.level!==level||p.phase!==phase||p.floorFt!==floorFt)throw fail();
    for(const {id,name} of [...p.rooms,...p.adjacent]){
      if(names.has(id)&&names.get(id)!==name)throw fail();
      names.set(id,name);
    }
    for(const r of p.rooms){
      if(rooms.has(r.id))throw fail();
      rooms.set(r.id,r);
    }
    if(p.restricted)continue;
    const {context}=prepareCallRooms(p,{setting:"unknown"});
    checks.push({rooms:context.rooms.map(r=>r.room),review:context.review,duplicates:context.duplicates,
      ...("sideEvidence" in context&&context.sideEvidence?{sideEvidence:context.sideEvidence}:{}),
      excluded:p.excluded,screened:p.screened,outside:p.outside});
    for(const r of context.rooms){
      // Inventory preserves exact duplicate pairs. A duplicate of an
      // identified fixture still needs review, but it cannot add a door.
      for(const a of r.anchors)if(a.at!=="entry")nonEntryAnchors.add(a.id);
      const ids=r.anchors.filter(a=>a.at==="entry").map(a=>a.id);
      if(ids.length||["inpatient","critical_care","care_bay"].includes(r.use))
        targets.push({roomId:r.room,entryIds:ids});
    }
    for(const e of p.instances){
      const previous=seen.get(e.id);
      if(previous&&!isDeepStrictEqual(previous,e))throw fail();
      seen.set(e.id,e);
      if(!previous&&e.category.toLowerCase()==="doors"&&e.joins&&e.joins[0]!==e.joins[1])doors.push(e);
    }
  }
  if(!targets.length||[...names.keys()].some(id=>seen.has(id)))throw fail();
  const outlines:number[]=[];
  const ignored=new Set<number>();
  for(const p of packets)if(p.restricted){
    if(!p.instances.length||p.excluded)throw fail();
    const matched=new Set<number>();
    const scoped=new Set(p.rooms.map(r=>r.id));
    for(const e of p.instances){
      if(e.category.toLowerCase()!=="doors"||!e.joins||e.joins[0]===e.joins[1]||names.has(e.id))throw fail();
      const adjoining=e.joins.filter(id=>scoped.has(id));
      if(!adjoining.length)throw fail();
      const previous=seen.get(e.id);
      if(previous){
        if(!doors.includes(previous)||!isDeepStrictEqual(previous,e))throw fail();
        for(const id of adjoining)matched.add(id);
        continue;
      }
      // Reuse a corridor measured for several batches. Extra doors to
      // rooms outside this batch never supply a path, change a known
      // join, or count as evidence that a patient's survey is complete.
      if(adjoining.length!==1||e.joins.some(id=>!scoped.has(id)&&rooms.has(id))||ignored.has(e.id))throw fail();
      ignored.add(e.id);
    }
    for(const r of p.rooms){
      if(!circulation(r.name)||!matched.has(r.id))throw fail();
      outlines.push(r.id);
    }
  }
  const involved=new Set([...rooms.keys()].filter(id=>targets.some(t=>t.roomId===key(id))));
  if(!involved.size)throw fail();
  const related=(id:number)=>circulation(names.get(id)!)||vestibule(names.get(id)!);
  const first=doors.filter(e=>e.joins!.some(k=>involved.has(k))&&e.joins!.some(related));
  const through=new Set(first.flatMap(e=>e.joins!.filter(k=>vestibule(names.get(k)!))));
  const selected=doors.filter(e=>first.includes(e)||e.joins!.some(k=>through.has(k))&&e.joins!.some(k=>circulation(names.get(k)!)));
  const needed=new Set([...involved,...selected.flatMap(e=>e.joins!)]);
  if(outlines.some(id=>!needed.has(id)))throw fail();
  const missing=[...needed].filter(id=>!rooms.has(id)).map(key);
  // Missing insertion points stay on hold. The bounding-box center cannot
  // serve as a verified door axis.
  const ceiling=support.match?.({source,level,phase,floorFt},
    [...needed].filter(id=>circulation(names.get(id)!)),id=>names.has(id)||seen.has(id)||ignored.has(id));
  const item={
    ...(ceiling?{overhead:ceiling}:{}),
    rooms:[...needed].map(id=>({id:key(id),name:names.get(id),ringsFt:rooms.get(id)?.ringsFt??[]})),
    doors:selected.map(e=>({id:key(e.id),xyFt:(e.position??e.center!).slice(0,2),joins:e.joins!.map(key),
      ...(e.position?{doorNormal:e.facing}:{})})),
    targets,complete:missing.length===0&&checks.every(c=>c.excluded===0&&c.duplicates.every(d=>nonEntryAnchors.has(d.keep))&&
      !c.review.some(v=>v.reason==="door_adjacency"))
  };
  return {input:{method:"call_entry",items:[item]},
    context:{source,level,phase,floorFt,checks,missing,ignoredCorridorDoors:ignored.size,outlineOnly:outlines.map(key),
      ...(support.info?{ceiling:support.info}:{}),
      basis:"Named corridors and joined model doors in the supplied scopes only. Missing contains rooms needing outlines. Fixture side evidence corroborates the room only. Check access, side, phase, closed doors and omitted links."}};
}
