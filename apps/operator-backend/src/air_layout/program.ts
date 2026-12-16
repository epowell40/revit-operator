import { grilleDefaultCfm,supplyTargetCfm } from "../design/air_preferences.js";
import { roundSize,straightRound } from "./runout.js";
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
  if(support&&/\b(?:pharm(?:acy)?|chemo|sterile|decon|spd|iso(?:lation)?|AIIR?|hazard(?:ous)?|compounding|cleanroom|OR|surgery)\b/i.test(q.department??""))return "special";
  // A short isolation label has the same consequence as its expanded
  // form. Keep the existing exhaust study for an ISO toilet only, with
  // the suite-level pressure and transfer review still outstanding.
  if(/\b(?:ISO|I S O|A I I(?: R)?|AIIR?\d+|ISO\d+)\b/.test(name)){
    const wet=role==="toilet"&&/\bISO\b/.test(name)&&
      !/\b(?:ANTE(?:ROOM)?|AIIR?|EXAM|ISOLATION|BED|PROCEDURE|STERILE|HAZARD|LAB|NEGATIVE|POSITIVE)\b/.test(name);
    if(!wet||support||q.service&&!["exhaust_only","supply_exhaust"].includes(q.service.use))return "special";
  }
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
  if(/\b(?:OFF(?:ICE)?|WORK ?(?:RM|ROOM|SPACE|STN|AREA|STATION)|CUBICLE|EXAM(?:INATION)?|CONSULT(?:ATION)?|ADMIN|MGR|MANAGER|DIRECTOR|LEADER|CONFERENCE|CONF|TRAINING|MEETING|TEACHING|CLASSROOM|EDUCATION|TEAM(?:ING)?|RESPITE|QUIET|HUDDLE|BREAK(?:ROOM)?|LOUNGE|CAFE|DINING|WAIT(?:ING)?|RECEP(?:TION)?|CHECK (?:IN|OUT)|REGISTRATION|REGIST|LIBRARY|DOCUMENTATION|DICTATION|SITTING|FAMILY|PUBLIC|DESK|CHART(?:ING)?|RETAIL|NURS(?:E|ES|ING)|CORR(?:IDOR)?|HALL(?:WAY)?|LOBBY|CONCOURSE|COMMONS?|PASSAGE(?:WAY)?|PT (?:RM|ROOM)|PATIENT (?:RM|ROOM|BED(?:ROOM)?)|INPATIENT|SLEEP(?:ING)?|POSTPARTUM|STAFF|LOCKER|DRESSING|TREATMENT|INTERVIEW)\b/.test(name))return "ordinary";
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
      const stated=q.service?.basis==="inferred"?undefined:q.service?.use;
      const only=stated==="supply_only"?"supply":stated==="exhaust_only"?"exhaust":undefined;
      if(!only||result.length!==1||result[0].role!==only)holds.push("balance_incomplete");
    }
    if(use==="unknown")holds.push("confirm_room_use");
    if((use==="exhaust_only"||use==="supply_exhaust")&&l.returnCfm)holds.push("verify_return_path_and_pressure");
    if(q.service&&q.service.basis!=="inferred"){
      // Only stated values can contradict the service brief. An omitted
      // stream is unknown, and an explicit zero is part of the balance.
      const expected:Duty[]=use==="supply_only"?["supply"]:use==="exhaust_only"?["exhaust"]:
        use==="supply_exhaust"?["supply","exhaust"]:["supply","return"];
      if(all.some(k=>{
        const n=l[(k+"Cfm") as "supplyCfm"|"returnCfm"|"exhaustCfm"];
        return n!==undefined&&(n>0)!==expected.includes(k);
      }))holds.push("resolve_service_and_balance");
    }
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
  return [(flow??0)>(q.policy?.supplyLimitCfm??supplyTargetCfm)?"duct":"sidewall"];
}

// A nominal opening consuming a whole ceiling module leaves no evidence
// of room for a fixed-blade grille frame. Require an assembly envelope
// (including any trim or adapter) before selecting that row.
function nominalOpening(t:Grade){
  return t.mount==="ceiling"&&t.style==="fixed_blade"&&t.neckIn.length===2&&
    t.neckIn.some((n,i)=>n>=t.moduleIn[i]);
}
function envelope(t:Grade):[number,number]{
  // Some schedules report identical nominal face, neck and module values
  // for small surface grilles. Keep at least one full tile for trim review.
  const minimum=nominalOpening(t)||t.mount==="ceiling"&&
    t.flags?.some(f=>f==="verify_module"||f==="assumed_module")?24:0;
  return [Math.max(minimum,t.moduleIn[0],t.faceIn[0]),Math.max(minimum,t.moduleIn[1],t.faceIn[1])];
}
function needsFrame(t:Grade){
  return t.mount==="ceiling"&&t.style==="fixed_blade"&&t.neckIn.length===2&&
    t.neckIn.some((n,i)=>n>=envelope(t)[i]);
}

