import { Buffer } from "node:buffer";
import { z } from "zod";
import { id, inventory, outletHint } from "./inventory.js";

const description = z.string().trim().max(240);
const code = z.string().trim().max(96);
const row = z.strictObject({
  ref: id.describe("Stable schedule and row reference, distinct from the equipment endpoint."),
  revision: id.optional().describe("Omit only for rows known to belong to the selected revision."),
  code: code.optional(),
  description: description.optional(),
  model: z.string().trim().max(176).optional(),
  service: z.enum(["wired", "none", "wireless_only", "undecided"])
    .describe("Use an explicit project data instruction. Preserve unknowns. Never translate power or network capability into an order."),
  notes: z.string().trim().max(600).optional().describe("Connection notes including conflicts and exceptions.")
});
const equipment = inventory.input.extend({
  observations: inventory.input.shape.observations.max(11),
  code: code.optional().describe("Confirmed project equipment code. Never a guessed model number."),
  description: description.optional().describe("Measured equipment description, independent of model label and notes.")
});
const input = z.strictObject({
  scope: id.describe("One project, level, phase and approved equipment schedule scope. Use source-qualified endpoint IDs."),
  revision: id.describe("Applicable schedule revision, or an explicit missing-schedule statement for an empty list."),
  rows: z.array(row).max(512).describe("Keep all candidate rows together, including repeated descriptions."),
  equipment: z.array(equipment).min(1).max(512),
  offset: z.int().min(0).max(511).optional()
});

type Entry = z.infer<typeof row>;
type Asset = z.infer<typeof equipment>;
type Duty = ReturnType<typeof inventory.calculate>["duty"];
type Decision = { duty: Duty; match: string; ref?: string; reason: string };
const norm = (value?: string) => (value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
const hold = (match: string, reason: string): Decision => ({ match, duty: "hold", reason });

function calculate({ scope, revision, rows, equipment, offset = 0 }: z.infer<typeof input>) {
  const assets = new Map<string, Asset>(), disputed = new Set<string>();
  for (const item of equipment) {
    const old = assets.get(item.endpoint);
    if (!old) assets.set(item.endpoint, item);
    else if (JSON.stringify(old) !== JSON.stringify(item)) disputed.add(item.endpoint);
  }
  if (offset >= assets.size) throw Error("Offset outside this deduplicated inventory.");

  // Collapse identical source rows. Conflicting versions and duplicate identifiers
  // remain visible. Preserve punctuation and leading zeros in equipment codes.
  const distinct = new Map<string, Entry>();
  for (const entry of rows) {
    const { revision: issue, ...fields } = entry;
    const clean = { ...fields, revision: issue ?? revision };
    distinct.set(JSON.stringify(clean), clean);
  }
  const codes = new Map<string, Entry[]>(), names = new Map<string, Entry[]>();
  const refs = new Set<string>(), collisions = new Set<string>();
  function index(map: Map<string, Entry[]>, k: string, value: Entry) {
    if (k) map.set(k, [...(map.get(k) ?? []), value]);
  }
  let unkeyed = 0;
  for (const entry of distinct.values()) {
    if (!entry.code && !entry.description) unkeyed++;
    if (refs.has(entry.ref)) collisions.add(entry.ref);
    refs.add(entry.ref);
    index(codes, norm(entry.code), entry);
    index(names, norm(entry.description), entry);
  }

  function decide(asset: Asset): Decision {
    const { endpoint, code, description } = asset;
    if (disputed.has(endpoint)) return hold("endpoint_conflict", "Reconcile repeated observations of this endpoint.");
    // A furniture panel or counter can bear the equipment's brand.
    const support = /^(wall system furniture|furniture panel|work surface|casework)$/.test(norm(description));
    const observations = asset.observations.map(o =>
      support && o.source === "equipment" && (!o.state || o.state === "active")
        ? { ...o, state: "component" as const } : o);
    const candidates = (code ? codes.get(norm(code)) : names.get(norm(description))) ?? [];
    if (candidates.some(s => s.revision !== revision))
      return hold("revision", "Check the applicable schedule issue before joining.");
    if (candidates.some(s => collisions.has(s.ref)))
      return hold("row_conflict", "This schedule row reference has conflicting contents.");
    if (candidates.length > 1)
      return hold("ambiguous", "Resolve the equipment code or conflicting schedule rows.");
    const selected = candidates[0];
    if (code && rows.length && !selected)
      return hold("unknown_code", "The supplied code is absent. Do not fall back to a similar description.");
    if (selected && description && selected.description && norm(selected.description) !== norm(description))
      return hold("identity_conflict", "The code and equipment description disagree.");
    if (selected) {
      if (!observations.some(o => o.source === "equipment" && !outletHint(o.label) && o.state !== "component" && o.state !== "removed"))
        return hold("check_endpoint", "Verify an independent active endpoint before applying this row.");
      if (observations.some(o=>o.ref===selected.ref))
        return hold("row_conflict","Schedule and element references must be distinct.");
      observations.push({
        ref: selected.ref, source: "schedule", service: selected.service,
        label: [selected.description || selected.code, selected.model].filter(Boolean).join(" "),
        ...(selected.notes ? { notes: selected.notes } : {})
      });
    }
    const { duty, reason } = inventory.calculate(inventory.input.parse({ endpoint, observations }));
    const match = selected ? (code ? "code" : "description") : description || code ? "unmatched" : "missing_identity";
    return { duty, reason, match, ...(selected && { ref: selected.ref }) };
  }

  // One physical key appears once. Totals always span the full input. Page the
  // detailed decisions, preserving the selected row reference and open reason.
  const totals = { requested: 0, likely: 0, hold: 0, skip: 0 };
  const groups = new Map<string, Decision & { endpoints: string[] }>();
  let bytes = 0, i = 0, next: number | null = null;
  for (const key of [...assets.keys()].sort()) {
    const decision = decide(assets.get(key)!);
    totals[decision.duty]++;
    const position = i++;
    if (position < offset || next !== null) continue;
    const identity = JSON.stringify(decision);
    const group = groups.get(identity);
    const added = Buffer.byteLength(JSON.stringify(key)) + 2 + (group ? 0 : Buffer.byteLength(identity) + 20);
    if (bytes + added > 20 * 1024) { next = position; continue; }
    bytes += added;
    if (group) group.endpoints.push(key);
    else groups.set(identity, { ...decision, endpoints: [key] });
  }
  return { scope, revision, observed: equipment.length, unique: assets.size,
    repeated: equipment.length - assets.size, distinctRows: distinct.size, unkeyed,
    totals, offset, next, groups: [...groups.values()] };
}

export const catalog = {
  input, calculate, single: true,
  note: "Join data_inventory items to the applicable project equipment schedule. Include explicit description or confirmed code, service, connection notes, revision and all competing rows. Deduplicate by source-qualified endpoint only. Use the same full item with offset=next until next is null. Totals repeat for every page. Reconcile unresolved rows, owner direction and furniture. A requested service does not establish a box, port count, room assignment or support."
};
