import { z } from "zod";
import { distinct, id, point, source, unique } from "./common.js";

export const purpose = z.enum([
  "inpatient", "critical_care", "care_bay", "exam", "procedure", "treatment",
  "patient_bath", "public_bath", "staff_bath", "staff_work", "receiving",
  "nursing_station", "medication", "clean_supply", "soiled_utility", "equipment_storage", "nourishment",
  "training", "special_care", "other", "unknown",
]);
const role = z.enum(["bed", "bay", "toilet", "shower", "tub", "entry", "television", "receiver", "staff", "room"]);
const capability = z.enum([
  "patient_call", "staff_emergency", "staff_assist", "code_blue", "emergency_pull",
  "voice", "wet_location", "bed_connector", "auxiliary_jack", "tv_control", "door_light", "annunciation", "presence", "duty",
]);
const functions = z.array(capability).max(capability.options.length).refine(distinct, "Repeated function");
const row = z.strictObject({
  uses: z.array(purpose).min(1).max(purpose.options.length),
  at: role,
  needs: functions.describe("Empty only for a documented exception. Keep conditional or unresolved functions out of the required set."),
  basis: z.enum(["adopted", "project", "example"]),
  ifPresent: z.boolean().optional().describe("For conditional fixtures only. Never suppress a required but missing anchor."),
  source: source.describe("Edition, table row and note, owner directive or project detail. No copyrighted table text."),
});
const device = z.strictObject({
  type: id.describe("Unique legend key, including variant if symbols look alike"),
  at: z.array(role).min(1).max(role.options.length),
  provides: functions,
  source,
});
const inventory = z.strictObject({
  physical: id.describe("Same key for proven nested, linked or annotation representations of one physical device"),
  serves: id.describe("ID of a verified anchor or the room ID. Unassigned devices remain unresolved."),
  type: id,
  evidence: z.enum(["device", "provision", "symbol"]).describe("Only device confirms a modeled function. Verify actual side, phase and serving association first."),
});
const planInput = z.strictObject({
  room: id.describe("Qualified ID including link instance, level and phase"),
  name: id,
  setting: z.enum(["hospital", "outpatient", "unknown"]),
  use: purpose.optional().describe("Override the inferred use only after checking project criteria and exceptions"),
  connectedPatientRoom: id.optional().describe("Directly serving a patient room, proven by a door or suite relationship"),
  anchors: z.array(z.strictObject({
    id, at: role.exclude(["room"]), xyFt: point.optional(),
  })).max(20).describe("One record per real service position, e.g. one bed and its headwall share one ID. Entry means unit-side patient room door."),
  rows: z.array(row).max(64).optional(),
  legend: z.array(device).max(32).optional(),
  existing: z.array(inventory).max(48).optional(),
}).refine(p => distinct([p.room, ...p.anchors.map(a => a.id)]), "Use unique anchor IDs, distinct from room")
  .refine(p => distinct((p.legend ?? []).map(d => d.type)), "Disambiguate symbol variants in this project's legend");

type Plan = z.infer<typeof planInput>;
type Role = z.infer<typeof role>;
export type Use = z.infer<typeof purpose>;
type FunctionName = z.infer<typeof capability>;
type Type = z.infer<typeof device>;

