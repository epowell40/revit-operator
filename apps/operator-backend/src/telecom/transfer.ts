import { z } from "zod";
import { id } from "./inventory.js";
import { along, dot, faceFrame, minus, project, projectionInput, unit } from "./projection.js";

const coordinate = z.number().min(-1e6).max(1e6);
const xy = z.strictObject({ x: coordinate, y: coordinate });
const frame = z.strictObject({
  origin: xy,
  axis: xy.describe("Plan vector along the same functional axis in both rooms. Not a second point."),
  mirrored: z.boolean().describe("True if the second axis is clockwise from the first.")
});
const typical = z.strictObject({
  detail: id,
  room: id,
  from: frame,
  to: frame,
  points: z.array(z.strictObject({
    key: id, at: xy, inward: xy, affIn: z.number().min(0).max(1800).optional().describe("Omit unknown elevations. Plan intent alone is not a box location.")
  })).min(1).max(12),
  faces: z.array(z.strictObject({
    face: id, start: xy, end: xy, inward: xy,
    bottomIn: z.number().min(-2400).max(2400).optional(),
    topIn: z.number().min(-2400).max(2400).optional()
  })).max(100).describe("Actual room-side face segments. Supply the physical inward vector, not the family facing flag."),
  maxShiftIn: z.number().min(0).max(120),
  maxAngleDeg: z.number().min(0).max(30),
  endMarginIn: z.number().min(0).max(240).describe("Minimum station distance from either segment end, including half the box."),
  tieIn: z.number().min(0).max(24).describe("Hold if the distance advantage of the nearest face is at most this amount.")
});

// Draft 7 additionalProperties only sees keys declared at the same level.
// Declare the combined field set here and keep both alternatives independently strict.
const input = z.union([typical, projectionInput]).meta({
  type: "object", additionalProperties: false,
  properties: Object.fromEntries(Object.keys({ ...typical.shape, ...projectionInput.shape }).map(k => [k, {}]))
});
type XY = z.infer<typeof xy>;

function basis(f: z.infer<typeof frame>) {
  const x = unit(f.axis);
  const y = f.mirrored ? { x: x.y, y: -x.x } : { x: -x.y, y: x.x };
  return { x, y };
}

function calculate(job: z.infer<typeof input>) {
  if ("mode" in job) return project(job);
  const { room, detail, points, faces } = job;
  if (new Set(points.map(p => p.key)).size !== points.length || new Set(faces.map(f => f.face)).size !== faces.length) {
    throw new Error("Use distinct source keys and distinct target face IDs.");
  }
  const a = basis(job.from), b = basis(job.to);
  function map(v: XY, origin = { x: 0, y: 0 }) {
    return along(along(origin, b.x, dot(v, a.x)), b.y, dot(v, a.y));
  }
  const supports = faces.map(f => {
    if (f.bottomIn !== undefined && f.topIn !== undefined && f.bottomIn >= f.topIn) {
      throw new Error("Use actual vertical support limits.");
    }
    return { ...f, ...faceFrame(f.start, f.end, f.inward) };
  });
  const threshold = Math.cos(job.maxAngleDeg * Math.PI / 180);
  return {
    room, detail,
    results: points.map(p => {
      const estimate = map(minus(p.at, job.from.origin), job.to.origin);
      const inward = map(unit(p.inward));
      const possible = supports.flatMap(f => {
        if (p.affIn !== undefined && ((f.bottomIn !== undefined && p.affIn < f.bottomIn)
          || (f.topIn !== undefined && p.affIn > f.topIn))) return [];
        if (dot(inward, f.normal) < threshold - 1e-9) return [];
        const stationIn = dot(minus(estimate, f.start), f.axis) * 12;
        if (stationIn < job.endMarginIn || f.lengthIn - stationIn < job.endMarginIn) return [];
        const at = along(f.start, f.axis, stationIn / 12);
        const delta = minus(at, estimate);
        const shiftIn = Math.hypot(delta.x, delta.y) * 12;
        return shiftIn <= job.maxShiftIn + 1e-8 ? [{ face: f.face, stationIn, shiftIn, at }] : [];
      }).sort((u, v) => u.shiftIn - v.shiftIn);
      const target = { key: p.key, affIn: p.affIn, estimate };
      if (!possible.length) return { ...target, hold: "No compatible surface at the estimated station." };
      if (possible.length > 1 && possible[1].shiftIn - possible[0].shiftIn <= job.tieIn + 1e-8) {
        return { ...target, hold: "Several surfaces could serve this location." };
      }
      return { ...target, ...possible[0] };
    })
  };
}

export const transfer = {
  input,
  calculate,
  note: "Rotate or mirror a typical without scaling. Or use mode project for registered equipment and faces in one room. XY feet, AFF and distances inches. Up to three nearest spans per point. xIn and alongIn run from startFt, negative offFaceIn is behind. Check layers, ends, openings and unknown heights. No service or fit decision. Use data_rough_in for a verified face."
};
