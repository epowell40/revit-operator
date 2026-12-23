import {dropAdvice} from "./supply_drops.js";
import {deviceBoxHookup} from "../air_layout/duct_route_intent.js";
import {hydronicPlan,hydronicGuidance} from "../distribution/hydronic_plan_duty.js";
import { supplyTreeStudy } from "../air_layout/supply_tree.js";
import { supplySketchStudy, supplySketchGuidance } from "../air_layout/supply_sketch.js";
import { ductTapsStudy } from "../air_layout/duct_taps.js";
import {ductShiftStudy} from "../air_layout/duct_shift.js";
import {tagFitStudy} from "../air_layout/tag_fit.js";
import {ductFitStudy} from "../air_layout/duct_fit.js";
import { ductBandStudy } from "../air_layout/duct_band.js";
import { ductSketchStudy } from "../air_layout/duct_sketch.js";
import { returnTreeStudy } from "../air_layout/return_tree.js";
import { ductTreeStudy,ductTreeGuidance } from "../air_layout/duct_tree.js";
import { terminalFeedStudy } from "../air_layout/terminal_feed.js";
import { slotApproachStudy,slotApproachGuidance } from "../air_layout/slot_approach.js";
import { projectIntakeStudy } from "../project/project_intake.js";
import { waterLayout } from "../distribution/index.js";
import { fixtureStudy } from "../distribution/fixtures.js";
import { fixtureScheduleStudy } from "../distribution/fixture_schedule.js";
import { distributionGuidance, registerGuidance } from "../distribution/guidance.js";
import { projectRegisterStudy } from "../project/project_register.js";
import { officeStudy } from "../project/office_study.js";
import { ceilingGridStudy } from "../project/ceiling_grid.js";
import { wallPairStudy } from "../project/shared_wall.js";
import { projectSheetsStudy } from "../project/project_sheets.js";
import { projectSequenceStudy } from "../project/sequence.js";
import { projectGuidance, coordinatedLayoutGuidance } from "../project/guidance.js";
import { airBatch,airLayoutStudy,airLayoutGuidance } from "../air_layout/index.js";
import { runoutStudy,runoutGuidance } from "../air_layout/runout.js";
import { airFloorStudy } from "../balancing/floor.js";
import { dropStudy } from "../isolation/drops.js";
import { accessStudy, guidance as accessGuidance } from "../access/index.js";
import { pipeEndpointsStudy, endpointGuidance } from "../isolation/endpoints.js";
import { isolationStudy, guidance as isolationGuidance } from "../isolation/index.js";
import { lightingStudy, guidance as lightGuidance } from "../lighting/index.js";
import { balancingStudy, guidance as balancingGuidance } from "../balancing/index.js";
import { z } from "zod";
import { displayStudy } from "./display.js";
import { suiteStudy } from "./suite.js";
import { studies as call, guidance as callGuidance } from "../clinical_call/index.js";
import { serviceGuidance } from "../telecom/service.js";
import { studies as data, guidance as dataGuidance } from "../telecom/index.js";
import { studies as zones, guidance as zoneGuidance } from "../thermal/index.js";

const maxItems = 64;
const maxBytes = 256 * 1024;
const maxReply = 24 * 1024;
const maxFields = 64;
const methods = {
  project_register:projectRegisterStudy, fixture_schedule:fixtureScheduleStudy,
  water_fixtures:fixtureStudy, water_layout:waterLayout,
  ceiling_grid:ceilingGridStudy, shared_wall:wallPairStudy, office_concept:officeStudy, project_intake:projectIntakeStudy, project_sheets:projectSheetsStudy, project_sequence:projectSequenceStudy, ...call, ...data, ...zones, air_layout:airLayoutStudy, hydronic_plan_duty:hydronicPlan, air_runout:runoutStudy, slot_approach:slotApproachStudy, supply_sketch:supplySketchStudy, supply_tree:supplyTreeStudy, duct_sketch:ductSketchStudy, tag_fit:tagFitStudy, duct_shift:ductShiftStudy, duct_fit:ductFitStudy, duct_band:ductBandStudy, duct_taps:ductTapsStudy, return_tree:returnTreeStudy, duct_tree:ductTreeStudy, terminal_feed:terminalFeedStudy, service_access:accessStudy, pipe_isolation:isolationStudy, pipe_endpoints:pipeEndpointsStudy, pipe_drops:dropStudy, lighting_grid:lightingStudy, air_balance:balancingStudy, air_floor:airFloorStudy, data_display:displayStudy, zone_suite:suiteStudy };