function pick(q:Request,role:Duty,flow:number|null,possible:Mount[],low:number|null){
  const matches=(q.catalog??[]).filter(t=>t.role===role && possible.includes(t.mount) &&
    (t.mount==="ceiling"&&role==="supply"?t.style===(q.policy?.supplyStyle??"louvered"):
      (t.style==="fixed_blade"||role==="supply"&&t.style==="adjustable")));
  // Size ordinary round louvered supplies by delivered flow before
  // comparing catalog samples. A family label is never a neck dimension.
  const diameter=role==="supply"&&flow!==null&&possible.includes("ceiling")&&
    (q.policy?.supplyStyle??"louvered")==="louvered"&&
    (!matches.length||matches.some(t=>t.neckIn.length===1))?roundSize(flow):undefined;
  const candidates=matches.filter(t=>!needsFrame(t)&&(!diameter||
    t.neckIn.length===1&&t.neckIn[0]===diameter));
  // Compare published or scheduled capacity before any geometric estimate.
  // The optional velocity check reserves space only. It cannot by itself
  // trigger splitting or justify performance for a grille or exhaust assembly.
  const capacity=(t:Grade)=>t.maxCfm??t.performance?.points.at(-1)?.cfm;
  const screenArea=(t:Grade)=>role!=="supply"&&t.style==="fixed_blade"&&t.neckIn.length===2&&
    q.policy?.grilleScreen&&!capacity(t)?t.neckIn[0]*t.neckIn[1]/144*q.policy.grilleScreen.grossFpm:0;
  const bound=(t:Grade)=>capacity(t)??screenArea(t);
  const canCarry=(t:Grade)=>flow===null||bound(t)>=flow;
  const within=candidates.filter(t=>canCarry(t)&&(low===null||t.minCfm===undefined||t.minCfm<=low));
  const ranked=within.map(t=>{
    const r=screen(t,flow,q);
    // A bracket spanning the target is a judgment to verify, never a passing
    // acoustic calculation. Prefer a covered range. Do not silently promote
    // the next large neck when its first published point exceeds design flow.
    const uncertain=r.acoustic.status==="straddles_target";
    const estimate=screenArea(t)>0;
    const rank=Number(r.over)*1000+Number(estimate)*16+(t.flags?.length??0)*.45+
      Number(t.typeId===null)*.3+Number(!!t.flags?.includes("unconfirmed_ceiling_mount"))*.65+
      Number(r.acoustic.status==="missing")*4+Number(r.checks.includes("verify_pressure"))*3+
      Number(uncertain)*1.5+Number(r.acoustic.status==="below_range")*.6;
    return {t,rank,r,estimate};
  }).sort((a,b)=>a.rank-b.rank||bound(a.t)-bound(b.t)||(a.t.typeId??a.t.mark).localeCompare(b.t.typeId??b.t.mark));
  const first=ranked[0];
  const known=candidates.some(t=>capacity(t)!==undefined&&(low===null||t.minCfm===undefined||t.minCfm<=low));
  const area=(t:Grade)=>t.neckIn.length===1?Math.PI*t.neckIn[0]**2/4:t.neckIn[0]*t.neckIn[1];
  // Compare a larger inlet above ordinary flow. Never prefer a larger
  // opening at the cost of a documented adverse condition or lost evidence.
  const high=role!=="supply"&&flow!==null&&flow>supplyTargetCfm;
  const measured=(status:string)=>status==="exact"||status==="upper_sample";
  const larger=high&&first&&!first.r.over?ranked.filter(x=>
    area(x.t)>area(first.t)&&!x.r.over&&!(x.r.checks.includes("below_family_range"))&&
    !(!first.estimate&&x.estimate)&&
    !(first.t.typeId!==null&&x.t.typeId===null)&&
    !x.t.flags?.some(f=>!first.t.flags?.includes(f))&&
    (!measured(first.r.acoustic.status)||measured(x.r.acoustic.status))&&
    x.r.acoustic.status!=="straddles_target"&&
    !(first.r.pressure!==null&&(x.r.pressure===null||x.r.pressureBasis!==first.r.pressureBasis))&&
    !(x.r.checks.includes("verify_pressure")&&!first.r.checks.includes("verify_pressure")))
    .sort((a,b)=>a.rank-b.rank||area(a.t)-area(b.t))[0]:undefined;
  const best=larger??first;
  return {best,diameter,reviewMark:diameter&&candidates.length===1?candidates[0].mark:undefined,
    needsFrame:!best&&matches.some(t=>needsFrame(t)&&canCarry(t)),
    below:!best&&low!==null&&candidates.some(t=>canCarry(t)&&t.minCfm!==undefined&&low<t.minCfm),
    largerInlet:high?(larger?"preferred" as const:"verify_alternative" as const):undefined,
    split:flow!==null&&known&&(!best||best.r.over)};
}

