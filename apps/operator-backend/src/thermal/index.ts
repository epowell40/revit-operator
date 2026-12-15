import { zoneEconomy } from "./economy.js";
import { zoneReview } from "./review.js";
import { workpointStudy } from "./workpoint.js";
import { layout } from "./layout.js";
import { sensor, split, tags } from "./components.js";
import { trace } from "./trace.js";
import { landingStudy } from "./landing.js";
import { layoutSchema, sensorSchema, splitSchema, tagSchema, traceSchema } from "./schema.js";

export const studies = {
  zone_review:zoneReview,
  zone_economy:zoneEconomy,
  zone_layout: {
    note:"Propose preliminary control zones and unsized terminal centers for one measured floor or service area. Supply actual host XY room boundaries with stable unique IDs. Include interior as exposure [] only when confirmed. Unknown exposure prevents sharing. Check disputed facade lines with occupied sides. Keep one phase and option. Preserve served rooms and marks. A reviewSupport count is included in the placeholders. Do not deduct or combine without service evidence. Repeat unchanged with offset=next for more rows. Tint indices distinguish neighbors. Compare shareMode individual and like_use first. open_bays is an explicit alternative for documented open staffed stations with confirmed interior air-handler and compartment evidence. Use measured with contacts.links for checked office partitions and desk or aisle openings. Confirm departments unless explicitly studying unresolved groups. Compare office work positions with controlReadOperationId or verified taskSeats. Use zone_sensor separately. Include review:{scope} to check the full roster in this call. Repeat unchanged with review.basis and review.ttRooms for a justified sensing-room change. For later pages include review.fingerprint. No inferred physical counts.",
    input:layoutSchema, calculate:layout, single:true
  },
  zone_split: {
    note:"Sketch two control regions in one open room at a project-supplied depth from a single straight exterior face. Recheck exposure, use separate IDs and prevent merging in zone_layout. Multiple terminals can also share one zone without splitting.",
    input:splitSchema, calculate:split
  },
  zone_sensor: {
    note:"Screen a TT candidate in a representative room. Provide actual interior opaque wall faces in the same host coordinates, entry points and obstacle boxes including door swing and heat sources. Use measured counters plus explicit counterStudy limits only for a conditional alternative. Returned XY is on the room face. Verify host, elevation and clear access in the model.",
    input:sensorSchema, calculate:sensor
  },
  zone_landing:landingStudy,
  zone_workpoint:workpointStudy,
  zone_trace: {
    note:"Trace observed supply branches for existing service or independent checks only. Read active physical HVAC connectors through connected peer owners, retaining both directions and open ports. Unit is a serving terminal. Outlet is a supply diffuser. Path is a single-channel duct, fitting, flexible duct or accessory. Stop at equipment and uncertain channels as boundary. Keep upstream inlet references. Read FLOW and outlet CFM separately. Repeat with offset=next or focusOutlet. No reference data in a blind proposal.",
    input:traceSchema, calculate:trace, single:true
  },
  zone_tags: {
    note:"Preview sensor label updates against serving terminal element identities, including explicit reassignments. Probe the actual tag-driving parameter. Provide labelValue when it differs from the schedule mark, or null for unknown. Use stable element IDs and label content without the TT symbol. Review all holds. No model writes or background synchronization.",
    input:tagSchema, calculate:tags, single:true
  }
} as const;

