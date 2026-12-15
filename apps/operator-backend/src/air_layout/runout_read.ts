import { z } from "zod";
import { runoutStudy } from "./runout.js";

const key=z.int().positive(),offset=z.int().nonnegative(),label=z.string().max(120);
const diameter=z.number().positive().max(120).nullable();
const device=z.strictObject({
  id:key,typeId:z.int(),family:label,type:label,description:label,
  cfm:z.number().min(0).max(50000).nullable(),system:z.string().max(40).optional(),
  neckIn:diameter.optional(),transitionId:key.optional(),
  branch:z.strictObject({id:key,kind:z.enum(["duct","flex"]),diameterIn:diameter}).optional(),
  issue:z.enum(["check_device_ports","check_service","inspect_local_link","check_fitting",
    "check_shared_run","unreadable_connection"]).optional()
});
const schema=z.strictObject({
  schema:z.literal("operator.air-runouts.v1"),source:offset,level:key,phase:key,
  bandFt:z.tuple([z.number(),z.number()]).nullable(),total:offset,offset,limit:key.max(20),
  noLevelInSource:offset,unlocatedInSource:offset,devices:z.array(device).max(20)
});
const invalid=()=>Error("Use one current air_runouts survey page with its original scope, measured terminal flow and port sizes.");

function ordinary(d:z.infer<typeof device>){
  const label=[d.family,d.type,d.description].join(" ").toUpperCase().replace(/[^A-Z0-9]+/g," ");
  const truncated=[d.family,d.type,d.description].some(s=>s.endsWith("…"));
  return d.system==="SupplyAir"&&d.typeId>0&&!truncated&&
    /\b(?:TDC|LOUV(?:ER(?:ED)?|RED?))\b/.test(label)&&/\b(?:CEILING|TDC)\b/.test(label)&&
    !/\b(?:WALL|SIDEWALL|LAMINAR|PERFORATED|LINEAR|GRILLE|RETURN|EXHAUST|SLOT|SECURITY|HEPA|FIRE|SMOKE|RATED)\b/.test(label);
}

// Each result answers two independent questions. Are the actual circular
// ends the same diameter, and how do they compare with a new design?
export function reviewRead(value:unknown){
  const result=schema.safeParse(value);
  if(!result.success)throw invalid();
  const {devices,schema:_,...context}=result.data;
  const {offset:at,total,limit,bandFt}=context;
  if(at>total||devices.length!==Math.min(total-at,limit)||bandFt&&
    (!(bandFt[0]<bandFt[1])||bandFt[1]-bandFt[0]>100))throw invalid();
  const branches=new Set<number>();
  const identity=new Set(devices.map(t=>t.id));
  if(identity.size!==devices.length)throw invalid();
  const holds:{id:number,typeId:number,reason:string}[]=[],rows=[];
  for(const [i,t] of devices.entries()){
    if(i>0&&t.id<=devices[i-1].id||!!t.issue===!!t.branch||
      t.transitionId!==undefined&&identity.has(t.transitionId))throw invalid();
    const branch=t.branch;
    if(branch){
      if(identity.has(branch.id)||t.transitionId===branch.id||branches.has(branch.id))throw invalid();
      branches.add(branch.id);
    }
    const fields={id:t.id,typeId:t.typeId};
    if(!ordinary(t)||!t.cfm||t.issue||!t.neckIn||!branch?.diameterIn){
      holds.push({...fields,reason:t.issue??(!ordinary(t)?"outside_ordinary_supply":
        t.cfm===null?"missing_flow":!t.cfm?"no_positive_duty":"check_round_dimensions")});
      continue;
    }
    const item=runoutStudy.calculate({role:"supply",id:String(t.id),cfm:t.cfm,
      neck:{ref:"Device port "+t.id,diameterIn:t.neckIn},
      branch:{ref:branch.kind+" "+branch.id,diameterIn:branch.diameterIn}});
    rows.push({...item,typeId:t.typeId,branchId:branch.id,kind:branch.kind,transitionId:t.transitionId});
  }
  return {method:"air_runout",context:{...context,examined:devices.length,
    nextOffset:at+devices.length<total?at+devices.length:null},rows,holds,
    scope:"Read-only comparison of apparent ordinary louvered supplies. Confirm application and explicit details. Retain existing dimensions. Friction is a rigid equivalent only, never measured flex loss. Review unlocated and misassigned terminals separately."};
}
