import { z } from "zod";
import { id } from "./inventory.js";

type XY = { x: number; y: number };
export const dot = (a: XY, b: XY) => a.x * b.x + a.y * b.y;
export const minus = (a: XY, b: XY) => ({ x: a.x - b.x, y: a.y - b.y });
export const along = (p: XY, a: XY, t: number) => ({ x: p.x + t * a.x, y: p.y + t * a.y });

export function unit(v: XY) {
  const m = Math.hypot(v.x, v.y);
  if (m < 1e-8) throw new Error("Use distinct segment ends and nonzero basis and normal vectors.");
  return { x: v.x / m, y: v.y / m };
}

export function faceFrame(start: XY, end: XY, inward: XY) {
  const v = minus(end, start);
  const axis = unit(v), normal = unit(inward);
  if (Math.abs(dot(axis, normal)) > 0.01) throw new Error("A face normal must be perpendicular to its segment.");
  return { axis, normal, lengthIn: 12 * Math.hypot(v.x, v.y) };
}

const coordinate = z.number().min(-1e6).max(1e6);
const vector = z.tuple([coordinate, coordinate]);
const inches = z.number().min(-2400).max(2400);
const band = z.tuple([inches, inches]).refine(([a, b]) => a < b, "Use increasing AFF bounds.");
const size = z.number().positive().max(96);
const interruption = z.strictObject({
  ref: id, alongIn: z.tuple([coordinate, coordinate]).refine(([a, b]) => a < b, "Use increasing distances from startFt."),
  affIn: band.optional()
});

export const projectionInput = z.strictObject({
  mode: z.literal("project"),
  frame: id.describe("One registered source, level and phase for all geometry in this room."),
  room: id,
  points: z.array(z.strictObject({ id, xyFt: vector, affIn: inches.nullish() })).min(1).max(8),
  faces: z.array(z.strictObject({
    id, startFt: vector, endFt: vector, normal: vector.describe("Measured normal into this room."),
    affIn: band.optional(), interruptions: z.array(interruption).max(32).optional()
  })).max(64),
  plateIn: z.tuple([size, size]).optional().describe("Width and height. Omit for center projections only."),
  tieIn: z.number().min(0).max(24).optional()
});

const xy = ([x, y]: number[]): XY => ({ x, y });
const round = (n: number) => +n.toFixed(6);
const eps = 1e-7;
const cross = (a: XY, b: XY) => a.x * b.y - a.y * b.x;

export function project(job: z.infer<typeof projectionInput>) {
  const { room, frame, faces, points, plateIn, tieIn = 0 } = job;
  for (const group of [faces, points]) {
    if (new Set(group.map(v => v.id)).size !== group.length) throw new Error("Use unique point IDs and unique face IDs.");
  }
  const spans = faces.map(f => {
    const start = xy(f.startFt);
    return { ...f, start, ...faceFrame(start, xy(f.endFt), xy(f.normal)) };
  });
  const dx = (plateIn?.[0] ?? 0) / 2, dz = (plateIn?.[1] ?? 0) / 2;
  const results = points.map(p => {
    const z = p.affIn;
    const ranked = spans.map(f => {
      const delta = minus(xy(p.xyFt), f.start);
      const x = 12 * dot(delta, f.axis);
      // Use the surveyed normal for the sign, not as a rounded projection axis.
      const side = 12 * cross(f.axis, delta) * Math.sign(cross(f.axis, f.normal));
      // Rank by distance to the finite segment. Never silently clamp a point to a corner.
      const end = Math.min(x, f.lengthIn - x);
      const distance = Math.hypot(side, Math.min(end, 0));
      return { f, x, side, end, distance };
    }).sort((a, b) => a.distance - b.distance || a.f.id.localeCompare(b.f.id));
    const candidates = ranked.slice(0, 3).map(({ f, x, side, end, distance }) => {
      const flags: string[] = [];
      if (side < -eps) flags.push("opposite_side");
      if (end < -eps) flags.push("beyond_end");
      else if (end < dx - eps) flags.push("plate_over_end");
      if (z == null) flags.push("height_unknown");
      if (end >= -eps && ranked.some(c => c.end >= -eps && c.side >= -eps && c.side < side - eps &&
        Math.abs(cross(c.f.axis, f.axis)) < 1e-6 && dot(c.f.normal, f.normal) > 0)) flags.push("nearer_layer");
      if (!f.affIn) flags.push("face_height_unknown");
      else if (z != null && (z - dz < f.affIn[0] - eps || z + dz > f.affIn[1] + eps)) flags.push("outside_height");
      if (!f.interruptions) flags.push("interruptions_unknown");
      const hits = (f.interruptions ?? []).filter(b => x + dx >= b.alongIn[0] - eps && x - dx <= b.alongIn[1] + eps &&
        (z == null || !b.affIn || (z + dz >= b.affIn[0] - eps && z - dz <= b.affIn[1] + eps)));
      if (hits.length) flags.push(z == null || hits.some(b => !b.affIn) ? "check_blocked_heights" : "interruption");
      const at = along(f.start, f.axis, x / 12);
      return {
        face: f.id, xIn: round(x), lengthIn: round(f.lengthIn), offFaceIn: round(side),
        distanceIn: round(distance), projectedFt: side < -eps || end < -eps ? null : [round(at.x), round(at.y)],
        flags,
        ...(hits.length ? { interruptions: hits.slice(0, 2).map(b => ({ ref: b.ref, affIn: b.affIn ?? null })),
          moreInterruptions: Math.max(0, hits.length - 2) } : {})
      };
    });
    const ties = ranked.filter(v => v.distance <= ranked[0].distance + tieIn + eps).length;
    return { key: p.id, affIn: z ?? null, candidates, moreFaces: ranked.length - candidates.length,
      hold: !ranked.length ? "No measured faces." : ties > 1 ? "Competing faces." : undefined,
      ties: ties > 1 ? ties : undefined };
  });
  return { mode: "project" as const, room, frame, plateIn: plateIn ?? null, planOnly: true, results };
}
