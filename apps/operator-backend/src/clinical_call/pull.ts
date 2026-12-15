import { z } from "zod";
import { add, coordinate, cross, distance, dot, id, minus, point, range, rounded, scale, segment, source, unique } from "./common.js";
import type { Interval, Point } from "./common.js";

const inches = z.number().min(0).max(600);
const positive = inches.gt(0);
const evidence = z.enum(["measured", "estimated", "unknown"]);
const curtainRange = z.strictObject({
  offsetIn: range.refine(([lo, hi]) => -600 <= lo && lo <= 0 && hi >= 0 && hi <= 600 && lo < hi,
    "Give distinct signed limits bracketing zero, in inches")
    .describe("Parallel displacement of the whole opening. Positive is toward insideFt. Include zero."),
  evidence: evidence.describe("Evidence for these limits. Mark an assumed fabric position or tolerance estimated."),
  source: source.describe("Basis for the wet limits or explicit sensitivity assumption"),
});
const reach = z.strictObject({ fromFt: point, maxIn: positive })
  .describe("Horizontal reach from the documented approach point. Field-check height, access and usable clearance.");
const fixture = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("toilet"),
    frontFt: point.describe("Bowl front center in plan, not family insertion"),
    forward: point.describe("Direction from tank toward bowl front. Measure or verify before use."),
    offsetIn: range.describe("Allowed extent along side wall relative to bowl front, positive toward open floor"),
    maxSideIn: positive,
    reach: reach.optional(),
  }),
  z.strictObject({
    kind: z.literal("shower"),
    curtainFt: segment.describe("Reference opening between curtain jambs in plan. Mark a track proxy estimated."),
    curtainRange: curtainRange.optional().describe("Require one center across a range of parallel curtain positions. Use the common usable opening width."),
    insideFt: point.describe("A known wet-side point"),
    staff: reach.describe("Point outside the curtain with reach through the opening"),
  }),
]);

const pullInput = z.strictObject({
  id, source,
  faceFt: segment.describe("ONE continuous finished solid wall segment on the serving side. Use feet for XY."),
  fixture,
  mountIn: range.describe("Project mounting band above local finished floor in inches"),
  datum: z.enum(["center", "plate"]).describe("Whether the limits apply to device center or the whole faceplate"),
  plateIn: z.tuple([positive, positive]).describe("Width and height including required installation space"),
  endIn: inches.describe("Proposed cord end height AFF"),
  endRangeIn: range.describe("Permitted cord-end heights AFF"),
  clearIn: inches.describe("Required clear margin from obstructions and face edges"),
  cordHalfWidthIn: inches.describe("Include any required cord swing space"),
  depth: z.strictObject({
    reference: source.describe("Verified finished surface used as zero. Positive inches extend into the served room."),
    cordIn: positive.describe("Assumed straight drop center from finish, at the housing exit"),
    plateIn: positive.describe("Housing projection from finish, independent of faceplate width and height"),
    wallClearIn: inches.describe("Margin at the wall beyond the cord half width"),
    source: source.describe("Basis for product dimensions and straight drop, including estimates"),
  }).optional(),
  obstacles: z.array(z.strictObject({
    id, alongIn: range, affIn: range,
    plateAboveIn: inches.optional().describe("Minimum vertical gap below a projecting plate when it is above this obstacle. Does not widen the cord or lateral spacing."),
    depthIn: range.optional().describe("Min and max occupied depth from the same finish, positive into the room. Split rails, mounts and curved accessories into meaningful bands."),
    source: source.optional().describe("Evidence for the occupied volume, required with depthIn"),
  }).refine(o => !o.depthIn || !!o.source, "Identify the source of each depth interval"))
    .max(32).describe("Grab bars, openings, accessories and blocked access, inches along face from first endpoint and above floor. Missing depth remains a full projection."),
  evidence: evidence.describe("Least certain of geometry, obstructions, approach and detail"),
  check: z.union([
    z.strictObject({ xyFt: point, affIn: inches, source: source.optional() }),
    z.strictObject({ alongIn: coordinate, affIn: inches, source }),
  ]).optional().describe("Center to check at affIn. Give XY in feet or inches from faceFt[0] toward faceFt[1]. Cite the dimension witness and datum or identify an assumed trial. Without check, only a search runs."),
}).refine(p => p.mountIn[0] >= 0 && p.endRangeIn[0] >= 0, "Use local AFF, nonnegative")
  .refine(p => p.depth || !p.obstacles.some(o => o.depthIn), "Supply a common depth reference and product geometry")
  .refine(p => p.fixture.kind !== "toilet" || Math.hypot(...p.fixture.forward) > 0.001, "Missing forward direction");

