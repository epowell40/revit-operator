import { z } from "zod";

const id = z.number().int().positive();
const portNumber = z.number().int().nonnegative();
const name = z.string().max(320).nullish();
const ref = z.string().trim().min(1).max(160);
const coordinate = z.number().min(-1e7).max(1e7).nullish();
const service = z.enum(["cold", "hot", "recirc", "heating_supply", "heating_return"]);
const address = z.strictObject({ id, port: portNumber });
const branch = address.extend({ service });
const role = z.enum(["ahu", "vav", "isolation", "other"]);
const port = z.strictObject({
  id: portNumber,
  refs: z.array(address).max(8).describe("Physical piping only. Preserve reciprocal connector IDs and unknown frontiers."),
  x: coordinate, y: coordinate, z: coordinate,
  direction: name, system: name.describe("PipeSystemType if known."), incomplete: z.boolean().optional()
});
const node = z.strictObject({
  id, kind: z.enum(["pipe", "flex", "fitting", "accessory", "fixture", "equipment", "other"]),
  role: z.enum(["source", ...role.options]).nullish().describe("Only use a confirmed role. A unique source port can identify the feed."),
  ports: z.array(port).max(64), lengthFt: z.number().min(0).max(1e6).nullish(),
  level: z.number().int().nullish(), room: name.describe("Unambiguous room ID for this level and phase."),
  family: name, type: name, mark: name, description: name, partType: name, system: name,
  incomplete: z.boolean().optional()
});
const circuit = z.strictObject({
  service, nodes: z.array(node).min(1).max(300),
  feed: address.optional().describe("Verified port on root element aimed toward loads, opposite fluid flow on returns. Ignore its other branches."),
  incomplete: z.boolean().optional()
});
const clearance = z.number().min(0).max(1200);
export const isolationInput = z.strictObject({
  systems: z.array(circuit).min(1).max(5).describe("One system per service, one document and phase. Internal feet. Use the same equipment IDs on heating supply and return."),
  rooms: z.array(z.strictObject({ id, room:z.string().trim().min(1).max(160), level:id, ref })).max(300).optional()
    .describe("One verified room assignment per load ID. Use the endpoint model level, and a stable room key including the linked source when relevant."),
  evidence: z.array(z.strictObject({ id, role, ref })).max(96).optional(),
  access: z.array(z.strictObject({ id, state: z.enum(["clear", "blocked", "unknown"]), ref })).max(96).optional()
    .describe("Independent physical access evidence per valve. Leave unknown pending measurement."),
  targets: z.array(branch.extend({ reason:z.enum(["riser", "major", "detail"]), ref })).max(48).optional()
    .describe("Explicit branch, floor takeoff or equipment detail requirements. Cite the drawing and exact outgoing port."),
  criteria: z.strictObject({
    upstreamClearanceIn: clearance, downstreamClearanceIn: clearance,
    valveLengthIn: z.number().positive().max(1200)
  }).optional().describe("Clearance inches from branch-side and load-side ends to body edges, plus physical valve length."),
  focus: z.array(branch).min(1).max(10).optional().describe("Inspect selected feed or fork ports, including a nested branch. Pairing still uses both heating systems."),
  offset: z.number().int().min(0).max(100000).optional().describe("Zero-based offset in ranked branch decisions. Up to ten rows per response.")
});

export type IsolationInput = z.infer<typeof isolationInput>;
export type Circuit = IsolationInput["systems"][number];
export type PipeNode = Circuit["nodes"][number];
export type PipePort = PipeNode["ports"][number];
export type Service = Circuit["service"];
export type Outlet = z.infer<typeof branch>;
export type FunctionEvidence = NonNullable<IsolationInput["evidence"]>[number];
export type Access = NonNullable<IsolationInput["access"]>[number];
export type Target = NonNullable<IsolationInput["targets"]>[number];

export function key(q: Outlet): string {
  return [q.service, q.id, q.port].join("/");
}

export function isHeating(service: Service) {
  return service === "heating_supply" || service === "heating_return";
}
