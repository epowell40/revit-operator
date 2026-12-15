import { z } from "zod";
import { add, cross, distance, distinct, dot, id, minus, point, rounded, scale, unique, type Point } from "./common.js";
import { boundary } from "./inventory.js";

// These are program cues, never equivalent to a call function or a code criterion.
const cue = z.strictObject({
  id, label: z.string().trim().min(1).max(300), category: id.optional(),
  kind: z.enum(["med_dispenser", "drug_return", "drug_waste", "hopper", "sink", "casework", "workstation", "other"])
    .optional().describe("Override only from independently verified equipment purpose. One role per physical item."),
});
const room = z.strictObject({
  id, name: id, number: id.optional(), department: z.string().trim().max(96).optional(),
  tagNumber: id.optional().describe("Room number printed on the registered drawing, if known. Keep leading zeros."),
  ringsFt: z.array(z.array(point).min(3).max(384).refine(ring =>
    Math.abs(ring.slice(1,-1).reduce((s, p, i) =>
      s + cross(minus(p, ring[0]), minus(ring[i+2], ring[0])), 0)) > 1e-8, "Invalid room outline")).max(12)
    .describe("Closed plan outlines and holes in shared XY feet. Use [] for an unmeasured room."),
  historical: z.boolean().optional().describe("Flag precedent, historical examples or superseded criteria for review."),
  cues: z.array(cue).max(48).optional().describe(
    "Active equipment already associated to this room by level and measured geometry. A family origin can be below its physical body."),
});
const item = z.strictObject({
  id, role: z.enum(["duty", "master", "unknown"]).describe("Use a verified family or project legend. A letter alone is ambiguous."),
  xyFt: point.describe("Physical insertion in the room coordinate frame. Never substitute a printed glyph center."),
  facing: point.optional().describe("Verified unit XY normal toward the served side. Omit if family orientation is unverified."),
  symbolFt: point.optional().describe("Optional center of this device's independently registered plan symbol, in the same feet."),
  tagNumber: id.optional().describe("Optional explicit room number associated with this device. Do not copy the nearest tag."),
});
const input = z.strictObject({
  rooms: z.array(room).min(1).max(20),
  items: z.array(item).max(24).describe("Use [] for architecture-only scenarios. Keep each distinct physical device once."),
  complete: z.boolean().describe("All relevant adjoining footprints at the same phase, elevation and transform are present."),
}).refine(q => distinct([...q.items, ...q.rooms, ...q.rooms.flatMap(r => r.cues ?? [])].map(x => x.id)),
  "Use unique source-qualified room, device and equipment IDs. Reconcile repeated physical records first.");

type Scope = z.infer<typeof input>;
type Room = Scope["rooms"][number];
type Device = Scope["items"][number];
type Cue = z.infer<typeof cue>;
const clean = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();

function evidence(c: Cue): NonNullable<Cue["kind"]> {
  if (c.kind) return c.kind;
  const text = clean(c.label), category = clean(c.category ?? "");
  if (/\b(FUTURE|SPARE|PROVISION|SYMBOL|TAG|RECEPTACLE|JACK|DEMOLISHED)\b/.test(text)) return "other";
  if (/\b(CASEWORK|FURNITURE|MILLWORK)\b/.test(category) || /\b(ENCLOSURE|CASEWORK|SURROUND)\b/.test(text)) return "casework";
  if (/\b(?:MEDICATION|MEDICINE|PHARMACY|DRUG|OMNICELL|PYXIS)\b/.test(text)) {
    if (/\bRETURN (BIN|DRAWER)\b/.test(text)) return "drug_return";
    if (/\b(WASTE|DISPOSAL)\b/.test(text)) return "drug_waste";
    if (/\b(DISPENSER|DISPENSING|AUTOMATED|OMNICELL|PYXIS)\b/.test(text) && /\b(CABINET|DISPENSER|SYSTEM)\b/.test(text))
      return "med_dispenser";
  }
  if (/\b(MOP|JANITOR|DISPENSER|FAUCET|CABINET|ACCESSORY|COVER|DRAIN|BRACKET)\b/.test(text)) return "other";
  if (/\b(HOPPER|CLINICAL SINK)\b/.test(text)) return "hopper";
  if (/\bSINK\b/.test(text)) return "sink";
  if (/\b(MONITOR|PHONE|TELEPHONE|WORKSTATION)\b/.test(text)) return "workstation";
  return "other";
}

