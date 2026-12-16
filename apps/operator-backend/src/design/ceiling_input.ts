import {z} from "zod";
import {coordinate} from "../clinical_call/common.js";
import {edgeRadius,faceShape,overhead} from "../clinical_call/ceiling.js";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
export const ceilingPacket=z.strictObject({
  schema:z.literal("operator.ceiling-survey.v1"),
  source:z.int().nonnegative(),level:id,phase:id,floorFt:coordinate,
  maxHeightFt:z.number().min(6).max(20),roomIds:z.array(id).min(1).max(4),
  excluded:z.int().nonnegative(),
  ceilings:z.array(z.strictObject({id,level:z.int(),partial:z.boolean(),
    boundsFt:z.tuple([coordinate,coordinate,coordinate,coordinate]).nullable(),
    faces:z.array(faceShape).max(64)})).max(128)
});

export function splitOverhead(values:unknown[],criteria:unknown){
  const survey=values.filter(v=>!!v&&typeof v==="object"&&"schema" in v&&v.schema==="operator.ceiling-survey.v1");
  if(!survey.length&&criteria===undefined)return {rooms:values};
  const settings=z.strictObject({radiusIn:edgeRadius}).safeParse(criteria);
  const result=ceilingPacket.safeParse(survey[0]);
  if(survey.length!==1||!settings.success||!result.success||values.length<2||values.length>8)
    throw Error("Add one current ceiling_context for the corridors and shared:{radiusIn} for the full mounting footprint.");
  const c=result.data;
  const rooms=values.filter(v=>v!==survey[0]);
  function match(scope:{source:number,level:number,phase:number,floorFt:number},corridors:number[],used:(n:number)=>boolean){
    if(c.source!==scope.source||c.level!==scope.level||c.phase!==scope.phase||c.floorFt!==scope.floorFt||
      c.roomIds.length!==corridors.length||corridors.some(k=>!c.roomIds.includes(k))||
      c.ceilings.some(v=>used(v.id)||v.faces.some(f=>f.zFt>c.floorFt+c.maxHeightFt+.00001)))
      throw Error("Match the measured source, level, phase and corridor room IDs to the entry study.");
    const key=(n:number)=>c.source+":"+n;
    return overhead.parse({...settings.data,floorFt:c.floorFt,corridors:c.roomIds.map(key),
      surfaces:c.ceilings.map(v=>({ceiling:key(v.id),faces:v.faces,
        ...(v.partial||v.level!==c.level?{blocked:v.boundsFt}:{})}))});
  }
  return {rooms,match,info:{excluded:c.excluded,maxHeightFt:c.maxHeightFt,partial:c.ceilings.filter(v=>v.partial||v.level!==c.level).length}};
}