export function infer(p: Pick<Plan, "name" | "connectedPatientRoom">): Use {
  const name = p.name.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  if (/\b(BEHAVIORAL|BEHAVIOURAL|PSYCH\w*|LIGATURE|SECLUSION|NICU|NURSERY|NEONATAL)\b/.test(name)) return "special_care";
  if (/\b(TOILET|TLT|T SH|SHOWER|WC|BATH\w*|RESTROOM|LAVATORY)\b/.test(name)) {
    if (/\b(ST|STF|STAFF|EMPLOYEE)\b/.test(name)) return "staff_bath";
    if (/\b(PUB|PUBLIC|VIS|VISITOR)\b/.test(name)) return "public_bath";
    if (p.connectedPatientRoom || /\b(PAT|PATIENT|PT|RESIDENT)\b/.test(name)) return "patient_bath";
    return "unknown";
  }
  if (/\b(MGR|MANAGER|OFC|OFFICE|LOUNGE|CORR\w*|ELEV\w*|LINEN|BREAK|WAIT\w*)\b/.test(name)) return "other";
  if (/\b(TRAINING|SIMULATION|DEMONSTRATION)\b/.test(name)) return "training";
  if (/^(?:MAIN )?(?:NURSE|NURSES|NURSING)(?: S)?(?: (?:STA|STATION|STN|DESK))?(?: \d+)?$/.test(name) ||
      /\b(?:TOUCH ?DOWN|UNIT SECRETARY)\b/.test(name)) return "nursing_station";
  if (/^(?:MEDS?|MEDICATION)(?: (?:ROOM|RM|PREP))?(?: \d+)?$/.test(name)) return "medication";
  if (/^CLEAN(?: (?:SUPPLY|UTILITY|UTIL|STORAGE))?(?: \d+)?$/.test(name)) return "clean_supply";
  if (/^SOILED(?: (?:UTILITY|UTIL|HOLD|HOLDING))?(?: \d+)?$/.test(name)) return "soiled_utility";
  if (/^(?:EQ|EQUIP|EQUIPMENT) (?:STOR|STORAGE)(?: \d+)?$/.test(name)) return "equipment_storage";
  if (/^NOUR(?:ISH(?:MENT)?)?(?: \d+)?$/.test(name)) return "nourishment";
  if (/\b(EQUIP\w*|STOR\w*)\b/.test(name)) return "other";
  if (/\b(NURS\w*|CARE|TEAM)\s+(STATION|STA|STN|WORK\w*)\b/.test(name)) return "staff_work";
  if (/\b(EXAM\w*)\b/.test(name)) return "exam";
  if (/\b(PROCEDURE|PROC)\b/.test(name)) return "procedure";
  if (/\b(TREATMENT|TX)\b/.test(name)) return "treatment";
  if (/\b(BAY|PACU|RECOVERY|INFUSION|DIALYSIS)\b/.test(name)) return "care_bay";
  if (/^(?:(?:AII|ISO\w*|ADA|ACC\w*|IOS|POS|NEG|PED\w*|[0-9]+) )*(?:[CMNPS]?ICU|CCU|PCU)(?: (?:ICU|PCU|RM|ROOM|PAT\w*|AII|ACC\w*|ISO\w*|FLEX|IOS|POS|[0-9]+))*$/.test(name)) return "critical_care";
  if (/\b(?:PATIENT|PAT|PT|INPATIENT|MED SURG|M S)\s+(?:ROOM|RM|BED)\b/.test(name)) return "inpatient";
  return "unknown";
}

// A short designer's sketch when no matching row was supplied. Never classify these as requirements.
function sketch(p: Plan, use: Use): Partial<Record<Role, FunctionName[]>> {
  if (p.setting !== "hospital") return {};
  const has = (r: Role) => p.anchors.some(a => a.at === r);
  if (use === "inpatient" || use === "critical_care") {
    const targets: Partial<Record<Role, FunctionName[]>> = { bed: ["patient_call"], entry: ["door_light"] };
    if (has("television")) targets.television = ["tv_control"];
    return targets;
  }
  if (use === "patient_bath") {
    const targets: Partial<Record<Role, FunctionName[]>> = {};
    const name = p.name.toUpperCase();
    if (has("toilet") || /\b(TLT|TOILET|WC|T\s*\/\s*SH)\b/.test(name)) targets.toilet = ["emergency_pull"];
    if (has("shower") || /\b(SHOWER|T\s*\/\s*SH)\b/.test(name)) targets.shower = ["emergency_pull", "wet_location"];
    if (has("tub")) targets.tub = ["emergency_pull", "wet_location"];
    return targets;
  }
  if (use === "care_bay" && has("bay")) return { bay: ["patient_call"] };
  if (use === "receiving") return { receiver: ["annunciation"] };
  return {};
}

// Find the smallest exact catalog cover, never supply unrequested functions to get a better count.
// Equal alternatives need a choice. Keep partial sets explicit rather than hiding a missing function.
function selectTypes(at: Role, needed: FunctionName[], types: Type[]) {
  if (!needed.length) return { propose: [], unresolved: [], alternative: false };
  const table = new Map<number, { types: string[]; tie: boolean }>([[0, { types: [], tie: false }]]);
  for (const type of types) {
    if (!type.at.includes(at) || !type.provides.length || type.provides.some(f => !needed.includes(f))) continue;
    const bits = type.provides.reduce((mask, f) => mask | (1 << needed.indexOf(f)), 0);
    for (const [mask, choice] of [...table]) {
      if (mask & bits) continue;
      const prev = table.get(mask | bits);
      if (!prev || prev.types.length > choice.types.length + 1) {
        table.set(mask | bits, { types: [...choice.types, type.type], tie: choice.tie });
      } else if (prev.types.length === choice.types.length + 1) {
        table.set(mask | bits, { ...prev, tie: true });
      }
    }
  }
  const complete = table.get((1 << needed.length) - 1);
  if (!complete || complete.tie) return { propose: [], unresolved: needed, alternative: !!complete?.tie };
  return { propose: complete.types, unresolved: [], alternative: false };
}

