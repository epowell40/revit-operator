import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { roomSurvey } from "./space_input.js";
import { purpose, words } from "../thermal/use.js";
import { shape, contains, overlapArea, type Point } from "../thermal/geometry.js";

// Room keys match zone_layout. Never append a supporting room to a zone or
// use its area, volume or proposed identifiers in terminal counts.
const input=z.strictObject({
  surveys:z.array(roomSurvey).min(1).max(8)
    .describe("Current unrestricted call or all room_context reads. Include the toilet and patient room. Use disjoint selected rooms in one source, phase and level.")
});
type Packet=z.output<typeof roomSurvey>;
type Room=Packet["rooms"][number];
type Item=Packet["instances"][number];
const fail=()=>Error("Use disjoint complete room_context reads from a single revision, source, phase and level. Check repeated doors, room labels and selected scope.");

// Cross-check the two measured room interiors. A probe cannot create a join.
function opposite(a:Room,b:Room,door:Item,floorFt:number) {
  // Screen elevated openings conservatively. This is a confidence test, not a sill rule.
  if(!door.position || door.parent>0 || Math.abs(door.position[2]-floorFt)>1)return false;
  const [dx,dy]=door.facing;
  const len=Math.hypot(dx,dy);
  if(Math.abs(len-1)>.01)return false;
  const [x,y]=door.position;
  try {
    const [one,two]=[a,b].map(r=>shape(r.ringsFt.map(ring=>ring.flat())));
    // Use the same area check as the room_context measurement. Refuse overlapping interiors.
    if(Math.abs(one.area-a.areaSqFt)>Math.max(.01,a.areaSqFt*.005) ||
       Math.abs(two.area-b.areaSqFt)>Math.max(.01,b.areaSqFt*.005) ||
       overlapArea(one,two)>.01)return false;
    const side=(d:number)=>{
      const p:Point=[x+d*dx,y+d*dy];
      const u=contains(one,p),v=contains(two,p);
      return u===v ? 0 : u ? 1 : -1;
    };
    // A local inconsistency stays unresolved even with a plausible room name.
    return side(1)*side(-1)===-1;
  }catch{return false;}
}