function support(r: Room) {
  const name = clean(r.name).replace(/ \d+$/, ""), department = clean(r.department ?? "");
  const cues = unique((r.cues ?? []).map(evidence).filter(c => c !== "other"));
  const meds = cues.includes("med_dispenser") && (cues.includes("drug_return") || cues.includes("drug_waste"));
  const processing = cues.includes("hopper") && cues.includes("sink");
  const holds: string[] = [];
  if (r.historical) holds.push("historical_context_only");
  if (r.tagNumber && r.tagNumber !== r.number) holds.push("reconcile_room_number");
  if ((/\bSOILED\b/.test(name) && /\bCLEAN\b/.test(department)) ||
      (/\bCLEAN\b/.test(name) && /\bSOILED\b/.test(department))) holds.push("verify_department_conflict");
  function result(scenario: string, reason: string, check?: string) {
    return { id: r.id, scenario, reason, cues, holds: check ? [...holds, check] : holds };
  }
  const medication = /^(?:MEDS?|MEDICATION)(?: ROOM| RM| PREP| SAFETY ZONE)?$/.test(name);
  const utility = /^SOILED (?:UTILITY|UTIL|WORK ?ROOM)(?: ROOM| RM)?$/.test(name);
  if ((meds && !medication) || (processing && !utility))
    return result("program_hold", "conflicting_equipment", "verify_room_use");
  if (medication)
    return result(meds ? "duty_candidate" : "program_hold", meds ? "dispensing_and_return_or_waste" : "medication_label",
      "confirm_medication_program");
  if (/^(?:CLEAN|SOILED) WORK ?ROOM$/.test(name) || (utility && processing))
    return result("duty_candidate", processing ? "hopper_and_separate_sink" : "workroom_label", "confirm_processing_use");
  if (utility || /^CLEAN (?:UTILITY|UTIL)$/.test(name))
    return result("program_hold", "utility_label", "distinguish_workroom_from_holding");
  if (/^(?:MAIN )?(?:NURSE|NURSES|NURSING)(?: S)?(?: STA| STATION| STN| DESK)?$|^CONTROL STATION$/.test(name))
    return result("master_candidate", "control_label", "verify_staffed_call_group");
  if (/^(?:(?:TEAM|CARE) (?:STATION|STA|STN)|(?:STAFF )?TOUCH ?DOWN|UNIT SECRETARY)$/.test(name))
    return result("program_hold", "decentralized_or_staffed", "verify_staffed_call_group");
  if (/^(?:CLEAN SUPPLY|SOILED HOLD(?:ING)?|NOUR(?:ISH(?:MENT)?)?|STAFF LOUNGE|(?:EQ|EQUIP|EQUIPMENT) STOR(?:AGE)?)(?: ROOM| RM)?$/.test(name))
    return result("optional_review", "support_space", "confirm_project_scope");
  if (/^(?:EQUIP(?:MENT)?|CLEAN SUPPLY EQUIPMENT)$/.test(name))
    return result("program_hold", "ambiguous_storage", "verify_room_use");
  return result("unknown", "no_supported_scenario");
}

const offsetsIn = [2, 6, 12];
const eps = 1e-6; // Feet. Keep edge contacts distinct from interior membership.

function locate(p: Point, rooms: Room[]) {
  const matches = rooms.map(r => ({ id: r.id, d: boundary(p, r) })).filter(x => x.d <= eps);
  const inside = matches.filter(x => x.d < -eps);
  return {
    room: inside.length === 1 ? inside[0].id : null,
    ambiguous: inside.length > 1 || (inside.length === 1 && matches.length > 1),
  };
}

// Matching three points can miss a narrow recess between them. Permit just
// one entry through the candidate boundary before the first probe and no exits.
export function uninterrupted(rooms: Pick<Room,"id" | "ringsFt">[], origin: Point, normal: Point, owner: string,
  startsInside: boolean, entryBeforeFt=offsetsIn[0]/12-eps) {
  let entry: number | undefined;
  for (const r of rooms) for (const ring of r.ringsFt) {
    for (let i = 0; i < ring.length; i++) {
      const a = minus(ring[i], origin), b = minus(ring[(i+1) % ring.length], origin);
      const u = cross(normal, a), v = cross(normal, b);
      if ((u > eps && v > eps) || (u < -eps && v < -eps)) continue;
      const x = dot(normal, a), y = dot(normal, b);
      if (Math.max(x, y) <= eps || Math.min(x, y) > 1 + eps) continue;
      if (Math.abs(v-u) < eps) return false;
      const at = x + (y-x)*u/(u-v);
      if (at <= eps || at > 1 + eps) continue;
      if (r.id !== owner || startsInside || at >= entryBeforeFt) return false;
      if (entry !== undefined && Math.abs(entry-at) > eps) return false;
      entry = at;
    }
  }
  return true;
}

