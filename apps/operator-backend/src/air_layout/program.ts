import { purpose, shellProgram } from "../thermal/use.js";
import type { Device, Duty, Grade, Mount, Request } from "./schema.js";

export type Intent="patient"|"ordinary"|"supply_exhaust"|"supply_only"|"exhaust_only"|"special"|"exclude"|"unknown";
export function classify(q:Request,area=q.areaFt2):Intent {
  const name=" "+q.name.toUpperCase().replace(/[^A-Z0-9]+/g," ").trim()+" ";
  if(q.service?.use==="exclude")return "exclude";
  const role=purpose(q.name);
  if(shellProgram(q)&&!q.service&&!q.loads)return "exclude";
  const support=/\b(?:ANTE(?: ?ROOM)?|CLEAN(?: RM| ROOM|ROOM| SUPPL(?:Y|IES)| STORAGE| LINEN)?)\b/.test(name);
  // In isolation and compounding suites the pressure/air pattern has to
  // come from a separate clinical brief. Neither size nor a similar label
  // establishes that a generic anteroom belongs to one of those suites.
  if(support&&/\b(?:pharm(?:acy)?|chemo|sterile|decon|spd|isolation|AII|hazard(?:ous)?|compounding|cleanroom|OR|surgery)\b/i.test(q.department??""))return "special";
  // A unit name is not the room function. An ICU corridor is still a
  // corridor. Keep actual isolation or protective suites on a separate path.
  if(role==="circulation"&&!/\b(?:isolation|AII|protected|sterile|decon|negative|positive|compounding)\b/i.test(name))
    return q.service?.use??"ordinary";
  if(/\b(?:O\.? ?R\.?\d*|OR)\b/.test(q.name)||/^\s*O ?R\d*\s*$/.test(name)||
     /\b(?:OPERATING|SURG(?:ERY|ICAL)?|C SECTION|CESAREAN|TRAUMA|(?:OR|O R) (?:RM|\d+)|CLASS (?:2|II|3|III)|PROCEDURE|PROC|HYBRID|CATH|BRONCH|ENDOSCOPY|ENDOSCOPIC|ISOL(?:ATION)?|AII|AIIR|PROTECTIVE ENVIRONMENT|BURN|NEONATAL|NICU|COMPOUNDING|CHEMO|HAZ(?:ARD(?:OUS)?)?|STERILE|SPD|DECON(?:TAMINATION)?|LAB(?:ORATORY)?|MORGUE|ANESTHESIA|ANESTH|LAMINAR|TURBULENCE CONTROL|NEGATIVE PRESSURE|POSITIVE PRESSURE|IMAGING|MRI|MAGNET|RADIOLOGY|SURGICAL|LDRP?|DELIVERY|PACU|KITCHEN|HOOD|PHARM(?:ACY)?|LINAC)\b/.test(name))return "special";
  if(/\b(?:ANTE(?: ?ROOM)?|CLEANROOM)\b/.test(name)){
    if(q.service?.use==="supply_only")return "supply_only";
    if(!q.service&&q.loads?.supplyCfm&&q.loads.returnCfm===0&&q.loads.exhaustCfm===0)return "supply_only";
    return "special";
  }
  if(/\b(?:ICU|CCU|PICU|INTENSIVE CARE|CRITICAL CARE)\b/.test(name)&&
      !["toilet","office","conference","staff","storage","waiting","nursing"].includes(role)){
    if(q.service?.use==="special"||/\b(?:ISO|PE|PROTECTIVE|BURN|TRAUMA|PRESSURE|NEG|POSITIVE)\b/.test(name))return "special";
    if(role==="sleep"||/\b(?:PATIENT|PAT|PT|BED)\b/.test(name))return q.service?.use??"patient";
    return "special";
  }
  if(q.service)return q.service.use;
  if(/\b(?:SHELL|UNEXCAVATED|SHAFT|VOID|OPEN TO BELOW|ELEVATOR SHAFT)\b/.test(name))return "exclude";
  if(/\b(?:ELEV(?:ATOR)?|LIFT) LOBBY\b/.test(name))return "ordinary";
  if(/\b(?:ELEV(?:ATOR)?|STAIR|CHASE|RAMP|VEST(?:IBULE)?|ELECTRICAL|MECHANICAL|MER|ELEC|DATA|SERVER|IT|BOILER|AHU|PENTHOUSE|UNFINISHED|ROOF|TERRACE|EXTERIOR|RISER)\b/.test(name))return "unknown";
  if(/\b(?:JAN(?:ITOR)?|EVS|HOUSEKEEPING)\b/.test(name)){
    if(/\b(?:OFF(?:ICE)?|ADMIN|SUPERVISOR)\b/.test(name))return "ordinary";
    if(/\b(?:WORK ?(?:ROOM|RM)|DEPARTMENT|RECEIVING|STORE|SUPPLY)\b/.test(name))return "unknown";
  }
  if(role==="toilet")return /\b(?:PUB|PUBLIC|GROUP|LOCKER)\b/.test(name)?"supply_exhaust":"exhaust_only";
  if(/\b(?:LOCKER|SOIL(?:ED)? (?:UTILITY|WORK ?ROOM|HOLD(?:ING)?))\b/.test(name))return "supply_exhaust";
  if(/\b(?:TOILET|TOIL|TLT|WC|REST ?ROOM|BATH(?:ROOM)?|SHOWER|JAN(?:ITOR)?|EVS|HOUSEKEEPING|HK)\b/.test(name))return "exhaust_only";
  if(!q.loads&&area!==undefined&&area<=(q.policy?.compactCleanFt2??80)&&
      /\bCLEAN (?:SUPPL(?:Y|IES)|STORAGE|LINEN|ROOM|RM)\b/.test(name))return "supply_only";
  if(/\b(?:CLEAN (?:SUPPL(?:Y|IES)|STORAGE|LINEN)|(?:EQ|EQUIP(?:MENT)?|GENERAL|CART|CHAIR|BULK) (?:STOR(?:AGE)?|STORE)|(?:MEDS|MEDICATION)(?: ROOM| RM| PREP)?|STAFF SUPPORT)\b/.test(name))return "ordinary";
  if(/\b(?:NOUR(?:ISH(?:MENT)?)?)\b/.test(name))return "supply_only";
  if(/\b(?:SOIL(?:ED)?|DIRTY|WASTE|TRASH|BIOHAZARD|LINEN CHUTE|DIALYSIS|NOURISHMENT|NOUR|MED(?:ICATION)?|CLEAN|UTILITY)\b/.test(name))return "unknown";
  if(["office","conference","nursing","exam","waiting"].includes(role))return "ordinary";
  if(role==="storage"&&/\b(?:STOR|STORAGE)\b/.test(name)&&!/\b(?:GAS|BIO|OXYGEN|FLAMMABLE|CHEMICALS?|WASTE|BATTERY|MEDICAL|HAZMAT|TRASH)\b/.test(name))
    return "ordinary";
  if(/\b(?:OFF(?:ICE)?|WORK ?(?:RM|ROOM|SPACE|STN|AREA|STATION)|CUBICLE|EXAM(?:INATION)?|CONSULT(?:ATION)?|ADMIN|MGR|MANAGER|DIRECTOR|LEADER|CONFERENCE|CONF|TRAINING|MEETING|TEACHING|CLASSROOM|EDUCATION|TEAM(?:ING)?|RESPITE|QUIET|HUDDLE|BREAK(?:ROOM)?|LOUNGE|CAFE|DINING|WAIT(?:ING)?|RECEP(?:TION)?|CHECK (?:IN|OUT)|REGISTRATION|REGIST|LIBRARY|DOCUMENTATION|DICTATION|SITTING|FAMILY|PUBLIC|DESK|CHART(?:ING)?|RETAIL|NURS(?:E|ES|ING)|CORR(?:IDOR)?|HALL(?:WAY)?|LOBBY|CONCOURSE|COMMONS?|PASSAGE|PT (?:RM|ROOM)|PATIENT (?:RM|ROOM|BED(?:ROOM)?)|INPATIENT|SLEEP(?:ING)?|POSTPARTUM|STAFF|LOCKER|DRESSING|TREATMENT|INTERVIEW)\b/.test(name))return "ordinary";
  return "unknown";
}

