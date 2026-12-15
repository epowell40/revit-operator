import { z } from "zod";
import { accessInput } from "../access/index.js";

const {device,scope,options,minimumIn}=accessInput.shape;
const {pointFt,floorFt,widthIn,depthIn,layers}=options.element.shape;
const details=options.element.omit({pointFt:true,floorFt:true,widthIn:true,depthIn:true,layers:true});
const settings=z.strictObject({device,scope,minimumIn,options:z.array(details).min(1).max(8).optional()});
const packet=z.strictObject({schema:z.literal("operator.access-path.v1"),pointFt,floorFt,widthIn,depthIn,
  detailLevel:z.string().max(32).optional(),candidates:z.int().nonnegative(),excluded:z.union([z.literal(-1),z.int().positive()]),layer:layers.element});
function invalid():never{
  throw Error("Read each access_path for one option in complete source order. Use shared device, scope, optional minimumIn and one evidence record per option. Exclude only that device in its own model.");
}

export function accessFromReads(packets:unknown[],shared:Record<string,unknown>){
  const cfg=settings.safeParse(shared);
  if(!cfg.success||!packets.length||packets.length>8)return invalid();
  const {device,scope,options,minimumIn}=cfg.data;
  const n=scope.sources.length;
  if(packets.length%n!==0 || options && options.length!==packets.length/n||
      new Set(scope.sources).size!==n||!scope.sources.includes(0)||!scope.sources.includes(device.source))return invalid();
  const values=packets.map((raw,i)=>{
    const parsed=packet.safeParse(raw);
    if(!parsed.success)return invalid();
    const p=parsed.data;
    if(p.layer.source!==scope.sources[i%n]||
       p.excluded!==-1&&(p.excluded!==device.id||device.source!==p.layer.source)||
       p.candidates<p.layer.hits.length||p.candidates>256&&!p.layer.cut||
       p.layer.hits.length!==new Set(p.layer.hits.map(a=>a.id)).size||
       p.layer.hits.some(a=>a.id===p.excluded||a.spanFt[0]<p.floorFt||a.spanFt[1]>p.pointFt[2]))return invalid();
    return p;
  });
  const groups=[];
  for(let i=0;i<values.length;i+=n){
    const {pointFt,floorFt,widthIn,depthIn}=values[i];
    const layers=values.slice(i,i+n).map((p,j)=>{
      if(p.pointFt.some((a,k)=>a!==pointFt[k])||p.floorFt!==floorFt||p.widthIn!==widthIn||p.depthIn!==depthIn||
        p.layer.level!==values[j].layer.level||p.layer.phase!==values[j].layer.phase)return invalid();
      return p.layer;
    });
    groups.push({...options?.[groups.length],pointFt,floorFt,widthIn,depthIn,layers});
  }
  return {context:{sources:scope.sources,candidates:values.map(v=>v.candidates),
    detailLevels:values.map(v=>v.detailLevel??"unknown"),
    limits:"Visible solids can omit detail-dependent geometry. Verify critical clearances in section."},
    input:{method:"service_access",items:[{device,scope,options:groups,minimumIn}]}};
}