function normal(d: Device) {
  const n = d.facing;
  if (!n) return;
  const length = Math.hypot(...n);
  if (Math.abs(length-1) <= .001) return scale(n, 1/length);
}

function examine(item: Device, rooms: Room[], complete: boolean) {
  const holds: string[] = [];
  if (!complete) holds.push("verify_room_coverage");
  const axis = normal(item);
  const origin = locate(item.xyFt, rooms);
  const probes = axis ? offsetsIn.map(inches => locate(add(item.xyFt, scale(axis, inches/12)), rooms)) : [];
  const probeRooms = probes.map(q => q.room);
  const first = probeRooms[0];
  if (!axis) holds.push("verify_served_normal");
  else if (origin.ambiguous || probes.some(p => p.ambiguous)) holds.push("overlapping_footprints");
  else if (!first || !probeRooms.every(r => r === first)) holds.push("inconsistent_probes");
  else if (origin.room && origin.room !== first) holds.push("insertion_conflict");
  else if (!uninterrupted(rooms, item.xyFt, axis, first, !!origin.room)) holds.push("intervening_boundary");
  const sideRoomId = holds.length ? null : first;
  const room = rooms.find(r => r.id === sideRoomId);
  const symbol = item.symbolFt && locate(item.symbolFt, rooms);
  if (symbol && (!room || symbol.ambiguous || symbol.room !== room.id)) holds.push("check_symbol_registration_or_side");
  if ((item.tagNumber && item.tagNumber !== room?.number) || (room?.tagNumber && room.tagNumber !== room.number))
    holds.push("reconcile_room_number");
  if (item.role === "unknown") holds.push("confirm_station_role");
  if (room?.historical) holds.push("historical_context_only");
  return {
    id: item.id, role: item.role, originRoomId: origin.room, probeRooms, sideRoomId,
    ...(symbol && item.symbolFt ? {
      symbolRoomId: symbol.room, symbolOffsetIn: rounded(12*distance(item.xyFt, item.symbolFt)),
    } : {}),
    holds,
  };
}

function calculate(q: Scope) {
  const complete = q.complete && q.rooms.every(r => r.ringsFt.length > 0);
  const devices = q.items.map(item => examine(item, q.rooms, complete));
  const pairs = [];
  for (let i = 0; i < q.items.length; i++) for (let j = i+1; j < q.items.length; j++) {
    const a = q.items[i], b = q.items[j], gap = 12*distance(a.xyFt, b.xyFt);
    if (gap > 6+eps) continue;
    if (pairs.length >= 24) throw Error("Many close stations. Split the scope by wall and check for duplicate records.");
    const p = devices[i], r = devices[j], u = normal(a), v = normal(b);
    const opposed = !!(u && v && dot(u, v) < -.95 && p.sideRoomId && r.sideRoomId && p.sideRoomId !== r.sideRoomId);
    if (!opposed) {
      p.holds.push("verify_nearby_instances");
      r.holds.push("verify_nearby_instances");
    }
    pairs.push({ ids: [a.id, b.id], gapIn: rounded(gap), relation: opposed ? "opposite_sides" : "review_nearby" });
  }
  return {
    complete, probesIn: [...offsetsIn], rooms: q.rooms.map(support), pairs,
    devices: devices.map(d => ({
      ...d, holds: unique(d.holds), state: !d.sideRoomId ? "hold" : d.holds.length ? "review" : "candidate",
    })),
    limits: "Plan associations only. A nearby pair within six inches is a review cue. Keep opposite-side records distinct. Verify shared boxes and physical fit. Scenarios, including optional review, only prioritize program checks. Confirm scope, criteria, staffed call groups and annunciation separately.",
  };
}

export const sideStudy = {
  note: "Study support spaces and physical station sides. Include both room outlines and their neighbors. Supply verified served-side normals in shared XY. Compare all three probes and any registered symbols with the insertion. Room scenarios are provisional even when a side is clear.",
  input, calculate, single: true,
};

export function sideGuidance(request: string): string {
  if (!/\b(?:nurs(?:e|ing)[ -]*call|patient[ -]*call|duty stations?|call stations?)\b/i.test(request) ||
      !/\b(?:design|lay[ -]*out|plan|draft|propose|review|audit|check|verify|coordinate|assess|coverage|side|support)\b/i.test(request))
    return "";
  return "Use call_side for support scenarios or station sides. Verify equipment purpose, staff assignments and family direction. Compare 2, 6 and 12 inch probes on each side. Keep opposed devices distinct. Resolve room tags and shifted plan symbols independently.";
}