type Pull = z.infer<typeof pullInput>;

// Keep the requested point even if another prerequisite prevents screening.
// Retain full precision and off-face XY so projections cannot hide a bad host.
export function pendingPullCheck(faceFt: Pull["faceFt"], check: Pull["check"]) {
  if (!check) return { state: "search_only" as const };
  const [a, b] = faceFt;
  const axis = scale(minus(b, a), 1 / distance(a, b));
  const alongIn = "alongIn" in check ? check.alongIn : dot(minus(check.xyFt, a), axis) * 12;
  const xyFt = "xyFt" in check ? check.xyFt : add(a, scale(axis, alongIn / 12));
  return { state: "not_checked" as const, xyFt, alongIn, affIn: check.affIn, source: check.source ?? null };
}

type Rect = { id: string; x: Interval; y: Interval; part: "plate" | "cord"; effect: "projection" | "envelope" | "approach" };
type PullEvidence = Pick<Pull, "id" | "source" | "evidence" | "depth"> & {
  checkedSection?: Pick<Rect, "id" | "part" | "effect">[];
};
const eps = 1e-7;
const inRange = (value: number, r: Interval) => value >= r[0] - eps && value <= r[1] + eps;
const clamp = (v: number, r: Interval) => Math.min(r[1], Math.max(r[0], v));

// World-coordinate subtraction can turn a single allowable center into a
// tiny reversed interval. Collapse only numerical noise in plan (inches).
function nonempty(span: Interval) {
  if (span[0] <= span[1]) return true;
  if (span[0] - span[1] > eps) return false;
  span[0] = span[1] = (span[0] + span[1]) / 2;
  return true;
}

// Clip an allowed span by a linear half-plane f(x) >= 0. All calculations in inches.
function clip(span: Interval, f: (x: number) => number) {
  const k = f(1) - f(0);
  if (Math.abs(k) < 1e-9) return f(0) >= -eps;
  const cut = -f(0) / k;
  if (k > 0) span[0] = Math.max(span[0], cut);
  else span[1] = Math.min(span[1], cut);
  return nonempty(span);
}