const all:Duty[]=["supply","return","exhaust"];
type Stream={role:Duty,total:number|null,basis:string};
export function streams(q:Request,use:Intent,area:number,holds:string[]):Stream[]{
  if(use==="exclude")return [];
  if(use==="patient")holds.push("clinical_review_bed_clearance_throw_pressure_and_ventilation");
  if(use==="special"){
    holds.push("specialist_distribution_required");
    return [];
  }
  if(q.loads){
    const l=q.loads;
    const result:Stream[]=[];
    for(const role of all){
      const n=l[(role+"Cfm")as "supplyCfm"|"returnCfm"|"exhaustCfm"];
      if(n!==undefined&&n>0)result.push({role,total:n,basis:"balance"});
    }
    if(all.some(k=>l[(k+"Cfm") as "supplyCfm"|"returnCfm"|"exhaustCfm"]===undefined)){
      const stated=q.service?.use;
      const only=stated==="supply_only"?"supply":stated==="exhaust_only"?"exhaust":undefined;
      if(!only||result.length!==1||result[0].role!==only)holds.push("balance_incomplete");
    }
    if(use==="unknown")holds.push("confirm_room_use");
    if((use==="exhaust_only"||use==="supply_exhaust")&&l.returnCfm)holds.push("verify_return_path_and_pressure");
    if(q.service&&((use==="supply_only"&&(l.exhaustCfm||l.returnCfm))||
        (use==="exhaust_only"&&l.supplyCfm)||(use==="supply_exhaust"&&l.exhaustCfm===0)))holds.push("resolve_service_and_balance");
    return result;
  }
  if(use==="unknown"){holds.push("confirm_use_and_air_balance");return [];}
  holds.push("room_balance_required");
  if(use==="exhaust_only")return [{role:"exhaust",total:null,basis:"quantity_only"}];
  const total=Math.max(1,Math.round(area*(q.policy?.estimateCfmFt2??1)));
  const list:Stream[]=[{role:"supply",total,basis:"area_estimate"}];
  if(use!=="supply_only")list.push({role:use==="supply_exhaust"?"exhaust":"return",total:null,basis:"quantity_only"});
  return list;
}

