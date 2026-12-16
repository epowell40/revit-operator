import { catalog } from "./catalog.js";
import { inventory } from "./inventory.js";
import { reconcile } from "./reconcile.js";
import { roughIn } from "./rough_in.js";
import { serviceLabelTask, serviceStudy } from "./service.js";
import { station } from "./station.js";
import { transfer } from "./transfer.js";

export const studies = {
  data_service: serviceStudy,
  data_inventory: inventory,
  data_catalog: catalog,
  data_reconcile: reconcile,
  data_station: station,
  data_transfer: transfer,
  data_rough_in: roughIn
};

export function guidance(request: string): string {
  const text = request.toLowerCase().replace(/[-_]/g, " ");
  const scope = /\b(data (?:rough ?ins?|outlets?|jacks?|drops?|boxes|points?|and power|with power|with receptacles?|for|to|connections?|cabling|ports?)|power and data|telecom(?:munications)?|structured cabling|network (?:drops?|outlets?|jacks?|cabling|connections?)|low voltage|ethernet|cat ?[56]a?)\b/;
  const task = /\b(lay ?out|design|first (?:pass|cut|draft)|sketch|draft|coordinate|rough ?in|plan|provide|survey|inventory|identify|propose|locate|place|need|add|show|find|connect|check)\b/;
  if (!scope.test(text) || !task.test(text) || serviceLabelTask(text)) return "";
  if (/\blow voltage (?:lighting|lights?|power|transformers?|distribution|panels?)\b/.test(text) && !/\b(?:data|network|telecom|ethernet)\b/.test(text)) return "";
  if (/\b(one|single|this|that|selected)\s+(?:existing\s+)?(?:data|network|telecom|low voltage|ethernet)\s+(?:jack|box|outlet|point|drop)\b/.test(text)) return "";
  return [
    "For data rough-in, confirm the requested scope. Inspect the active model, links, owner technology information, equipment schedules, legends and cropped plan/elevation examples. For attachments use operator_read_attachment. Verify actual sheet identity, one-based PDF page, responsibility matrix and future-work keynotes. Pair equipment leaders with room-book rows, including grouped room quantities and notes about host links and upgrades. Check phase, type switches and nested components.",
    "Use operator_design_study with data_inventory per physical endpoint. For an equipment schedule use data_catalog with the complete applicable rows and source-qualified equipment. Reconcile notes, duplicate endpoints and revisions before counting. Keep hardwired/wireless capability separate from a project service order. Use data_reconcile to find competing or missing locations for TVs, phones, computers with screens, printers, dispensing cabinets and specialist equipment. Check actual outlet function with data_service. Power alone does not prove data. Confirm cameras, Wi-Fi and access control with owner evidence.",
    "For repeated TVs or wall displays, confirm the actual type, screen extents, insertion and data duty. Run data_display on retained room_context reads with one profile per applicable type. Check the serving room, exposed support at originFt, missing types and exclusions. Separate future equipment and signage. Resolve competing positions before counting.",
    "Use data_station per physical work position. Inspect dividers, knee spaces and seats on long counters. Use a verified bay as data_reconcile side, distinct worktop and chair IDs, and keep competing seats. Verify scale in the actual crop before converting pixels into feet. Without calibration keep visual associations provisional and omit distances. For a desk phone and computer, check competing pairs with data_reconcile. Use seatedRoughIn only with local policy or examples, verified access, a common worktop and one unique task chair per position. Use seatDirection:null when facing is unknown or estimated. A worktop bend alone cannot establish separate positions. Preserve both duties when a provisional shared box is supported. Track port assignments separately. Check unscheduled generic models like pneumatic tube stations and distinguish signage from ordinary computer screens. Verify separate monitoring at refrigerated equipment. Compare phone and display heights to plan-specific symbols.",
    "Use data_transfer mode project on registered equipment points and measured room-side spans to check ends, layers and openings before choosing a face. Prefer the measured readOperationId. Projection alone cannot confirm fit. For typicals check exceptions, including items limited to one station. At angled counters, folded dividers or a failed plate check use operator_survey_design mount_options with the intended support first, nearby blockers and permitted reach. Do not assume an end cap from a bounding box. Check the selected point and normal with mount_face, including depth and other services. Use data_rough_in by face. Choose serve with measured serviceArea for flexible positions. Prefer matching power, while preserving confirmed working locations. Honor specific AFF, type and strict alignment instructions. For displays check the plate within the actual screen bounds, brackets and millwork. For conference or training rooms inspect furniture islands, technology plans, project floor-box details and power. Flag unsupported table service separately from equipment. Never infer counts from tables alone. Report whether each requested device has a usable data location on its serving side (for example behind its display). Report fine alignment with power and backing separately. Historical marks can be uncoordinated. Check pathway intent independently with pathwayCheck. Verify actual endpoint, clearance, route and edits visually. Compare detail and legend heights against physical model insertion and custom labels. Account for requested IDs once across service locations, holds and exclusions. Check the delivered rows against those IDs. Report grouped exceptions. Leave port counts, racks and full cabling outside rough-in unless specified."
  ].join(" ");
}