// Exact conservation at 0.01 CFM, including a non-integral split.
function share(total:number|null,n:number,i:number) {
  if(total===null)return null;
  const ticks=Math.round(total*100);
  return (Math.floor(ticks/n)+Number(i<ticks%n))/100;
}
export function propose(q:Request,s:Stream,holds:string[],estimatedSupply?:number):Device[] {
  const {role,total,basis}=s;
  const possible=mounts(q,total,role);
  // Distribution is independent of manufacturer capacity. For a rough
  // paired service reserve physical locations only. Never turn its supply
  // allowance into a reported return/exhaust flow or a transfer balance.
  const grillePlan=role==="supply"?undefined:q.policy?.grillePlan??
    {limitCfm:grilleDefaultCfm,ref:"Office distribution preference"};
  const limit=grillePlan?.limitCfm??q.policy?.supplyLimitCfm??supplyTargetCfm;
  const planFlow=total??(!q.loads?estimatedSupply:undefined);
  const minimum=planFlow===undefined?1:Math.max(1,Math.ceil(planFlow/limit));
  if(grillePlan&&(minimum>1||limit>grilleDefaultCfm))holds.push("confirm_"+role+"_distribution");
  if(minimum>16){holds.push("subdivide_"+role+"_area");return [];}
  // Check both ends of the split. A cent of rounding must not push the
  // last inlet below a stated minimum. If a smaller share cannot be
  // selected, keep the original distribution and request another option.
  const at=(count:number)=>{
    const high=share(total,count,0),low=share(total,count,count-1);
    const two=role==="supply"&&high!==null&&low!==null&&roundSize(high)!==roundSize(low);
    const a=pick(q,role,high,possible,two?high:low);
    const b=two?pick(q,role,low,possible,low):a;
    return {high,a,b,split:a.split||b.split,covered:a.best&&b.best};
  };
  const original=at(minimum);
  let n=minimum,choices=original;
  while(n<16&&choices.split)choices=at(++n);
  // An extra outlet justified only by noise needs supporting evidence at
  // the new duty. A point below the catalog curve cannot close that issue.
  // Keep the original allowance unbound and show the alternative for review.
  const adverse=role==="supply"&&[original.a,original.b].some(p=>
    p.diameter&&p.best?.r.acoustic.status==="over_limit");
  const uncertainSplit=adverse&&n>minimum&&!choices.split&&choices.covered&&
    [choices.a,choices.b].some(p=>!["exact","upper_sample"].includes(p.best!.r.acoustic.status));
  const splitReview=uncertainSplit&&total!==null?{
    outlets:n,highCfm:choices.high!,lowCfm:share(total,n,n-1)!,reason:"verify_noise_at_split_flow" as const
  }:undefined;
  if(choices.split||n>minimum&&!choices.covered||splitReview){
    holds.push("resolve_"+role+"_selection");
    if(splitReview)holds.push("verify_noise_before_adding_supplies");
    n=minimum;
    choices=original;
  }
  const result:Device[]=[];
  for(let i=0;i<n;i++){
    const cfm=share(total,n,i);
    const choice=cfm===choices.high?choices.a:choices.b;
    if(choice.below)holds.push("below_"+role+"_minimum");
    if(choice.needsFrame)holds.push("verify_"+role+"_frame_and_adapter");
    // Do not authorize a specific size from count alone, or an adverse test.
    const t=choice.split||total===null?undefined:choice.best?.t;
    const mount=t?.mount??possible[0];
    const reservation=(q.catalog??[]).filter(x=>!needsFrame(x)&&x.mount===mount&&x.role===role&&mount==="ceiling"&&
      (!choice.diameter||x.neckIn.length===1&&x.neckIn[0]===choice.diameter)&&
      (role==="supply"?x.style===(q.policy?.supplyStyle??"louvered"):x.style==="fixed_blade"))
      .sort((a,b)=>a.moduleIn[0]*a.moduleIn[1]-b.moduleIn[0]*b.moduleIn[1])[0];
    const {checks,acoustic,pressure,pressureBasis}=screen(t,cfm,q);
    const runout:Device["runout"]=choice.diameter&&cfm!==null?{
      diameterIn:choice.diameter,preferredNeckIn:choice.diameter,...straightRound(cfm,choice.diameter),
      match:!t?"review_selection":t.typeId===null?"schedule_only":"selected",
      ...(!t&&choice.reviewMark?{reviewMark:choice.reviewMark}:{}),
      ...(!i&&splitReview?{splitReview}:{}),
      ...(!t&&choice.best?.r.acoustic.status==="over_limit"?{acousticConflict:{
        limit:choice.best.r.acoustic.limit,sampleCfm:choice.best.r.acoustic.testCfm,sampleNc:choice.best.r.acoustic.nc
      }}:{})
    }:undefined;
    if(runout&&!t){
      checks.push("match_runout_neck");
      holds.push("confirm_matching_supply_type");
    }
    if(t&&nominalOpening(t)){
      checks.push("verify_frame_and_adapter");
      holds.push("verify_"+role+"_frame_and_adapter");
    }
    if(choice.below)checks.push("below_family_range");
    if(choice.needsFrame)checks.push("verify_frame_and_adapter");
    if(acoustic.status==="straddles_target")holds.push("confirm_"+role+"_noise_at_flow");
    if(t?.typeId===null)holds.push("match_loaded_type");
    if(t?.flags?.length)holds.push("confirm_"+role+"_type");
    if(t?.flags?.includes("unconfirmed_ceiling_mount"))checks.push("verify_mount");
    const criterion=q.policy?.grilleScreen;
    const grilleScreen=t&&criterion&&choice.best?.estimate&&t.neckIn.length===2&&cfm!==null?
      {grossFpm:Math.round(144*cfm/t.neckIn[0]/t.neckIn[1]*10)/10,targetFpm:criterion.grossFpm,ref:criterion.ref}:undefined;
    if(grillePlan&&total===null&&minimum>1)checks.push("verify_grille_count");
    if(choice.largerInlet){
      checks.push(choice.largerInlet==="preferred"?"larger_inlet_reserved":"evaluate_larger_inlet");
      holds.push("verify_"+role+"_noise_and_inlet");
    }
    if(grilleScreen){
      checks.push("geometric_allowance_only");
      holds.push("verify_"+role+"_assembly_and_capacity");
    }
    const moduleIn=t&&mount==="ceiling"?envelope(t):t?.moduleIn??(reservation?envelope(reservation):
      mount==="ceiling"?[24,24] as [number,number]:null);
    const noModule=!t||t.flags?.some(f=>f==="verify_module"||f==="assumed_module");
    if(!t&&reservation)checks.push("minimum_reservation");
    if(mount==="ceiling"&&moduleIn&&noModule){
      // Until a smaller module is documented keep a tile-sized allowance.
      checks.push("check_module_extent");
    }
    if(!t&&cfm!==null)holds.push("select_"+role+"_type");
    result.push({role,cfm,basis,mount,...(runout?{runout}:{}),typeId:t?.typeId??null,mark:t?.mark??null,product:t?.product??null,
      neckIn:t?.neckIn??null,faceIn:t?.faceIn??null,...(grilleScreen?{grilleScreen}:{}),...(grillePlan?{grillePlan:{
        ...grillePlan,largerInlet:choice.largerInlet,
        ...(total===null&&minimum>1?{quantityBasis:"estimated_supply" as const}:{})
      }}:{}),
      moduleIn:mount==="ceiling"&&moduleIn&&noModule?[Math.max(24,moduleIn[0]),Math.max(24,moduleIn[1])]:moduleIn,
      selectionRef:t?.ref??null,positionFt:null,supportId:null,angleDeg:0,ceilingId:null,checks,
      acoustic,samplePressureInWg:pressure,samplePressureBasis:pressureBasis,selectionNotes:t?.flags??[]});
  }
  return result;
}