function screen(t:Grade|undefined,cfm:number|null,q:Request) {
  const readings=t?.performance;
  const limit=Math.min(q.policy?.ncLimit??25,t?.ncLimit??80);
  const row=cfm===null?undefined:readings?.points.find(x=>x.cfm>=cfm);
  const index=readings&&row?readings.points.indexOf(row):-1;
  const lower=index>0?readings?.points[index-1]:undefined;
  const bracket=row&&cfm!==null&&row.cfm!==cfm&&row.nc!==null&&row.nc>limit&&
    lower?.nc!==undefined&&lower.nc!==null&&lower.nc<=limit;
  const pressure=row?.pressureInWg??null;
  const pressureCap=q.policy?.pressureLimitInWg;
  const matchingBasis=!!q.policy?.pressureBasis&&q.policy.pressureBasis===readings?.pressureBasis;
  const pressureOver=pressureCap!==undefined&&matchingBasis&&pressure!==null&&pressure>pressureCap;
  const acoustic:Device["acoustic"]={
    limit,testCfm:row?.cfm??null,nc:row?.nc??null,
    status:!row||row.nc===null?"missing":bracket?"straddles_target":row.nc>limit?"over_limit":row.cfm===cfm?"exact":
      row===readings?.points[0]?"below_range":"upper_sample",
    lowerCfm:lower?.cfm??null,lowerNc:lower?.nc??null,ref:readings?.ref??null
  };
  const checks:string[]=[];
  if(!t)checks.push("select_type");
  if(t?.typeId===null)checks.push("bind_loaded_type");
  if(t?.flags?.length)checks.push("type_conflict");
  if(cfm===null)checks.push("flow_required");
  if(cfm!==null&&t?.minCfm!==undefined&&cfm<t.minCfm)checks.push("below_family_range");
  if(acoustic.status!=="exact")checks.push("verify_nc");
  if(pressureOver||pressureCap!==undefined&&(!matchingBasis||pressure===null))checks.push("verify_pressure");
  return {acoustic,pressure,pressureBasis:readings?.pressureBasis??null,checks,
    over:acoustic.status==="over_limit"||pressureOver};
}

