import { z } from "zod";

// Parse a retained read, never a filename or executable argument. The caller
// resolves the operation in the current assignment at the current revision.
const key=z.int().min(1).max(Number.MAX_SAFE_INTEGER);
const count=z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const text=(n:number)=>z.string().trim().max(n);
const xyz=z.number().min(-1e7).max(1e7);
const xy=z.tuple([xyz,xyz]);
const tuple=z.tuple([xyz,xyz,xyz]);
const room=z.strictObject({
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
const spec=z.strictObject({
  schema:z.literal("operator.space-survey.v1"),
  source:count, level:key, phase:key, floorFt:xyz,
  focus:z.enum(["call","data","all"]), screened:count, outside:count,
  adjacent:z.array(z.strictObject({id:key,name:text(80).min(1)})).max(128),
  rooms:z.array(room).min(1).max(12), instances:z.array(instance).max(64),
  excluded:count, restricted:z.boolean()
}).refine(v=>{
  const roomIds=new Set([...v.rooms, ...v.adjacent].map(r=>r.id));
  const ids=[...v.rooms,...v.adjacent,...v.instances].map(r=>r.id);
  return ids.length===new Set(ids).size &&
    v.instances.every(x=>!x.joins||x.joins.every(k=>roomIds.has(k))) &&
    (v.focus==="all" ? v.screened===0 && v.outside===0 : !v.restricted);
});

export function spaceInventory(method:string, value:unknown) {
  const result=spec.safeParse(value);
  if (!result.success) throw Error("Incomplete space survey. Check room edges, joins, phase and unique source IDs.");
  const s=result.data;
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
    return {context, input:{method,items:[{rooms,adjacent,items,toleranceFt:0.25,probeFt:1.5}]}};
  }
  if (method==="data_inventory" && s.focus!=="call") {
    if (!s.instances.length) throw Error("No endpoints returned. Check equipment and other sources before concluding the room needs no service.");
    const items=s.instances.map(e=>{
      const ref=id(e.id);
      const plate=/^data devices$/i.test(e.category) ||
        /\b(plate|wall jack|data outlet|communications? outlet|receptacle|junction box|rough in)\b/i.test(e.label.replace(/[-_]/g," "));
      const source=plate?"plate":"equipment";
      return {endpoint:ref,observations:[{
        ref, source, label:e.label, ...(e.description && {notes:e.description}),
        ...(e.parent>0 ? {state:"component"} : {})
      }]};
    });
    return {context,input:{method,items}};
  }
  throw Error("Use call_inventory or data_inventory matching the space survey focus.");
}
