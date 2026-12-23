import {joinWallReads} from "../air_layout/wall_pass.js";
import {unpackSupply} from "../air_layout/supply_wire.js";
import { reviewCoordinateReads } from "../project/retained_project_coordinates.js";
import { retainedFixtureInput } from "../distribution/retained_fixture_inventory.js";
import { reviewSheetReads } from "../project/retained_sheet_inventory.js";
import { reviewRead } from "../air_layout/runout_read.js";
import { layoutFromReads } from "../air_layout/reads.js";
import { floorFromReads } from "../balancing/floor.js";
import { dropsFromReads } from "../design/drop_input.js";
import { endpointsFromReads } from "../design/coil_input.js";
import { webFromReads } from "../design/light_input.js";
import { accessFromReads } from "../design/access_input.js";
import { pipeFromReads } from "../design/pipe_input.js";
import { airFromReads } from "../design/air_input.js";
import {routeFromReads} from "../design/sight_input.js";
import { isDeepStrictEqual } from "node:util";
import { type AssignmentSnapshotV2 } from "../domain/assignment-kernel/index.js";
import { retainedNativeReadTextV2, retainedNativeReadBatchV2 } from "./native_program_result_presentation_v2.js";
import { callEntryFromRooms } from "../design/call_entries.js";
import { groupedCallPlan } from "../design/call_groups.js";
import { controlInput, joinOfficeControls } from "../design/control_input.js";
import { joinEnvelope } from "../design/envelope_input.js";
import { callPlanFromRooms, catalogFromRooms, spaceInventory } from "../design/space_input.js";
import { analyzeDesignStudy, boundedStudy } from "../design/study.js";

const missing = "Use a current completed C# read in this task returning a matching operator.design-input.v1 batch. Do not mix measured items and operation IDs.";
const incomplete = "Use complete, ordered zone_layout or zone_trace reads with distinct IDs, identical shared fields and the same series. Otherwise measure a smaller area.";
type Row = Record<string,unknown>;

function record(q:unknown):q is Row {
  return !!q && typeof q === "object" && !Array.isArray(q);
}

function validId(id:unknown):id is string {
  return typeof id==="string" && !!id.trim() && id.length<=512;
}

function parseRead(raw:string|null) {
  if (!raw) throw Error(missing);
  let data:unknown;
  try { data=JSON.parse(raw); }
  catch { throw Error(missing); }
  return data;
}

function packet(method:string, data:unknown) {
  if (!record(data) || data.schema !== "operator.design-input.v1" || data.method !== method || !Array.isArray(data.items))
    throw Error(missing);
  const { schema, ...body }=data;
  if(method==="supply_tree"&&data.items.length===1&&record(data.items[0])&&data.items[0].source==="supply_ports_lzw1"){
    // Only expand a bounded item from one retained measurement. Its inner
    // distribution is still subject to the ordinary supply study schema.
    if(Object.keys(body).length!==2)throw Error(missing);
    const raw=parseRead(unpackSupply(data.items[0]));
    if(!record(raw)||raw.source!=="supply_ports_v1"||Object.hasOwn(raw,"offset"))throw Error(missing);
    return {method,items:[raw]};
  }
  return body;
}

