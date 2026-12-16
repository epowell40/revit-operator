import { z } from "zod";
import { checkService, familyEvidence } from "./service.js";
import { duty, id } from "./inventory.js";

const span = z.number().positive().max(24000);
const offset = z.number().min(0).max(480);
const position = z.number().min(-24000).max(24000);
const dimensions = { widthIn: span, heightIn: span };
const box = z.strictObject({
  key: id,
  kind: z.enum(["power", "data", "obstacle"]),
  family: familyEvidence.optional().describe("Use the placed instance. Data is the signal position, including AV when requested."),
  serves: id.optional().describe("For existing data only. A confirmed endpoint ID. Omit if not known."),
  xIn: position, affIn: position, ...dimensions
});
const target = z.strictObject({
  endpoint: id, duty,
  signal: z.enum(["data", "av"]).optional().describe("Set to require family evidence for the outlet and any paired power. Default data when checking supplied evidence."),
  family: familyEvidence.optional().describe("Proposed box family only. Existing service must carry its own evidence."),
  xIn: position.describe("Target center along face, not a plan X coordinate."),
  affIn: position.optional(),
  ...dimensions,
  power: id.optional().describe("Key of verified associated power on this face."),
  reachIn: offset.describe("Maximum horizontal shift from target, including existing service."),
  mode: z.enum(["fixed", "align", "stack", "serve"]),
  serviceArea: z.strictObject({
    ref: id, alongIn: z.tuple([position, position]), affIn: z.tuple([position, position])
  }).optional().describe("Measured usable rectangle in this face frame, e.g. behind a display or within a single desk bay. Bound the whole box. Include blockers as existing obstacles. Required for serve. Explicit target AFF stays mandatory.")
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

// Coordinates read at six decimal feet can differ by 0.000012 in
// across two exports. Keep that noise separate from physical clearances.
const sameCenter = (a: number,b: number) => Math.abs(a-b) <= 0.00002;

function alignment(a: Place, power: Box | undefined) {
  if (!power) return "unpaired";
  if (sameCenter(a.affIn, power.affIn)) return "same_height";
  if (sameCenter(a.xIn, power.xIn)) return "stacked";
  return "offset";
}

// A usable box and a coordinated pair are separate decisions. The user
// may nominate a service area without requiring exact pair alignment.
function inArea(t: Target, p: Place) {
  const a = t.serviceArea;
  return !a || (p.xIn-p.widthIn/2>=a.alongIn[0]-eps && p.xIn+p.widthIn/2<=a.alongIn[1]+eps &&
    p.affIn-p.heightIn/2>=a.affIn[0]-eps && p.affIn+p.heightIn/2<=a.affIn[1]+eps);
}

// Candidate centers at the preferred point, both clear edges of nearby
// blockers and the limits of the intersection. Do not infer a cable route.
function serviceOptions(job: Job, t: Target, power: Box | undefined, blockers: Place[]) {
  const area=t.serviceArea!;
  const hx=t.widthIn/2, hy=t.heightIn/2;
  const lo=Math.max(hx,area.alongIn[0]+hx,t.xIn-t.reachIn);
  const hi=Math.min(job.lengthIn-hx,area.alongIn[1]-hx,t.xIn+t.reachIn);
  const bottom=Math.max(job.bottomIn,area.affIn[0])+hy;
  const top=Math.min(job.topIn,area.affIn[1])-hy;
  if(hi<lo-eps || top<bottom-eps)return [];
  const center=(bottom+top)/2;
  const heights=t.affIn===undefined ? [...new Set([power?.affIn??center,center,bottom,top])] : [t.affIn];
  const options:Place[]=[];
  for(const affIn of heights){
    if(affIn<bottom-eps || affIn>top+eps)continue;
    const xs=new Set([Math.min(hi, Math.max(lo,t.xIn)),lo,hi]);
    for(const p of blockers){
      if(Math.abs(affIn-p.affIn)>=hy+p.heightIn/2+job.gapIn)continue;
      const dx=hx+p.widthIn/2+job.gapIn;
      xs.add(p.xIn-dx);xs.add(p.xIn+dx);
    }
    for(const xIn of xs)if(xIn>=lo-eps&&xIn<=hi+eps)
      options.push({xIn,affIn,widthIn:t.widthIn,heightIn:t.heightIn});
  }
  // Prefer side by side. A different feasible height is a coordination
  // item. Preserve the same bounded two-choice search used by align.
  const targetHeight=power && power.affIn>=bottom && power.affIn<=top ? power.affIn : center;
  const offset=(p: Place)=>Math.abs(p.affIn-targetHeight);
  const proximity=(p: Place)=>Math.abs(p.xIn-(power?.xIn??t.xIn));
  return options.sort((a,b)=>offset(a)-offset(b) || proximity(a)-proximity(b) ||
    Math.abs(a.xIn-t.xIn)-Math.abs(b.xIn-t.xIn) || a.xIn-b.xIn);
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
    return inArea(t, p) && p.xIn - p.widthIn / 2 >= -eps && p.xIn + p.widthIn / 2 <= job.lengthIn + eps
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
    serviceArea?: string;
    outletBasis?: string;
  };
  const rows = new Map<string, Row>();
  const linked = (t: Target) => t.power ? boxes.get(t.power) : undefined;
  function hold(t: Target, reason: string) {
    rows.set(t.endpoint, { endpoint: t.endpoint, duty: t.duty, action: "hold", reason });
  }
  // Screen only the family actually used. A proposed type cannot vouch for
  // an existing box. Preserve the legacy geometry study for untyped inputs.
  const outletBasis = new Map<Target, string>();
  for (const t of targets) {
    const power = linked(t);
    if (t.power && (t.signal || power?.family)) {
      const pair = checkService("power", power?.family);
      if (!pair.supported) { hold(t, "Check power outlet: " + pair.basis); continue; }
    }
    const reuse = existing.find(b => b.serves === t.endpoint);
    const family = reuse ? reuse.family : t.family;
    if (t.signal || family || t.family) {
      const outlet = checkService(t.signal ?? "data", family);
      if (!outlet.supported) { hold(t, "Check signal outlet: " + outlet.basis); continue; }
      outletBasis.set(t, outlet.basis);
    }
  }
  function assign(t: Target, p: Place, reuse?: string) {
    rows.set(t.endpoint, {
      endpoint: t.endpoint, duty: t.duty, action: reuse ? "reuse" : "propose",
      xIn: p.xIn, affIn: p.affIn, existing: reuse, power: t.power, alignment: alignment(p, linked(t)),
      ...((reuse || outletBasis.has(t)) && { outletBasis: outletBasis.get(t) ?? "geometry_only" }),
      ...(t.serviceArea ? { serviceArea: t.serviceArea.ref } : {})
    });
  }

  // Reserve fixed positions before fitting flexible rows. When two fixed
  // requests collide, retain both decisions as exceptions rather than moving one.
  const fixed = targets.flatMap(t => !rows.has(t.endpoint) && t.mode === "fixed" ? options(t).map(p => ({ t, p })) : []);
  const flexible: { t: Target; choices: Place[] }[] = [];
  for (const t of targets) {
    if (rows.has(t.endpoint)) continue;
    if (!job.verified) { hold(t, "Serving side or support unverified."); continue; }
    const power = linked(t);
    if (t.power && power?.kind !== "power") { hold(t, "Missing same-face power evidence."); continue; }
    const a = t.serviceArea;
    if (a && (a.affIn[1] <= a.affIn[0] || a.alongIn[1] <= a.alongIn[0]))
      throw Error("Check the extents of the service area.");
    if (t.mode === "serve" && !a) {
      hold(t, "Measure the service area before using a flexible location."); continue;
    }
    const locations = t.mode === "serve"
      ? serviceOptions(job, t, power, [...existing, ...fixed.map(f => f.p)])
      : options(t, power);
    if (!locations.length) { hold(t, "Check height, allowed arrangement and power association."); continue; }
    const supplied = existing.filter(b => b.serves === t.endpoint);
    if (supplied.length > 1) { hold(t, "Resolve duplicate existing service."); continue; }
    const reuse = supplied[0];
    if (reuse) {
      if (reuse.widthIn + eps < t.widthIn || reuse.heightIn + eps < t.heightIn) {
        hold(t, "Existing box is smaller than the requested envelope. Check type, capacity and depth.");
        continue;
      }
      const compatible = t.mode === "serve" ? true : t.mode === "fixed" ? Math.abs(t.xIn - reuse.xIn) <= eps
        : t.mode === "align" ? alignment(reuse, power) === "same_height" : alignment(reuse, power) === "stacked";
      if (!compatible || (t.affIn !== undefined && Math.abs(reuse.affIn - t.affIn) > eps)
        || !fits(t, reuse) || existing.some(b => b !== reuse && clash(reuse, b, gapIn))) {
        hold(t, "Existing service conflicts with requested geometry. Verify before changing.");
      } else assign(t, reuse, reuse.key);
      continue;
    }
    const nearby = existing.some(b => b.kind === "data" && !b.serves &&
      (!b.family || checkService(t.signal ?? "data", b.family).basis !== "power_only") &&
      (a && inArea(t, b) || locations.some(p => Math.hypot(p.xIn - b.xIn, p.affIn - b.affIn) <= job.checkExistingIn + eps)));
    if (nearby) { hold(t, "Confirm who the nearby data box serves."); continue; }
    const choices = locations.filter(p => fits(t, p) && !existing.some(b => clash(p, b, gapIn))
      && !fixed.some(f => f.t !== t && clash(p, f.p, gapIn)));
    if (!choices.length) { hold(t, "No clear position in the allowed arrangement and reach."); continue; }
    if (t.mode === "fixed") assign(t, choices[0]);
    else flexible.push({ t, choices: choices.slice(0, 2) });
  }

  // Bounded to eight targets and at most two proposed alternatives each. First
  // maximize requested services, then provisional services. Respect the
  // preference order within each service area before other proximity ties.
  flexible.sort((a, b) => a.t.endpoint < b.t.endpoint ? -1 : 1);
  const chosen = new Map<Target, Place>();
  let best = new Map<Target, Place>(), score = -1, rank = Infinity, shift = Infinity;
  function search(i: number, value: number, distance: number, alternate: number) {
    if (i === flexible.length) {
      if (value > score || (value === score && (alternate < rank || alternate === rank && distance < shift))) {
        best = new Map(chosen);
        rank = alternate;
        score = value;
        shift = distance;
      }
      return;
    }
    const { t, choices } = flexible[i];
    for (const p of choices) {
      if ([...chosen.values()].some(q => clash(p, q, gapIn))) continue;
      chosen.set(t, p);
      search(i + 1, value + (t.duty === "requested" ? targets.length + 1 : 1), distance + Math.abs(t.xIn - p.xIn),
        alternate + (t.mode === "serve" && p !== choices[0] ? 1 : 0));
      chosen.delete(t);
    }
    search(i + 1, value, distance, alternate);
  }
  search(0, 0, 0, 0);
  for (const { t } of flexible) {
    const p = best.get(t);
    if (p) assign(t, p);
    else hold(t, "Competing requests share a constrained space.");
  }
  return {
    room, face, pathway: job.pathway ?? null,
    ...(job.pathwayCheck && { pathwayReview: reviewPathway(job, job.pathwayCheck) }),
    rows: targets.map(t => rows.get(t.endpoint)!),
    geometryOnly: targets.filter(t => !outletBasis.has(t) && rows.get(t.endpoint)?.action !== "hold").map(t => t.endpoint),
    unassignedExisting: existing.filter(b => b.kind === "data" && !b.serves).length
  };
}

export const roughIn = {
  input,
  calculate,
  note: "Plan one verified serving face at a time. Inches, center points, x from face start and height AFF. Supply measured box/obstacle envelopes, openings and a clear gap. Fixed requires a height. Align uses named power height, stack requires a permitted vertical arrangement. Serve prefers alignment within a verified serviceArea, accepts an assigned usable box at another height unless AFF is specified, and checks a limited set of candidate centers. An offset is a coordination issue. For split batches carry forward blockers and proposed boxes. Use pathwayCheck for common route intent only. A valid box position can still have a route hold. Check depth, installation and the model independently. Set signal and supply family evidence before choosing types. The geometryOnly endpoints have no confirmed signal box function. No cable/port count."
};
