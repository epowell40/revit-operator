import { z } from "zod";
import { add, cross, distance, distinct, dot, id, minus, point, rounded, scale, source, type Point } from "./common.js";

const input = z.strictObject({
  room: id,
  source: source.describe("Verified applicable detail or measured example and scale, independent of the target room."),
  controls: z.array(z.strictObject({
    id, fromFt: point, toFt: point,
  })).min(3).max(16).describe("Distinct paired fixed points in feet. Span the room with noncollinear corners, openings or wall ends. Use consistent landmarks and measure both scales independently."),
  targets: z.array(z.strictObject({
    id, fromFt: point,
  })).min(1).max(24).describe("Served positions or actual host tips in the source frame. Text and symbol centers can be displaced."),
  toleranceIn: z.number().min(.01).max(24).describe("Maximum allowed control residual in inches for provisional registration, not installation clearance."),
}).refine(p => distinct(p.controls.map(c => c.id)) && distinct(p.targets.map(t => t.id)),
  "Use distinct control IDs and distinct target IDs")
  .refine(p => p.controls.every((c, i) => p.controls.slice(0, i).every(b =>
    distance(c.fromFt, b.fromFt) > .001 && distance(c.toFt, b.toFt) > .001)),
  "Repeated physical control");

type Fit = z.infer<typeof input>;
const average = (p: Point[]) => scale(p.reduce(add), 1 / p.length);
const roundPair = (p: Point) => p.map(rounded);

// Solve both orthogonal least-squares problems in the plane. No room-specific scale,
// shear or local warp. A reflection can be as good as a rotation on a thin baseline.
function trial(p: Fit, mirrored: boolean) {
  const sign = mirrored ? -1 : 1;
  const from = average(p.controls.map(c => c.fromFt));
  const to = average(p.controls.map(c => c.toFt));
  const centered = (q: Point): Point => [q[0] - from[0], (q[1] - from[1]) * sign];
  let a = 0, b = 0;
  for (const c of p.controls) {
    const u = centered(c.fromFt), v = minus(c.toFt, to);
    a += dot(u, v);
    b += cross(u, v);
  }
  const length = Math.hypot(a, b);
  if (length < 1e-10) return null;
  const xBasis: Point = [a / length, b / length];
  const yBasis: Point = [-sign * xBasis[1], sign * xBasis[0]];
  const map = (q: Point) => add(to, add(scale(xBasis, q[0]-from[0]), scale(yBasis, q[1]-from[1])));
  const offsets = p.controls.map(c => distance(map(c.fromFt), c.toFt) * 12);
  const worst = Math.max(...offsets);
  return {
    worst, map, xBasis, yBasis,
    summary: {
      mirrored, maxIn: rounded(worst), worstControl: p.controls[offsets.indexOf(worst)].id,
      rmsIn: rounded(Math.sqrt(offsets.reduce((s, d) => s + d*d, 0) / offsets.length)),
    },
  };
}

function fit(p: Fit) {
  const trials = [trial(p, false), trial(p, true)].filter(t => t !== null);
  const eligible = trials.filter(t => t.worst <= p.toleranceIn + 1e-8);
  const common = { room: p.room, source: p.source, trials: trials.map(t => t.summary) };
  if (eligible.length !== 1) return {
    ...common, result: "hold" as const, reason: eligible.length ? "ambiguous_handedness" : "check_scale_or_room_variant",
  };
  const match = eligible[0];
  return {
    ...common, result: "registered" as const,
    mirrored: match.summary.mirrored, xBasis: roundPair(match.xBasis), yBasis: roundPair(match.yBasis),
    positions: p.targets.map(q => ({ id: q.id, xyFt: roundPair(match.map(q.fromFt)) })),
    verify: "Check actual host face, serving side, equipment clearance, elevation, wet boundary and access before layout.",
  };
}

export const callFit = {
  note: "Transfer a verified room typical as provisional XY references using rigid registration, including mirrors. Use at least three independent measured controls in feet. Resolve ambiguous or changed rooms individually. A fit does not establish device type, reach, host clearance, routing or applicability.",
  input,
  calculate: fit,
};