// Preserve adjacency across measurement batches. Only concatenate complete,
// disjoint room or connector node arrays. The last read cannot amend settings.
function readParts(snapshot:AssignmentSnapshotV2, method:"zone_layout"|"zone_trace", ids:unknown, controlId?:string) {
  const key=method==="zone_layout" ? "rooms" : "nodes";
  if (!Array.isArray(ids) || ids.length < 2 || ids.length > 8 || !ids.every(validId))
    throw Error(incomplete);
  let series:string|undefined, shared:Row|undefined;
  const seen=new Set<string>();
  const records:Row[]=[];
  const envelope:unknown[]=[];
  let floorFt:unknown;
  const raw=retainedNativeReadBatchV2(snapshot,controlId?[...ids,controlId]:ids);
  if (!raw) throw Error(incomplete);
  const controls=controlId?raw.pop():undefined;
  for (const [i,text] of raw.entries()) {
    const part=packet(method,parseRead(text));
    const item=Array.isArray(part.items) && part.items.length===1 && record(part.items[0]) &&
      Object.keys(part.items[0]).length===1 ? part.items[0] : null;
    if (Object.keys(part).some(k=>!["method","items","shared","series","page","pages"].includes(k)
            && !(method==="zone_layout"&&k==="floorFt")) || !item || !record(part.shared) ||
        part.floorFt!==undefined && (typeof part.floorFt!=="number" || !Number.isFinite(part.floorFt)) ||
        part.page !== i+1 || part.pages !== ids.length ||
        typeof part.series !== "string" || !part.series.trim() || part.series.length > 100 ||
        i>0 && (part.series!==series || part.floorFt!==floorFt || !isDeepStrictEqual(part.shared,shared))) throw Error(incomplete);
    series=part.series;
    shared=part.shared;
    floorFt=part.floorFt;
    if(method==="zone_layout" && Object.hasOwn(item,"facade") && records.length){
      envelope.push(item.facade);
      continue;
    }
    const rows=item[key];
    if (!Array.isArray(rows) || !rows.length || envelope.length)throw Error(incomplete);
    for (const row of rows) {
      if (!record(row) || typeof row.id!=="string" || seen.has(row.id.trim())) throw Error(incomplete);
      seen.add(row.id.trim());
      records.push(row);
    }
  }
  if(envelope.length && shared && series) {
    const {rooms,facade}=joinEnvelope(series,floorFt,shared,records,envelope);
    if(controls!==undefined){
      const joined=joinOfficeControls(parseRead(controls),series,floorFt,records,rooms);
      return {input:{method,shared,items:[{rooms:joined.rooms}]},facade,officeEvidence:joined.officeEvidence};
    }
    return {input:{method,shared,items:[{rooms}]},facade};
  }
  if(controlId)throw Error(incomplete);
  return {input:{method,shared,items:[{[key]:records}]}};
}

// Keep the measured roster and settings immutable. Only a result cursor
// and the opt-in layout review can be supplied after the read. The review
// schema accepts no area, geometry, owner or physical count overrides.
function analyzePage(input:Row,offset:unknown,review:unknown){
  if(offset===undefined&&review===undefined)return analyzeDesignStudy(input);
  const item=Array.isArray(input.items)&&input.items.length===1 ? input.items[0] : undefined;
  if(!record(item)||(input.shared!==undefined&&!record(input.shared)))throw Error(missing);
  const additions={...(offset!==undefined?{offset}:{}),...(review!==undefined?{review}:{})};
  for(const key of Object.keys(additions)){
    if(Object.hasOwn(item,key)||record(input.shared)&&Object.hasOwn(input.shared,key))throw Error(missing);
  }
  return analyzeDesignStudy({...input,items:[{...item,...additions}]});
}

