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
const mark = z.strictObject({
  uses: z.array(purpose).min(1).max(purpose.options.length).refine(distinct),
  at: role,
  symbol: id.describe("Printed key in the applicable example. Match only legend entries at the same role."),
  form: z.enum(["station","accessory","common_box","future"]),
  source: source.describe("Drawing, detail or owner example and applicability. Never infer a mark from the legend alone."),
});
const device = z.strictObject({
  symbol: id.optional().describe("Printed mark if different from the unique type key, including symbol variants."),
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
  marks: z.array(mark).max(32).optional().describe("One example per mark, role and use. Repeat at each applicable anchor. A future provision is never a present function."),
  existing: z.array(inventory).max(48).optional(),
}).refine(p => distinct([p.room, ...p.anchors.map(a => a.id)]), "Use unique anchor IDs, distinct from room")
  .refine(p => distinct((p.marks ?? []).flatMap(m=>m.uses.map(use=>JSON.stringify([use,m.at,m.symbol])))),
    "Consolidate duplicate marks for the same use and role")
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

// Keep a printed service separate from a possible catalog selection. The
// same symbol can have variants that disagree about capabilities.
function exampleMarks(p: Plan, use: Use) {
  return (p.marks ?? []).flatMap((m,index) => {
    if (!m.uses.includes(use)) return [];
    const types = (p.legend ?? []).filter(t => (t.symbol ?? t.type)===m.symbol && t.at.includes(m.at));
    const known = (types[0]?.provides ?? []).filter(f => types.every(t => t.provides.includes(f)));
    return [{...m,index,types,known}];
  });
}

type Mark = ReturnType<typeof exampleMarks>[number];
type MarkStation = {
  at: Role; anchor:string; needs:FunctionName[]; hold:boolean;
  covered:FunctionName[]; propose:string[]; unresolved:FunctionName[]; alternative:boolean;
};

function markState(m: Mark, anchor: string|null, s: MarkStation|undefined, except: Set<Role>) {
  if (m.form==="future") return "future";
  if (except.has(m.at)) return "exception";
  if (!m.types.length) return "decode_symbol";
  if (!anchor) return "locate_anchor";
  if (m.types.length>1) return "confirm_type";
  if (!m.known.length) return "confirm_capability";
  if (!s || m.known.some(f=>!s.needs.includes(f))) return "confirm_scope";
  if (s.hold) return "reconcile";
  if (m.known.every(f=>s.covered.includes(f))) return "covered";
  if (s.alternative) return "confirm_type";
  if (s.unresolved.length) return "confirm_capability";
  if (!s.propose.includes(m.types[0].type)) return "confirm_type";
  return m.form==="common_box" ? "coordinate" : "candidate";
}

function serviceEvidence(p:Plan, marks:Mark[], stations:MarkStation[], except:Set<Role>) {
  return marks.flatMap(m => {
    const sites = m.at==="room" ? [p.room] : p.anchors.filter(a=>a.at===m.at).map(a=>a.id);
    return (sites.length ? sites : [null]).map(anchor => {
      const s=stations.find(q=>q.at===m.at && q.anchor===anchor);
      const variants=m.types.map(t=>t.type);
      const state=markState(m,anchor,s,except);
      return {index:m.index,at:m.at,anchor,symbol:m.symbol,form:m.form,variants,
        functions:m.form==="future" ? [] : m.known,state};
    });
  });
}


// A unit designation can be a cue to compare a bedside detail. It cannot
// establish occupancy or permission to apply an inpatient criteria row.
export function isolationCareCue(label:string) {
  const words=label.toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
  const unit=/\b(?:INTERMEDIATE CARE|PROGRESSIVE CARE|ACUTE CARE|STEP ?DOWN|OBSERVATION|MED(?:ICAL)? SURG(?:ICAL)?|INPATIENT)\b/;
  const isolation=/\b(?:AII|AIIR|A I I(?: R)?|AIRBORNE(?: INFECTION)? ISOLATION|ISO(?:LATION)?)\b/;
  // Require both independent cues. Unknown qualifiers need review.
  return unit.test(words)&&isolation.test(words)&&
    !words.replace(unit," ").replace(isolation," ").replace(/\b(?:RM|ROOM|ADA|ACC|ACCESSIBLE|IOS|POS|NEG|PT|PAT|PATIENT|\d+)\b/g," ").trim();
}

