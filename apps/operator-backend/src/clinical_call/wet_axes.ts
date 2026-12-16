import { z } from "zod";
import { coordinate, cross, distance, distinct, dot, id, minus, point, scale, segment, source } from "./common.js";
import type { Interval, Point } from "./common.js";
import { callPull, pendingPullCheck } from "./pull.js";

const quality = z.enum(["measured", "estimated", "unknown"]);
type Quality = z.infer<typeof quality>;
const least = (values: Quality[]): Quality => values.includes("unknown") ? "unknown"
  : values.includes("estimated") ? "estimated" : "measured";
const xyz = z.tuple([coordinate, coordinate, coordinate]);
const box = z.strictObject({
  id, source, evidence: quality,
  kind: z.enum(["bar", "support", "seat", "track", "door", "opening", "swing", "accessory"])
    .describe("Use door/opening for a break in the finish, swing for motion, track for one straight curtain proxy."),
  boundsFt: z.tuple([xyz, xyz]).refine(([a, b]) => a.every((v, i) => v <= b[i]), "Minimum must precede maximum on every axis")
    .optional().describe("Host XYZ [min,max] in feet, axis aligned. Transform all corners of a linked box first. Omit only if unknown."),
  plateAboveIn: z.number().min(0).max(600).optional().describe("Explicit gap above this object for the trial plate"),
}).refine(b => !!b.boundsFt || b.evidence === "unknown", "Provide the bounds or mark this obstacle unknown");

// Keep one definition of the fixture, reach and plate checks. Deliberately omit
// occupied depth. The front and back of a bounding box do not establish a solid.
const fields = callPull.input.shape;
const pull = z.strictObject({
  source, evidence: quality, fixture: fields.fixture, plateIn: fields.plateIn, mountIn: fields.mountIn,
  datum: fields.datum, endIn: fields.endIn, endRangeIn: fields.endRangeIn, clearIn: fields.clearIn,
  cordHalfWidthIn: fields.cordHalfWidthIn, check: fields.check,
});
const input = z.strictObject({
  id, source, evidence: quality.describe("Basis of this finished face and floor"),
  faceFt: segment.describe("Host XY of one continuous finished wall segment. Distances increase from first to second."),
  floorFt: coordinate.describe("Finished floor elevation in host feet"),
  inward: point.describe("Unit XY face normal pointing into the served room, as for mount_face"),
  boxes: z.array(box).min(1).max(12).describe("Include relevant seats, rails, hardware and door travel. Give each envelope its own source ID."),
  pull: pull.optional().describe("Optional call_pull study on the projected obstacles. Include reach and opening assumptions here."),
}).refine(p => distinct(p.boxes.map(b => b.id)), "Give each envelope a distinct id")
  .refine(p => p.boxes.filter(b => b.kind === "track").length <= 1, "Use one straight track per face")
  .refine(p => Math.abs(Math.hypot(...p.inward) - 1) <= .001 &&
    Math.abs(dot(minus(p.faceFt[1], p.faceFt[0]), p.inward)) <= .0001 * distance(...p.faceFt),
    "Use the serving unit normal perpendicular to the face");

type Box = z.infer<typeof box>;
type Bounds = NonNullable<Box["boundsFt"]>;
type Input = z.infer<typeof input>;
const eps = 1e-6; // inches, for coincident edges

// Extrema of a linear projection onto a horizontal unit axis. Each Cartesian
// component contributes its own min/max, even where the axis changes sign.
// The two stored opposite corners alone are insufficient on an angled wall.
function span([[x, y], [X, Y]]: Bounds, [u, v]: Point, [a, b]: Point): Interval {
  const dx = [(x - u) * a, (X - u) * a], dy = [(y - v) * b, (Y - v) * b];
  return [12 * (Math.min(...dx) + Math.min(...dy)), 12 * (Math.max(...dx) + Math.max(...dy))];
}

function project(p: Input, along: Point, inward: Point, length: number) {
  const [a] = p.faceFt;
  return p.boxes.flatMap(b => {
    if (!b.boundsFt) return [];
    const { boundsFt, ...meta } = b;
    const alongIn = span(boundsFt, a, along);
    const affIn: Interval = [12 * (boundsFt[0][2] - p.floorFt), 12 * (boundsFt[1][2] - p.floorFt)];
    const depthEnvelopeIn = span(boundsFt, a, inward);
    const clippedIn: Interval | null = alongIn[0] > length + eps || alongIn[1] < -eps ? null
      : [Math.min(length, Math.max(0, alongIn[0])), Math.max(0, Math.min(length, alongIn[1]))];
    const side = depthEnvelopeIn[1] < -eps ? "back" : depthEnvelopeIn[0] > eps ? "front" : "at_face";
    return [{ ...meta, alongIn, clippedIn, affIn, depthEnvelopeIn, side }];
  });
}

