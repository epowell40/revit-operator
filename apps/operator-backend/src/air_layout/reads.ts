import {z} from "zod";
import { flexLimitFt } from "../design/air_preferences.js";
import {ceilingPacket} from "../design/ceiling_input.js";
import {catalog,duties,grid,policy,service,airInput,type Request} from "./schema.js";
import {readTypes} from "./catalog.js";
import {inRoom,neighbors,readContext,type Space} from "./measure.js";
import {chooseAirNeighbor} from "./group.js";
import {boxNear} from "../thermal/geometry.js";
import {footprint} from "./geometry.js";

const key=z.int().min(1).max(Number.MAX_SAFE_INTEGER);
const ref=z.string().trim().min(1).max(180);
const criteria=z.strictObject({
  host:z.strictObject({level:key,phase:key}).optional(),
  catalog:catalog.optional(),policy:policy.optional(),
  roomSettings:z.array(z.strictObject({
    id:key,loads:duties.optional(),service:service.optional(),policy:policy.optional(),
    openRef:ref.optional(),supports:airInput.shape.supports
  })).max(4).optional(),
  finishes:z.array(z.strictObject({
    id:key,kind:z.enum(["act","hard","unknown"]),ref,grid:grid.optional()
  }).refine(x=>!x.grid||x.kind==="act")).max(64).optional()
});
type Settings=z.output<typeof criteria>;
type Ceiling=z.output<typeof ceilingPacket>;

