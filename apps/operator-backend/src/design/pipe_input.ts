import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { connector, ports } from "./connector_input.js";

const id=z.int().positive();
const bit=z.union([z.literal(0),z.literal(1)]);
const kind=z.enum(["pipe","flex","fitting","accessory","fixture","equipment","other"]);
const label=z.string().max(240);
export const waterNode=z.tuple([id,kind,z.int(),label,label,label,label,label,z.number().nonnegative().nullable(),
  bit,z.array(connector).max(64),z.int(),label]);
const packet=z.strictObject({
  schema:z.literal("operator.pipe-branch.v1"),
  source:z.int().nonnegative(),level:id,phase:id,bandFt:z.tuple([z.number(),z.number()]).nullable(),
  root:id,port:z.int().nonnegative(),service:z.enum(["hot","cold","heating_supply","heating_return","recirc"]),
  count:z.int().min(1).max(300),page:z.int().min(1).max(8),pages:z.int().min(1).max(8),
  stamp:z.int().min(0).max(2147483646),cut:z.boolean(),nodes:z.array(waterNode).min(1).max(300)
});

const invalid=()=>new Error("Use every pipe_branch page in order, one verified feed per service in one source and phase. Supply only criteria, evidence, rooms, access, targets, focus or offset in shared.");

export function prepareWaterNode(r:z.output<typeof waterNode>){
  const [id,kind,,family,type,mark,description,partType,lengthFt,incomplete,ends,level,system]=r;
  return {id,kind,ports:ports(ends),lengthFt,incomplete:!!incomplete,level:level>0?level:undefined,
    family:family||undefined,type:type||undefined,mark:mark||undefined,description:description||undefined,
    partType:partType||undefined,system:system||undefined};
}

// Treat a set of feeds as a single study only in one physical model.
// Supply and return intentionally repeat some of the same equipment IDs.
export function pipeFromReads(packets:unknown[],settings:Record<string,unknown>){
  if(!packets.length||packets.length>8||
      Object.keys(settings).some(k=>!["criteria","evidence","rooms","access","targets","focus","offset"].includes(k)))throw invalid();
  const all=packets.map(q=>{
    const p=packet.safeParse(q);
    if(!p.success)throw invalid();
    return p.data;
  });
  const {source,level,phase,bandFt}=all[0];
  const used=new Set<string>();
  const systems=[],feeds=[];
  for(let index=0;index<all.length;){
    const {nodes:_,page:__,...scope}=all[index];
    if(scope.source!==source||scope.phase!==phase||scope.level!==level||
       !isDeepStrictEqual(scope.bandFt,bandFt)||used.has(scope.service)||index+scope.pages>all.length)throw invalid();
    used.add(scope.service);
    const rows=[];
    for(let i=0;i<scope.pages;i++){
      const {nodes,page,...other}=all[index++];
      if(!isDeepStrictEqual(other,scope)||page!==i+1)throw invalid();
      rows.push(...nodes);
    }
    if(rows.length!==scope.count||new Set(rows.map(r=>r[0])).size!==rows.length||
       rows[0][0]!==scope.root||rows[0][10].length!==1||rows[0][10][0][0]!==scope.port)throw invalid();
    const feed={id:scope.root,port:scope.port};
    feeds.push({...feed,service:scope.service,cut:scope.cut,count:scope.count});
    systems.push({feed,service:scope.service,nodes:rows.map(prepareWaterNode),incomplete:scope.cut});
  }
  return {context:{source,level,phase,bandFt,feeds},input:{method:"pipe_isolation",items:[{systems}],shared:settings}};
}