function calculate(p: Input) {
  const [a, b] = p.faceFt;
  const length = distance(a, b);
  const along = scale(minus(b, a), 1 / length);
  // The section survey uses inward x Z as positive. A face may have either order.
  const sectionSign = Math.sign(cross(along, p.inward));
  const inward = scale([-along[1], along[0]], sectionSign);
  const projections = project(p, along, inward, 12 * length);
  const scope = {
    id: p.id, source: p.source, frameEvidence: p.evidence,
    faceFt: p.faceFt, lengthIn: 12 * length, inward, floorFt: p.floorFt,
    section: { origin_ft: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, p.floorFt], sign: sectionSign, zeroAlongIn: 6 * length },
    projections,
    limits: "Only clipped spans screen the wall. Depth envelopes cannot prove contact or clearance. Check actual sections, door travel and approach independently.",
  };
  const hold = (reason: string, ids: string[] = []) => ({
    ...scope, result: "hold" as const, reason, ids,
    ...(p.pull ? { checkReceipt: pendingPullCheck(p.faceFt, p.pull.check) } : {}),
  });
  const unknown = p.boxes.filter(r => r.evidence === "unknown");
  if (p.evidence === "unknown" || unknown.length) return hold("unknown_envelope_or_frame", unknown.map(r => r.id));
  const otherSide = projections.filter(r => r.clippedIn && r.side === "back");
  if (otherSide.length) return hold("verify_wall_side", otherSide.map(r => r.id));
  const openings = projections.filter(r => (r.kind === "door" || r.kind === "opening") &&
    r.side === "at_face" && r.clippedIn && r.clippedIn[1] - r.clippedIn[0] > eps);
  if (openings.length) return hold("split_face_at_opening", openings.map(r => r.id));
  if (!p.pull) return { ...scope, result: "projection_only" as const };
  if (!projections.some(r => r.clippedIn)) return hold("verify_face_extent", projections.map(r => r.id));

  let fixture = p.pull.fixture;
  const onRoomSide = (pt: Point) => dot(minus(pt, a), inward) * 12 > eps;
  if (fixture.kind === "toilet" ? !onRoomSide(fixture.frontFt) || fixture.reach && !onRoomSide(fixture.reach.fromFt)
    : !onRoomSide(fixture.insideFt) || !onRoomSide(fixture.staff.fromFt)) return hold("verify_fixture_or_approach_side");

  // Project a track onto the opening normal, not onto the return wall.
  // A family box is only a sensitivity range. Never shrink an explicit range.
  const track = p.boxes.find(r => r.kind === "track");
  if (track?.boundsFt && fixture.kind === "shower") {
    const [start, end] = fixture.curtainFt;
    const width = distance(start, end);
    const dir = scale(minus(end, start), 1 / width);
    const sign = Math.sign(cross(dir, minus(fixture.insideFt, start)));
    const across = span(track.boundsFt, start, dir);
    const [lo, hi] = span(track.boundsFt, start, scale([-dir[1], dir[0]], sign));
    if (!sign || across[0] > eps || across[1] < width * 12 - eps || lo > eps || hi < -eps)
      return hold("verify_track_against_opening", [track.id]);
    const given = fixture.curtainRange;
    const offsetIn: Interval = [Math.min(lo, given?.offsetIn[0] ?? 0), Math.max(hi, given?.offsetIn[1] ?? 0)];
    if (offsetIn[1] - offsetIn[0] <= eps) return hold("verify_curtain_limits", [track.id]);
    fixture = { ...fixture, curtainRange: {
      source: "Track box " + track.id + (given ? " plus supplied limits" : "") + ". Verify actual fabric.",
      evidence: least(["estimated", given?.evidence ?? "estimated"]), offsetIn,
    } };
  }
  const obstacles = projections.flatMap(q => q.clippedIn ? [{
    id: q.id, alongIn: q.clippedIn, affIn: q.affIn, plateAboveIn: q.plateAboveIn, source: q.source,
  }] : []);
  const request = callPull.input.parse({ ...p.pull, id: p.id, faceFt: p.faceFt, fixture, obstacles,
    evidence: least(["estimated", p.evidence, p.pull.evidence, ...p.boxes.map(r => r.evidence)]) });
  const screen = callPull.calculate(request);
  const inspect = "inspectSectionAt" in screen
    ? z.object({ centerFt: point, centerIn: coordinate }).parse(screen.inspectSectionAt) : undefined;
  const position = "xyFt" in screen ? [...screen.xyFt, p.floorFt + screen.affIn / 12]
    : inspect ? [...inspect.centerFt, p.floorFt + inspect.centerIn / 12] : undefined;
  return { ...scope, result: screen.result === "hold" ? "hold" as const : "screen_only" as const, screen,
    ...(position ? { inspectOriginFt: position, inspectUse: inspect ? "held_section" : "candidate_only" } : {}),
    ...(p.pull.fixture.kind === "shower" && p.pull.fixture.curtainRange ? { suppliedLimits: p.pull.fixture.curtainRange } : {}) };
}

export const callWetAxes = {
  single: true,
  note: "Project host XYZ boxes onto one finished face in inches. clippedIn is the finite span. At the supplied midpoint, face distance = zeroAlongIn + sign times section alongIn. Supply pull.check with alongIn, affIn and source to test a specific center. Read screen.checkReceipt or an early hold. inspectUse distinguishes a held section from a candidate. Recheck inspectOriginFt with mount_face. A track box must span the opening and can only expand its range. Check seat, door travel, reach and actual fabric separately. Boxes cannot establish solid contact, clearance or permission to place.",
  input, calculate,
};
