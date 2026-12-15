import { acousticGuidance,finalApproach } from "../design/air_preferences.js";
import { runoutGuide } from "./runout.js";
import { purpose } from "../thermal/use.js";
import { airInput,type Request } from "./schema.js";
import { classify,propose,streams } from "./program.js";
import { contains,dist } from "../thermal/geometry.js";
import { groupBays, type Group } from "./group.js";
import { footprint, round, sampling } from "./geometry.js";
import { locate } from "./place.js";

export function airBatch(raw:unknown[]) {
  const rooms=raw.map((r,i)=>{
    const parsed=airInput.safeParse(r);
    if(!parsed.success)throw Error("Check air_layout item "+i+". "+parsed.error.issues.slice(0,2)
      .map(x=>x.path.join(".")+" "+x.message).join(". ").slice(0,320));
    return parsed.data;
  });
  const groups=groupBays(rooms);
  return rooms.map((q,i)=>airLayout(q,groups[i]));
}

export function airLayout(q:Request,g:Group={}) {
  const holds:string[]=[];
  const existingAirIds=[...new Set([...(q.existingAirIds??[]),...(q.obstacles??[]).filter(o=>o.kind==="existing_air").map(o=>o.id)])];
  if(existingAirIds.length)holds.push("check_existing_air_terminals");
  // An agent's fallback can propose a study for a still unresolved room.
  // It cannot replace the balance, a known duty, or a specialist hold.
  if(q.service?.basis==="inferred"){
    const prior=classify({...q,service:undefined});
    if(q.loads||prior!=="unknown"&&q.service.use!=="special"){
      q={...q,service:undefined};holds.push("inference_not_applied");
    }else holds.push("confirm_inferred_service");
  }
  let use=classify(q);
  const core={frame:q.frame,id:q.id,name:q.name,use,loads:q.loads??null,service:q.service??null,
    ...(existingAirIds.length?{existingAirIds}:{})};
  const blocked=(reason:string)=>({...core,devices:[],status:"held",holds:[...holds,reason]});
  if(use==="exclude"){
    if(q.loads&&[q.loads.supplyCfm,q.loads.returnCfm,q.loads.exhaustCfm].some(v=>v&&v>0))
      return blocked("resolve_exclusion_with_positive_balance");
    return {...core,devices:[],status:"excluded",holds:[...holds,"verify_unserved_scope"]};
  }
  if(use==="special")return blocked("review_special_air_pattern_pressure_and_protected_zone");
  if(q.ringsFt.flat().length>1024||(q.ceilings??[]).flatMap(x=>x.ringsFt.flat()).length>5000)
    return blocked("simplify_measured_extent");
  let room;
  try{room=footprint(q.ringsFt);}catch{return blocked("invalid_room_extent");}
  const area=q.areaFt2??room.area;
  use=core.use=classify(q,area);
  const anchors=q.anchors?.filter(a=>contains(room,a.xyFt))??[];
  const toilet=anchors.some(a=>a.kind==="toilet");
  const shower=anchors.some(a=>a.kind==="shower");
  if(toilet||shower){
    if(use==="unknown"&&purpose(q.name)==="other"&&toilet&&!q.service&&
       !/\b(?:hazard|mechanical|electrical|utility|hood|lab|pharmacy)\b/i.test(q.name)){
      use=core.use="exhaust_only";
      holds.push("confirm_fixture_inferred_wet_room");
    }else if(use!=="exhaust_only"&&use!=="supply_exhaust")holds.push("check_fixture_and_room_use");
  }
  if((use==="exhaust_only"||use==="supply_exhaust")&&/\b(?:iso|isolation|aii)\b/i.test(q.name))
    holds.push("verify_isolation_suite_air_balance");
  const fixtureEvidence=toilet||shower?{toilet,shower}:undefined;
  if(Math.abs(area-room.area)>Math.max(.5,area*.08))holds.push("check_reported_area");
  if(!q.loads&&holds.includes("check_reported_area"))return blocked("check_reported_area");
  if(g.to)return {...core,status:"shared",holds:[...holds,"verify_shared_volume_and_throw"],devices:[],
    areaFt2:round(area),countedIn:g.to,accountedCfm:Math.round(area*(q.policy?.estimateCfmFt2??1))};
  if(/\b(?:PRE[ -]?OP|POST[ -]?OP|PREP|RECOVERY|INFUSION|OBSERVATION)\b/i.test(q.name)&&
      /\b(?:BAYS?|STATIONS?|CUBICLES?|BEDS?)\b/i.test(q.name))holds.push("review_patient_bay_air_pattern_pressure_and_transfer");
  if(use==="patient"||/\b(?:PATIENT|BEDROOM)\b/i.test(q.name)&&use==="ordinary"){
    holds.push("verify_bed_position_and_draft_at_patient");
    if(!anchors.some(a=>a.kind==="bed"))holds.push("bed_layout_missing");
  }
  if(g.noLocalReturn)holds.push("confirm_shared_return");
  if(g.needsPeer)holds.push("check_adjoining_volume");
  const incoming=g.incoming??[];
  const servedArea=area+incoming.reduce((n,v)=>n+v.areaFt2,0);
  const duties=streams(q,g.noLocalReturn?"supply_only":use,servedArea,holds);
  let transfer:Record<string,unknown>|undefined;
  if(duties.length===1){
    const role=duties[0].role;
    const evidence=q.service?.use===role+"_only"&&q.service.basis!=="inferred"?"service_brief":q.loads?
      (holds.includes("balance_incomplete")?"only_observed":"balance"):"assumption";
    transfer={role,evidence,check:role==="supply"?"identify_outgoing_path":"identify_incoming_path"};
    holds.push("verify_air_transfer_and_pressure");
    if(evidence==="assumption")holds.push("confirm_single_service");
  }
  if(q.loads&&!holds.includes("balance_incomplete")){
    const net=round((q.loads.supplyCfm??0)-(q.loads.returnCfm??0)-(q.loads.exhaustCfm??0));
    if(net!==0){
      transfer={...transfer,evidence:transfer?.evidence??"balance",netCfm:net,
        check:net>0?"identify_outgoing_path":"identify_incoming_path"};
      holds.push("verify_air_transfer_and_pressure");
    }
  }
  if(q.loads?.supplyCfm&&q.loads.supplyCfm>area*(q.policy?.estimateCfmFt2??1)*3)
    holds.push("confirm_high_intensity_and_special_devices");
  if(incoming.length){
    holds.push("verify_shared_volume_and_throw");
    const pts=sampling(room).pts;
    const anchors=incoming.map(v=>({id:v.id,kind:"staffed workstation",
      xyFt:pts.reduce((a,b)=>dist(v.stationFt,a)<dist(v.stationFt,b)?a:b)}));
    q={...q,anchors:[...(q.anchors??[]),...anchors]};
  }
  if(/\b(clean|soiled|locker|meds|medication|nourish|nour|toilet|wc|tlt|utility|patient|exam)\b/i.test(q.name))
    holds.push("check_ventilation_pressure_and_transfer");
  let ceilingFraction:number|null=null;
  if(q.ceilingStatus==="observed"){
    const faces=(q.ceilings??[]).flatMap(c=>{
      if(c.zFt<=q.floorFt+.5||c.zFt>q.floorFt+60)return [];
      try{return [footprint(c.ringsFt)];}catch{return [];}
    });
    const pts=sampling(room).pts;
    ceilingFraction=round(pts.filter(p=>faces.some(f=>contains(f,p))).length/pts.length);
    if(ceilingFraction<.95)holds.push("incomplete_ceiling_coverage");
  }
  const estimatedSupply=duties.find(s=>s.role==="supply"&&s.basis==="area_estimate")?.total??undefined;
  const devices=duties.flatMap(s=>propose(q,s,holds,estimatedSupply));
  const finalConnections=duties.map(({role})=>({
    role,...finalApproach(q.policy?.finalConnections?.[role])
  }));
  const coverage=locate(q,room,devices,holds,use==="supply_exhaust");
  if(use==="patient")for(const d of devices)d.checks.push("clinical_review_before_placement");
  const proposed=devices.filter(d=>d.positionFt!==null).length;
  const status=devices.length===0?(holds.length?"held":"no_positive_duty"):
    proposed===0?"held":proposed<devices.length||duties.some(s=>!devices.some(d=>d.role===s.role))?"partial":"preliminary";
  return {...core,status,areaFt2:round(area),estimatedRate:q.loads?null:q.policy?.estimateCfmFt2??1,
    duties,devices,coverage,finalConnections,ceilingFraction,...(fixtureEvidence?{fixtureEvidence}:{}),...(transfer?{transfer}:{}),...(incoming.length?{sharedBays:incoming,servedFt2:round(servedArea)}:{}),holds:[...new Set(holds)],
    proposed,unknownHeight:devices.filter(d=>d.positionFt?.[2]===null).length};
}

