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
export function callEntryFromRooms(values:unknown[]){
  if(!values.length||values.length>8)throw fail();
  const packets=values.map(value=>{
    const result=roomSurvey.safeParse(value);
    if(!result.success||result.data.focus==="data")throw fail();
    return result.data;
  });
  const {source,level,phase,floorFt}=packets[0];
  const key=(id:number)=>source+":"+id;
  const names=new Map<number,string>(),rooms=new Map<number,Room>(),seen=new Map<number,Instance>();
  const doors:Instance[]=[],targets:{roomId:string,entryIds:string[]}[]=[];
  const checks=[];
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
      excluded:p.excluded,screened:p.screened,outside:p.outside});
    for(const r of context.rooms){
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
  for(const p of packets)if(p.restricted){
    if(!p.instances.length||p.instances.some(e=>!doors.includes(seen.get(e.id)!)||
        !isDeepStrictEqual(e,seen.get(e.id))||!e.joins?.some(id=>p.rooms.some(r=>r.id===id))))throw fail();
    for(const r of p.rooms){
      if(!circulation(r.name)||!p.instances.some(e=>e.joins?.includes(r.id)))throw fail();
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
  const item={
    rooms:[...needed].map(id=>({id:key(id),name:names.get(id),ringsFt:rooms.get(id)?.ringsFt??[]})),
    doors:selected.map(e=>({id:key(e.id),xyFt:(e.position??e.center!).slice(0,2),joins:e.joins!.map(key),
      ...(e.position?{doorNormal:e.facing}:{})})),
    targets,complete:missing.length===0&&checks.every(c=>c.excluded===0&&!c.duplicates.length&&
      !c.review.some(v=>v.reason==="door_adjacency"))
  };
  return {input:{method:"call_entry",items:[item]},
    context:{source,level,phase,floorFt,checks,missing,outlineOnly:outlines.map(key),
      basis:"Named corridors and joined model doors in the supplied scopes only. Missing contains rooms needing outlines. Check access, side, phase, closed doors and omitted links."}};
}
