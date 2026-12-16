import { z } from "zod";
import { distinct, id, source, unique } from "./common.js";
import type { Interval } from "./common.js";

const inches = z.number().min(0).max(600);
const positive = inches.gt(0);
const station = z.number().min(-12000).max(12000);
const span = z.tuple([station, station]).refine(([a, b]) => a <= b, "Use ascending distances");
const run = z.strictObject({
  id, source,
  kind: z.enum(["bar", "support"]),
  alongIn: span.describe("Continuous occupied horizontal span. Split gaps and changes in the top surface."),
  topIn: inches.describe("Measured top of this run above finished floor, not its centerline"),
  endClearIn: inches.describe("Extra lateral room required to pass beside each end of this run"),
});
const block = z.strictObject({
  id, source,
  alongIn: span,
  clearIn: inches.describe("Clear margin beside this no-mount zone, even for flush equipment"),
});
const input = z.strictObject({
  id, source: source.describe("Basis for the permissible center travel, center elevation and required gap"),
  faceIn: span.describe("One uninterrupted finished wall face. All horizontal dimensions use one signed inch axis."),
  centerSpanIn: span.describe("Allowed plate center interval after fixture, approach and side checks, before face edges"),
  edgeIn: inches.describe("Required margin between plate perimeter and wall ends"),
  plateIn: z.tuple([positive, positive]).describe("Centered installed width and height, including projecting trim"),
  mountIn: z.tuple([inches, inches]).refine(([a, b]) => a <= b, "Use ascending heights")
    .describe("Permitted center heights in inches above finished floor"),
  projection: z.enum(["projecting", "unknown", "verified_flush"])
    .describe("Use verified_flush only with evidence for the installed hardware and the applicability of this exception"),
  hardwareSource: source.describe("Plate measurements, projection evidence or explicit assumption"),
  aboveIn: positive.describe("Required gap from bar top to lower edge of projecting hardware"),
  runs: z.array(run).min(1).max(24).describe("Continuous measured top runs. Include support flanges or mark them blocked."),
  blocked: z.array(block).max(16).optional().describe("Locations unusable throughout the permitted band"),
}).refine(v => distinct([...v.runs, ...v.blocked ?? []].map(r => r.id)), "Identify each run and block separately");

type Input = z.infer<typeof input>;
type Span = { lo: number; hi: number; leftIncluded: boolean; rightIncluded: boolean };
const fmt = (n: number) => Math.abs(n) > 0 && Math.abs(n) < .001 ? n.toPrecision(2) : String(Number(n.toFixed(3)));

// Sweep the actual change points of the plate footprint. A point exactly meeting a positive
// clearance is admissible. With zero clearance, bare contact still counts as overlap.
function screen(p: Input) {
  const [halfWidth, halfHeight] = p.plateIn.map(n => n / 2);
  const a = Math.max(p.centerSpanIn[0], p.faceIn[0] + p.edgeIn + halfWidth);
  const b = Math.min(p.centerSpanIn[1], p.faceIn[1] - p.edgeIn - halfWidth);
  if (a > b) return { reason: "face_edges" as const };
  function footprint([start, end]: Interval, clear: number) {
    const lo = start - halfWidth - clear, hi = end + halfWidth + clear;
    return { lo, hi, hits: (s: number) => clear > 0 ? s > lo && s < hi : s >= lo && s <= hi };
  }
  const bars = p.runs.map(r => ({ ...r, ...footprint(r.alongIn, r.endClearIn) }));
  const blocks = (p.blocked ?? []).map(r => footprint(r.alongIn, r.clearIn));
  const change = [...bars, ...blocks].flatMap(r => [r.lo, r.hi]).filter(v => v > a && v < b);
  const points = unique([a, b, ...change]).sort((x, y) => x - y);
  const gap = p.projection === "verified_flush" ? 0 : p.aboveIn;
  const minimumAt = (top: number) => Math.max(p.mountIn[0], halfHeight, top + halfHeight + gap);
  const at = (s: number) => Math.max(-Infinity, ...bars.filter(r => r.hits(s)).map(r => r.topIn));
  const windows: Span[] = [];
  let best: { top: number; s: number } | undefined;
  function cell(lo: number, hi: number) {
    const s = (lo + hi) / 2;
    if (blocks.some(q => q.hits(s))) return;
    const top = at(s);
    if (!best || top < best.top) best = { top, s };
    if (minimumAt(top) > p.mountIn[1]) return;
    const prev = windows.at(-1), point = lo === hi;
    if (prev && prev.hi === lo && (prev.rightIncluded || point)) {
      prev.hi = hi;
      prev.rightIncluded = point;
    } else {
      windows.push({ lo, hi, leftIncluded: point, rightIncluded: point });
    }
  }
  for (const [i, x] of points.entries()) {
    cell(x, x);
    if (i + 1 < points.length) cell(x, points[i + 1]);
  }
  if (!best) return { reason: "blocked" as const };
  if (!windows.length) {
    if (!Number.isFinite(best.top) || halfHeight > p.mountIn[1]) return { reason: "floor" as const };
    const center = p.mountIn[1];
    const limiting = bars.filter(r => r.hits(best!.s) && r.topIn === best!.top).map(r => r.id);
    return {
      reason: "height" as const, limiting, topIn: best.top, centerIn: center,
      bestGapIn: center - halfHeight - best.top, shortByIn: minimumAt(best.top) - center,
      maxPlateHeightIn: Math.max(0, 2 * (center - best.top - gap)),
    };
  }
  return { reason: "window" as const, windows: windows.map(q => {
    const probe = (q.lo + q.hi) / 2;
    return { alongIn: [q.lo, q.hi], endsIncluded: [q.leftIncluded, q.rightIncluded],
      inspectAtIn: probe, minCenterAtProbeIn: minimumAt(at(probe)) };
  }) };
}

function calculate(p: Input) {
  const result = screen(p);
  const base = { id: p.id, projection: p.projection };
  if (result.reason === "face_edges" || result.reason === "blocked" || result.reason === "floor") {
    const action = {
      face_edges: "The plate cannot fit within the permitted wall ends. Check another finished face.",
      blocked: "Supports or no-mount zones cover the entire center range. Check the mounting surface.",
      floor: "The plate would extend below the floor. Verify the height datum.",
    }[result.reason];
    return { ...base, result: "hold", reason: result.reason, action };
  }
  if (p.projection === "unknown") {
    const ifProjecting = result.reason === "height" ? result : { reason: "window" };
    const note = result.reason === "height" ? ` Projecting hardware would be ${fmt(result.shortByIn)} in short.` : "";
    return { ...base, result: "hold", reason: "projection_unverified", ifProjecting,
      action: "Confirm the installed projection and applicable spacing with the vendor and designer." + note };
  }
  if (result.reason === "height") {
    return { ...base, result: "hold", ...result,
      action: p.projection === "projecting"
        ? `At ${fmt(result.centerIn)} in center the best gap is ${fmt(result.bestGapIn)} in, ${fmt(result.shortByIn)} in short. A lateral shift cannot fix it. Verify the assembly and coordinate the detail.`
        : "Even the flush plate overlaps the bar throughout this face. Check the mounting detail." };
  }
  return { ...base, result: "screen_only", ...result,
    action: "Check these spans with call_pull for the cord, supports, reach and actual hardware before placing." };
}

export const callWetLimit = {
  note: "One side wall per record. Check whether a plate above continuous measured runs can meet a supplied gap anywhere on that wall. Split separate rails and changes of height. Results do not clear the cord, mounting, reach or other obstacles.",
  input, calculate,
};
