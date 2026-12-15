import { z } from "zod";
import { duty, id } from "./inventory.js";

const span = z.number().positive().max(24000);
const offset = z.number().min(0).max(480);
const position = z.number().min(-24000).max(24000);
const dimensions = { widthIn: span, heightIn: span };
const box = z.strictObject({
  key: id,
  kind: z.enum(["power", "data", "obstacle"]),
  serves: id.optional().describe("For existing data only. A confirmed endpoint ID. Omit if not known."),
  xIn: position, affIn: position, ...dimensions
});
const target = z.strictObject({
  endpoint: id, duty,
  xIn: position.describe("Target center along face, not a plan X coordinate."),
  affIn: position.optional(),
  ...dimensions,
  power: id.optional().describe("Key of verified associated power on this face."),
  reachIn: offset.describe("Maximum horizontal shift from target, including existing service."),
  mode: z.enum(["fixed", "align", "stack"])
});
// Evaluate one common documented route condition at a time. Splitting a
// long face cannot establish whether multiple boxes may share a pathway.
const pathwayCheck = z.strictObject({
  instruction: z.enum(["accessible_ceiling_stub", "continuous_conduit", "existing_pathway", "vendor", "undetermined"]),
  destination: id.optional().describe("Actual accessible termination or serving space from the survey."),
  surveyRef: id.optional().describe("Specific ceiling, pathway or route observation."),
  route: z.enum(["clear", "blocked", "unknown"]),
  ceilingAccess: z.enum(["accessible", "inaccessible", "unknown"]).optional(),
  openRunAllowed: z.boolean().optional().describe("Only true with explicit applicable permission for the open portion."),
  spareCapacity: z.boolean().optional().describe("Only true with verified usable capacity on the existing route.")
});
const input = z.strictObject({
  room: id, face: id,
  verified: z.boolean().describe("Confirm all inputs use the actual serving side, room, phase and support."),
  lengthIn: span, bottomIn: position, topIn: position,
  gapIn: z.number().min(0).max(48).describe("Project clear edge gap between physical envelopes."),
  checkExistingIn: offset.describe("Plan and height search radius for unassigned data at a candidate."),
  pathway: id.optional().describe("Reference to pathway intent, if known. No automatic conduit sizing."),
  pathwayCheck: pathwayCheck.optional().describe("Use the pathway reference for the governing project directive. Review one common route intent per item, separately from wall placement."),
  existing: z.array(box).max(80),
  targets: z.array(target).min(1).max(8)
});

type Job = z.infer<typeof input>;
type Box = z.infer<typeof box>;
type Target = z.infer<typeof target>;
type Place = Pick<Box, "xIn" | "affIn" | "widthIn" | "heightIn">;
const eps = 1e-6;

function clash(a: Place, b: Place, gap: number) {
  return Math.abs(a.xIn - b.xIn) + eps < (a.widthIn + b.widthIn) / 2 + gap
    && Math.abs(a.affIn - b.affIn) + eps < (a.heightIn + b.heightIn) / 2 + gap;
}

function alignment(a: Place, power: Box | undefined) {
  if (!power) return "unpaired";
  if (Math.abs(a.affIn - power.affIn) <= eps) return "same_height";
  if (Math.abs(a.xIn - power.xIn) <= eps) return "stacked";
  return "offset";
}

function reviewPathway(job: Job, check: z.infer<typeof pathwayCheck>) {
  const { instruction, destination, surveyRef } = check;
  const hold = (reason: string) => ({ action: "hold" as const, instruction, reason });
  if (!job.pathway || instruction === "undetermined") return hold("Find the applicable project pathway instruction.");
  if (instruction === "vendor") return hold("Coordinate the vendor interface, handoff and route.");
  if (!job.verified || !surveyRef || !destination || check.route !== "clear") {
    return hold("Verify the serving face, route and destination before proposing a path.");
  }
  if (instruction === "accessible_ceiling_stub" && (check.ceilingAccess !== "accessible" || check.openRunAllowed !== true)) {
    return hold("Confirm ceiling access and permission for the open portion. Check other project route options.");
  }
  if (instruction === "existing_pathway" && check.spareCapacity !== true) {
    return hold("Confirm spare capacity on the existing pathway.");
  }
  return { action: "propose" as const, instruction, destination, surveyRef,
    reason: "Intent only. Check each endpoint, routing, sizing and any shared segments separately." };
}

