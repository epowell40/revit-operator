import { z } from "zod";
import { callInventory, corroborateSides } from "../clinical_call/inventory.js";
import { infer } from "../clinical_call/plan.js";
import { catalog } from "../telecom/catalog.js";

// Parse a retained read, never a filename or executable argument. The caller
// resolves the operation in the current assignment at the current revision.
const key=z.int().min(1).max(Number.MAX_SAFE_INTEGER);
const count=z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const text=(n:number)=>z.string().trim().max(n);
const xyz=z.number().min(-1e7).max(1e7);
const xy=z.tuple([xyz,xyz]);
const tuple=z.tuple([xyz,xyz,xyz]);
export const measuredRoom=z.strictObject({
  id:key, number:text(80), name:text(80).min(1), department:text(80), areaSqFt:z.number().positive(),
  footprintSource:z.literal("closed_shell").optional(),
  ringsFt:z.array(z.array(xy).min(3).max(384)).min(1).max(12),
  edgeOwners:z.array(z.array(z.union([z.int(),z.tuple([key,key])])).min(3).max(384)).min(1).max(12)
}).refine(r=>(!r.footprintSource || r.edgeOwners.every(edges=>edges.every(k=>k===-1))) &&
  r.ringsFt.length===r.edgeOwners.length && r.ringsFt.every((loop,i)=>loop.length===r.edgeOwners[i].length));
const instance=z.strictObject({
  id:key, type:key, category:text(96).min(1), label:text(300).min(1), description:text(240),
  sizeInSourceFt:tuple.nullable().optional(),
  parent:z.union([z.literal(-1),key]), position:tuple.nullable(), center:tuple.nullable(), facing:xy,
  joins:z.tuple([key,key]).nullable()
}).refine(x=>!!(x.position || x.center) && x.parent!==x.id);
export const roomSurvey=z.strictObject({
  schema:z.literal("operator.space-survey.v1"),
  source:count, level:key, phase:key, floorFt:xyz,
  focus:z.enum(["call","data","all"]), screened:count, outside:count,
  adjacent:z.array(z.strictObject({id:key,name:text(80).min(1)})).max(128),
  rooms:z.array(measuredRoom).min(1).max(12), instances:z.array(instance).max(64),
  excluded:count, restricted:z.boolean()
}).refine(v=>{
  const roomIds=new Set([...v.rooms, ...v.adjacent].map(r=>r.id));
  const ids=[...v.rooms,...v.adjacent,...v.instances].map(r=>r.id);
  return ids.length===new Set(ids).size &&
    v.instances.every(x=>!x.joins||x.joins.every(k=>roomIds.has(k))) &&
    (v.focus==="all" ? v.screened===0 && v.outside===0 : !v.restricted);
});

function asset(e:z.infer<typeof instance>,ref:string){
  const plate=/^data devices$/i.test(e.category) ||
    /\b(plate|wall jack|data outlet|communications? outlet|receptacle|junction box|rough in)\b/i.test(e.label.replace(/[-_]/g," "));
  const source=plate?"plate":"equipment";
  return {endpoint:ref,observations:[{
    ref, source, label:e.label, ...(e.description && {notes:e.description}),
    ...(e.parent>0 ? {state:"component"} : {})
  }]};
}

// Reuse the original, source-bound descriptions and nested state. Several
// neighboring room sweeps can legitimately encounter the same instance.
export function catalogFromRooms(packets:unknown[],schedule:unknown,offset?:number){
  const invalid=()=>Error("Use matching complete data room records and one explicit equipment schedule.");
  if(packets.length<1||packets.length>8)throw invalid();
  const data=packets.map(raw=>{
    const parsed=roomSurvey.safeParse(raw);
    if(!parsed.success||parsed.data.focus==="call")throw invalid();
    return parsed.data;
  });
  const first=data[0];
  if(data.some(q=>q.source!==first.source||q.level!==first.level||q.phase!==first.phase||
      q.floorFt!==first.floorFt||q.focus!==first.focus||q.restricted!==first.restricted))throw invalid();
  const parsed=catalog.input.pick({scope:true,revision:true,rows:true}).safeParse(schedule);
  if(!parsed.success)throw invalid();
  const seen=new Map<number,string>();
  const equipment=data.flatMap(q=>q.instances.map(e=>{
    const value=JSON.stringify(e);
    if(seen.has(e.id)&&seen.get(e.id)!==value)throw Error("Conflicting instance identity or geometry in adjacent surveys.");
    seen.set(e.id,value);
    return {...asset(e,q.source+":"+e.id),description:e.description};
  }));
  if(!equipment.length)throw Error("No endpoints returned. Check schedule, equipment and source coverage.");
  const input={method:"data_catalog",items:[{...parsed.data,equipment,...(offset!==undefined?{offset}:{})}]};
  const context={
    source:first.source,level:first.level,phase:first.phase,focus:first.focus,restricted:first.restricted,
    rooms:new Set(data.flatMap(q=>q.rooms.map(r=>r.id))).size,
    screened:data.reduce((n,q)=>n+q.screened,0),outside:data.reduce((n,q)=>n+q.outside,0),
    excluded:data.reduce((n,q)=>n+q.excluded,0),
    limits:"Screen counts include repeated encounters. Review missing sources, selected types, notes, location and actual duty. A row does not locate a box."
  };
  return {input,context};
}

