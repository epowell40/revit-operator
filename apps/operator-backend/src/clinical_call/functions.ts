import { z } from "zod";
import { distinct, id, source, unique } from "./common.js";

// This is a matcher. No regulatory rows, legend meanings or room defaults are built in.
const at = z.enum(["bed","bay","room","entry","toilet","shower","tub","receiver","staff","television","other"]);
const capability = z.enum([
  "patient_call","staff_assist","staff_emergency","emergency_station","emergency_pull","code_blue",
  "voice","two_way_voice_to_control","wet_location","annunciation","presence","duty","door_light",
  "zone_light","bed_connector","auxiliary_jack","tv_control","cancel","reset",
]);
const keys = z.array(id).max(12).refine(distinct);
// Printed footnote numbers may arrive as integers. Preserve text keys such
// as 2a or 02. Reject repeated keys after normalizing integer 2 and text "2".
const noteId = z.union([id,z.int().positive()]);
const functions = z.array(capability).max(12).refine(distinct);
const station = z.strictObject({
  id, state: z.enum(["required","optional","unmarked","disputed"]),
  functions: functions.describe("All functions that must be proven on one station. No implied substitutions."),
}).refine(s => s.functions.length || s.state === "unmarked" || s.state === "disputed",
  "Specify the functions for each required or optional station");
const row = z.strictObject({
  id, ref: id, at,
  stations: z.array(station).min(1).max(8).refine(s => distinct(s.map(q => q.id))),
  notes: z.array(noteId).max(12).refine(ns => distinct(ns.map(String))).optional().describe("All applicable note IDs. Use [] only after checking for notes. Omission holds the row."),
  holds: keys.optional().describe("Unresolved corrections, edition conflicts, exceptions or scope questions."),
});
const note = z.strictObject({
  id: noteId, ref: id,
  add: z.array(z.strictObject({ station: id, functions: z.array(capability).min(1).max(8).refine(distinct) })).max(8).optional(),
  combine: z.array(z.array(id).min(2).max(8).refine(distinct)).max(8).optional()
    .describe("Each group permits any subset of the named stations on one device. Permission is not evidence of capability."),
  review: keys.optional().describe("Shared checks such as call routing or supervision. Count each once per group, outside local matching."),
  holds: keys.optional(),
}).refine(n => !!(n.add?.length || n.combine?.length || n.review?.length || n.holds?.length),
  "Record each note's effect or an explicit hold");
const location = z.strictObject({
  id, room: id, at, row: id.optional(),
  confirmed: z.boolean().describe("The actual point, intended use and applicability of this row have been verified."),
  wet: z.strictObject({ inside: z.boolean(), ref: id }).optional()
    .describe("Separate evidence that this point is inside the wet enclosure. Check wet rating on the same device."),
  holds: keys.optional(),
});
const evidence = z.strictObject({
  id: id.describe("Physical station or single proposed record. Consolidate duplicate views or nested records first."),
  ref: id, location: id, at,
  kind: z.enum(["device","schedule","example","annotation","provision","unknown"])
    .describe("Device means a measured instance with documented capabilities. Other records cannot verify an installed function."),
  functions: functions.describe("Only functions directly supported by this record and its source, including any wet rating."),
});
const input = z.strictObject({
  scope: z.strictObject({
    setting: z.enum(["hospital","outpatient","other","unknown"]), group: id, revision: id,
    complete: z.boolean().describe("Coverage of the stated room, phase, point list and evidence is complete for this group."),
  }),
  refs: z.array(z.strictObject({
    id, source: source.describe("Concise locator including applicable edition or document, revision, program or type."),
    basis: z.enum(["verified","manager_supplied","historical","unknown"])
      .describe("Verified means checked and applicable to this scope. Retain other sources as conditional evidence only."),
  })).max(32),
  rows: z.array(row).max(12),
  notes: z.array(note).max(24).optional(),
  locations: z.array(location).min(1).max(8).describe("One record per service point. Keep distinct beds, toilets, showers and receiving locations separate."),
  evidence: z.array(evidence).max(64),
}).refine(s => [s.refs,s.rows,s.notes ?? [],s.locations,s.evidence].every(a => distinct(a.map(q => String(q.id)))),
  "Use unique keys within each list. A physical station can be assigned only once.")
  .refine(s => s.evidence.every(v => s.locations.some(q => q.id === v.location)),
    "Every evidence item must refer to a listed point")
  .refine(s => s.locations.every(q => s.evidence.filter(v => v.location === q.id).length <= 8),
    "At most eight stations per point. Reconcile duplicates and scope first.");