type Method = keyof typeof methods;
type Row = Record<string, unknown>;

export const DESIGN_STUDY_TOOL = {
  type: "function",
  name: "operator_design_study",
  deferLoading: true,
  description: "Study preliminary project sources and levels (project_intake), plotted sheet registers (project_register), plumbing tags and schedule evidence (fixture_schedule), linked fixtures and host markers (water_fixtures), cold-water floor trees (water_layout), page fit and drawing order (project_sheets), milestone dependencies (project_sequence), dry office proposals (office_concept), whole-tile extents and coordination (ceiling_grid), opposing boxes (shared_wall), nurse call (call_), data rough-in (data_), thermal zoning (zone_), service clearance (service_access), water isolation (pipe_isolation), provisional disconnected runs (pipe_endpoints), coil maps (pipe_drops), air-device layout (air_layout), low-pressure round branches and necks (air_runout), scheduled coil demand by branch (hydronic_plan_duty), supply planning (supply_sketch, supply_tree, terminal_feed), distribution and fitting checks (duct_tree, return_tree, duct_sketch, duct_taps, duct_band, duct_fit, duct_shift, tag_fit, slot_approach), direct illuminance (lighting_grid) or dedicated manual damper service (air_floor for inventory, air_balance for details) using measured evidence. Send method only to get the precise item schema and units. Send independent items in order, optionally with common nonoverlapping fields in shared. For air_layout send one air_context, optional matching ceiling_context, then optional complete host air_catalog pages in readOperationIds. Use ordered readOperationIds for one complete split series (zone_rooms then optional zone_envelope for zone_layout, or zone_trace), for disjoint call_plan room surveys with shared criteria, for data_display profiles, for call_route sightlines or for call_entry and zone_suite door studies. Use the exact operation ID of an operator_survey_design room_context read for call_inventory, data_inventory or call_plan (include shared.setting, optional shared.rows, shared.legend and shared.marks), or zone_rooms for zone_layout. Pass method with readOperationId for a current authorized C# read in this task returning JSON {schema:'operator.design-input.v1',method,items,shared?}. No caller file paths, model read, edit, code determination or verification. A successful calculation does not establish service or compliance.",
  inputSchema: {
    type: "object", required: ["method"], additionalProperties: false,
    properties: {
      method: {type:"string", enum:Object.keys(methods)},
      items: {type:"array", minItems:1, maxItems, items:{type:"object", maxProperties:maxFields}},
      shared: {type:"object", maxProperties:maxFields},
      hardware: {type:"object", maxProperties:7, description:"call_aperture with a current openings readOperationId. Supply all item fields except survey. Get the item schema with method only."},
      schedule: {type:"object",additionalProperties:false,required:["scope","revision","rows"],
        description:"data_catalog with room_context reads only. Provide scope, revision and the complete set of applicable schedule rows per the data_catalog item schema.",
        properties:{scope:{type:"string"},revision:{type:"string"},rows:{type:"array",maxItems:512,items:{type:"object"}}}},
      resultOffset: {type:"integer", minimum:0, maximum:4095, description:"For zone_layout, zone_trace or data_catalog retained reads only. Use the returned next with unchanged read IDs to view another result page. Omit offset in the original measurement."},
      iesAttachmentIds: {type:"array",minItems:1,maxItems:4,uniqueItems:true,items:{type:"string",pattern:"^[A-Za-z0-9_-]{1,160}$"},
        description:"lighting_grid on Desktop only. Current task .ies upload IDs in order. Also supply shared fixtures and pointsFt only. Fixture source is ies/1 for the first ID, ies/2 for the next."},
      readOperationId: {type:"string", minLength:1, maxLength:512},
      layoutReview: {type:"object",maxProperties:4,required:["scope"],description:"Only for zone_layout on retained reads. Supply the review object from the zone_layout item schema, starting with {scope}. Reuse the exact reads to review the measured roster and proposed thermostat choices without retyping areas or physical counts. When paging set layoutReview.fingerprint to the returned review fingerprint and keep choices unchanged."},
      controlReadOperationId: {type:"string",minLength:1,maxLength:512,description:"Optional zone_layout office comparison only. Supply one current zone_controls read for the compared offices, alongside zone_rooms and zone_envelope readOperationIds. Eight reads total."},
      readOperationIds: {type:"array", minItems:2, maxItems:8, uniqueItems:true, items:{type:"string", minLength:1, maxLength:512}}
    }
  }
} as const;