function compareBedside(p:Plan,use:Use) {
  if(use!=="unknown"||p.use!==undefined||p.setting!=="hospital"||!isolationCareCue(p.name))return false;
  if(p.anchors.filter(a=>a.at==="bed").length!==1||p.anchors.filter(a=>a.at==="entry").length!==1)return false;
  if(p.rows?.some(r=>r.uses.includes("unknown")||r.uses.includes("inpatient")&&r.basis!=="example"))return false;
  if(p.marks?.some(r=>r.uses.includes("unknown")))return false;
  return !!p.marks?.some(r=>r.uses.includes("inpatient")&&r.at==="bed"&&r.form==="station"&&
    p.legend?.some(d=>(d.symbol??d.type)===r.symbol&&d.at.includes("bed")&&d.provides.includes("patient_call")));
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
  const compare=compareBedside(p,use);
  if(compare)open.add("Isolation suite with a bed and entry. Confirm unit type and bedside example before use. No occupancy or criteria inferred");
  const provisional=compare?"inpatient":use;
  const marks=exampleMarks(p,provisional);
  const active=marks.filter(m=>m.form!=="future");
  // Retain the ordinary preliminary patient-room sketch, including a
  // measured entry. A sketch is neither a printed mark nor a criteria row.
  const fallback = specialist ? {} : sketch(p, provisional);
  const roles = unique([...rows.map(r => r.at), ...active.map(m=>m.at), ...Object.keys(fallback) as Role[]]);
  const missing: Role[] = [];
  const stations: (MarkStation & {
    basis: "example"|"sketch"|"criteria"; rows:number[]; existing:string[];
    partialLegend?: {type:string;provides:FunctionName[]}[]
  })[] = [];
  const exceptions: { at: Role; rows: number[] }[] = [];
  const exampleOnly: { at: Role; rows: number[]; functions: FunctionName[] }[] = [];
  const used = new Set<string>();
  for (const at of roles) {
    const specified = rows.filter(r => r.at === at);
    const binding = specified.filter(r => r.basis !== "example");
    const selected = binding.length ? binding : specified;
    const local=active.filter(m=>m.at===at);
    const deferred=marks.filter(m=>m.form==="future" && m.at===at);
    // Do not silently replace two observed services with an unrelated
    // combination station from the same legend for a better count.
    const available=legend.filter(t=>!deferred.some(m=>m.types.includes(t)) &&
      (binding.length || !local.length || local.some(m=>m.types.includes(t))));
    const needs = selected.length ? unique(selected.flatMap(r => r.needs))
      : unique([...(fallback[at] ?? []),...local.flatMap(m=>m.known)]);
    const undecided=local.some(m=>m.types.length!==1||!m.known.length);
    if (!needs.length) {
      if (selected.length) exceptions.push({ at, rows: selected.map(r => r.index) });
      continue;
    }
    const conflict = selected.some(r => !r.needs.length);
    // A more authoritative row can address only part of what a typical shows.
    // Preserve the difference for a decision, never add it to the demand.
    if (binding.length && !conflict) {
      const notes = specified.filter(r => r.basis === "example" && r.needs.some(f => !needs.includes(f)));
      if (notes.length) {
        exampleOnly.push({ at, rows: notes.map(r => r.index),
          functions: unique(notes.flatMap(r => r.needs)).filter(f => !needs.includes(f)) });
        open.add("Confirm example-only functions separately from the selected criteria");
      }
    }
    if (conflict) open.add("Resolve contradictory criteria");
    const anchors = at === "room" ? [{ id: p.room, at }] : p.anchors.filter(a => a.at === at);
    if (!anchors.length && (!selected.length || selected.some(r => !r.ifPresent) || fallback[at])) missing.push(at);
    for (const a of anchors) {
      const records = observed.filter(v => v.serves.includes(a.id));
      records.forEach(v => used.add(v.physical));
      const covered = unique(records.flatMap(v => v.provides));
      const absent = needs.filter(f => !covered.includes(f));
      const hold = conflict || undecided || records.some(v => !v.provides.length);
      const choice = hold ? { propose: [], unresolved: absent, alternative: false } : selectTypes(at, absent, available);
      // For example, a legend may identify an emergency station but not a
      // wet rating. Keep the relevant mark visible while the bundle stays open.
      const partialLegend = !hold && !choice.alternative && choice.unresolved.length ? available
        .filter(t => t.at.includes(at) && t.provides.length > 0 && t.provides.length < absent.length &&
          t.provides.every(f => absent.includes(f)))
        .map(({ type, provides }) => ({ type, provides })) : [];
      stations.push({
        anchor: a.id, at, needs, rows: selected.map(r => r.index),
        basis: binding.length ? "criteria" : specified.length || local.length ? "example" : "sketch",
        existing: records.map(v => v.physical), covered, ...choice, hold,
        ...(partialLegend.length ? { partialLegend } : {}),
      });
    }
  }
  const serviceList=serviceEvidence(p,marks,stations,new Set(exceptions.map(e=>e.at)));
  if (serviceList.some(m=>!["candidate","future","exception","covered"].includes(m.state)))
    open.add("Resolve undecoded, shared or conflicting example marks. Count service positions separately from boxes");
  if (!stations.length && !missing.length && !rows.length) open.add("No applicable row or supported sketch");
  if (missing.length) open.add("Locate missing or conditional service positions");
  if (stations.some(s => s.hold)) open.add("Reconcile provisions, symbols, assignments and conflicts before adding devices");
  if (stations.some(s => s.unresolved.length)) open.add("Resolve missing functions or ambiguous device choices");
  if (stations.some(s => s.basis !== "criteria")) open.add("Confirm provisional functions including staff assist and code blue");
  const unassigned = observed.filter(v => !used.has(v.physical)).map(v => v.physical);
  if (unassigned.length) open.add("Reconcile unmatched inventory");
  return { room: p.room, use, stations, missing, unassigned, open: [...open],
    ...(compare?{exampleUse:"inpatient" as const}:{}),
    ...(serviceList.length ? { serviceList } : {}),
    ...(exampleOnly.length ? { exampleOnly } : {}), ...(exceptions.length ? { exceptions } : {}) };
}

export const callPlan = {
  note: "One room per item. Apply verified room-use rows before mapping functions to unique legend types. Supply actual anchors and inventory after checking phase and side. Indices refer to zero-based input rows or marks. Use marks for actual project examples and legend for decoded variants. serviceList records example decisions, never a box count or full scope. partialLegend and exampleOnly are evidence to investigate, never selections. Exceptions retain the source row. Omit rows for a provisional hospital sketch only. A provision or symbol alone does not confirm service. Check physical layout and call routing separately.",
  input: planInput,
  calculate: plan,
};