function constrain(p: Pull, x: Interval, axis: Point, xy: (t: number) => Point, limits: Interval) {
  const f = p.fixture;
  const along = (pt: Point) => dot(minus(pt, p.faceFt[0]), axis) * 12;
  const across = (pt: Point) => Math.abs(cross(minus(pt, p.faceFt[0]), axis)) * 12;
  const withinReach = (target: z.infer<typeof reach>) => {
    const v = across(target.fromFt);
    if (v > target.maxIn + eps) return false;
    const radius = Math.sqrt(Math.max(0, target.maxIn ** 2 - v ** 2));
    x[0] = Math.max(x[0], along(target.fromFt) - radius);
    x[1] = Math.min(x[1], along(target.fromFt) + radius);
    return nonempty(x);
  };
  if (f.kind === "toilet") {
    const orientation = dot(axis, f.forward) / Math.hypot(...f.forward);
    if (Math.abs(orientation) < 0.995 || across(f.frontFt) < eps || across(f.frontFt) > f.maxSideIn + eps)
      return "side_wall";
    const sign = Math.sign(orientation);
    const center = along(f.frontFt);
    const inset = p.datum === "plate" ? p.plateIn[0] / 2 : 0;
    const limits = f.offsetIn.map(dx => center + dx * sign);
    x[0] = Math.max(x[0], Math.min(...limits) + inset);
    x[1] = Math.min(x[1], Math.max(...limits) - inset);
    if (!nonempty(x)) return "bowl_front_offset";
    if (f.reach && !withinReach(f.reach)) return "reach";
    return null;
  }
  const [a, b] = f.curtainFt;
  const curtain = minus(b, a);
  const side = (pt: Point) => cross(curtain, minus(pt, a)) * 12 / Math.hypot(...curtain);
  const sign = Math.sign(side(f.insideFt));
  const staff = f.staff.fromFt;
  const [lo, hi] = limits;
  if (!sign || sign * side(staff) >= lo - eps) return "staff_approach";
  if (f.curtainRange && sign * side(f.insideFt) <= hi + eps) return "wet_side_unverified";
  const margin = Math.max(p.plateIn[0] / 2, p.cordHalfWidthIn) + p.clearIn;
  const depth = (t: number) => side(xy(t)) * sign - hi;
  if (!clip(x, t => depth(t - margin) - eps * 2) || !clip(x, t => depth(t + margin) - eps * 2))
    return "outside_curtain";
  // Staff stays dry throughout, so the two jamb tests have a fixed orientation.
  // For a given center both are affine in the translation. Intersecting the
  // endpoint cones covers every intermediate line, even for an oblique approach.
  const normal = scale([-curtain[1], curtain[0]], sign / (12 * Math.hypot(...curtain)));
  for (const offset of lo === hi ? [lo] : [lo, hi]) {
    const delta = scale(normal, offset);
    const left = add(minus(a, staff), delta), right = add(minus(b, staff), delta);
    const direction = Math.sign(cross(left, right));
    if (!direction || !clip(x, t => direction * cross(left, minus(xy(t), staff))) ||
        !clip(x, t => direction * cross(minus(xy(t), staff), right))) return "through_jamb";
  }
  if (!withinReach(f.staff)) return "reach";
  return null;
}

// Between each pair of rectangle edges, the permitted set of heights is constant.
// Include narrow gaps and edge cells in addition to the preferred point, avoiding a sampling grid.
function candidates(interval: Interval, preferred: number, obstacles: Interval[]) {
  const edges = unique([...interval, ...obstacles.flat()].filter(v => inRange(v, interval))).sort((a, b) => a - b);
  return unique([clamp(preferred, interval), ...edges, ...edges.slice(1).flatMap((b, i) => {
    const a = edges[i];
    const margin = Math.min((b - a) / 2, 0.125);
    return [a + margin, b - margin];
  })]);
}

