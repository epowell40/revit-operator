import { inventory } from "./inventory.js";
import { reconcile } from "./reconcile.js";
import { roughIn } from "./rough_in.js";
import { station } from "./station.js";
import { transfer } from "./transfer.js";

export const studies = {
  data_inventory: inventory,
  data_reconcile: reconcile,
  data_station: station,
  data_transfer: transfer,
  data_rough_in: roughIn
};

export function guidance(request: string): string {
  const text = request.toLowerCase().replace(/[-_]/g, " ");
  const scope = /\b(data (?:rough ?ins?|outlets?|jacks?|drops?|boxes|points?|and power|with power|with receptacles?|for|to|connections?|cabling|ports?)|power and data|telecom(?:munications)?|structured cabling|network (?:drops?|outlets?|jacks?|cabling|connections?)|low voltage|ethernet|cat ?[56]a?)\b/;
  const task = /\b(lay ?out|design|coordinate|rough ?in|plan|provide|survey|inventory|identify|propose|locate|place|need|add|show|find|connect|check)\b/;
  if (!scope.test(text) || !task.test(text)) return "";
  if (/\blow voltage (?:lighting|lights?|power|transformers?|distribution|panels?)\b/.test(text) && !/\b(?:data|network|telecom|ethernet)\b/.test(text)) return "";
  if (/\b(one|single|this|that|selected)\s+(?:existing\s+)?(?:data|network|telecom|low voltage|ethernet)\s+(?:jack|box|outlet|point|drop)\b/.test(text)) return "";
  return [
    "For data rough-in, confirm the requested scope. Inspect the active model, links, owner technology information, equipment schedules, legends and cropped plan/elevation examples. For attachments use operator_read_attachment. Verify actual sheet identity, one-based PDF page, responsibility matrix and future-work keynotes. Pair equipment leaders with room-book rows, including grouped room quantities and notes about host links and upgrades. Check phase, type switches and nested components.",
    "Use operator_design_study with data_inventory per physical endpoint. Keep hardwired/wireless capability separate from a project service order. Use data_reconcile to find competing or missing locations for TVs, phones, computers with screens, printers, dispensing cabinets and specialist equipment. Power alone does not prove data. Confirm cameras, Wi-Fi and access control with owner evidence.",
    "Use data_station per physical work position. Compare against actual knee spaces when labels drift across a long counter. Separate stations, unresolved sharing and port counts. Check unscheduled generic models like pneumatic tube stations and distinguish signage from ordinary computer screens. Verify separate monitoring at refrigerated equipment. Compare phone and display heights to plan-specific symbols.",
    "Before data_transfer check typical exceptions, including items limited to one station. Test actual room-side surfaces. Use data_rough_in by face for existing service and power alignment at the same height or an authorized stack. Check pathway intent independently with pathwayCheck. Evaluate service first. A plausible outlet behind the intended display on its serving side can serve it even far from an example mark. Count missing and unresolved endpoints, extras and coordination issues separately. Verify clearance, route and edits visually. Compare detail and legend heights against physical model insertion and custom labels. For face-based devices verify Schedule Level and height fields against geometry after regeneration. Plot at the intended detail and scale. If marks overlap, try separate discipline views or tested symbolic offsets and recheck that the solids stayed put. Report grouped exceptions. Leave port counts, racks and full cabling outside rough-in unless specified."
  ].join(" ");
}