function mounts(q:Request,flow:number|null,role:Duty):Mount[] {
  if(q.ceilingStatus!=="open")return ["ceiling"];
  const roles=(q.supports??[]).filter(s=>s.roles.includes(role)).map(s=>s.mount);
  if(roles.length)return [...new Set(roles)];
  return [(flow??0)>(q.policy?.supplyLimitCfm??400)?"duct":"sidewall"];
}

function pick(q:Request,role:Duty,flow:number|null,possible:Mount[]){
  const candidates=(q.catalog??[]).filter(t=>t.role===role && possible.includes(t.mount) &&
    (t.mount==="ceiling"&&role==="supply"?t.style===(q.policy?.supplyStyle??"louvered"):
      (t.style==="fixed_blade"||role==="supply"&&t.style==="adjustable")));
  // Compare published or scheduled capacity before any geometric estimate.
  // The optional velocity check reserves space only. It cannot by itself
  // trigger splitting or justify performance for a grille or exhaust assembly.
  const capacity=(t:Grade)=>t.maxCfm??t.performance?.points.at(-1)?.cfm;
  const screenArea=(t:Grade)=>role!=="supply"&&t.style==="fixed_blade"&&t.neckIn.length===2&&
    q.policy?.grilleScreen&&!capacity(t)?t.neckIn[0]*t.neckIn[1]/144*q.policy.grilleScreen.grossFpm:0;
  const bound=(t:Grade)=>capacity(t)??screenArea(t);
  const within=candidates.filter(t=>flow===null||bound(t)>=flow);
  const ranked=within.map(t=>{
    const r=screen(t,flow,q);
    // A bracket spanning the target is a judgment to verify, never a passing
    // acoustic calculation. Prefer a covered range. Do not silently promote
    // the next large neck when its first published point exceeds design flow.
    const below=r.checks.includes("below_family_range");
    const oversize=flow&&t.minCfm?Math.max(0,t.minCfm/flow-1):0;
    const uncertain=r.acoustic.status==="straddles_target";
    const estimate=screenArea(t)>0;
    const rank=Number(r.over)*1000+Number(estimate)*16+(t.flags?.length??0)*.45+
      Number(t.typeId===null)*.3+Number(!!t.flags?.includes("unconfirmed_ceiling_mount"))*.65+
      Number(r.acoustic.status==="missing")*4+Number(r.checks.includes("verify_pressure"))*3+
      Number(uncertain)*1.5+Number(below)*2+Math.min(1,oversize)+Number(r.acoustic.status==="below_range")*.6;
    return {t,rank,r,estimate};
  }).sort((a,b)=>a.rank-b.rank||bound(a.t)-bound(b.t)||(a.t.typeId??a.t.mark).localeCompare(b.t.typeId??b.t.mark));
  const best=ranked[0];
  const known=candidates.some(t=>capacity(t)!==undefined);
  return {best,split:flow!==null&&known&&(!best||best.r.over)};
}