type Study = z.infer<typeof input>;
type Station = z.infer<typeof station>;
type RecordItem = z.infer<typeof evidence>;
type Location = z.infer<typeof location>;
type Reference = Study["refs"][number];
type Match = { item: RecordItem; missing: Station["functions"]; shared: boolean; verified: boolean };
type Choice = { score: number[]; matches: (Match|undefined)[] };
type Group = { mask: number; score: number[]; matches: [number,Match][] };

function better(a: number[], b: number[]) {
  for (let i=0;i<a.length;i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

// One bit per station at this site. An item is processed once and may cover
// several bits only under a common permission and with distinct capabilities.
// Optimize required coverage first, preserving optional evidence where possible.
function allocate(lines: Station[], items: RecordItem[], allow: string[][], verified: (id: string) => boolean, wet: boolean) {
  const empty = (): Choice => ({ score: Array(8).fill(0), matches: Array(lines.length).fill(undefined) });
  let choices = new Map<number,Choice>([[0,empty()]]);
  for (const item of items) {
    if (item.kind === "provision" || item.kind === "unknown") continue;
    const valid = item.kind === "device" && verified(item.ref) && (!wet || item.functions.includes("wet_location"));
    const groups: Group[] = [];
    const missing = lines.map(s => s.functions.filter(f => !item.functions.includes(f)));
    for (let mask=1;mask<1<<lines.length;mask++) {
      const indices = lines.map((_,i)=>i).filter(i => mask & (1<<i));
      if (indices.some(i => missing[i].length === lines[i].functions.length)) continue;
      if (indices.length>1 && (!allow.some(a => indices.every(i => a.includes(lines[i].id))) ||
          !distinct(indices.flatMap(i => lines[i].functions)))) continue;
      const score = Array(8).fill(0);
      const matches: Group["matches"] = [];
      for (const i of indices) {
        const s = lines[i], k = s.state === "required" ? 0 : 4;
        if (!missing[i].length) {
          if (valid) score[k]++;
          score[k+1]++;
        }
        score[k+2] += s.functions.length - missing[i].length;
        if (valid) score[k+3]++;
        matches.push([i,{item,missing:missing[i],shared:indices.length>1,verified:valid}]);
      }
      groups.push({mask,score,matches});
    }
    const next = new Map(choices);
    for (const [used,c] of choices) for (const g of groups) {
      if (used & g.mask) continue;
      const score = c.score.map((v,i)=>v+g.score[i]), key = used | g.mask;
      const previous = next.get(key);
      if (previous && !better(score,previous.score)) continue;
      const matches = [...c.matches];
      for (const [i,m] of g.matches) matches[i] = m;
      next.set(key,{score,matches});
    }
    choices = next;
  }
  return [...choices.values()].reduce((best,a)=>better(a.score,best.score)?a:best).matches;
}

function assess(q: Study, loc: Location, refs: Map<string,Reference>) {
  const holds = [...(loc.holds ?? [])], shared: string[] = [], allow: string[][] = [];
  const checked = (key: string) => refs.get(key)?.basis === "verified";
  const checkSource = (key: string) => {
    const basis = refs.get(key)?.basis;
    if (basis !== "verified") holds.push(basis ?? "missing_reference");
    return !!basis && basis !== "unknown";
  };
  if (!q.scope.complete) holds.push("incomplete_scope");
  if (q.scope.setting === "unknown") holds.push("verify_setting");
  if (!loc.confirmed) holds.push("verify_location_and_use");
  const row = q.rows.find(r => r.id === loc.row);
  if (!row) holds.push("resolve_row");
  else if (row.at !== loc.at) holds.push("wrong_row_location");
  const applies = row && row.at === loc.at;
  const stations = applies ? row.stations.map(s => ({ ...s, functions: [...s.functions] })) : [];
  const lines = stations.filter(s => s.state === "required" || s.state === "optional");
  const disputed = stations.filter(s => s.state === "disputed").map(s=>s.id);
  const unmarked = stations.filter(s => s.state === "unmarked").map(s=>s.id);
  if (disputed.length) holds.push("resolve_disputed_stations");
  if (row) {
    checkSource(row.ref);
    holds.push(...row.holds ?? []);
    if (!row.notes) holds.push("verify_footnotes");
    for (const key of row.notes ?? []) {
      const n = q.notes?.find(t => String(t.id) === String(key));
      if (!n) { holds.push("missing_note"); continue; }
      if (!checkSource(n.ref) || !applies) continue;
      holds.push(...n.holds ?? []);
      shared.push(...n.review ?? []);
      for (const extra of n.add ?? []) {
        const line = lines.find(s => s.id === extra.station);
        if (!line) holds.push("verify_note_target");
        else line.functions = unique([...line.functions,...extra.functions]);
      }
      for (const group of n.combine ?? []) {
        if (!group.every(id => stations.some(s => s.id === id))) holds.push("verify_note_target");
        else allow.push(group);
      }
    }
  }
  const items = q.evidence.filter(e => e.location === loc.id).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  const eligible = items.filter(e => {
    if (e.at !== loc.at) { holds.push("check_station_location"); return false; }
    const basis = refs.get(e.ref)?.basis;
    if (!basis || basis === "unknown") { holds.push("verify_station_reference"); return false; }
    return true;
  });
  const wet = loc.at === "shower" || loc.at === "tub" || !!loc.wet;
  if (wet && (!loc.wet?.inside || !checked(loc.wet.ref))) holds.push("verify_wet_enclosure");
  const conditional = holds.length > 0;
  const matches = allocate(lines,eligible,allow,checked,wet);
  const checks = lines.map((s,i) => {
    const m = matches[i], missing = m?.missing ?? s.functions;
    const state = !m ? "unmatched" : missing.length ? "partial" :
      m.verified && !conditional ? "supported" : "provisional";
    if (s.state === "required" && !m) {
      holds.push(eligible.some(t => t.kind !== "provision" && t.kind !== "unknown" &&
        s.functions.some(f => t.functions.includes(f))) ? "confirm_combination_or_separate_station" : "verify_station");
    }
    if (m) {
      if (missing.length) holds.push("verify_functions");
      if (!checked(m.item.ref) || m.item.kind !== "device") holds.push("verify_device_evidence");
      if (wet && !m.item.functions.includes("wet_location")) holds.push("verify_wet_rating");
    }
    return { id: s.id, status: s.state, state, missing,
      ...(m ? { evidenceId:m.item.id, ref:m.item.ref, kind:m.item.kind, sharedDevice:m.shared } : {}) };
  });
  const unused = items.filter(e => !matches.some(m=>m?.item.id === e.id)).map(e=>e.id);
  return { id:loc.id, room:loc.room, at:loc.at, row:loc.row, basis:row ? refs.get(row.ref)?.basis : undefined,
    state: holds.length ? "hold" : lines.some(s => s.state === "required") ? "compared" : "no_required_station",
    checks, disputed, unmarked, unused, holds:unique(holds), shared:unique(shared) };
}

function calculate(q: Study) {
  const refs = new Map(q.refs.map(v=>[v.id,v]));
  const locations = q.locations.map(l=>assess(q,l,refs));
  const shared = unique(locations.flatMap(t=>t.shared)).map(review=>({
    review, locations:locations.filter(t=>t.shared.includes(review)).map(t=>t.id),
  }));
  const lines = locations.flatMap(r=>r.checks), required = lines.filter(s=>s.status==="required");
  const count = (state:string) => required.filter(s=>s.state===state).length;
  return {
    scope:q.scope, state:shared.length || locations.some(r=>r.state==="hold") ? "hold" : "compared",
    summary: { required:required.length, supported:count("supported"), provisional:count("provisional"),
      partial:count("partial"), unmatched:count("unmatched"), optional:lines.length-required.length,
      disputed:locations.reduce((n,r)=>n+r.disputed.length,0), unmarked:locations.reduce((n,r)=>n+r.unmarked.length,0),
      evidenceUsed:unique(lines.flatMap(s=>s.evidenceId ? [s.evidenceId] : [])).length },
    locations, shared,
    limits:"Checks use supplied criteria and source labels only. Optional absence and unmarked cells are silent. Shared reviews remain open. Verify actual reach, mounting, programmed destinations, reset, visibility and applicable requirements separately. No compliance or placement approval.",
  };
}

export const callFunctionsStudy = {
  input, calculate, single:true,
  note:"Compare exact functions at each physical call point within one group and revision. Supply applicable station rows and all referenced notes. Preserve uncertainties. Match all functions on one station, allowing shared stations only with explicit permission. Use [] for checked absence of notes. Keep legend scope, fit and route checks separate.",
};

export function callFunctionsGuidance(request:string):string {
  if (/\b(?:tag|retag|rename|renumber|relabel|move|delete|hide|select|count|list)\b/i.test(request) &&
    !/\b(?:design|lay[ -]*out|coverage|requirements?|matrix|function\w*)\b/i.test(request))return "";
  if (!/\b(?:nurs(?:e|ing)[ -]*call|patient[ -]*call|call stations?|duty stations?)\b/i.test(request) ||
      !/\b(?:design|plan|lay[ -]*out|check|assess|audit|review|verify|coverage|requirements?|matrix|function\w*)\b/i.test(request))
    return "";
  return "Use call_functions for explicit station rows, references and footnotes. Preserve historical or manager-supplied holds. Match at each bed and separate wet point. Check code blue, emergency, generic audio and two-way speech independently. Sharing needs explicit permission and separate proven capabilities.";
}