function matchingCeilings(space:Space,c:Ceiling,options:Settings,legacy:boolean){
  const scope=space.rooms.map(r=>r.id);
  const ids=new Set(c.ceilings.map(f=>f.id));
  if(c.source!==space.source||c.level!==space.level||c.phase!==space.phase||c.floorFt!==space.floorFt||
      !legacy&&Math.abs(c.maxHeightFt-space.maxHeightFt)>.00001||
      scope.length!==c.roomIds.length||!scope.every(n=>c.roomIds.includes(n))||
      c.ceilings.length!==ids.size||scope.some(k=>ids.has(k))||
      space.bodies.some(b=>b.source===c.source&&ids.has(b.id))||
      c.ceilings.some(f=>f.faces.some(x=>x.zFt<=c.floorFt||x.zFt>c.floorFt+c.maxHeightFt+.00001))||
      options.finishes?.some(f=>!ids.has(f.id)))
    throw Error("Check room IDs, ceiling IDs and levels, source, phase, floor and height band for both reads.");
}
function overhead(s:Space,i:number,c:Ceiling|undefined,settings:Settings){
  const room=s.rooms[i],box=footprint(room.ringsFt).bounds;
  const planes:NonNullable<Request["ceilings"]>=[];
  const pending:NonNullable<Request["obstacles"]>=[];
  const blocked:number[]=[];
  for(const item of c?.ceilings??[]){
    const id=s.source+":"+item.id;
    if(item.partial||!item.faces.length||item.level!==s.level){
      const r=item.boundsFt;
      if(!r)throw Error("A partial ceiling has no usable limits. Obtain a section or omit the ceiling read for a plan sketch only.");
      if(r[0]>r[2]||r[1]>r[3])throw Error("Inverted ceiling limits.");
      if(!boxNear(box,r,0))continue;
      pending.push({id,kind:"unresolved_ceiling",boxFt:[[r[0],r[1],s.floorFt],[r[2],r[3],s.floorFt+c!.maxHeightFt+1]]});
      blocked.push(item.id);
      continue;
    }
    const finish=settings.finishes?.find(x=>x.id===item.id);
    for(const [index,face]of item.faces.entries()){
      const region=footprint(face.ringsFt);
      if(boxNear(box,region.bounds,0))planes.push({...face,id:id+"#"+index,kind:finish?.kind??"unknown",grid:finish?.grid});
    }
  }
  const pref=settings.roomSettings?.find(x=>x.id===room.id);
  if(pref?.openRef&&(planes.length||pending.length))throw Error("Resolve observed faces and partial ceilings before confirming an open room.");
  if(pref?.supports&&!pref.openRef)throw Error("Confirm an open room with openRef before supplying sidewall or duct mounts.");
  const ceilingStatus:Request["ceilingStatus"]=pref?.openRef?"open":planes.length?"observed":"unknown";
  return {pref,planes,ceilingStatus,pending,blocked};
}
function matches(input:unknown,schema:string){
  return !!input&&typeof input==="object"&&"schema" in input&&input.schema===schema;
}
function forRoom(shared:Request["policy"],room:Request["policy"]){
  const out={...shared,...room};
  if(!shared?.finalConnections||!room?.finalConnections)return out;
  const rules={...shared.finalConnections};
  for(const duty of ["supply","return","exhaust"] as const){
    const general=shared.finalConnections[duty],local=room.finalConnections[duty];
    if(!local)continue;
    if(general&&local.flex==="permitted"&&(general.flex==="rigid_required"||
       (local.maxFlexFt??flexLimitFt)>(general.maxFlexFt??flexLimitFt)))
      throw Error("Reconcile the "+duty+" connection detail. A room setting cannot relax the common limit.");
    rules[duty]=local;
  }
  return {...out,finalConnections:rules};
}
export function layoutFromReads(series:unknown[],shared:unknown){
  if(!series.length||series.length>8)throw Error("Use 1–8 current reads.");
  const s=readContext(series[0]);
  const legacy=matches(series[0],"operator.space-survey.v1");
  const settings=criteria.safeParse(shared);
  if(!settings.success)throw Error("Check shared air settings. "+settings.error.issues.slice(0,2).map(x=>x.path.join(".")+" "+x.message).join(". ").slice(0,260));
  const o=settings.data;
  if([o.roomSettings,o.finishes].some(rows=>rows&&new Set(rows.map(r=>r.id)).size!==rows.length)||
      o.roomSettings?.some(t=>!s.rooms.some(r=>r.id===t.id)))
    throw Error("Use distinct room and ceiling IDs in this survey only.");
  let c:Ceiling|undefined;
  if(matches(series[1],"operator.ceiling-survey.v1")){
    const parsed=ceilingPacket.safeParse(series[1]);
    if(!parsed.success)throw Error("Invalid ceiling_context for air design.");
    c=parsed.data;
    matchingCeilings(s,c,o,legacy);
  }else if(o.finishes?.length)throw Error("Supply a matching ceiling_context for stated finishes.");
  if(o.host&&s.layers.some(layer=>layer.source===0&&layer.phase!==o.host!.phase))
    throw Error("Use the same host phase for the overlay and loaded type survey.");
  const {choices,info}=readTypes(series.slice(c?2:1),o.catalog,s,o.host);
  const frame=[s.source,s.level,s.phase,s.floorFt].join("/");
  if(s.rooms.some(r=>r.ringsFt.flat().length>1024))throw Error("Simplify complex room extents.");
  const shapes=new Map(s.rooms.map(r=>[r.id,footprint(r.ringsFt)]));
  const blocked=new Set<number>();
  const items=s.rooms.map((r,i)=>{
    const {pref,planes,ceilingStatus,pending,blocked:partial}=overhead(s,i,c,o);
    for(const k of partial)blocked.add(k);
    const {anchors,obstacles,doors,existingAirIds}=inRoom(s,r,shapes);
    const base={frame,id:s.source+":"+r.id,name:r.name,department:r.department||undefined,floorFt:s.floorFt,
      areaFt2:r.areaSqFt,ringsFt:r.ringsFt,loads:pref?.loads,service:pref?.service};
    return {...base,anchors,doors,...(existingAirIds?{existingAirIds}:{}),obstacles:[...obstacles,...pending],obstaclesComplete:false,
      ceilingStatus,ceilings:planes,supports:pref?.supports,
      connection:chooseAirNeighbor(base,neighbors(s,i,frame)),policy:forRoom(o.policy,pref?.policy)};
  });
  const context={source:s.source,level:s.level,phase:s.phase,floorFt:s.floorFt,layers:s.layers,
    ceilingExcluded:c?.excluded??null,blockedCeilings:[...blocked],inventory:info,
    existingDevices:s.bodies.filter(b=>b.kind==="existing_air").map(b=>b.source+":"+b.id),
    confirmedOpen:o.roomSettings?.filter(r=>r.openRef).map(r=>({id:r.id,ref:r.openRef})),
    finishes:o.finishes?.map(f=>({id:f.id,ref:f.ref,grid:f.grid?.ref})),
    limits:(legacy?"Basic room sweep only. Confirm doors and other links. ":"")+
      "Nearby bodies are conservative screens. Confirm coverage, openings, existing service, grid, host and acoustics."};
  return {context,input:{method:"air_layout",items,...(choices?{shared:{catalog:choices}}:{})}};
}
