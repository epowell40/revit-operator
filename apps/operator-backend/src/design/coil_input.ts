import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { pipeEndpointsInput, type PipeEndpointsInput } from "../isolation/endpoints.js";
import { pipeFromReads, prepareWaterNode, waterNode } from "./pipe_input.js";

const id=z.int().positive();
const coord=z.number().min(-1e7).max(1e7);
const label=z.string().max(240);
const end=z.tuple([z.literal("end"),id,z.int().nonnegative(),z.int(),label,z.tuple([coord,coord,coord]),label]);
const packet=z.strictObject({
  schema:z.enum(["operator.pipe-coils.v1","operator.pipe-fixtures.v1"]),
  source:z.int().nonnegative(),level:id,phase:id,bandFt:z.tuple([coord,coord]),
  count:z.int().min(0).max(1600),page:z.int().min(1).max(6),pages:z.int().min(1).max(6),
  stamp:z.int().min(0).max(2147483646),errors:z.int().nonnegative(),rows:z.array(z.union([waterNode,end])).max(1600)
});
const options=pipeEndpointsInput.pick({tolerance:true,pairedDrops:true,rooms:true,offset:true,criteria:true,breakWithinIn:true}).extend({
  inventoryVerified:z.boolean(),ref:pipeEndpointsInput.shape.scope.shape.ref
});
const invalid=()=>Error("Use one ordered pipe_branch series per selected service then all pipe_coils or pipe_fixtures pages. Check band, source, phase, level, and shared inventoryVerified, ref and tolerance. Do not substitute ports.");
const name=(s:string)=>s==="SupplyHydronic"?"heating_supply":s==="ReturnHydronic"?"heating_return":
  s==="DomesticColdWater"?"cold":s==="DomesticHotWater"?"hot":"unknown";

export function endpointsFromReads(packets:unknown[],settings:Record<string,unknown>){
  const opts=options.safeParse(settings);
  if(!opts.success||packets.length<2||packets.length>8)throw invalid();
  const {inventoryVerified,ref,...shared}=opts.data;
  const idx=packets.findIndex(q=>q && typeof q==="object" && "schema" in q && q.schema!=="operator.pipe-branch.v1");
  if(idx<1)throw invalid();
  const {context,input}=pipeFromReads(packets.slice(0,idx),{});
  const systems=input.items[0].systems;
  const all=packets.slice(idx).map(q=>{
    const record=packet.safeParse(q);
    if(!record.success)throw invalid();
    return record.data;
  });
  const {rows:_,page:__,...header}=all[0];
  const {source,phase,level,bandFt,errors,count,stamp,schema}=header;
  const heating=schema==="operator.pipe-coils.v1";
  const services=systems.map(q=>q.service);
  if(header.pages!==all.length||source!==context.source||phase!==context.phase||level!==context.level||
    !isDeepStrictEqual(bandFt,context.bandFt)||bandFt[0]>=bandFt[1]||
    (heating? !services.includes("heating_supply")||!services.includes("heating_return")||services.length!==2:
      services.some(s=>s!=="cold"&&s!=="hot")||shared.pairedDrops))throw invalid();
  const rows=all.flatMap(({rows,page,...other},i)=>{
    if(!isDeepStrictEqual(other,header)||page!==i+1||!rows.length&&count)throw invalid();
    return rows;
  });
  if(rows.length!==count)throw invalid();

  const endpoints:PipeEndpointsInput["endpoints"]=[];
  const outside:NonNullable<PipeEndpointsInput["outside"]>=[];
  const measured=new Map<string,z.output<typeof end>>();
  const seen=new Set<number>();
  const coords:number[][]=[];
  let complete=inventoryVerified && !errors && !systems.some(s=>s.incomplete);
  for(const row of rows){
    if(row[0]==="end"){
      const [,id,port,,s,p]=row;
      const key=id+"/"+port;
      if(measured.has(key)||p[2]<bandFt[0]||p[2]>=bandFt[1])throw invalid();
      if(name(s)!=="unknown"&&heating!==name(s).startsWith("heating_"))throw invalid();
      measured.set(key,row);
    }else{
      const n=prepareWaterNode(row);
      if(seen.has(n.id)||n.kind!=="equipment"&&n.kind!=="fixture")throw invalid();
      seen.add(n.id);
      endpoints.push(n);
      for(const p of n.ports){
        const s=name(p.system??"");
        if(s==="unknown"||!services.includes(s)||p.z===undefined||p.x===undefined||p.y===undefined)continue;
        if(p.z>=bandFt[0]&&p.z<bandFt[1])coords.push([p.x,p.y,p.z]);
      }
    }
  }

  // Reconcile observed stubs against the independent full-band inventory.
  // A missing, moved or newly connected peer invalidates a complete screen.
  const selected=new Set<string>();
  const tips:number[][]=[];
  for(const c of systems)for(const n of c.nodes){
    if(n.kind==="equipment"||n.kind==="fixture")continue;
    for(const p of n.ports){
      const key=n.id+"/"+p.id;
      const row=measured.get(key);
      if(row){
        if(p.refs.length||row[6]!==n.kind||row[3]!==n.level||row[4]!==p.system||
          !isDeepStrictEqual(row[5],[p.x,p.y,p.z]))throw invalid();
        selected.add(key);
        tips.push(row[5]);
      }else if(!p.refs.length)complete=false;
    }
  }
  // Keep every geometrically possible alternative for every measured port
  // including unrelated owners, and every potential short-gap break. This
  // bounds the expanded input without silently truncating a competition set.
  const {planFt,verticalFt}=shared.tolerance;
  const within=(a:number[],b:number[])=>Math.abs(a[2]-b[2])<=verticalFt && Math.hypot(a[0]-b[0],a[1]-b[1])<=planFt;
  const limit=shared.pairedDrops?.breakWithinIn??shared.breakWithinIn;
  const loose=new Set<number>();
  for(const [key,[,id,port,k,label,pointFt,kind]] of measured){
    const service=name(label);
    if(selected.has(key)||service!=="unknown"&&!services.includes(service))continue;
    const closeBreak=limit&&tips.some(p=>
      12*Math.hypot(p[0]-pointFt[0],p[1]-pointFt[1],p[2]-pointFt[2])<=limit);
    if(!closeBreak&&!coords.some(p=>within(p,pointFt)))continue;
    // Diagrammatic heating only. Both ports on a fully unconnected
    // accessory can corroborate neither a pipe run nor isolation.
    if(kind==="loose_accessory"&&shared.pairedDrops&&!closeBreak){
      loose.add(id);
      continue;
    }
    if(k<=0){complete=false;continue;}
    outside.push({id,port,level:k,pointFt,service});
  }
  const scope={source,level,phase,bandFt,complete,ref};
  return {context:{...context,inventory:{schema,stamp,count,errors,open:measured.size,selected:selected.size,possibleOthers:outside.length,
      looseAccessories:loose.size,inspectSeparateIds:[...loose].slice(0,12)}},
    input:{method:"pipe_endpoints",shared,items:[{systems,scope,endpoints,outside}]}};
}