export function spaceInventory(method:string, value:unknown) {
  const result=roomSurvey.safeParse(value);
  if (!result.success) throw Error("Incomplete space survey. Check room edges, joins, phase and unique source IDs.");
  return inventoryFromSurvey(method,result.data);
}

function inventoryFromSurvey(method:string,s:z.infer<typeof roomSurvey>) {
  const id=(key:number)=>s.source+":"+key;
  const context={
    source:s.source, level:s.level, phase:s.phase, floorFt:s.floorFt, focus:s.focus, restricted:s.restricted,
    excluded:s.excluded, screened:s.screened, outside:s.outside,
    withoutEdgeOwners:s.rooms.filter(r=>r.footprintSource==="closed_shell").map(r=>id(r.id)),
    centerOnly:s.instances.filter(e=>!e.position).map(e=>id(e.id)),
    limits:"Selected room bounds only. Focus uses family names, categories and room probes. Check omissions, center proxies, duplicates, host and other links. Closed shell footprints lack edge owners. No service or mounting is verified."
  };
  if (method==="call_inventory" && s.focus!=="data") {
    const items=s.instances.map(e=>{
      const [x,y,z]=e.position ?? e.center!;
      return {
        id:id(e.id), label:e.label, description:e.description, category:e.category,
        xyFt:[x,y], zFt:z, facing:e.facing,
        ...(e.joins ? {joins:e.joins.map(id)} : /^doors$/i.test(e.category) ? {doorNormal:e.facing} : {})
      };
    });
    const rooms=s.rooms.map(r=>({id:id(r.id),name:r.name,ringsFt:r.ringsFt}));
    const adjacent=s.adjacent.map(r=>({id:id(r.id),name:r.name}));
    const base=callInventory.input.parse({rooms,adjacent,items,toleranceFt:0.25,probeFt:1.5});
    const measured=new Map<string,[number,number]>();
    if(!s.restricted&&!s.excluded)for(const e of s.instances){
      if(e.parent<0&&!e.joins&&e.position&&e.center)measured.set(id(e.id),[e.center[0],e.center[1]]);
    }
    const {batch,sideEvidence}=measured.size?corroborateSides(base,measured):{batch:base,sideEvidence:[]};
    const detail=sideEvidence.length?{sideEvidence,
      sideLimit:"The family center and a supporting fixture corroborate the room only. Keep insertion points. Check actual mounting and access separately."}:{};
    return {context:{...context,...detail},input:{method,items:[batch]}};
  }
  if (method==="data_inventory" && s.focus!=="call") {
    if (!s.instances.length) throw Error("No endpoints returned. Check equipment and other sources before concluding the room needs no service.");
    const items=s.instances.map(e=>asset(e,id(e.id)));
    return {context,input:{method,items}};
  }
  throw Error("Use call_inventory or data_inventory matching the space survey focus.");
}

// Let an agent start a service list directly from one retained architectural
// survey. No joined packets, room overrides, or claims about existing devices.
// Use explicit call_plan items to reconcile verified inventory and revisions.
export function callPlanFromRooms(value:unknown, shared:Record<string,unknown>) {
  const {input,context}=prepareCallRooms(value,shared);
  return {input,context};
}

export function prepareCallRooms(value:unknown, shared:Record<string,unknown>) {
  if (!Object.hasOwn(shared,"setting") || Object.keys(shared).some(k=>!["setting","rows","legend","marks"].includes(k)))
    throw Error("Supply shared.setting and optionally shared.rows, shared.legend and shared.marks. Use explicit items for overrides.");
  const survey=roomSurvey.safeParse(value);
  if (!survey.success || survey.data.restricted || survey.data.focus==="data")
    throw Error("Use a complete call or unrestricted all room_context survey.");
  const {context,input}=inventoryFromSurvey("call_inventory",survey.data);
  const batch=callInventory.input.parse(input.items[0]);
  const {rooms,...checks}=callInventory.calculate(batch);
  const items=rooms.map(({room,anchors,use,connectedPatientRoom},i)=>{
    const {name}=batch.rooms[i];
    const linked=connectedPatientRoom ? {connectedPatientRoom} : {};
    // Only the waiting-room access cue can refine the name/door inference.
    // Its explicit confirm_public_access finding stays in the same response.
    return {room,name,anchors,...linked,...(use!==infer({name,...linked})?{use}:{})};
  });
  return {
    survey:survey.data,input:{method:"call_plan",items,shared},
    context:{...context,...checks,rooms:rooms.map((r,i)=>({...r,
      name:survey.data.rooms[i].name,number:survey.data.rooms[i].number})),
      decision:"Inferred positions only. Check room use, exclusions, access and existing services before placement. Functions and accessories may share boxes. Confirm legend, receiving group, visibility and applicable criteria."}
  };
}
