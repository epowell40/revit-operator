import { z } from "zod";
import { id } from "./inventory.js";

export const service = z.enum(["power", "data", "av"]);

export const familyEvidence = z.strictObject({
  role: z.enum(["outlet", "equipment", "annotation", "unknown"]).describe(
    "Use outlet for an independently identified serving box or jack. A load, screen, accessory or symbol is not a serving box."
  ),
  label: z.string().trim().min(1).max(420).optional().describe("Search hint only. Never used as evidence."),
  ports: z.array(z.string().trim().min(1).max(64)).max(64).nullable().describe(
    "All ElectricalSystemType names on this outlet or exact active type. Use [] for confirmed zero, null if unknown or truncated. Exclude circuit names and connected equipment."
  ),
  portCount: z.int().nonnegative().optional().describe("Total electrical ports when independently reported. Include it for capped reads."),
  disabled: z.array(service).max(3).optional().describe("Explicitly inactive functions on the selected instance or type. Do not treat missing parameters as off."),
  documented: z.array(z.strictObject({
    service,
    source: z.enum(["active_parameter", "legend", "detail", "schedule"]),
    ref: id.describe("Current evidence explicitly assigning this service to the exact box/type. An equipment order, name or nearby tag is insufficient.")
  })).max(3).optional()
});

type Evidence = z.infer<typeof familyEvidence>;
type Service = z.infer<typeof service>;
const power = new Set(["PowerCircuit", "PowerBalanced", "PowerUnBalanced"]);

// A candidate for a single duty, never a circuit, pathway or capacity check.
// A mixed plate may have both power and data. A generic communications port
// needs the applicable service designation before it can support either signal.
export function checkService(required: Service, family?: Evidence) {
  if (!family || family.ports === null) return { supported: false, basis: "uninspected" };
  if (family.role !== "outlet") return { supported: false, basis: "verify_outlet_role" };
  const { ports, portCount } = family;
  if (portCount !== undefined && ports.length !== portCount) return { supported: false, basis: "incomplete_ports" };
  if (family.disabled?.includes(required)) return { supported: false, basis: "inactive_service" };
  const typed = required === "power" ? ports.some(p => power.has(p)) : required === "data" && ports.includes("Data");
  if (typed) return { supported: true, basis: "typed_port" };
  const doc = family.documented?.find(d => d.service === required);
  if (doc && (!ports.length || (required !== "power" && ports.includes("Communication")))) {
    return { supported: true, basis: "documented_rough_in", ref: doc.ref };
  }
  if (doc) return { supported: false, basis: "resolve_conflict", ref: doc.ref };
  if (ports.length && ports.every(p => power.has(p))) return { supported: false, basis: "power_only" };
  return { supported: false, basis: "confirm_service" };
}

const input = z.strictObject({
  key: id.describe("Scoped candidate box or type ID."),
  required: service,
  family: familyEvidence
});

export const serviceStudy = {
  input,
  calculate: ({ key, required, family }: z.infer<typeof input>) => ({ key, required, ...checkService(required, family) }),
  note: "Check one duty per candidate before selection and again on placed instances. A documented rough-in represents box intent only. Distinguish AV from network data. Do not count a shared jack twice. No route, connection, capacity or authorization is established."
};

export function serviceLabelTask(text: string) {
  return /\b(?:data|power|network|a\/?v|telecom|low voltage)(?: (?:outlet|jack|point|device))? (?:legends?|schedules?|tags?|labels?|symbols?)\b/.test(text)
    && !/\b(?:behind|lay ?out|rough ?in|provide|mount|connect|install|design|coordinate)\b/.test(text);
}

export function serviceGuidance(request: string): string {
  const s = request.toLowerCase().replace(/[-_]/g, " ");
  if (!/\b(?:add|place|put|provide|install|mount|connect|coordinate|design|lay ?out|rough ?in|replace|propose|relocate)\b/.test(s)) return "";
  if (serviceLabelTask(s)) return "";
  const endpoint = /\b(?:tv['’]?s?|televisions?|displays?|screens?|monitors?|workstations?|computers?|printers?|projectors?|kiosks?|equipment|phones?)\b/;
  const signal = /\b(?:a\/?v|audio ?visual|hdmi|coax|ethernet|signal|(?:data|network) (?:outlets?|jacks?|drops?|connections?|box(?:es)?|ports?|plates?|rough ?ins?|for|behind|at|to))\b/;
  const pair = /\b(?:(?:power|receptacles?)\s*(?:and|with|[+&/,])\s*(?:data|network|signal|a\/?v)|(?:data|network|signal|a\/?v)\s*(?:and|with|[+&/,])\s*(?:power|receptacles?))\b/;
  const related = /\bdata\b/.test(s) && /\b(?:power|duplex|outlet|jack|receptacle)\b/.test(s);
  if (!pair.test(s) && !(endpoint.test(s) && (signal.test(s) || related))) return "";
  const coordinate = endpoint.test(s) && (pair.test(s) || related) && /\b(?:power|receptacles?|duplex)\b/.test(s);
  const fit = coordinate
    ? " For new paired rough-ins, prefer adjacent boxes at the same height on one clear side of the support. Respect specified locations and usable existing service. Use data_rough_in with measured limits, blockers and gap. Check plug depth, cable access and plan legibility separately."
    : "";
  return "Before placing outlets, inspect the exact family role, active flags and electrical ports. Power alone or an equipment name cannot establish data or AV. Check each duty with operator_design_study data_service. Cite a matching detail, legend or active parameter for a connectorless box. Recheck placed instances." + fit;
}
