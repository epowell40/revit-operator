import { z } from "zod";
import { id } from "./inventory.js";

const service = z.strictObject({
  endpoint: id.describe("One unique physical equipment or service key from data_inventory."),
  duty: z.enum(["requested", "likely", "hold", "skip"]),
  role: z.enum(["computer", "phone", "printer", "scanner", "display", "monitoring", "tube", "specialist", "other"]),
  assignment: z.strictObject({
    box: id.describe("Known physical box ID. Give separate IDs for dedicated boxes."),
    ref: id.describe("Project detail, existing service or owner instruction proving this assignment.")
  }).optional()
});

const coordinate = z.number().min(-1e6).max(1e6);
const point = z.strictObject({
  key: id, x: coordinate, y: coordinate,
  seatDirection: z.tuple([coordinate, coordinate]).nullable().describe("Verified direction from worktop toward user, or null for unknown or estimated. Never synthesize it from item and chair positions.")
});
const onDesk = point.extend({ surface: id.describe("Verified worktop ID. An overlapping bounding box alone is insufficient.") });
const position = z.strictObject({
  pairing: z.enum(["candidate", "plan_only", "ambiguous", "contested", "no_candidate"])
    .describe("Status from data_reconcile for this computer and desk phone, including adjacent positions."),
  computer: onDesk,
  phone: onDesk,
  chairs: z.array(point).max(16).describe("All task chairs competing for either device, each with seatDirection. Use the selected chair ID as the station key. Plan coordinates in feet.")
});
const seated = z.strictObject({
  policy: z.enum(["project_example", "owner_allows", "separate", "conflict", "unknown"]),
  ref: id.describe("Local shared-box precedent or owner instruction for this position. A generic multiport detail alone is insufficient."),
  phoneMount: z.enum(["desk", "wall", "unknown"]),
  position: position.optional()
});

type Point = z.infer<typeof point>;
function inches(a: Point, b: Point) {
  return 12 * Math.hypot(a.x - b.x, a.y - b.y);
}
function cosine([x, y]: number[], [u, v]: number[]) {
  const norm = Math.hypot(x, y) * Math.hypot(u, v);
  return norm ? (x * u + y * v) / norm : -1;
}

// Conservative first-pass screen for a single seated position. The caller
// checks service duties, the enlarged plan, usable support and seat ownership.
function commonWorktop(p: z.infer<typeof position>, station: string) {
  const { computer: pc, phone, chairs, pairing } = p;
  if (pairing !== "candidate" && pairing !== "plan_only") return;
  if (pc.surface !== phone.surface || inches(pc, phone) > 36) return;
  const keys = [pc.key, phone.key, pc.surface, ...chairs.map(c => c.key)];
  if (new Set(keys).size !== keys.length) return;
  if (pc.seatDirection && phone.seatDirection && cosine(pc.seatDirection, phone.seatDirection) < 0.866) return "orientation";
  const candidate = chairs.find(c => c.key === station);
  if (!candidate) return;
  // A seat vector inferred from the candidate seat is circular evidence.
  // With a missing direction, require a verified work position and an
  // uncontested chair for BOTH devices. Preserve any measured contradictions.
  if (!pc.seatDirection || !phone.seatDirection || !candidate.seatDirection) {
    if (inches(pc, candidate) > 36 || inches(phone, candidate) > 42) return;
    const pcAxis = [candidate.x - pc.x, candidate.y - pc.y];
    if ((pc.seatDirection && cosine(pc.seatDirection, pcAxis) < 0.92)
      || (candidate.seatDirection && cosine(candidate.seatDirection, pc.seatDirection ?? pcAxis) < 0.9)
      || (phone.seatDirection && cosine(phone.seatDirection, pc.seatDirection ?? candidate.seatDirection ?? pcAxis) < 0.866)
      || Math.hypot(...pcAxis) < 1e-6) return "orientation";
    if (chairs.some(c => c !== candidate && (inches(pc, c) <= 36 || inches(phone, c) <= 42))) return "nearby";
    return "seat_only";
  }
  const direction = pc.seatDirection;
  const aligned = chairs.filter(c => inches(pc, c) <= 36
    && cosine(direction, [c.x - pc.x, c.y - pc.y]) >= 0.92
    && (!c.seatDirection || cosine(direction, c.seatDirection) >= 0.9));
  if (aligned.length !== 1 || aligned[0].key !== station) return;
  const reach = inches(phone, aligned[0]);
  if (reach > 42) return;
  // A chair outside the computer's reach can still be the handset's closest seat.
  if (chairs.some(c => c.key !== station && inches(phone, c) <= reach + 1e-6)) return "competing";
  return "shared";
}