function plan(p: Plan) {
  const use = p.use ?? infer(p);
  const rows = (p.rows ?? []).map((r, i) => ({ ...r, index: i })).filter(r => r.uses.includes(use));
  const legend = p.legend ?? [];
  const open = new Set<string>();
  if (!p.use) open.add("Confirm room use and special conditions");
  if (!rows.some(r => r.basis === "adopted")) open.add("Verify applicable authority, edition, row, notes and exceptions");
  if (p.setting === "unknown") open.add("Resolve facility setting");
  const specialist = use === "special_care" || infer(p) === "special_care";
  if (specialist) open.add("Resolve specialist safety and device criteria");
  if (use === "public_bath") open.add("Confirm designated public-only versus mixed patient use and owner provisions");
  if (use === "staff_work" || use === "nursing_station") open.add("Confirm receiving point and staffed call group");
  if (use === "training" && p.anchors.some(a => a.at === "bed"))
    open.add("Verify clinical simulation or conversion intent before applying a patient pattern");
  if ((use === "staff_bath" || use === "public_bath") && p.connectedPatientRoom)
    open.add("Check conflicting bathroom access and use");
  const byPhysical = new Map<string, z.infer<typeof inventory>[]>();
  for (const e of p.existing ?? []) {
    const group = byPhysical.get(e.physical) ?? [];
    group.push(e);
    byPhysical.set(e.physical, group);
  }
  const observed = [...byPhysical].map(([physical, records]) => {
    const serves = unique(records.map(v => v.serves));
    const types = unique(records.map(v => v.type));
    const type = types.length === 1 && legend.find(d => d.type === types[0]);
    const anchor = serves[0] === p.room ? "room" : p.anchors.find(a => a.id === serves[0])?.at;
    const confirmed = serves.length === 1 && type && anchor && type.at.includes(anchor) &&
      records.some(v => v.evidence === "device");
    return { physical, serves, provides: confirmed && type ? type.provides : [] };
  });
  const fallback = specialist ? {} : sketch(p, use);
  const roles = unique([...rows.map(r => r.at), ...Object.keys(fallback) as Role[]]);
  const missing: Role[] = [];
  const stations = [];
  const used = new Set<string>();
  for (const at of roles) {
    const specified = rows.filter(r => r.at === at);
    const binding = specified.filter(r => r.basis !== "example");
    const selected = binding.length ? binding : specified;
    const needs = selected.length ? unique(selected.flatMap(r => r.needs)) : fallback[at] ?? [];
    if (!needs.length) continue;
    const conflict = selected.some(r => !r.needs.length);
    if (conflict) open.add("Resolve contradictory criteria");
    const anchors = at === "room" ? [{ id: p.room, at }] : p.anchors.filter(a => a.at === at);
    if (!anchors.length && (!selected.length || selected.some(r => !r.ifPresent) || fallback[at])) missing.push(at);
    for (const a of anchors) {
      const records = observed.filter(v => v.serves.includes(a.id));
      records.forEach(v => used.add(v.physical));
      const covered = unique(records.flatMap(v => v.provides));
      const absent = needs.filter(f => !covered.includes(f));
      const hold = conflict || records.some(v => !v.provides.length);
      const choice = hold ? { propose: [], unresolved: absent, alternative: false } : selectTypes(at, absent, legend);
      stations.push({
        anchor: a.id, at, needs, rows: selected.map(r => r.index),
        basis: binding.length ? "criteria" : specified.length ? "example" : "sketch",
        existing: records.map(v => v.physical), covered, ...choice, hold,
      });
    }
  }
  if (!stations.length && !missing.length && !rows.length) open.add("No applicable row or supported sketch");
  if (missing.length) open.add("Locate missing or conditional service positions");
  if (stations.some(s => s.hold)) open.add("Reconcile provisions, symbols, assignments and conflicts before adding devices");
  if (stations.some(s => s.unresolved.length)) open.add("Resolve missing functions or ambiguous device choices");
  if (stations.some(s => s.basis !== "criteria")) open.add("Confirm provisional functions including staff assist and code blue");
  const unassigned = observed.filter(v => !used.has(v.physical)).map(v => v.physical);
  if (unassigned.length) open.add("Reconcile unmatched inventory");
  return { room: p.room, use, stations, missing, unassigned, open: [...open] };
}

export const callPlan = {
  note: "One room per item. Apply verified room-use rows before mapping functions to unique legend types. Supply actual anchors and inventory after checking phase and side. Row indices are zero-based. Omit rows for a provisional hospital sketch only. A provision or symbol alone does not confirm service. Check physical layout and call routing separately.",
  input: planInput,
  calculate: plan,
};