function solve(p: Pull, limits: Interval = [0, 0]) {
  const [a, b] = p.faceFt;
  const length = distance(a, b);
  const axis = scale(minus(b, a), 1 / length);
  const xy = (t: number) => add(a, scale(axis, t / 12));
  const width = p.plateIn[0] / 2, height = p.plateIn[1] / 2;
  const inset = Math.max(width, p.cordHalfWidthIn) + p.clearIn;
  const x: Interval = [inset, length * 12 - inset];
  const margin = p.datum === "plate" ? height : 0;
  const y: Interval = [Math.max(p.mountIn[0] + margin, p.endIn + height + eps), p.mountIn[1] - margin];
  const depth = p.depth;
  const base: PullEvidence = { id: p.id, source: p.source, evidence: p.evidence, ...(depth ? { depth } : {}) };
  const requested = pendingPullCheck(p.faceFt, p.check);
  const stop = (reason: string) => ({ ...base, result: "hold", reason, checkReceipt: requested });
  if (p.evidence === "unknown") return stop("missing_geometry_or_criteria");
  if (depth && depth.cordIn > depth.plateIn) return stop("verify_drop_geometry");
  if (depth && depth.cordIn + eps < p.cordHalfWidthIn + depth.wallClearIn) return stop("cord_wall_clearance");
  if (!inRange(p.endIn, p.endRangeIn)) return stop("cord_end_range");
  if (!nonempty(x) || y[0] > y[1]) return stop("insufficient_mounting_space");
  const problem = constrain(p, x, axis, xy, limits);
  if (problem) return stop(problem);

  const exclusions: Rect[] = [];
  const radius = p.cordHalfWidthIn + p.clearIn;
  for (const obstacle of p.obstacles) {
    const { id, affIn: [bottom, top], alongIn: [start, end], depthIn } = obstacle;
    const dx = width + p.clearIn, dy = height + p.clearIn;
    function screen(part: Rect["part"], x: Interval, y: Interval, front: number, back: number) {
      // A rail in front can hide a cord without physically intersecting it.
      // Keep that approach on hold. Missing depth can never clear a projection.
      if (depth && depthIn && depthIn[1] < back - eps) return;
      const effect = !depth || !depthIn ? "projection" : depthIn[0] > front + eps ? "approach" : "envelope";
      exclusions.push({ id, x, y, part, effect });
    }
    const above = Math.max(p.clearIn, (obstacle.plateAboveIn ?? 0) - 2 * eps);
    screen("plate", [start - dx, end + dx], [bottom - dy, top + height + above], (depth?.plateIn ?? 0) + p.clearIn, 0);
    if (top >= p.endIn - p.clearIn) {
      screen("cord", [start - radius, end + radius], [bottom - p.clearIn, Infinity],
        (depth?.cordIn ?? 0) + radius, Math.max(0, (depth?.cordIn ?? 0) - radius));
    }
  }
  const housings = exclusions.filter(r => r.part === "plate" && r.effect !== "approach");
  const collisions = exclusions.filter(r => r.effect !== "approach");
  const hits = (u: number, v: number) => exclusions.filter(r => inRange(u, r.x) && inRange(v, r.y));
  const contacts = (u: number, v: number) => unique(hits(u, v).map(r => r.id));
  const detail = (u: number, v: number) => hits(u, v).map(r => ({ id: r.id, part: r.part, effect: r.effect }));
  const f = p.fixture;
  const forward = f.kind === "toilet" ? dot(f.forward, axis) : dot(minus(f.staff.fromFt, f.insideFt), axis);
  let u = forward >= 0 ? x[1] : x[0];
  let v = f.kind === "toilet" ? y[0] : y[1];
  const check: string[] = [];
  if (requested.state === "not_checked") {
    u = requested.alongIn;
    v = requested.affIn;
    if (distance(xy(u), requested.xyFt) * 12 > 0.125) check.push("wrong_face");
    if (!inRange(u, x)) check.push("outside_reachable_span");
    if (!inRange(v, y)) check.push("height");
    if (contacts(u, v).length) check.push("obstructed");
  }
  const blockedBy = contacts(u, v);
  const approach = f.kind === "toilet" ? f.reach : f.staff;
  // The nearest section, alternate center or later curtain trial may have
  // different obstructions. These facts refer only to the submitted center.
  const checkReceipt = requested.state === "search_only" ? requested : {
    ...requested, state: check.length ? "rejected" as const : "candidate_only" as const, blockedBy,
    ...(approach ? { horizontalReachIn: distance(approach.fromFt, requested.xyFt) * 12, maxIn: approach.maxIn } : {}),
    ...(f.kind === "shower" ? { testedOffsetsIn: limits } : {}),
  };
  const inspected = { checkReceipt, ...(depth && p.check ? { checkedSection: detail(u, v) } : {}) };
  function nearest(rects: Rect[]) {
    let best: { u: number; v: number; score: number } | undefined;
    const heights = candidates(y, v, rects.map(r => r.y));
    for (const testX of candidates(x, u, rects.map(r => r.x))) {
      const active = rects.filter(r => inRange(testX, r.x));
      for (const testY of heights) {
        const score = Math.hypot(testX - u, testY - v);
        if ((!best || score < best.score) && !active.some(r => inRange(testY, r.y)))
          best = { u: testX, v: testY, score };
      }
    }
    return best;
  }
  const best = nearest(exclusions);
  if (!best) {
    // The submitted point can be on a different face even when every
    // alternative is blocked. Keep both reasons in a single disposition.
    const failed = p.check && check.length ? { ...inspected, check } : inspected;
    // A projected grab bar may overstate a physical collision. Preserve the specific hold and
    // a point to inspect in section. Never treat this point as a viable installation.
    const physicalGap = depth && exclusions.length !== collisions.length ? nearest(collisions) : undefined;
    const inspect = physicalGap ?? nearest(housings);
    if (inspect) {
      const section = detail(inspect.u, inspect.v);
      const reason = physicalGap ? "access_review" :
        section.some(r => r.part === "cord" && r.effect === "envelope") ? "cord_envelope" : "cord_projection";
      return { ...stop(reason), ...failed, blockedBy: contacts(inspect.u, inspect.v),
        ...(depth ? { section } : {}),
        inspectSectionAt: { centerFt: xy(inspect.u).map(rounded), centerIn: rounded(inspect.v) } };
    }
    return { ...stop("obstructed"), ...failed, blockedBy: unique(housings.filter(r =>
      r.x[0] <= x[1] && r.x[1] >= x[0] && r.y[0] <= y[1] && r.y[1] >= y[0]).map(r => r.id)) };
  }
  const center = xy(best.u);
  // Rounding the center to five decimal feet can put a strict wet-side edge
  // back on the curtain. Preserve the calculated point for a range recheck.
  const ranged = f.kind === "shower" && f.curtainRange;
  return {
    ...base, result: !p.check ? "candidate" : check.length ? "relocate" : "retain_candidate",
    check, blockedBy, ...inspected, xyFt: ranged ? center : center.map(rounded), affIn: ranged ? best.v : rounded(best.v), endIn: p.endIn,
    alongIn: rounded(best.u), horizontalReachIn: approach ? rounded(distance(approach.fromFt, center) * 12) : null,
  };
}