function calculate(job: Job) {
  const { room, face, targets, existing, gapIn } = job;
  const boxes = new Map(existing.map(b => [b.key, b]));
  const endpoints = new Set(targets.map(t => t.endpoint));
  if (endpoints.size !== targets.length || boxes.size !== existing.length) {
    throw new Error("Resolve duplicate endpoints or physical boxes before planning.");
  }
  if (job.bottomIn >= job.topIn) throw new Error("The usable support must have positive height.");
  if (existing.some(b => b.kind !== "data" && b.serves)) throw new Error("Only data can satisfy a data endpoint.");
  function fits(t: Target, p: Place) {
    return p.xIn - p.widthIn / 2 >= -eps && p.xIn + p.widthIn / 2 <= job.lengthIn + eps
      && p.affIn - p.heightIn / 2 >= job.bottomIn - eps && p.affIn + p.heightIn / 2 <= job.topIn + eps
      && Math.abs(p.xIn - t.xIn) <= t.reachIn + eps;
  }
  function options(t: Target, power?: Box): Place[] {
    const at = (xIn: number, affIn: number) => ({ xIn, affIn, widthIn: t.widthIn, heightIn: t.heightIn });
    if (t.mode === "fixed") return t.affIn === undefined ? [] : [at(t.xIn, t.affIn)];
    if (!power) return [];
    if (t.mode === "stack") {
      if (t.affIn !== undefined) return [at(power.xIn, t.affIn)];
      const dz = (t.heightIn + power.heightIn) / 2 + gapIn;
      return [at(power.xIn, power.affIn + dz), at(power.xIn, power.affIn - dz)];
    }
    if (t.affIn !== undefined && Math.abs(t.affIn - power.affIn) > eps) return [];
    const dx = (t.widthIn + power.widthIn) / 2 + gapIn;
    return [at(power.xIn - dx, power.affIn), at(power.xIn + dx, power.affIn)];
  }
  type Row = {
    endpoint: string; duty: Target["duty"]; action: "reuse" | "propose" | "hold";
    reason?: string; existing?: string; power?: string; xIn?: number; affIn?: number;
    alignment?: ReturnType<typeof alignment>;
  };
  const rows = new Map<string, Row>();
  const linked = (t: Target) => t.power ? boxes.get(t.power) : undefined;
  function hold(t: Target, reason: string) {
    rows.set(t.endpoint, { endpoint: t.endpoint, duty: t.duty, action: "hold", reason });
  }
  function assign(t: Target, p: Place, reuse?: string) {
    rows.set(t.endpoint, {
      endpoint: t.endpoint, duty: t.duty, action: reuse ? "reuse" : "propose",
      xIn: p.xIn, affIn: p.affIn, existing: reuse, power: t.power, alignment: alignment(p, linked(t))
    });
  }

  // Reserve fixed positions before fitting flexible rows. When two fixed
  // requests collide, retain both decisions as exceptions rather than moving one.
  const fixed = targets.flatMap(t => t.mode === "fixed" ? options(t).map(p => ({ t, p })) : []);
  const flexible: { t: Target; choices: Place[] }[] = [];
  for (const t of targets) {
    if (!job.verified) { hold(t, "Serving side or support unverified."); continue; }
    const power = linked(t);
    if (t.power && power?.kind !== "power") { hold(t, "Missing same-face power evidence."); continue; }
    const locations = options(t, power);
    if (!locations.length) { hold(t, "Check height, allowed arrangement and power association."); continue; }
    const supplied = existing.filter(b => b.serves === t.endpoint);
    if (supplied.length > 1) { hold(t, "Resolve duplicate existing service."); continue; }
    const reuse = supplied[0];
    if (reuse) {
      if (reuse.widthIn + eps < t.widthIn || reuse.heightIn + eps < t.heightIn) {
        hold(t, "Existing box is smaller than the requested envelope. Check type, capacity and depth.");
        continue;
      }
      const compatible = t.mode === "fixed" ? Math.abs(t.xIn - reuse.xIn) <= eps
        : t.mode === "align" ? alignment(reuse, power) === "same_height" : alignment(reuse, power) === "stacked";
      if (!compatible || (t.affIn !== undefined && Math.abs(reuse.affIn - t.affIn) > eps)
        || !fits(t, reuse) || existing.some(b => b !== reuse && clash(reuse, b, gapIn))) {
        hold(t, "Existing service conflicts with requested geometry. Verify before changing.");
      } else assign(t, reuse, reuse.key);
      continue;
    }
    const nearby = existing.some(b => b.kind === "data" && !b.serves && locations.some(p =>
      Math.hypot(p.xIn - b.xIn, p.affIn - b.affIn) <= job.checkExistingIn + eps));
    if (nearby) { hold(t, "Confirm who the nearby data box serves."); continue; }
    const choices = locations.filter(p => fits(t, p) && !existing.some(b => clash(p, b, gapIn))
      && !fixed.some(f => f.t !== t && clash(p, f.p, gapIn)));
    if (!choices.length) { hold(t, "No clear position in the allowed arrangement and reach."); continue; }
    if (t.mode === "fixed") assign(t, choices[0]);
    else flexible.push({ t, choices });
  }

  // Bounded to eight targets and at most two proposed alternatives each. First
  // maximize requested services, then provisional services, then proximity.
  flexible.sort((a, b) => a.t.endpoint < b.t.endpoint ? -1 : 1);
  const chosen = new Map<Target, Place>();
  let best = new Map<Target, Place>(), score = -1, shift = Infinity;
  function search(i: number, value: number, distance: number) {
    if (i === flexible.length) {
      if (value > score || (value === score && distance < shift)) {
        best = new Map(chosen);
        score = value;
        shift = distance;
      }
      return;
    }
    const { t, choices } = flexible[i];
    for (const p of choices) {
      if ([...chosen.values()].some(q => clash(p, q, gapIn))) continue;
      chosen.set(t, p);
      search(i + 1, value + (t.duty === "requested" ? targets.length + 1 : 1), distance + Math.abs(t.xIn - p.xIn));
      chosen.delete(t);
    }
    search(i + 1, value, distance);
  }
  search(0, 0, 0);
  for (const { t } of flexible) {
    const p = best.get(t);
    if (p) assign(t, p);
    else hold(t, "Competing requests share a constrained space.");
  }
  return {
    room, face, pathway: job.pathway ?? null,
    ...(job.pathwayCheck && { pathwayReview: reviewPathway(job, job.pathwayCheck) }),
    rows: targets.map(t => rows.get(t.endpoint)!),
    unassignedExisting: existing.filter(b => b.kind === "data" && !b.serves).length
  };
}

export const roughIn = {
  input,
  calculate,
  note: "Plan one verified serving face at a time. Inches, center points, x from face start and height AFF. Supply measured box/obstacle envelopes, openings and a clear gap. Fixed requires a height. Align uses named power height, stack requires a permitted vertical arrangement. For split batches carry forward blockers and proposed boxes. Use pathwayCheck for common route intent only. A valid box position can still have a route hold. Check depth, installation and the model independently. No cable/port count."
};
