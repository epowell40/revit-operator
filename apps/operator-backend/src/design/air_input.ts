import { connector, ports } from "./connector_input.js";
import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

const id=z.int().positive();
const bit=z.union([z.literal(0),z.literal(1)]);
const label=z.string().max(240);
const kind=z.enum(["duct","flex","equipment","accessory","fitting","terminal","other"]);
const node=z.tuple([id,kind,z.int(),label,label,label,label,label,z.number().nonnegative().nullable(),
  bit,z.array(connector).max(64),label]);
const packet=z.strictObject({
  schema:z.literal("operator.air-branch.v1"),
  source:z.int().nonnegative(),level:id,phase:id,bandFt:z.tuple([z.number(),z.number()]).nullable(),terminalIds:z.array(id).min(1).max(6),
  count:z.int().min(1).max(300),page:z.int().min(1).max(8),pages:z.int().min(1).max(8),
  stamp:z.int().min(0).max(2147483646),cut:z.boolean(),nodes:z.array(node).min(1).max(300)
});

export const confirmed=z.array(z.strictObject({
  source:z.int().nonnegative(),typeId:id,role:z.enum(["manual","other"]),ref:z.string().trim().min(1).max(160)
})).min(1).max(16);

const invalid=()=>new Error("Use all pages of the same current air_branch read in order. Supply only applicable notes, evidence, connection rules and criteria in shared.");

// The rolling stamp detects a changed graph between sequential reads. Native
// read ownership and active-document binding are checked by the caller.
export function airFromReads(packets:unknown[],settings:Record<string,unknown>){
  if(!packets.length||packets.length>8||
      Object.keys(settings).some(k=>!["notes","evidence","criteria","readFaceRemarks","confirmedTypes","singleUnitPolicy","connectionRules"].includes(k)))throw invalid();
  const rows:z.output<typeof node>[]=[];
  const ids=new Set<number>();
  let base:Omit<z.output<typeof packet>,"nodes"|"page">|undefined;
  for(const [i,raw] of packets.entries()){
    const parsed=packet.safeParse(raw);
    if(!parsed.success)throw invalid();
    const {page,nodes,...scope}=parsed.data;
    if(page!==i+1||scope.pages!==packets.length||base&&!isDeepStrictEqual(scope,base))throw invalid();
    base=scope;
    for(const r of nodes){
      if(ids.has(r[0]))throw invalid();
      ids.add(r[0]);
      rows.push(r);
    }
  }
  if(!base||rows.length!==base.count||new Set(base.terminalIds).size!==base.terminalIds.length||
      base.terminalIds.some((id,i)=>rows[i]?.[0]!==id||rows[i][1]!=="terminal"))throw invalid();
  const {readFaceRemarks,confirmedTypes,...shared}=settings;
  if(confirmedTypes!==undefined){
    const q=confirmed.safeParse(confirmedTypes);
    if(!q.success||shared.evidence!==undefined&&!Array.isArray(shared.evidence))throw invalid();
    const catalog=new Map(q.data.map(v=>[v.typeId,v]));
    if(catalog.size!==q.data.length||q.data.some(v=>v.source!==base!.source))throw invalid();
    const seen=new Map<number,string>();
    const evidence=rows.flatMap(row=>{
      const [id,kind,typeId,family,type]=row;
      const item=catalog.get(typeId);
      if(!item)return [];
      const identity=JSON.stringify([kind,family,type]);
      if((kind!=="fitting"&&kind!=="accessory") || !family || !type || row[9] ||
         (seen.has(typeId)&&seen.get(typeId)!==identity))throw invalid();
      seen.set(typeId,identity);
      return [{id,role:item.role,ref:item.ref}];
    });
    if(seen.size!==catalog.size)throw new Error("Only confirm types present in this air_branch. Remove absent type IDs "+[...catalog.keys()].filter(k=>!seen.has(k)).join(", ")+". Keep the same page IDs.");
    shared.evidence=[...(Array.isArray(shared.evidence)?shared.evidence:[]),...evidence];
  }
  if(readFaceRemarks!==undefined&&typeof readFaceRemarks!=="boolean")throw invalid();
  // Exact schedule-level remarks only, with explicit opt in. Family names,
  // mixed notes and partial strings cannot imply a face provision.
  if(readFaceRemarks){
    if(shared.notes!==undefined&&!Array.isArray(shared.notes))throw invalid();
    const notes=base.terminalIds.flatMap((id,i)=>
      !rows[i][9] && rows[i][2]>0 && /^OBD$/i.test(rows[i][11])?
        [{terminalIds:[id],ref:"Source "+base!.source+" type "+rows[i][2]+" remark",text:"OBD"}]:[]);
    shared.notes=[...(Array.isArray(shared.notes)?shared.notes:[]),...notes];
  }
  const context={bandFt:base.bandFt,source:base.source,level:base.level,phase:base.phase,inspected:rows.length,
    cut:base.cut,devices:base.terminalIds.map((id,i)=>({id,typeId:rows[i][2],family:rows[i][3],type:rows[i][4],typeRemarks:rows[i][11]}))};
  const nodes=rows.map(([id,kind,,family,type,mark,description,partType,lengthFt,incomplete,connections,typeRemarks])=>({
    id,kind,family:family||undefined,type:type||undefined,mark:mark||undefined,description:description||undefined,
    typeRemarks:kind==="terminal" ? typeRemarks||undefined : undefined,partType:partType||undefined,lengthFt,incomplete:!!incomplete,
    ports:ports(connections)
  }));
  return {context,input:{method:"air_balance",items:[{nodes,terminalIds:base.terminalIds,incomplete:base.cut}],shared}};
}