function calculate(p: Pull) {
  if (p.fixture.kind !== "shower" || !p.fixture.curtainRange) return solve(p);
  const { curtainRange: limits, ...reference } = p.fixture;
  const quality = [p.evidence, limits.evidence];
  const evidence: Pull["evidence"] = quality.includes("unknown") ? "unknown"
    : quality.includes("estimated") ? "estimated" : "measured";
  const atReference = solve({ ...p, evidence, fixture: reference });
  // No widening of the original screen. Keep prior holds and never expose a
  // nominal candidate as a fallback when the common range has no solution.
  const joint = "xyFt" in atReference ? solve({ ...p, evidence }, limits.offsetIn) : atReference;
  const receipt = { ...limits, referenceResult: atReference.result };
  if ("xyFt" in joint) return { ...joint, curtainRange: receipt };
  // A failed limit identifies which side needs coordination. If both limits
  // admit different points, neither one is a witness for a usable common point.
  const witness = () => {
    if ("reason" in atReference) return { kind: "reference_held", offsetIn: 0, reason: atReference.reason };
    for (const offsetIn of limits.offsetIn) {
      if (offsetIn === 0) continue;
      const endpoint = solve({ ...p, evidence }, [offsetIn, offsetIn]);
      if ("reason" in endpoint) return { kind: "limit_held", offsetIn, reason: endpoint.reason };
    }
    return { kind: "no_common_center", reason: joint.reason };
  };
  return { ...joint, curtainRange: { ...receipt, witness: witness() } };
}

export const callPull = {
  note: "One solid finished face per WC or shower pull. Use project dimensions. Submit check {alongIn,affIn,source} or {xyFt,affIn,source} to test an exact center. Read checkReceipt for that point. A search or inspectSectionAt alone never verifies a chosen center. Check both plate and cord. For an uncertain straight curtain use fixture.curtainRange. testedOffsetsIn records the span actually checked. Resolve folds, openings, actual depth, reach, wet rating and installed hardware separately. Treat a hidden cord as an access review. All candidates are provisional.",
  input: pullInput,
  calculate,
};
