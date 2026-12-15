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

const input = z.strictObject({
  room: id,
  station: id.describe("One work position or independent equipment group. Split adjacent seats."),
  kind: z.enum(["desk", "equipment"]),
  verified: z.boolean().describe("Verify membership from the equipment plan, counter, seat and service access. Proximity alone is insufficient."),
  evidence: id.describe("Reference for the physical group or the unresolved possibility."),
  services: z.array(service).min(1).max(12)
});

type Service = z.infer<typeof service>;

function calculate({ room, station, kind, verified, evidence, services }: z.infer<typeof input>) {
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

  // A phone, scanner or printer sharing a known work surface can still need
  // its own box. Keep those service requests unresolved until confirmed.
  const ordinary = (s: Service) => ["computer", "phone", "printer", "scanner"].includes(s.role);
  const peers = services.filter(s => ordinary(s) && (s.duty !== "skip" || s.assignment));
  const seats = peers.filter(s => s.role === "computer");
  const anchors = seats.length ? seats : peers.filter(s => s.role === "phone");
  for (const s of open) {
    if (kind !== "desk" || !ordinary(s) || peers.length === 1) {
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
  note: "Use after data_inventory. Check enlarged plans and elevations. Group one verified work position at a time. Keep each endpoint even when a common box seems plausible. For a desk, a computer or lone phone can anchor a proposal. Other devices need confirmation before sharing. Displays, monitoring and specialty services remain separate unless assigned explicitly. Hold means unresolved service. A box does not determine any port or cable count."
};
