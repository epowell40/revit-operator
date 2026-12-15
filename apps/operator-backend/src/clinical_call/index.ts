import { callFunctionsStudy, callFunctionsGuidance } from "./functions.js";
import { sideStudy, sideGuidance } from "./side.js";
import { callAperture } from "./aperture.js";
import { backingStudy } from "./backing.js";
import { callEntry } from "./entry.js";
import { callFit } from "./fit.js";
import { callInventory } from "./inventory.js";
import { callPlan } from "./plan.js";
import { callPull } from "./pull.js";
import { callRoute } from "./route.js";
import { callWetAxes } from "./wet_axes.js";
import { callWetLimit } from "./wet_limit.js";

export const studies = {
  call_backing: backingStudy,
  call_side: sideStudy,
  call_functions: callFunctionsStudy,
  call_inventory: callInventory,
  call_plan: callPlan,
  call_fit: callFit,
  call_entry: callEntry,
  call_aperture: callAperture,
  call_pull: callPull,
  call_wet_axes: callWetAxes,
  call_wet_limit: callWetLimit,
  call_route: callRoute,
};

export function guidance(request: string): string {
  if (!/\b(?:nurs(?:e|ing)[\s-]*call|patient[\s-]*call|bath(?:room)?[\s-]+(?:emergency[\s-]+)?pull|call[\s-]+(?:dome|cord|station|lights?))s?\b/i.test(request))
    return [sideGuidance(request),callFunctionsGuidance(request)].filter(Boolean).join(" ");
  // A follow-up like "list the duties" or "do not move anything" does not
  // cancel an explicit service schedule. Keep edits to an existing schedule narrow.
  const preparingSchedule=request.split(/[.?!;\n]/).some(clause=>
    /\b(?:prepare|produce|assemble|make|build|develop|outline|draft|create|propose)\b[^.!?;]{0,180}\b(?:schedules?|provisions?|dut(?:y|ies)|matrix|requirements?|device (?:lists?|allocation)|room[ -]by[ -]room)\b/i.test(clause)
    && !/\b(?:format|sort|filter|columns?|rename|reorder|export|existing (?:nurse[ -]call )?schedule|copy|duplicate)\b/i.test(clause));
  const planning=/\b(?:design|lay[\s-]*out|plan|first[\s-]+(?:pass|cut|draft)|sketch|draft|coordinate|provide|propose|assess|evaluate|review|audit|check|verify|coverage|reach|visibility|sight[\s-]*lines?|throughout|whole|all)\b/i.test(request);
  const narrow=/\b(?:tag|retag|rename|renumber|relabel|move|delete|hide|select|count|list)\b/i.test(request) &&
    !/\b(?:design|lay[\s-]*out|coordinate|coverage|visibility|reach|sight[\s-]*lines?)\b/i.test(request);
  if(!preparingSchedule&&(!planning||narrow))return callFunctionsGuidance(request);
  return [
    sideGuidance(request), callFunctionsGuidance(request),
    "For nurse call check linked scope, phase, room use, beds, headwalls, plumbing, staffed receivers and call groups. Compare legends, typicals, architectural elevations and specific mounting details. When keys differ by audio or controls, seek one comparable project plan or vendor example for that use before choosing. Record the source and any uncertainty. A menu of symbols alone cannot select a variant. For secure care keep patient activation and staff assistance separate. Check the shower seat, rails, approach and the full range of curtain positions, including mounting tolerances. Search for pull cord, lavatory and shower. Resolve conflicts explicitly. Count nested boxes, annotations and overlapping views once per service. An exampleUse result for an unclassified isolation suite is a project comparison only. Confirm bed, entry, clinical use and special requirements before applying it.",
    "Verify facility type, adopted edition, authorized FGI rows and notes, owner criteria and exceptions. Label precedent and gaps. Check staff assist vs code blue, audio, wet rating, auxiliary jacks, bed connections and TV control by variant. Separate public-only from mixed patient toilets.",
    "Use operator_design_study with method alone for inputs. With host XYZ accessory bounds, use call_wet_axes on one continuous finished face. Include seats and the track proxy. For a pull, check the actual proposed center and height with their source. Match dimensions to the cord or station using extension lines in a detail crop. Nearby dimensions may locate other hardware. Distinguish checkReceipt from a suggested probe. Use section and mount_face to investigate physical fit. For an uncertain straight curtain in call_pull use fixture.curtainRange with signed offsetIn [low,high] bracketing zero, positive toward insideFt, evidence and source. Check actual opening, seat, controls and staff reach. Start with room_context focus call for each room group and call_plan with that readOperationId and shared:{setting,rows?,legend?,marks?}. For repeated suites send 2 to 8 disjoint readOperationIds together and resolve exceptions by group. Keep each member's actual anchors. Use rows for criteria, marks for typical services, accessories, common boxes and future provisions, and legend for type variants. Otherwise get a provisional sketch first. Record the service list and holds in the work plan before detailed geometry. Include unplaced work in the handoff. A partialLegend match is not a selection. Keep separate functions when boxes are shared. call_inventory finds positions. Explicit call_plan items reconcile existing services. call_fit registers verified typicals against independent controls. call_pull screens side walls, inside-curtain reach, staff approach and cord clearance. Check grab bars and accessories in section. With measured runs, use call_wet_limit to check the entire permitted plate range before shifting it. A projecting plate, a proven flush installation and unverified projection differ. Compare family and detail heights. Inspect plate and box solids independently. A custom distance from floor can add to the insertion Z. Use mount_face with measured plate size and clear_below_in to test the finished wall and actual cord strip. Check approach, curtain, rails, seats and hose separately. Flag any unconfirmed requirements. Use call_entry with the suite, connecting anteroom and corridor outlines. Check the corridor side and alternate doors. For ceiling domes include one ceiling_context for the corridor room IDs and shared:{radiusIn} covering the footprint and margin. Verify actual support and obstructions. Use call_route for continuous visibility scenarios from receiver to door dome through turns and doors. Test the walk and lens points with operator_survey_design sightlines. Reuse those reads with call_route and shared settings to flag sample gaps. Inspect materials, frames, doors and missed sources. Sampled views alone cannot establish continuity.",
    "For patient rooms check both electrical and technology details and a comparable room. An opaque generic model behind the bed can be a prefab headwall. Check the occupied side and finite wall spans with operator_survey_design panel_faces then call_backing by readOperationId. Verify panel width and openings. A nearby return or raw family facing alone cannot identify the host. Use operator_survey_design openings with the bed anchor_id for front cutouts instead of sampling solids. Read the face as viewed from the bed. Infer function from the project elevation, never a hole alone. Use call_aperture with the openings readOperationId and measured hardware for a through-mount fit check. Check trim, rear layers, throat and level against both elevation and family. Resolve one mismatch per verified assembly type before repetition. Distinguish a provisional study from an approved mounting decision.",
    "Prioritize the bedside station and emergency functions. Separate preliminary placements from holds. Verify side, mounting and associations on readback and a rendered sample. Group unresolved decisions by cause. Avoid unsupported system assignments, wiring and compliance claims.",
  ].join(" ");
}