export function guidance(request:string):string {
  const q=request.toLowerCase().replace(/[-_]/g," ");
  const controls=/\b(?:thermostats?|temperature (?:sensors?|transmitters?)|tt (?:tags?|labels?|sensors?|locations?))\b/.test(q);
  const equipment=/\b(?:vavs?|vav boxes|air terminal units?|terminal units?)\b/.test(q);
  const zoning=/\b(?:thermal|temperature|hvac|mechanical|vav|thermostat|temp(?:erature)? control|comfort) zon(?:e[sd]?|ing)\b/.test(q)
    || /\bzon(?:e[sd]?|ing)\b.{0,60}\b(?:thermal|temperature|hvac|vavs?|thermostats?)\b/.test(q);
  const assignment=/\b(?:propos\w*|plans?|lay(?:\s+out|outs?)|design\w*|preliminary|group\w*|prepare|create|draft|generate|draw|sketch|assign\w*|map|distribut\w*|schemat\w*|first (?:pass|cut|draft)|rough (?:in|out)|how (?:would|should|could) (?:you|we|i))\b/.test(q);
  const share=(controls || equipment) && /\b(?:share (?:an? |the same )?(?:vav|thermostat|temperature (?:sensor|transmitter)|air terminal unit)|on (?:a single|one|the same) (?:vav|thermostat))\b/.test(q) &&
    (assignment || /\b(?:should|could|can|would you|which (?:rooms|spaces) to)\b/.test(q));
  const economy=(zoning||controls||equipment) && /\b(?:cost|econom(?:y|ize|ical)|sav(?:e|ings?)|combin\w*|merg\w*|consolidat\w*|few(?:er|est)|too many|reduc\w*|optimi[zs]\w*)\b/.test(q)
    && /\b(?:zon(?:es?|ing)|controls?|thermostats?|count|share|quantit\w*|boxes|terminal units?)\b/.test(q);
  const scope=share || economy || (zoning && assignment) || /\bzone (?:this|the|these) (?:floor|wing|rooms?|area|level|building)\b.{0,50}\b(?:hvac|thermally|vavs?)\b/.test(q);
  if(!scope && !(controls && /\b(?:sync\w*|rename|reassign\w*|labels?)\b/.test(q)) && /\b(?:trac\w*|serv(?:e[ds]?|ing|ice)|connected|feeds?|downstream)\b/.test(q)
    && /\b(?:vavs?|air terminal units?|supply diffusers?|supply outlets?|terminal units?)\b/.test(q))
    return "Trace existing supply branches with operator_design_study zone_trace. Read both sides of connected physical HVAC ports, active phase, airflow direction, unit and diffuser ownership, observed FLOW and room containment. Stop at equipment, mixed channels and unknown boundaries. Keep partial paths, negative or missing flows and unplaced outlets unresolved. Do not infer design service from a tag head or a nearby duct.";
  if(!scope && controls && equipment && /\b(?:associate|sync\w*|rename|reassign\w*|orphan\w*|labels?|linked?)\b/.test(q))
    return "Use operator_design_study zone_tags to preview TT labels against confirmed serving terminal IDs. Preserve native tags. Probe the actual tag-driving parameter in a reversible family test and re-read the result. Mark may not drive the text. Check renamed, reassigned or missing equipment before relying on a label. It does not persist associations.";
  if(!scope && controls && !equipment && /\b(?:propos\w*|lay(?:\s+out|outs?)|plan|choose)\b/.test(q)
     && /\b(?:locations?|placements?|positions?|points?|walls?|sites?|lay\s+out)\b/.test(q))
    return "Use operator_survey_design zone_controls then operator_design_study zone_sensor with its readOperationId to compare interior opaque wall spans in the requested control room. Measure entry and door swing, glazing, same-side obstructions, cabinets, heat and access. Inspect the leader end and confirm the serving unit before moving a TT. Use zone_landing for a difficult measured section and entry path. Keep any counter alternative conditional.";
  if(!scope && zoning && /\b(check|compare|review|evaluate|assess|audit|grade|qc)\b/.test(q))
    return "Use operator_design_study zone_review on the complete requested room roster and control memberships. Check each priority and corner room independently. Compare confirmed exposure, AHU, department, duty and smoke compartment boundaries. Verify room shapes with life-safety and fire protection plans. Keep unknowns separate from violations, and separate thermostat totals from terminal counts.";
  if(!scope && !(controls && equipment && assignment))return "";
  return [
    "For preliminary thermal zoning, start with the current phase, rooms, host and link transforms, shell, doors, ceilings, existing service and marks. Inspect the actual schematic AHU, smoke and department plans, hours, pressure, airflow control and owner priorities. State gaps.",
    "Use operator_design_study zone_layout with measured loops and exposures. Include wide open room separators, patient toilet doors and checked boundaries. Verify staffed stations with a work surface, seating and project examples. For supported control points use nursing and disposition serve. For a projecting desk use zone_workpoint to check only the facing bay in a circulation space. No automatic merge. An outlet outside the desk polygon may serve that bay. Enable reviewSupport to flag possible double counts in interior storage and open circulation. Use zone_trace for existing service or an independent check before combining or dropping units. Keep reference layouts out of a blind proposal. A TT head can be remote from its leader end. Find specific rooms with operator_survey_design rooms and room_numbers. For a small area use zone_rooms page 1, zone_envelope page 2 in a two-page series with one floor_number. Repeat the requested room_ids on zone_envelope for a small scope and give shell_source for a separate facade. Let Revit map the phase. Specify shell_phase only when verified in the shell. Pass all ordered readOperationIds to zone_layout. Use envelope_complete only after verifying link, phase and surrounding context. Inspect possible bearings and hold uncertain mergers. Keep IDs and order stable across retained read packets. Keep perimeter and interior apart. Confirm dedicated clinical uses, smaller office and infusion groups and important control rooms. Before sharing office controls, compare task chairs and equipment. Include the zone_controls ID as controlReadOperationId with the room and envelope reads. A manager and a shared office can need separate controls. Treat 500 ft² per terminal as an adjustable planning average. Review large open rooms with zone_split only at a justified depth. Multiple units can share a control.",
    "When discussing controls, even in chat, first survey zone_controls in sets of up to four rooms. Use zone_sensor with its readOperationId to check approach, entry, openings, connected rooms and heat sources. Explain a hold and give an alternative or an area to investigate. A clear strip on a wall alone cannot establish access. Decide whether physically open support rooms share a control, even where their sources of ventilation differ. Keep separate uses, exposure, loads and responsible departments in view. State a recommendation, who controls it and what would change it. Avoid assigning a box merely because a room has a number. For difficult spots use zone_landing with measured sections, clearances, door swings and paths. Include physical equipment, distinguish a thin finish from obstruction, and check room-side geometry including mesh sections and door swings when family bounds span a partition. Inspect counter tops and use counterStudy only with verified dimensions and stated assumptions. Hold unclear TT placements. Probe the actual tag-driving parameter in a reversible family test. Check IDs with zone_tags. Prefer a physical control on a measured face, with a stable link to its serving terminal and native equipment tag. Check location and Schedule Level as well as displayed text. Retarget the tag when changing service. A copied designation alone goes stale. Prefer near entries clear of swings, glazing, cabinets and heat. Show muted regions on piping or TZ/MZ plans with legible TT and matching marks. Preview first. If modeling is requested use existing family conventions and distinct unsized 6 or 8 inch placeholders with zero if supported, else flag default flow. Use the explicit Level overload for level-based equipment. Check the associated level, actual inlet size, minimum flow and reported flow independently. A zero minimum can leave a nonzero default. Protect existing equipment and exclude all placeholder flows from design totals.",
    "For patient toilet graphics use room_context with focus call on the toilet and patient room, then zone_suite with readOperationId or readOperationIds. Match current source and room keys. Keep service open and preserve zone membership and terminal counts.",
    ...(economy||zoning?["For a lower-count comparison use zone_economy with scope and the complete measured or individual layout. Reuse its basis with checked contacts. Keep uncertain transfers conditional. Compare both complete rosters with zone_review before proposing changes."]:[]),
    "Compare shareMode individual versus like_use. Use open_bays only on verified open staffed areas alongside interior circulation in one air-handler and smoke area. For measured desk or aisle openings and office partitions use shareMode measured with contacts.links. Include side returns, identify the primary front and check adjacent geometry. Doors and proximity alone are insufficient. Require confirmed departments for sharing. An explicit studyUnknownDepartment comparison is conditional only. Add review:{scope} to zone_layout for each option. This runs zone_review directly on every measured area, including holds. Preserve scope and basis for exact membership TT room changes. Use standalone zone_review for other memberships. Omit physical sensor counts unless observed. Separate priority, corner, exposure, smoke and department decisions. Reconcile zones, scheduled units and area per terminal. Inspect rendered typical and unusual cases, holes, holds and all associations. Stop for review before loads, duct layout and final service access or orientation."
  ].join(" ");
}
