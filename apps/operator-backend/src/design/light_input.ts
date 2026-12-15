import { isDeepStrictEqual } from "node:util";
import { z } from "zod";

const id=z.int().positive(),label=z.string().max(90);
const packet=z.strictObject({
  schema:z.literal("operator.light-web.v1"),
  source:z.int().nonnegative(),level:id,phase:id,bandFt:z.tuple([z.number(),z.number()]).nullable(),
  fixture:id,typeId:id,field:z.enum(["cache","project"]),edition:z.enum(["IESNA:LM-63-2002","IESNA:LM-63-1995","IESNA91","UNKNOWN"]),
  catalog:label,manufacturer:label,test:label,page:z.int().min(1).max(6),pages:z.int().min(1).max(6),
  stamp:z.int().min(0).max(2147483646),count:z.int().min(25).max(130980),
  numbers:z.string().min(1).max(23500).regex(/^[0-9 eE.+-]+$/)
});
const invalid=()=>new Error("Use all pages of each current light_web field in order and only shared fixtures and pointsFt. Match each fixture source to source/typeId/field.");

export function webFromReads(raw:unknown[],shared:Record<string,unknown>){
  if(!raw.length||raw.length>8||Object.keys(shared).some(k=>!["fixtures","pointsFt"].includes(k)))throw invalid();
  const rows=raw.map(v=>{const p=packet.safeParse(v);if(!p.success)throw invalid();return p.data;});
  const sources=[],headers=[],keys=new Set<string>();
  for(let i=0;i<rows.length;){
    const {page:_,numbers:__,...basis}=rows[i];
    if(i+basis.pages>rows.length||basis.pages!==Math.ceil(basis.count/23500))throw invalid();
    let payload="";
    for(let j=1;j<=basis.pages;j++){
      const {page,numbers,...other}=rows[i++];
      if(page!==j||!isDeepStrictEqual(other,basis)||j<basis.pages&&numbers.length!==23500)throw invalid();
      payload+=numbers;
    }
    let stamp=1;
    for(let k=0;k<payload.length;k++)stamp=(stamp*131+payload.charCodeAt(k))%2147483647;
    if(payload.length!==basis.count||stamp!==basis.stamp)throw invalid();
    const id=[basis.source,basis.typeId,basis.field].join("/");
    if(keys.has(id))throw invalid();
    keys.add(id);
    headers.push({...basis,id});
    sources.push({id,ies:basis.edition+"\nTILT=NONE\n"+payload,verified:false,
      basis:"Model "+id+" at instance "+basis.fixture+". Verify optics and scene independently."});
  }
  return {context:{headers},input:{method:"lighting_grid",items:[{sources}],shared}};
}