// When the valve is a supplied source, avoid the full survey of existing
// isolation valves unless the user also asks for it. Likewise an office
// concept already covers co-located plates, not a full telecom inventory.
function isolationFocus(request:string){
  const source=/\bfrom\s+(?:(?:our|a|an|the|this|existing|known|floor|verified|confirmed|cold|water|dcw|main)\s+){0,6}valve\b/i.test(request);
  const isolation=/\b(?:valves|isolat\w*|sectionaliz\w*|shut[ -]?off|serviceability|access\w*|audit|missing|add|insert)\b/i.test(request);
  if(source&&!isolation&&distributionGuidance(request).includes("water_layout"))return "";
  return isolationGuidance(request);
}
function telecomFocus(request:string){
  if(/\boffices?\b/i.test(request)&&/\b(?:mechanical|mep|hvac|diffusers?|lights?|lighting)\b/i.test(request)&&
    /\bpower and data\b/i.test(request)&&coordinatedLayoutGuidance(request)&&
    !/\b(?:telecom\w*|inventory|survey|network|rough[ -]?in|catalog|jacks?|schedule|compare|audit|drops?|cabl\w*|data (?:points?|outlets?|devices?))\b/i.test(request))return "";
  return dataGuidance(request);
}

function asksForConnection(text:string):boolean {
  return /\b(?:reconnect|connect|hook(?: (?:them|it|the [a-z]+))? up|tie (?:in(?:to)?|(?:them|it) in)|tie up)\b/.test(text);
}
function terminalAirConnection(request:string):boolean {
  if(deviceBoxHookup(request))return true;
  const s=request.toLowerCase().replace(/[-\u2010-\u2015]/g," ").replace(/\s+/g," ");
  return /\b(?:vavs?|atus?|terminal (?:units?|box(?:es)?))\b/.test(s) && asksForConnection(s)
    && !/\b(?:do not|don['’]t|read only|review only|plan only|pipes?|piping|hydronic|coils?|chilled|water|plumbing|controls?|stats?|thermostats?|wiring|electrical|circuits?|conduits?|power|data|bas|bms|schedule|tags?|parameters?)\b/.test(s);
}
function terminalPlacement(request:string) {
  const task=request.replace(/[-\u2010-\u2015]/g," ");
  const hasUnit=terminalAirConnection(task)||/\b(?:vavs?|terminal (?:units?|boxes|box)|atus?)\b/i.test(task)||
    (/\b(?:terminals?|boxes|box)\b/i.test(task)&&
     /\b(?:supply|ducts?|ductwork|discharges?|airflow|medium pressure|low pressure|taps?|takeoffs?)\b/i.test(task)&&
     !/\b(?:junction|pull|electrical|receptacles?|panels?|conduits?)\b/i.test(task));
  // A box can be the destination of a water main without being moved.
  const serviceOnly=/\b(?:piping|pipes?|hydronics?|(?:h|hh|ch|dh)w[rs]?|(?:heating|chilled|hot|cold) water)\b/i.test(task)
    && !/\b(?:ducts?|ductwork|air distribution|air mains?|diffusers?|grilles?|inlet straights?|straight inlets?)\b/i.test(task)
    && !/\b(?:place|relocate|move|rotate|orient|site|position|install|locate|lay out)\s+(?:the |these |all |those |new )*(?:vavs?|atus?|boxes|terminal (?:units?|box(?:es)?))\b/i.test(task);
  if(serviceOnly||!hasUnit||
     (!terminalAirConnection(task)&&!/\b(?:layout|lay out|rout(?:e|ing)|locat(?:e|ion|ions)|plac(?:e|ement)|relocate|move|orient(?:ation)?|ducts?|ductwork|mains?|taps?|crossings?|offsets?|takeoffs?|double back|straighten|backtrack(?:s|ing)?|crooked)\b/i.test(task))||
     /\b(?:schedule|tag|labels?|air ?flow|sizing) only\b/i.test(task))return "";
  return "Plan each main takeoff, terminal and discharge together. Read the main and service area before choosing a site. Prefer the served side, off the main duct and pipe footprints, with service access from below. Face the inlet toward the main or make a clean quarter turn. Point the outlet toward or along the load. Avoid crossing back over a finite main. Check elevation at the tap. Size long feeds from design CFM and project pressure or velocity criteria. Use terminal_feed. Above six inlet diameters size upstream separately and keep the last three straight at inlet size unless project or manufacturer criteria differ. The inlet size controls the final straight, not the full run. On a floor, start with operator_survey_design terminal_review in groups of up to 16 placed units. Keep the same IDs for a quick check after repairs. Read finalStraightFt and feedDims. Round cut plus fitting chords excludes the tap and can understate bent length. Confirm borderline lengths, transitions and non-round sections. Compare taps, outlet IDs, inline items, bodies.hits and bodies.examples by owner. Distinguish resolved and new pairs even if the hit total falls. Group similar repairs. After conflicts, prioritize missing feeds on intact outlet trees and bare outlets on fed boxes. Count complete paths and newly served devices separately from taps. Investigate reported overlaps by both IDs and section before judging appearance. Do not declare clearance on a partial trace or unresolved check. Use terminal_fit for nearby candidates, starting with up to four boxes and limit 1. Give verified main_ids for unconnected boxes. Include the actual outlets in service_points for incomplete zones. Check every outlet against the proposed direction. Use tieIn for gross run to the first retained port and offsets. Preserve fitting room and water tees. Recheck changed coil pipes against nearby services separately. Protect dampers even in the fittings category. A system join can affect distant risers. Hold a protected merge and proceed with independent air work. Recheck required straight, actual clashes, ceiling and access. Preserve zone, water, controls, devices and tags. Before moving, check selected owners with GetDependentElements(null) in a bounded read. Verify IndependentTag.GetTaggedLocalElementIds() and Dimension.References against actual local owners. Note view, tag head, links and gaps. Empty dependencies cannot prove no annotations. Prove one complete move, then repeat and trace.";
}

export function designScope(request:string) {
  return [dropAdvice(request),terminalPlacement(request),hydronicGuidance(request),projectGuidance(request), registerGuidance(request), coordinatedLayoutGuidance(request), distributionGuidance(request), callGuidance(request), telecomFocus(request), zoneGuidance(request), airLayoutGuidance(request), runoutGuidance(request), slotApproachGuidance(request), ductTreeGuidance(request), supplySketchGuidance(request), balancingGuidance(request), lightGuidance(request), isolationFocus(request), endpointGuidance(request), accessGuidance(request)].filter(Boolean).join(" ");
}

export function designStudyGuidance(request:string, desktop:boolean) {
  const focus = designScope(request);
  const service = serviceGuidance(request);
  if (!focus) return service;
  return [
    ...(service ? [service] : []),
    focus,
    desktop ? "Use native__operator_design_study when available or describe and invoke operator_design_study." :
      "Use operator_design_study directly when available. This host calculator is outside the Revit route index.",
    ...(projectGuidance(request) || registerGuidance(request) || distributionGuidance(request) ? ["Use method only first for the current schema. Base conclusions on supplied scope and actual observations."] : (lightGuidance(request) || isolationFocus(request) || endpointGuidance(request) || accessGuidance(request)) && !balancingGuidance(request) && !zoneGuidance(request) && !callGuidance(request) && !telecomFocus(request)?
      ["Use operator_survey_design sources first to confirm model, phase and plan extent. Use a checked elevation band where levels are unreliable."]:
      balancingGuidance(request) && !callGuidance(request) && !zoneGuidance(request) && !telecomFocus(request)?
      ["Check operator_survey_design sources for link, level and phase. Use source 0 in the host. Compare terminal count and unresolved service with the active plan."]:
      ["For model work use operator_survey_design sources, rooms then room_context with the relevant focus, or zone_rooms for zoning. Reuse the full operation_id with operator_design_study readOperationId to avoid copying coordinates. Use section for obstacles and mount_face at the plate center for a local finish check. Verify actual faces in 3D, family offsets can add to insertion height. For custom work get the method schema first and return operator.design-input.v1 from a current C# read."]),
    "Never infer absence or clearance from a capped query. For custom reads report total hits before Take, then page or narrow to the location in question. Check linked transforms, phase, enclosure, duplicates and service side. If rooms are open, check for an unloaded shell. A closed_shell footprint cannot identify supporting walls. Keep project instructions, observed examples and verified requirements distinct.",
    "Review a rendered sample and exceptions when doing layout. Verify any edits independently. Stop at the requested stage with a concise account of what remains unresolved."
  ].join(" ");
}

function record(q:unknown):q is Row {
  return !!q && typeof q === "object" && !Array.isArray(q) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(q)) && Object.keys(q).length <= maxFields;
}

function bytes(value:unknown) {
  return Buffer.byteLength(JSON.stringify(value, (k,x)=>{
    if (["constructor","prototype","__proto__"].includes(k) ||
        typeof x === "number" && !Number.isFinite(x)) throw Error("Invalid study data");
    return x;
  }));
}

// Include retained context in the limit. Never discard the last objects to make a report fit.
export function boundedStudy<T>(result:T) {
  if (bytes(result)>maxReply) throw Error("Study result exceeds 24 KiB. Use a smaller scope or available page controls.");
  return result;
}

// Bind each function to its own parser at the point where the registry is built.
function bindStudy<T>(study:{note:string; input:z.ZodType<T>; calculate:(q:T)=>unknown; single?:boolean; maxBatch?:number}) {
  return {
    max:study.single ? 1 : study.maxBatch??maxItems,
    describe:()=>({
      note:study.note, itemSchema:z.toJSONSchema(study.input, { io:"input", target:"draft-7" }),
      limits:{ maxItems:study.single ? 1 : study.maxBatch??maxItems, expandedBytes:maxBytes, replyBytes:maxReply }
    }),
    run:(item:Row)=>{
      const q=study.input.safeParse(item);
      if (!q.success) {
        const msg=q.error.issues.slice(0,3).map(i=>i.path.join(".")+" "+i.message).join(". ");
        throw Error(msg.slice(0,360));
      }
      return study.calculate(q.data);
    }
  };
}

const bound = {
  project_register:bindStudy(projectRegisterStudy),
  fixture_schedule:bindStudy(fixtureScheduleStudy),
  water_fixtures:bindStudy(fixtureStudy),
  water_layout:bindStudy(waterLayout),
  ceiling_grid:bindStudy(ceilingGridStudy),
  shared_wall:bindStudy(wallPairStudy),
  office_concept:bindStudy(officeStudy),
  project_intake:bindStudy(projectIntakeStudy),
  project_sheets:bindStudy(projectSheetsStudy),
  project_sequence:bindStudy(projectSequenceStudy),
  service_access:bindStudy(accessStudy),
  pipe_isolation:bindStudy(isolationStudy), pipe_endpoints:bindStudy(pipeEndpointsStudy), pipe_drops:bindStudy(dropStudy),
  lighting_grid:bindStudy(lightingStudy),
  air_layout:bindStudy(airLayoutStudy),
  hydronic_plan_duty:bindStudy(hydronicPlan),
  air_runout:bindStudy(runoutStudy),
  slot_approach:bindStudy(slotApproachStudy),
  supply_sketch:bindStudy(supplySketchStudy),
  supply_tree:bindStudy(supplyTreeStudy),
  duct_sketch:bindStudy(ductSketchStudy),
  tag_fit:bindStudy(tagFitStudy),
  duct_shift:bindStudy(ductShiftStudy),
  duct_fit:bindStudy(ductFitStudy),
  duct_band:bindStudy(ductBandStudy),
  duct_taps:bindStudy(ductTapsStudy),
  return_tree:bindStudy(returnTreeStudy),
  duct_tree:bindStudy(ductTreeStudy),
  terminal_feed:bindStudy(terminalFeedStudy),
  air_balance:bindStudy(balancingStudy),
  air_floor:bindStudy(airFloorStudy),
  data_display:bindStudy(displayStudy),
  zone_suite:bindStudy(suiteStudy),
  call_backing:bindStudy(call.call_backing), call_side:bindStudy(call.call_side), call_functions:bindStudy(call.call_functions),
  call_entry:bindStudy(call.call_entry), call_fit:bindStudy(call.call_fit), call_aperture:bindStudy(call.call_aperture), call_inventory:bindStudy(call.call_inventory), call_plan:bindStudy(call.call_plan),
  call_pull:bindStudy(call.call_pull), call_wet_axes:bindStudy(call.call_wet_axes), call_wet_limit:bindStudy(call.call_wet_limit), call_route:bindStudy(call.call_route),
  data_catalog:bindStudy(data.data_catalog), data_station:bindStudy(data.data_station), data_inventory:bindStudy(data.data_inventory), data_transfer:bindStudy(data.data_transfer),
  data_service:bindStudy(data.data_service), data_rough_in:bindStudy(data.data_rough_in), data_reconcile:bindStudy(data.data_reconcile),
  zone_trace:bindStudy(zones.zone_trace), zone_layout:bindStudy(zones.zone_layout), zone_review:bindStudy(zones.zone_review), zone_economy:bindStudy(zones.zone_economy), zone_sensor:bindStudy(zones.zone_sensor),
  zone_landing:bindStudy(zones.zone_landing), zone_workpoint:bindStudy(zones.zone_workpoint), zone_split:bindStudy(zones.zone_split), zone_tags:bindStudy(zones.zone_tags)
} satisfies Record<Method,unknown>;

/** Calculations on supplied data only. No client, Revit handles or arbitrary file paths. */
export function analyzeDesignStudy(input:unknown) {
  if (!record(input) || Object.keys(input).some(k=>!["method","items","shared"].includes(k)) ||
      typeof input.method !== "string" || !Object.hasOwn(bound,input.method))
    throw Error("Choose a listed design method");
  const method=input.method as Method;
  const study=bound[method];
  if (!Object.hasOwn(input,"items") && !Object.hasOwn(input,"shared"))
    return {method,...study.describe(), ...(method==="project_intake" ? {
      retainedSurvey:"For host coordinate observations send a single project_coordinates host readOperationId, or ordered host then loaded instance readOperationIds. No shared fields. Use items separately for preliminary metadata checks. File identity and independent grid controls require separate confirmation."
    } : method==="fixture_schedule" ? {
      retainedSurvey:"Use one fixture_inventory readOperationId or two to eight complete ordered readOperationIds from one revision. Use the source level where reliable, checking inserts below the datum. Supply host first then direct links with mapped phases and matching datum or common host band_ft. shared.schedule and shared.page are optional. Compare inventory independently of service."
    } : method==="project_sheets" ? {
      retainedSurvey:"To review the active model only, supply five to eight sheet_inventory readOperationIds in section order (all sheets, titleblock_types, titleblocks, views and placements). Use items separately to study candidate paper boxes. Check actual geometry and rendered output independently."
    } : method==="air_layout" ? {
      retainedSurvey:"First air_context for 1–4 rooms and selected overlays, optional matching ceiling_context, optional air_catalog from offset zero through next=null. Use readOperationId for one, readOperationIds for 2–8. Optional shared:{host:{level,phase},catalog,policy,roomSettings:[{id,loads?,service?,policy?,openRef?,supports?}],finishes:[{id,kind,ref,grid?}]}. Use numeric source room or ceiling IDs here. For a linked room and catalog, supply verified host IDs. If giving an explicit catalog it replaces all automatic choices. Use null typeId without measured type evidence. Get actual duties by service with a source. Supply zeros only when explicit. For an unresolved preliminary service without a balance set service:{use,basis:'inferred',ref} with a brief reason and outstanding check. Never treat inference as measured evidence. Confirm an open ceiling by openRef. Check existing terminals and earlier placements before designing anew."
    } : method==="lighting_grid" ? {
      retainedSurvey:"For this Desktop task’s registered .ies files use {method,iesAttachmentIds,shared:{fixtures,pointsFt}}. Use ies/1, ies/2 etc. in ID order. Do not retype the file. Treat optics as unverified. Alternatively pass all current light_web pages in order with shared fixtures and pointsFt only. For each fixture use the exact source key source/typeId/field such as 0/123/cache. Treat both cache and project data as unverified until a separate optical review. Run scenes independently."
    } : method==="service_access" ? {
      retainedSurvey:"Pass current access_path operations in scope.sources order, repeating for each option. Include host 0 and all relevant sources. Supply shared device, scope and optionally minimumIn and options. For each option in shared.options supply only sideRef, branchRef, ceiling, ceilingRef or hatch as applicable. Use verified floor and underside service points. Clearance does not follow from a ceiling name alone."
    } : method==="pipe_drops" ? {
      retainedSurvey:"Use all pipe_drops survey page IDs in order and shared:{inventoryVerified,ref,tolerance:{planFt,verticalFt,ref},pairedDrops:{ref,maxSeparationFt,breakWithinIn},approvedTypes?,offset?}. Verify the source, level, service and competition before marking the inventory complete. Counts describe only local service intent. Review nonstandard system types and untraced ends. Never bridge the indicated gaps."
    } : method==="pipe_endpoints" ? {
      retainedSurvey:"Use readOperationIds for one complete pipe_branch series per service then all pipe_coils (both heating walks) or pipe_fixtures (domestic cold or hot or both) pages. Supply shared:{inventoryVerified,ref,tolerance:{planFt,verticalFt,ref},pairedDrops?:{ref,maxSeparationFt,breakWithinIn},rooms?,criteria?,breakWithinIn?,offset?}. Use breakWithinIn separately only without pairedDrops. With criteria specify valve body and clearances in inches to screen common spans. Mark verified only after confirming services, competition, source and phase. Use pairedDrops for documented diagrammatic heating stubs. Smaller cuts may be necessary. Treat intentional drops separately from possible broken pipes. No connections, load counts or edits."
    } : method==="pipe_isolation" ? {
      retainedSurvey:"Pass one pipe_branch readOperationId or ordered readOperationIds, complete pages for each verified service and feed in one document, phase, level and band. Confirm the water service, demand side and actual nearby endpoints. For returns trace against flow. Use optional shared criteria, evidence, rooms, access, targets, focus or offset. Never assume a partial trace rules out isolation."
    } : method==="air_runout" ? {
      retainedSurvey:"For an existing model pass one air_runouts readOperationId without overrides. Advance the survey to nextOffset. Verify ordinary louvered application from the type and room. Check held rows separately, including unclear connections, with air_branch."
    } : method==="air_floor" ? {
      retainedSurvey:"Use all air_floor survey IDs for one range in order. Check total, nextOffset, unlocatedInSource and cut. Use shared.confirmedTypes with source, typeId, role and ref once supported. Use readFaceRemarks only with verified project OBD convention. For priority cases use next as shared.start on the same pages. To show all terminals use report all. Use report connections for flex and rigid paths. Check specific cases using air_branch."
    } : method==="air_balance" ? {
      retainedSurvey:"Use the current air_branch readOperationId or all pages in ordered readOperationIds. Include scoped notes, evidence and clearances (criteria) in shared. Use shared.connectionRules with selected terminalIds and a cited rule only for verified flex permission, a stricter maximum or a rigid-only detail. The terminal unit balances one proven device unless project criteria supersede it (shared.singleUnitPolicy). For verified fitting or accessory types in these pages, shared.confirmedTypes accepts {source,typeId,role:manual or other,ref}. Use shared.readFaceRemarks=true to consider exact terminal type OBD remarks only after checking schedule applicability. Origins are in host feet. Confirm trace ends, applicable unit exceptions, schedule and installation access. Separate observed devices, open traces and proposed changes."
    } : method==="zone_trace" ? {
      retainedSurvey:"Pass readOperationIds for 2 to 8 current C# reads in order. Return {schema:'operator.design-input.v1',method:'zone_trace',series:'one unique survey ID',page:1,pages:2,shared:{},items:[{nodes:[...]}]}. Keep the same series, page count and shared settings. Measure each node once. Retain all ports across pages."
    } : method==="zone_suite" ? {
      retainedSurvey:"Pass readOperationId or 2 to 8 readOperationIds for disjoint room_context reads with focus call. Include patient room and toilet. A door can inform preliminary graphics only. Keep toilet service unresolved."
    } : method==="zone_layout" ? {
      retainedSurvey:"To review the same roster with the layout include layoutReview:{scope} on retained reads, or review:{scope} on a direct item. For a linked facade use zone_rooms followed by zone_envelope in one series. For a subset repeat the same room_ids on zone_envelope. For offices supply controlReadOperationId from zone_controls on the same rooms and revision to check task chairs (8 reads total). For floors over 32768 characters, pass method with readOperationIds for 2 to 8 current C# reads in order. Return {schema:'operator.design-input.v1',method:'zone_layout',series:'one unique survey ID',page:1,pages:2,shared:{floor,...other common settings},items:[{rooms:[...]}]}. Number pages from 1. Keep the same series, page count and shared settings. Measure each room once. Hold incomplete scopes."
    } : method==="zone_sensor" ? {
      retainedSurvey:"Pass one zone_controls readOperationId for up to four rooms. Returns tentative points or holds, measured internal partitions, entry and heat evidence. Recheck actual movement, heat, height, mounting and access."
    } : method==="call_plan" ? {
      retainedSurvey:"Before detailed layout, supply readOperationId for one room_context with focus call, and shared:{setting,rows?,legend?,marks?}. Get a preliminary service list for the surveyed rooms. For repeating suites use 2 to 8 disjoint readOperationIds instead, same source, level and phase, at most 64 rooms. Groups summarize identical service decisions. Check individual room anchors, exceptions and surveys. Keep distinct functions at shared positions. Do not supply items or existing devices in this mode. Confirm assumptions, reconcile the actual devices and verify placements separately."
    } : method==="call_route" ? {
      retainedSurvey:"For a conservative sample check use readOperationId or 2-8 readOperationIds from sightlines with the same walk, source and settings. Add shared:{group,source,pathBasis,rangeFt,barriers,indicators}. List one indicator per target in read order without xyFt or heightFt. Contact with any model surface including glass counts as a possible obstruction. For continuous intervals use explicit items and verified barriers separately."
    } : method==="call_entry" ? {
      retainedSurvey:"Use readOperationId for one complete room_context or readOperationIds for 2 to 8 matching room_context surveys. Include the patient and any connecting vestibules with focus call. To add a corridor outline alone, pass room_context with its room_ids and element_ids of the previously measured connecting doors, no focus. Reuse one corridor outline across batches with a matching door in each. Extra doors to rooms outside this batch are ignored. To screen a dome footprint include one ceiling_context covering the same corridor room IDs in readOperationIds and shared:{radiusIn} for at least half the device diagonal plus edge allowance. Tests up to 12 inches along the same axis. Check soffits, mixed sources and other devices. Recheck alternative paths and scope."
    } : method==="call_backing" ? {
      retainedSurvey:"Use the current panel_faces readOperationId for an insertion check. With verified assembly dimensions supply measured items and spanIn instead. The three finish samples cannot verify continuous structural support."
    } : method==="call_aperture" ? {
      retainedSurvey:"With a current openings readOperationId pass hardware containing the item fields except survey. Test one verified mounting layer and hardware envelope at a time. A survey is geometry only."
    } : method==="data_display" ? {
      retainedSurvey:"With readOperationId or 2 to 8 readOperationIds for disjoint room_context surveys (data or all), include shared:{source,profiles,plateIn,reachIn}. Confirm service and screen dimensions by actual type before grouping. Use originFt and inward to inspect actual support. Null edgeOwner needs another host search. Review exclusions, duplicates across batches and changes to preferred AFF."
    } : method==="data_catalog" ? {
      retainedSurvey:"With a current room_context readOperationId or 2 to 8 readOperationIds from one source, level and phase, add schedule:{scope,revision,rows}. Send the complete matching schedule for each batch. Reuse resultOffset=next. Use items instead to include verified codes or more observations. Deduplicate source IDs across batches."
    } : method==="call_inventory" || method==="data_inventory" ? {
      retainedSurvey:"Pass the operation ID of a current operator_survey_design room_context read as readOperationId. Check the focus, screened and excluded counts. Verify mounting side, proximity and cross-source equipment separately."
    } : {})};
  const shared=Object.hasOwn(input,"shared") ? input.shared : {};
  const items=input.items;
  if (!record(shared) || !Array.isArray(items) || !items.length || items.length > study.max ||
      bytes(input)+(items.length-1)*bytes(shared) > maxBytes)
    throw Error("Supply 1 to "+study.max+" items within 256 KiB expanded");
  // A worktop can serve several seats. Reusing a seat or an endpoint in
  // two positions of one room would double-count service in a batch.
  const assigned=new Set<string>();
  if(method==="air_layout"){
    const rows=airBatch(items.map((item,i)=>{
      if(!record(item)||Object.keys(item).some(k=>Object.hasOwn(shared,k)))throw Error("Use separate item and shared fields at index "+i);
      return {...shared,...item};
    }));
    return boundedStudy({method,rows,scope:"Preliminary distribution. Verify balancing, ventilation, throw, sound, support and placement separately."});
  }
  const rows=items.map((item,i)=>{
    if (!record(item) || Object.keys(item).some(k=>Object.hasOwn(shared,k)))
      throw Error("Supply separate item and shared fields at index "+i);
    try {
      const complete={...shared,...item};
      const result=study.run(complete);
      if (method==="data_station" && items.length>1) {
        const station=data.data_station.input.parse(complete);
        const claim=(key:string,kind:string)=>{
          const k=JSON.stringify([station.room,kind,key]);
          if (assigned.has(k)) throw Error("Use each "+kind+" once within a room across the batch.");
          assigned.add(k);
        };
        claim(station.station,"station");
        for (const s of station.services) claim(s.endpoint,"endpoint");
      }
      return result;
    }
    catch(e) {
      const reason=e instanceof Error ? e.message.slice(0,360) : "Check measurements";
      throw Error("Check "+method+" item "+i+". "+reason);
    }
  });
  return boundedStudy({method,rows,scope:"Preliminary study of supplied inputs. Verify sources, applicability, and actual placements separately."});
}