export function analyzeDesignInput(args:unknown, active:()=>AssignmentSnapshotV2|null) {
  if (!record(args) || !(Object.hasOwn(args,"readOperationId") || Object.hasOwn(args,"readOperationIds")))
    return analyzeDesignStudy(args);
  const {method, readOperationId, readOperationIds}=args;
  if((method==="duct_band"||method==="duct_taps"||method==="duct_fit"||method==="tag_fit"||method==="duct_shift")&&Array.isArray(readOperationIds)){
    const shift=method==="duct_shift";
    const flex=method==="duct_fit"&&Object.hasOwn(args,"shared");
    if(flex&&(!record(args.shared)||Object.keys(args.shared).length!==1||
        !Object.hasOwn(args.shared,"flexPolicy")||!record(args.shared.flexPolicy)))throw Error(missing);
    if(shift&&(!record(args.shared)||!Object.hasOwn(args.shared,"trials")||
        Object.keys(args.shared).some(k=>k!=="trials"&&k!=="preferGapIn"&&k!=="revisitOpenFlex")))throw Error(missing);
    if(readOperationIds.length<2||readOperationIds.length>8||Object.keys(args).length!==(shift||flex?3:2)||
        !readOperationIds.every(validId))throw Error(missing);
    const snapshot=active(),batch=snapshot&&retainedNativeReadBatchV2(snapshot,readOperationIds);
    if(!batch)throw Error(missing);
    const data=parseRead(batch[0]);
    if(!record(data)||data.schema!=="operator.design-input.v1"||data.method!==method||
        Object.keys(data).length!==3||!Array.isArray(data.items)||!data.items.length||
        data.items.length>(method==="duct_band"?4:1))throw Error(missing);
    const w=joinWallReads(batch.slice(1).map(parseRead));
    const items=data.items.map(row=>{
      if(!record(row)||row.source!==(method==="duct_fit"?"duct_ends":method==="tag_fit"?"device_tags":shift?"duct_group":"host_bounds")||!Number.isSafeInteger(row.levelId)||
          !Number.isSafeInteger(row.phaseId)||row.levelId===row.phaseId||
          ["wallsFt","wallAreaFt","wallHeld","wallBandFt"].some(k=>Object.hasOwn(row,k))||
          w.source===0&&(row.levelId!==w.level||row.phaseId!==w.phase))throw Error(missing);
      return {...row,wallsFt:w.walls,wallAreaFt:w.area,wallBandFt:w.band,wallHeld:w.held.length>0};
    });
    return boundedStudy({...analyzeDesignStudy({method,items,...(shift||flex?{shared:args.shared}:{})}),readOperationIds,
      wallScope:{source:w.source,level:w.level,phase:w.phase,area:w.area,band:w.band,held:w.held,
        count:w.walls.length,regions:batch.length-1,
        note:"Projected to structure. Review held walls, ends, offsets and stations, plus all openings and supports."}});
  }
  if(method==="duct_sketch"){
    const snapshot=active();
    if(!snapshot||Object.keys(args).length!==3||!record(args.shared)||
       ["pickups","unmeasured","duty"].some(k=>Object.hasOwn(args.shared as object,k)))throw Error(missing);
    let page:unknown;
    let extra:Record<string,unknown>={};
    let measurements:Record<string,unknown>={readOperationId};
    if(Array.isArray(readOperationIds)){
      const ids=readOperationIds;
      if(!ids.every(validId)||ids.length<2||ids.length>8||(Object.hasOwn(args.shared,"wallsFt")||Object.hasOwn(args.shared,"wallAreaFt")))throw Error(missing);
      const pair=retainedNativeReadBatchV2(snapshot,ids);
      if(!pair)throw Error(missing);
      page=parseRead(pair[0]);
      const walls=joinWallReads(pair.slice(1).map(parseRead));
      if(!record(page)||walls.source===0&&(walls.level!==page.level||walls.phase!==page.phase))throw Error(missing);
      extra={wallsFt:walls.walls,wallAreaFt:walls.area};
      measurements={readOperationIds,wallScope:{source:walls.source,level:walls.level,phase:walls.phase,
        regions:pair.length-1,area:walls.area,band:walls.band,held:walls.held,
        note:"Check mapped story and phase, curves, design options, other links and any held IDs separately."}};
    }else{
      if(!validId(readOperationId))throw Error(missing);
      page=parseRead(retainedNativeReadTextV2(snapshot,readOperationId));
    }
    if(!record(page)||page.schema!=="operator.duct-pickups.v1"||Object.keys(page).length!==6||
       !Array.isArray(page.pickups)||!Array.isArray(page.unmeasured)||page.pickups.length+page.unmeasured.length>64||
       ![page.level,page.phase].every(v=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0)||page.level===page.phase)
      throw Error(missing);
    if(!page.pickups.length)throw Error("No eligible open upward grilles. Check held IDs in the survey, phase and level.");
    const item={...args.shared,...extra,duty:page.duty,pickups:page.pickups,unmeasured:page.unmeasured};
    const plan=analyzeDesignStudy({method,items:[item]});
    return boundedStudy({...plan,...measurements,level:page.level,phase:page.phase});
  }


  const review=Object.hasOwn(args,"layoutReview");
  const reviewItem=review?args.layoutReview:undefined;
  if(review&&(method!=="zone_layout"||!record(reviewItem)))throw Error(missing);
  const control=Object.hasOwn(args,"controlReadOperationId");
  const controlId=validId(args.controlReadOperationId)?args.controlReadOperationId:undefined;
  if(control&&(!controlId||method!=="zone_layout"||!Object.hasOwn(args,"readOperationIds")))throw Error(incomplete);
  if(method==="project_intake"||method==="fixture_schedule"){
    const single=Object.hasOwn(args,"readOperationId"),many=Object.hasOwn(args,"readOperationIds");
    const coordinates=method==="project_intake";
    const ids=single&&validId(readOperationId)?[readOperationId]:
      many&&Array.isArray(readOperationIds)&&readOperationIds.length>=2&&
        readOperationIds.length<=(coordinates?2:8)&&readOperationIds.every(validId)?readOperationIds:null;
    const allowed=coordinates?["method","readOperationId","readOperationIds"]:["method","readOperationId","readOperationIds","shared"];
    if(single===many||!ids||Object.keys(args).some(k=>!allowed.includes(k))||
       (Object.hasOwn(args,"shared")&&!record(args.shared)))
      throw Error(coordinates?"Supply only a host project_coordinates read or the ordered host and link reads.":
        "Supply the ordered fixture_inventory read IDs and optionally shared.schedule or shared.page.");
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    if(coordinates)return boundedStudy(reviewCoordinateReads(snapshot,ids));
    const {input,context}=retainedFixtureInput(snapshot,ids,args.shared??{});
    return boundedStudy({...analyzeDesignStudy(input),context});
  }
  if(method==="project_sheets"){
    if(Object.keys(args).length!==2||!Array.isArray(readOperationIds)||!readOperationIds.every(validId))
      throw Error("Use only method and five to eight ordered sheet_inventory readOperationIds for the active host.");
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    return boundedStudy(reviewSheetReads(snapshot,readOperationIds));
  }
  if(method==="air_runout"){
    if(!validId(readOperationId)||Object.keys(args).length!==2)throw Error(missing);
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    const data=parseRead(retainedNativeReadTextV2(snapshot,readOperationId));
    return boundedStudy({...reviewRead(data),readOperationId});
  }
  const paging=Object.hasOwn(args,"resultOffset");
  const offset=args.resultOffset;
  if(method==="air_layout"||method==="air_floor"||method==="air_balance"||method==="pipe_isolation"||method==="pipe_endpoints"||method==="pipe_drops"||method==="service_access"||method==="lighting_grid"){
    const many=Object.hasOwn(args,"readOperationIds");
    const shared=Object.hasOwn(args,"shared")?args.shared:{};
    if(many===Object.hasOwn(args,"readOperationId")||!record(shared)||
      Object.keys(args).some(k=>!["method","readOperationId","readOperationIds","shared"].includes(k)))throw Error(missing);
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    const raw=many?Array.isArray(readOperationIds)&&readOperationIds.every(validId)?
      retainedNativeReadBatchV2(snapshot,readOperationIds):null:
      validId(readOperationId)?[retainedNativeReadTextV2(snapshot,readOperationId)]:null;
    if(!raw)throw Error(missing);
    if(method==="air_layout"&&!many&&!Object.hasOwn(args,"shared")){
      const measured=parseRead(raw[0]);
      if(record(measured)&&measured.schema==="operator.design-input.v1")
        return boundedStudy({...analyzeDesignStudy(packet(method,measured)),readOperationId});
    }
    const read={air_layout:layoutFromReads,air_floor:floorFromReads,air_balance:airFromReads,pipe_isolation:pipeFromReads,pipe_endpoints:endpointsFromReads,pipe_drops:dropsFromReads,service_access:accessFromReads,lighting_grid:webFromReads}[method];
    const {input,context}=read(raw.map(parseRead),shared);
    return boundedStudy({...analyzeDesignStudy(input),context,...(many?{readOperationIds}:{readOperationId})});
  }
  if(method==="call_route"&&Object.hasOwn(args,"shared")){
    if(!record(args.shared)||Object.keys(args).length!==3||
      Object.hasOwn(args,"readOperationId")===Object.hasOwn(args,"readOperationIds"))throw Error(missing);
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    const raw=validId(readOperationId)?[retainedNativeReadTextV2(snapshot,readOperationId)]:
      Array.isArray(readOperationIds)&&readOperationIds.every(validId)?retainedNativeReadBatchV2(snapshot,readOperationIds):null;
    if(!raw)throw Error(missing);
    return boundedStudy({...routeFromReads(raw.map(parseRead),args.shared),...(readOperationIds?{readOperationIds}:{readOperationId})});
  }
  if(method==="call_entry"||method==="zone_suite"||method==="data_display"){
    const many=Object.hasOwn(args,"readOperationIds");
    const shared=Object.hasOwn(args,"shared");
    if(method==="zone_suite"&&shared||method==="data_display"&&!shared)throw Error(missing);
    if(shared&&(!many&&method==="call_entry"||!record(args.shared))||Object.keys(args).length!==(shared?3:2)||
      Object.hasOwn(args,"readOperationId")===many)throw Error(missing);
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    const raw=many ? Array.isArray(readOperationIds)&&readOperationIds.length>=2&&readOperationIds.length<=8&&
      readOperationIds.every(validId) ? retainedNativeReadBatchV2(snapshot,readOperationIds) : null
      : validId(readOperationId) ? [retainedNativeReadTextV2(snapshot,readOperationId)] : null;
    if(!raw)throw Error(missing);
    if(method==="zone_suite"||method==="data_display"){
      const result=analyzeDesignStudy({method,...(shared?{shared:args.shared}:{}),items:[{surveys:raw.map(parseRead)}]});
      return boundedStudy({...result,...(many?{readOperationIds}:{readOperationId})});
    }
    const {input,context}=callEntryFromRooms(raw.map(parseRead),shared?args.shared:undefined);
    return boundedStudy({...analyzeDesignStudy(input),context,...(many?{readOperationIds}:{readOperationId})});
  }
  if(method==="call_plan" && Object.hasOwn(args,"shared")){
    if(!record(args.shared)||Object.keys(args).length!==3)throw Error(missing);
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    if(Object.hasOwn(args,"readOperationIds")){
      if(!Array.isArray(readOperationIds)||readOperationIds.length<2||readOperationIds.length>8||
          !readOperationIds.every(validId))throw Error(missing);
      const raw=retainedNativeReadBatchV2(snapshot,readOperationIds);
      if(!raw)throw Error(missing);
      return boundedStudy({...groupedCallPlan(raw.map(parseRead),args.shared),readOperationIds});
    }
    if(!validId(readOperationId))throw Error(missing);
    const data=parseRead(retainedNativeReadTextV2(snapshot,readOperationId));
    const {input,context}=callPlanFromRooms(data,args.shared);
    return boundedStudy({...analyzeDesignStudy(input),context,readOperationId});
  }
  if(method==="call_aperture" && Object.hasOwn(args,"hardware")){
    if(!validId(readOperationId)||Object.hasOwn(args,"readOperationIds")||!record(args.hardware)||
       Object.keys(args).length!==3||Object.hasOwn(args.hardware,"survey"))throw Error(missing);
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    const survey=parseRead(retainedNativeReadTextV2(snapshot,readOperationId));
    return boundedStudy({...analyzeDesignStudy({method,items:[{...args.hardware,survey}]}),readOperationId});
  }
  if(method==="data_catalog" && Object.hasOwn(args,"schedule")){
    const many=Object.hasOwn(args,"readOperationIds");
    if(Object.hasOwn(args,"readOperationId")===many || Object.keys(args).length!==(paging?4:3) ||
       paging && (typeof offset!=="number"||!Number.isSafeInteger(offset)||offset<0||offset>511))throw Error(missing);
    const snapshot=active();
    if(!snapshot)throw Error(missing);
    const raw=many ? Array.isArray(readOperationIds)&&readOperationIds.length>=2&&readOperationIds.length<=8&&
      readOperationIds.every(validId) ? retainedNativeReadBatchV2(snapshot,readOperationIds) : null
      : validId(readOperationId) ? [retainedNativeReadTextV2(snapshot,readOperationId)] : null;
    if(!raw)throw Error(missing);
    const {input,context}=catalogFromRooms(raw.map(parseRead),args.schedule,paging?offset as number:undefined);
    return {...analyzeDesignStudy(input),context,...(many?{readOperationIds}:{readOperationId})};
  }
  if (Object.keys(args).length!==2+Number(paging)+Number(control)+Number(review) || typeof method!=="string" ||
      paging && ((method!=="zone_layout" && method!=="zone_trace" && method!=="supply_tree") || typeof offset!=="number" ||
                 !Number.isSafeInteger(offset) || offset<0 || offset>(method==="zone_layout"?255:4095))) throw Error(missing);
  const snapshot=active();
  if (!snapshot) throw Error(missing);
  if (Object.hasOwn(args,"readOperationIds")) {
    if (method!=="zone_layout" && method!=="zone_trace") throw Error(incomplete);
    const {input,facade,officeEvidence}=readParts(snapshot,method,readOperationIds,controlId);
    const result=analyzePage(input,offset,reviewItem);
    return boundedStudy({...result,...(facade?{facade}:{}),readOperationIds,
      ...(officeEvidence?{officeEvidence,controlReadOperationId:controlId}:{})});
  }
  if (!validId(readOperationId)) throw Error(missing);
  const data=parseRead(retainedNativeReadTextV2(snapshot,readOperationId));
  if (record(data) && data.schema==="operator.control-survey.v1" && method==="zone_sensor") {
    const {context,input}=controlInput(data);
    return boundedStudy({...analyzeDesignStudy(input),context,readOperationId});
  }
  if (record(data) && data.schema==="operator.space-survey.v1") {
    if(review)throw Error(missing);
    const {context,input}=spaceInventory(method,data);
    return {...analyzeDesignStudy(input),context,readOperationId};
  }
  return boundedStudy({...analyzePage(packet(method,data),offset,reviewItem),readOperationId});
}