// Exact conservation at 0.01 CFM, including a non-integral split.
function share(total:number|null,n:number,i:number) {
  if(total===null)return null;
  const ticks=Math.round(total*100);
  return (Math.floor(ticks/n)+Number(i<ticks%n))/100;
}
export function propose(q:Request,s:Stream,holds:string[]):Device[] {
  const {role,total,basis}=s;
  const possible=mounts(q,total,role);
  const minimum=role==="supply"&&total!==null?Math.max(1,Math.ceil(total/(q.policy?.supplyLimitCfm??400))):1;
  if(minimum>16){holds.push("subdivide_"+role+"_area");return [];}
  let n=minimum;
  while(n<16 && pick(q,role,share(total,n,0),possible).split)n++;
  if(pick(q,role,share(total,n,0),possible).split){
    holds.push("resolve_"+role+"_selection");
    n=minimum;
  }
  const choice=pick(q,role,share(total,n,0),possible);
  // Do not authorize a specific size from count alone, or from an adverse acoustic result.
  const t=choice.split||total===null?undefined:choice.best?.t;
  const mount=t?.mount??possible[0];
  const reservation=(q.catalog??[]).filter(x=>x.mount===mount&&x.role===role&&mount==="ceiling"&&
    (role==="supply"?x.style===(q.policy?.supplyStyle??"louvered"):x.style==="fixed_blade"))
    .sort((a,b)=>a.moduleIn[0]*a.moduleIn[1]-b.moduleIn[0]*b.moduleIn[1])[0];
  const result:Device[]=[];
  for(let i=0;i<n;i++){
    const cfm=share(total,n,i);
    const {checks,acoustic,pressure,pressureBasis}=screen(t,cfm,q);
    if(acoustic.status==="straddles_target")holds.push("confirm_"+role+"_noise_at_flow");
    if(t?.typeId===null)holds.push("match_loaded_type");
    if(t?.flags?.length)holds.push("confirm_"+role+"_type");
    if(t?.flags?.includes("unconfirmed_ceiling_mount"))checks.push("verify_mount");
    const criterion=q.policy?.grilleScreen;
    const grilleScreen=t&&criterion&&choice.best?.estimate&&t.neckIn.length===2&&cfm!==null?
      {grossFpm:Math.round(144*cfm/t.neckIn[0]/t.neckIn[1]*10)/10,targetFpm:criterion.grossFpm,ref:criterion.ref}:undefined;
    if(grilleScreen){
      checks.push("geometric_allowance_only");
      holds.push("verify_"+role+"_assembly_and_capacity");
    }
    const moduleIn=t?.moduleIn??reservation?.moduleIn??(mount==="ceiling"?[24,24] as [number,number]:null);
    const noModule=!t||t.flags?.some(f=>f==="verify_module"||f==="assumed_module");
    if(!t&&reservation)checks.push("minimum_reservation");
    if(mount==="ceiling"&&moduleIn&&noModule){
      // Until a smaller module is documented keep a tile-sized allowance.
      checks.push("check_module_extent");
    }
    if(!t&&cfm!==null)holds.push("select_"+role+"_type");
    result.push({role,cfm,basis,mount,typeId:t?.typeId??null,mark:t?.mark??null,product:t?.product??null,
      neckIn:t?.neckIn??null,faceIn:t?.faceIn??null,...(grilleScreen?{grilleScreen}:{}),
      moduleIn:mount==="ceiling"&&moduleIn&&noModule?[Math.max(24,moduleIn[0]),Math.max(24,moduleIn[1])]:moduleIn,
      selectionRef:t?.ref??null,positionFt:null,supportId:null,angleDeg:0,ceilingId:null,checks,
      acoustic,samplePressureInWg:pressure,samplePressureBasis:pressureBasis,selectionNotes:t?.flags??[]});
  }
  return result;
}
