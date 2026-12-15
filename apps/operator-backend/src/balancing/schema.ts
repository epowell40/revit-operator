import { z } from "zod";
import { connectionRule } from "../design/air_preferences.js";

const elementId = z.number().int().positive();
const portId = z.number().int().nonnegative();
const name = z.string().max(320).nullish();
const coordinate = z.number().min(-1e7).max(1e7).nullish();
const ref = z.string().trim().min(1).max(160);
const terminalIds = z.array(elementId).min(1).max(6);
const port = z.strictObject({
  id: portId,
  refs: z.array(z.strictObject({ id: elementId, port: portId })).max(8)
    .describe("Physical HVAC connections only. Use reciprocal element and connector IDs. Keep unconnected ports with empty refs."),
  x: coordinate, y: coordinate, z: coordinate,
  direction: name, system: name, incomplete: z.boolean().optional()
});
const node = z.strictObject({
  id: elementId,
  kind: z.enum(["terminal", "duct", "flex", "fitting", "accessory", "equipment", "other"]),
  family: name, type: name, mark: name, description: name, partType: name, system: name,
  typeRemarks: name.describe("Air terminal type only. A balancing hint holds a proposal for confirmation. Text alone gives no credit."),
  lengthFt: z.number().min(0).max(1e6).nullish(),
  ports: z.array(port).max(64),
  incomplete: z.boolean().optional()
});
const clearance = z.number().min(0).max(1200);
export const balancingInput = z.strictObject({
  nodes: z.array(node).min(1).max(600).describe("One document and phase. Coordinates and lengths are internal feet. Flag any missing local connectors."),
  terminalIds: terminalIds.optional().describe("Air device IDs only. Defaults to all surveyed air devices if at most six."),
  incomplete: z.boolean().optional().describe("Truncated survey. Retain unresolved references and mark incomplete nodes and ports."),
  notes: z.array(z.strictObject({
    terminalIds, ref, text: z.string().trim().min(1).max(480)
  })).max(24).optional().describe("One applicable clause per record. Verify drawing leader or schedule row and type, then supply the exact selected IDs."),
  evidence: z.array(z.strictObject({ id: elementId, ref, role: z.enum(["manual", "other"]) })).max(64).optional()
    .describe("Verified function of an individual accessory or fitting. Cite the family definition or project detail."),
  connectionRules: z.array(z.strictObject({terminalIds,rule:connectionRule})).max(6).optional()
    .describe("Verified project detail for each group of selected terminals. Cite flex permission and any stricter limit, or a requirement for rigid connections. Omit unverified rules."),
  singleUnitPolicy: z.enum(["one_device","note_only","require_damper"]).optional()
    .describe("Default one_device lets the serving terminal unit balance one proven air device. Require a scoped exception with note_only, or override with require_damper for a stricter project."),
  criteria: z.strictObject({
    upstreamClearanceIn: clearance, downstreamClearanceIn: clearance,
    damperLengthIn: z.number().positive().max(1200)
  }).optional().describe("Explicit clear lengths from both ends to the damper body, plus body length. Upstream means toward the serving branch for every system.")
});

export type BalancingInput = z.infer<typeof balancingInput>;
export type BalancingNode = BalancingInput["nodes"][number];
export type BalancingPort = BalancingNode["ports"][number];
export type BalancingCriteria = NonNullable<BalancingInput["criteria"]>;
export type BalancingEvidence = NonNullable<BalancingInput["evidence"]>[number];