export function suiteSchedule({surveys}:z.output<typeof input>) {
  const {source,level,phase,floorFt}=surveys[0];
  const key=(id:number)=>source+":"+id;
  const names=new Map<number,string>(), rooms=new Map<number,Room>();
  const seen=new Map<number,Item>(),read=new Map<number,Set<number>>();
  const incomplete=new Set<number>();
  const doors=new Map<number,Item[]>();
  for(const p of surveys){
    if(p.source!==source || p.level!==level || p.phase!==phase || p.floorFt!==floorFt ||
        p.focus==="data" || p.restricted)throw fail();
    for(const r of [...p.rooms,...p.adjacent]){
      if(names.has(r.id)&&names.get(r.id)!==r.name)throw fail();
      names.set(r.id,r.name);
    }
    const observed=new Set<number>();
    let missing=p.excluded>0;
    for(const e of p.instances){
      const prior=seen.get(e.id);
      if(prior&&!isDeepStrictEqual(prior,e))throw fail();
      seen.set(e.id,e);
      if(!/^doors$/i.test(e.category)){
        if(e.joins)missing=true; // Native room joins are only expected on doors.
        continue;
      }
      observed.add(e.id);
      if(!e.joins){missing=true;continue;}
      if(prior)continue;
      const [a,b]=e.joins;
      if(a===b){
        // Access panels can have two identical room ends. They give no path.
        if(!/\bACCESS PANEL\b/.test(words(e.label)))incomplete.add(a);
        continue;
      }
      for(const k of [a,b])doors.set(k,[...(doors.get(k)??[]),e]);
    }
    for(const r of p.rooms){
      if(rooms.has(r.id))throw fail();
      rooms.set(r.id,r);
      read.set(r.id,observed);
      if(missing)incomplete.add(r.id);
    }
  }
  if([...names.keys()].some(k=>seen.has(k)))throw fail();
  const targets=[...rooms.values()].filter(r=>purpose(r.name)==="toilet").sort((a,b)=>a.id-b.id);
  if(!targets.length)throw Error("Include measured toilets and their proposed patient rooms.");
  if(targets.length>32)throw Error("Split into batches of at most 32 toilets. Keep each suite together.");
  const links=(id:number)=>doors.get(id)??[];
  const peers=(id:number)=>links(id).map(e=>e.joins!.find(k=>k!==id)!);
  const complete=(id:number)=>!incomplete.has(id)&&links(id).every(e=>read.get(id)?.has(e.id));
  const rows=targets.map(wc=>{
    const id=wc.id;
    const paths=links(id);
    const row={room:key(id),number:wc.number,service:"unresolved",doors:paths.length,
      ...(paths.length===1?{door:key(paths[0].id)}:{})};
    const hold=(reason:string,status:"hold"|"shared"|"isolation"="hold")=>({...row,status,reason});
    const label=words(wc.name);
    if(!complete(id))return hold("incomplete toilet or door scope");
    if(paths.length>1||/\b(SHARED|COMMUNAL|JACK (?:AND )?JILL)\b/.test(label))return hold("multiple doors or shared use","shared");
    if(!/\b(TOILET|RESTROOM|TLT|TOIL|T SH|WC|W C|BATH|BATHROOM)\b/.test(label))return hold("confirm toilet use");
    if(!paths.length)return hold("no measured two-room door");
    if(/\b(STAFF|STF|ST|PUBLIC|PUB|VISITOR|VIS|FAMILY|LOCKER|COMMON)\b/.test(label))
      return hold("staff, visitor or common use");
    const parent=peers(id)[0], name=names.get(parent)!;
    const use=purpose(name);
    if(use==="ante")return hold("direct door to anteroom, review access and pressure","isolation");
    if(use==="isolation" || /\b(AII|AIIR|A I I|A I I R|ISO|ISOLATION|AIRBORNE|PROTECTIVE|PRESSURE|PE|P E|NEG PRESS|POS PRESS)\b/.test(words(name)+" "+label))
      return hold("isolation or pressure review","isolation");
    if(use!=="sleep" || /\b(STAFF|STF|ON CALL|VISITOR|PUBLIC|FAMILY|SEMI PRIVATE|SHARED|MULTI BED)\b/.test(words(name)) ||
       !/\b(PAT(?:IENT)? (?:ROOM|RM|SLEEPING)|SLEEPING ROOM|ICU|PCU|CCU|NICU|PICU)\b/.test(words(name)))
      return hold("no clear sleeping-room use at this door");
    const patient=rooms.get(parent);
    if(!patient||!complete(parent))return hold("measure the directly joined patient room and doors");
    if(peers(parent).some(k=>["ante","isolation"].includes(purpose(names.get(k)!))))
      return hold("patient room joins an anteroom or isolation space","isolation");
    if(peers(parent).some(k=>k!==id&&purpose(names.get(k)!)==="sleep"))
      return hold("check communicating patient rooms","shared");
    if(peers(parent).some(k=>k!==id&&purpose(names.get(k)!)==="toilet"))
      return hold("other toilet access at same patient room","shared");
    if(words(wc.department)!==words(patient.department))return hold("check departments");
    const entry=paths[0];
    if(/\b(ACCESS PANEL|HATCH)\b/.test(words(entry.label)) || !opposite(wc,patient,entry,floorFt))
      return hold("check the door position, sides and room outlines");
    return {...row,status:"display" as const,displayWith:key(parent)};
  });
  return {source,level,phase,floorFt,rows,
    limits:"Display cue only. Match room to a held toilet and displayWith to a dedicated sleeping room in zone_layout. Use the same revision and scope. Check access, boundaries and project direction. Keep original memberships, controls and terminal counts. Air supply, exhaust, transfer and pressure require separate evidence."};
}

export const suiteStudy={
  note:"Identify candidate patient-toilet graphic relationships from measured doors. Use one or more current call or unrestricted all room_context reads. No corridor outline needed. Review all holds independently.",
  input,calculate:suiteSchedule,single:true
};