const input = z.strictObject({
  room: id,
  station: id.describe("One work position or independent equipment group. Split adjacent seats."),
  kind: z.enum(["desk", "equipment"]),
  verified: z.boolean().describe("Verify membership from the equipment plan, counter, seat and service access. Proximity alone is insufficient."),
  evidence: id.describe("Reference for the physical group or the unresolved possibility."),
  seatedRoughIn: seated.optional(),
  services: z.array(service).min(1).max(12)
});

type Service = z.infer<typeof service>;

function calculate({ room, station, kind, verified, evidence, services, seatedRoughIn: desk }: z.infer<typeof input>) {
  if (desk && kind !== "desk") throw new Error("Seated evidence applies only to desks.");
  if (new Set(services.map(s => s.endpoint)).size !== services.length) {
    throw new Error("Resolve duplicate service IDs before grouping.");
  }
  const boxes: {
    anchor: string;
    endpoints: string[];
    duty: "requested" | "likely";
    basis: "documented" | "provisional";
    box?: string;
    refs?: string[];
    surface?: string;
    review?: string;
  }[] = [];
  const holds: { endpoint: string; reason: string; possibleAnchor?: string }[] = [];
  const ignored: string[] = [];
  const open: Service[] = [];
  const assigned = new Map<string, Service[]>();
  const hold = (s: Service, reason: string) => holds.push({ endpoint: s.endpoint, reason });
  function propose(s: Service) {
    if (s.duty !== "requested" && s.duty !== "likely") throw new Error("Unresolved station service.");
    boxes.push({ anchor: s.endpoint, endpoints: [s.endpoint], duty: s.duty, basis: "provisional" });
  }
  for (const s of services) {
    if (!verified) {
      hold(s, "Check station membership and access.");
    } else if (s.assignment) {
      const members = assigned.get(s.assignment.box) ?? [];
      members.push(s);
      assigned.set(s.assignment.box, members);
    } else if (s.duty === "skip") {
      ignored.push(s.endpoint);
    } else if (s.duty === "hold") {
      hold(s, "Resolve service evidence.");
    } else {
      open.push(s);
    }
  }
  for (const [box, members] of assigned) {
    if (desk && (desk.phoneMount === "wall" || desk.policy === "separate" || desk.policy === "conflict")
        && members.length > 1 && members.some(s => s.role === "phone")) {
      for (const s of members) hold(s, "Resolve shared box assignment against phone mounting and owner instructions.");
      continue;
    }
    if (members.some(s => s.duty === "hold" || s.duty === "skip")) {
      for (const s of members) hold(s, "Resolve assignment and service conflict at this box.");
      continue;
    }
    boxes.push({
      basis: "documented", box, anchor: members[0].endpoint,
      endpoints: members.map(s => s.endpoint),
      duty: members.some(s => s.duty === "requested") ? "requested" : "likely",
      refs: [...new Set(members.map(s => s.assignment!.ref))]
    });
  }

  // Only a supported computer and desk phone can share a provisional anchor.
  const ordinary = (s: Service) => ["computer", "phone", "printer", "scanner"].includes(s.role);
  const peers = services.filter(s => ordinary(s) && (s.duty !== "skip" || s.assignment));
  const seats = peers.filter(s => s.role === "computer");
  const phones = peers.filter(s => s.role === "phone");
  const p = desk?.position;
  const pc = seats[0], phone = phones[0];
  const eligible = p && seats.length === 1 && phones.length === 1
    && desk.phoneMount === "desk" && (desk.policy === "owner_allows" || desk.policy === "project_example")
    && pc.duty === "requested" && phone.duty === "requested" && open.includes(pc) && open.includes(phone)
    && pc.endpoint === p.computer.key && phone.endpoint === p.phone.key;
  const pairing = eligible ? commonWorktop(p, station) : undefined;
  const shared = eligible && (pairing === "shared" || pairing === "seat_only");
  if (shared) {
    boxes.push({
      anchor: pc.endpoint, endpoints: [pc.endpoint, phone.endpoint], duty: "requested", basis: "provisional",
      refs: [desk.ref], surface: p.computer.surface,
      review: pairing === "seat_only"
        ? "Provisional shared rough-in from a verified common worktop and one reachable seat. Direction unverified. Confirm bay, pathway, capacity and individual connections."
        : "Shared rough-in only. Confirm owner acceptance, pathway, capacity and individual connections."
    });
  }
  const anchors = seats.length ? seats : phones;
  for (const s of open) {
    if (shared && (s === pc || s === phone)) continue;
    if (s.role === "phone" && desk && (desk.phoneMount === "wall" || desk.policy === "conflict")) {
      hold(s, "Confirm separate phone mounting and service instructions.");
    } else if (s.role === "phone" && desk?.policy === "separate") {
      propose(s);
    } else if (s.role === "phone" && desk && seats.length) {
      if (desk.phoneMount !== "desk" || desk.policy === "unknown") {
        hold(s, "Verify desk mounting and applicable local service evidence.");
      } else if (!p || (p.pairing !== "candidate" && p.pairing !== "plan_only")) {
        hold(s, "Resolve competing positions before proposing a shared rough-in.");
      } else if (pairing === "nearby") {
        hold(s, "Another task chair is within reach and directions are incomplete. Confirm the serving seat before sharing.");
      } else if (pairing === "competing") {
        hold(s, "Another task chair is as close or closer to the handset. Verify its work position before sharing.");
      } else if (pairing === "orientation") {
        hold(s, "The worktop directions disagree. Keep the computer proposal and confirm the handset bay from a plan or detail.");
      } else {
        hold(s, "Check endpoint assignments, worktop, orientation and the unique seated position.");
      }
    } else if (kind !== "desk" || !ordinary(s) || peers.length === 1) {
      propose(s);
    } else if (anchors.length !== 1) {
      hold(s, "Confirm each work position and shared devices.");
    } else if (s === anchors[0]) {
      propose(s);
    } else if (anchors[0].duty === "skip" || anchors[0].duty === "hold" || anchors[0].assignment) {
      hold(s, "No confirmed permission to extend another service.");
    } else {
      holds.push({
        endpoint: s.endpoint, possibleAnchor: anchors[0].endpoint,
        reason: "Confirm shared capacity and pathway or provide separate service."
      });
    }
  }
  return { room, station, evidence, boxes, holds, ignored };
}

export const station = {
  input,
  calculate,
  note: "Use after data_inventory. Group one verified work position at a time and keep each endpoint. For seatedRoughIn include local sharing evidence, matching IDs, a common worktop and competing chairs for both devices. Use seatDirection:null for any unmeasured or inferred direction. Supply a vector only for verified axes. A single uncontested seat on a verified common worktop can support provisional sharing. Use each seat once. At a corner, verify the handset bay from an enlarged plan or elevation. Retry disputed sharing only with new evidence. Keep the computer proposal while the handset is unresolved. Separate displays, monitoring and specialty equipment unless explicitly assigned. A shared rough-in implies no port or cable count."
};