export const airLayoutStudy={
  note:"Preliminary room supply, return and exhaust. Host feet, horizontal angles CCW in degrees. Catalog dimensions in inches, role-specific flow in CFM. Supplied balances take precedence. Without loads the supply rate defaults to 1 CFM/ft² for ordinary rooms and the preferred maximum to 400 per device. A quantity-only grille has no assigned flow. Use service.basis=inferred only for a defensible provisional interpretation of an unresolved use without loads. Include the reason in ref. An inference never confirms a missing stream, transfer path or clinical intent. Explicit zeros or a documented single service preserve one-sided balances. A single reported duty does not prove the others are zero. Verify transfer paths. Rough defaults allow exhaust alone in janitor closets and supply alone in compact clean support (80 ft², adjustable). For an unconfirmed ceiling module reserve at least 24 inches square. Start with at most 600 CFM per return or exhaust grille even if a type is rated for more. Use policy.grillePlan with a source to adjust this up to 800. Compare a larger inlet above 400 CFM. In a rough paired layout reserve grille space from estimated supply without assigning a return or exhaust flow. Set policy.finalConnections by duty only from verified project information. Use policy.supplyReturnSeparation with the documented center or edge criterion. An optional policy.grilleScreen uses gross rectangular neck velocity for preliminary return or exhaust sizing only. It cannot confirm capacity, core velocity or noise. For an open desk include the adjoining room and measured connection in the same batch. Shared estimates need confirmation. Upper test samples are screens only. Check room use, pressure, throw, noise, ceiling grid and trade coordination before edits. No ventilation, comfort or code determination. "+runoutGuide+" "+acousticGuidance,
  input:airInput,calculate:airLayout,maxBatch:8
};
export function airLayoutGuidance(text:string) {
  if(!/\b(?:air (?:devices?|outlets?|terminals?)|diffusers?|grilles?|supply registers?|return air|exhaust registers?)\b/i.test(text)||
      !/\b(?:design|lay\s*out|layout|place|select|position|locate|siz(?:e|ing)|distribut(?:e|ion)|arrang(?:e|ement)|propos(?:e|al)|spacing|draft)\b/i.test(text))return "";
  if(/\b(?:balanc(?:e|ing)|manual|volume) dampers?\b/i.test(text)&&
     !/lay\s*out|layout|distribut(?:e|ion)|design/i.test(text))return "";
  return "For air-device layout get the room air balance by duty, phase, project schedule and actual loaded types. Use operator_survey_design air_context (include relevant overlays), matching ceiling_context and complete host air_catalog. Pass ordered operation IDs to operator_design_study method air_layout. For linked rooms include shared.host. Read project notes for grid, clearances and supply-return spacing. Reuse shared.roomSettings for actual loads. Preserve single supply or exhaust and check air transfer. If a service is unresolved and there are no flows, inspect the room name, equipment and architectural evidence. For a defensible estimate retry only the unresolved rooms once with service:{use,basis:'inferred',ref} giving a reason and what to verify. Do not infer omissions, pressure, enclosure, or clinical suitability. Reserve 1 CFM/ft² for rough ordinary supply when no loads exist. Never substitute outdoor or total ventilation requirements for diffuser duties. Match supply, return and exhaust separately. Verify type ID, module vs face, neck, noise, pressure, throw, RCP, loads and doors. Compare actual candidate modules against the ceiling drawing and nearby lighting and equipment. Verify the governing project notes. Distinguish estimated, unlocated and physically checked devices. For open ceilings verify sidewall or duct supports. Hold specialist spaces for applicable criteria and equipment clearances. Report rooms held and omitted, then stop at the requested stage. Plan up to 400 CFM per supply and 600 per return or exhaust. Compare larger inlets above 400. A documented adjustment may allow up to 800 per grille. "+runoutGuide+" "+acousticGuidance;
}
