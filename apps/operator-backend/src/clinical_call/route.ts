import { z } from "zod";
import { add, cross, distance, distinct, dot, id, minus, point, range, rounded, scale, segment, source, unique } from "./common.js";
import type { Point } from "./common.js";

const routeInput = z.strictObject({
  group: id.describe("Confirmed or proposed call group. Only include its indicators."),
  source,
  pathFt: z.array(point).min(2).max(24).describe("Approach centerline from receiving position to room door, in walking order, flat floor"),
  pathBasis: z.enum(["measured", "estimated", "unknown"]).describe("Least certain of group, staffing, walkability, barriers, viewing assumptions and geometry"),
  eyeFt: z.number().positive().max(12),
  rangeFt: z.number().positive().max(1000).describe("Project viewing limit in feet, including vertical distance"),
  indicators: z.array(z.strictObject({
    id, kind: z.enum(["door", "guide"]), xyFt: point, heightFt: z.number().positive().max(100),
    state: z.enum(["existing", "candidate", "unconfirmed"]).describe("Only existing indicates verified association. Unconfirmed is never credited."),
    facing: point.optional().describe("Lens direction into visible half-plane. Omit only for omnidirectional evaluation."),
    throughFt: z.number().nonnegative().optional().describe("For a guide: distance along walk to its last relevant approach point. Defaults to nearest projection."),
  })).min(1).max(16),
  barriers: z.array(z.strictObject({
    id, lineFt: segment,
    kind: z.enum(["wall", "closed_door", "screen"]),
    affFt: range.optional().describe("Opaque vertical interval above floor. Omit for full height."),
  })).max(80).describe("Include wall returns and door leaves in the evaluated state. Lens points must project clear of their own hosts."),
}).refine(p => p.pathFt.slice(1).every((v, i) => distance(v, p.pathFt[i]) > 0.001), "Repeated walk vertex")
  .refine(p => distinct(p.indicators.map(i => i.id)), "Unique indicator IDs required")
  .refine(p => p.indicators.filter(i => i.kind === "door").length === 1, "One destination dome per walk")
  .refine(p => p.indicators.every(i => !i.facing || Math.hypot(...i.facing) > 0.001), "Missing lens direction");

type Route = z.infer<typeof routeInput>;
type Indicator = Route["indicators"][number];
type Barrier = Route["barriers"][number];
type Leg = { a: Point; b: Point; vector: Point; length: number; start: number };
type Cell = { start: number; end: number; mask: number };
const eps = 1e-8;

function legs(path: Point[]) {
  let walked = 0;
  const sequence: Leg[] = path.slice(1).map((b, i) => {
    const a = path[i], length = distance(a, b), start = walked;
    walked += length;
    return { a, b, vector: minus(b, a), length, start };
  });
  return { sequence, walked };
}

function project(g: Point, sequence: Leg[]) {
  let nearest = Infinity, at = 0, ambiguous = false;
  for (const leg of sequence) {
    const t = Math.max(0, Math.min(1, dot(minus(g, leg.a), leg.vector) / leg.length ** 2));
    const d = distance(g, add(leg.a, scale(leg.vector, t)));
    const station = leg.start + t * leg.length;
    if (d < nearest - eps) {
      nearest = d;
      at = station;
      ambiguous = false;
    } else if (Math.abs(d - nearest) <= eps && Math.abs(at - station) > eps) ambiguous = true;
  }
  return ambiguous ? null : at;
}

// The line from G to P hits a vertical opaque segment iff both its plan and height intervals intersect.
// Include collinear overlap and grazing the jamb. A center exactly on an opaque host is unresolved.
function blocks(g: Point, gz: number, p: Point, pz: number, wall: Barrier) {
  const [a, b] = wall.lineFt;
  const ray = minus(p, g), span = minus(b, a), v = minus(a, g);
  const denominator = cross(ray, span);
  let lo = 0, hi = 1;
  if (Math.abs(denominator) > eps) {
    const through = cross(v, ray) / denominator;
    const t = cross(v, span) / denominator;
    if (through < -eps || through > 1 + eps || t < -eps || t > 1 + eps) return false;
    lo = hi = t;
  } else {
    if (Math.abs(cross(v, span)) > eps) return false;
    const n = dot(ray, ray);
    if (n < eps ** 2) {
      const t = -dot(v, span) / dot(span, span);
      if (t < -eps || t > 1 + eps) return false;
    } else {
      const t = dot(v, ray) / n, u = dot(minus(b, g), ray) / n;
      lo = Math.max(0, Math.min(t, u));
      hi = Math.min(1, Math.max(t, u));
      if (hi < lo - eps) return false;
    }
  }
  if (!wall.affFt) return true;
  const z1 = gz + lo * (pz - gz), z2 = gz + hi * (pz - gz);
  return Math.max(z1, z2) >= wall.affFt[0] - eps && Math.min(z1, z2) <= wall.affFt[1] + eps;
}

function partitions(r: Route, leg: Leg, light: Indicator, stop: number) {
  const g = light.xyFt, gz = light.heightFt;
  const d = minus(leg.a, g), v = leg.vector;
  const cuts = [0, 1];
  const split = (t: number) => { if (t > 0 && t < 1) cuts.push(t); };
  const linear = (at0: number, slope: number) => { if (Math.abs(slope) > 1e-12) split(-at0 / slope); };
  split((stop - leg.start) / leg.length);
  if (light.facing) linear(dot(d, light.facing), dot(v, light.facing));
  const near = -dot(d, v) / leg.length ** 2;
  const radius2 = r.rangeFt ** 2 - (gz - r.eyeFt) ** 2 - (cross(d, v) / leg.length) ** 2;
  if (radius2 >= 0) {
    const delta = Math.sqrt(radius2) / leg.length;
    split(near - delta);
    split(near + delta);
  }
  for (const wall of r.barriers) {
    const [a, b] = wall.lineFt;
    const s = minus(b, a), u = minus(a, g);
    // Sight changes at a ray through a jamb, a crossing of the wall plane or a ray through an
    // upper/lower edge. Splitting at all of them avoids missing a narrow gap between samples.
    for (const pt of [u, minus(b, g)]) {
      linear(cross(d, pt), cross(v, pt));
      linear(dot(minus(d, pt), s), dot(v, s)); // collinear observer passes an endpoint
    }
    linear(cross(d, s), cross(v, s));
    linear(cross(minus(d, u), s), cross(v, s));
    if (wall.affFt && gz !== r.eyeFt) {
      for (const z of wall.affFt) {
        const f = (z - gz) / (r.eyeFt - gz);
        if (f > 0 && f < 1) {
          linear(cross(minus(scale(d, f), u), s), f * cross(v, s));
          for (const pt of [u, minus(b, g)])
            linear(dot(minus(scale(d, f), pt), s), f * dot(v, s));
        }
      }
    }
  }
  const visible = (t: number) => {
    if (leg.start + t * leg.length > stop + eps) return false;
    const p = add(leg.a, scale(v, t));
    if (light.facing && dot(minus(p, g), light.facing) <= eps) return false;
    if (Math.hypot(distance(p, g), gz - r.eyeFt) > r.rangeFt + eps) return false;
    return !r.barriers.some(w => blocks(g, gz, p, r.eyeFt, w));
  };
  return { cuts: unique(cuts).sort((a, b) => a - b), visible };
}

// Sweep interval changes from each lens independently. Keep isolated blocked points separate.
function sightCells(r: Route, leg: Leg, limits: (number | null)[]) {
  const changes = new Map<number, number>();
  const atCuts = new Map<number, number>();
  const toggle = (m: Map<number, number>, t: number, bit: number) => m.set(t, (m.get(t) ?? 0) ^ bit);
  for (const [i, light] of r.indicators.entries()) {
    const stop = limits[i];
    if (stop === null || leg.start > stop + eps || light.state === "unconfirmed") continue;
    const { cuts, visible } = partitions(r, leg, light, stop);
    let before = false;
    for (const [j, t] of cuts.entries()) {
      const next = cuts[j + 1];
      const after = next != null && visible((t + next) / 2);
      if (visible(t) !== before) toggle(atCuts, t, 1 << i);
      if (before !== after) toggle(changes, t, 1 << i);
      before = after;
    }
  }
  const points = unique([0, 1, ...changes.keys(), ...atCuts.keys()]).sort((a, b) => a - b);
  const cells: Cell[] = [];
  let mask = 0;
  for (const [j, t] of points.entries()) {
    const start = leg.start + leg.length * t;
    cells.push({ start, end: start, mask: mask ^ (atCuts.get(t) ?? 0) });
    mask ^= changes.get(t) ?? 0;
    const next = points[j + 1];
    if (next != null) cells.push({ start, end: leg.start + leg.length * next, mask });
  }
  return cells;
}

function gaps(cells: Cell[], selected: number) {
  const missing: { start: number; end: number }[] = [];
  let previous = false;
  for (const c of cells) {
    if (c.mask & selected) {
      previous = false;
    } else {
      if (previous) missing[missing.length - 1].end = c.end;
      else missing.push({ start: c.start, end: c.end });
      previous = true;
    }
  }
  return missing;
}

function route(r: Route) {
  const { sequence, walked } = legs(r.pathFt);
  const ids = (mask: number) => r.indicators.filter((_, i) => (mask & (1 << i)) !== 0).map(v => v.id);
  const limits = r.indicators.map(i => i.kind === "door" ? walked : i.throughFt ?? project(i.xyFt, sequence));
  const issue = (reason: string) => ({ group: r.group, result: "hold", reason } as const);
  if (limits.some(x => x !== null && x > walked + eps)) return issue("invalid_guide_extent");
  if (r.pathBasis === "unknown") return issue("missing_group_path_or_geometry");
  const intersected = r.barriers.filter(w => sequence.some(l => blocks(l.a, r.eyeFt, l.b, r.eyeFt, w)));
  const walls = intersected.filter(w => w.kind === "wall");
  if (walls.length) return { ...issue("walk_intersects_wall"), barriers: walls.map(w => w.id) };

  const cells = sequence.flatMap(leg => sightCells(r, leg, limits));
  const existing = r.indicators.reduce((bits, g, i) => g.state === "existing" ? bits | (1 << i) : bits, 0);
  const uncertain = r.indicators.reduce((bits, g, i) =>
    g.state === "unconfirmed" || limits[i] === null ? bits | (1 << i) : bits, 0);
  const dome = 1 << r.indicators.findIndex(i => i.kind === "door");
  const domeVisible = (selected: number) => Boolean(cells[cells.length - 1].mask & selected & dome);
  const baseline = gaps(cells, existing);
  let proposed = existing;
  if (!domeVisible(existing) && domeVisible(dome)) proposed |= dome;
  // Prefer the candidate with the greatest newly visible walk. Prune any redundant guides after
  // covering all recoverable intervals. This is a coordination hint, not an optimal device count.
  for (let pass = 0; pass < r.indicators.length; pass++) {
    const scores = r.indicators.map(() => 0);
    for (const c of cells) {
      if (c.mask & proposed) continue;
      for (let i = 0; i < scores.length; i++) {
        if (c.mask & (1 << i)) scores[i] += (c.end - c.start) + eps;
      }
    }
    const best = Math.max(...scores);
    if (best === 0) break;
    proposed |= 1 << scores.indexOf(best);
  }
  for (let i = 0; i < r.indicators.length; i++) {
    const bit = 1 << i;
    if (!(proposed & bit) || ((existing | dome) & bit)) continue;
    if (cells.every(c => (c.mask & proposed) !== bit)) proposed ^= bit;
  }
  const remaining = gaps(cells, proposed);
  const summary = (missing: ReturnType<typeof gaps>, selected: number) => ({
    unseenFt: rounded(missing.reduce((total, { start, end }) => total + end - start, 0)),
    gapCount: missing.length, firstGapsFt: missing.slice(0, 8).map(({ start, end }) => [rounded(start), rounded(end)]),
    destinationDomeVisible: domeVisible(selected),
  });
  return {
    group: r.group, result: !remaining.length && domeVisible(proposed) ? "continuous_in_scenario" as const : "visibility_gap" as const,
    pathBasis: r.pathBasis, walkFt: rounded(walked), existing: summary(baseline, existing),
    proposed: summary(remaining, proposed), add: ids(proposed & ~existing), unresolved: ids(uncertain),
    crossingReview: intersected.map(w => w.id),
  };
}

// A triangle survey can disprove a simplified path at a specific point.
// Samples must not be interpolated into a continuous pass or obstruction.
export function screenWalk(r:Route,stations:number[],contact:number[]){
  const {sequence,walked}=legs(r.pathFt);
  const limits=r.indicators.map(i=>i.kind==="door"?walked:i.throughFt??project(i.xyFt,sequence));
  if(limits.some(t=>t!==null&&t>walked+eps)||r.pathBasis==="unknown")
    return {result:"hold",reason:"verify_path_group_and_extent"};
  const crossed=r.barriers.filter(w=>sequence.some(l=>blocks(l.a,r.eyeFt,l.b,r.eyeFt,w)));
  if(crossed.some(w=>w.kind==="wall"))return {result:"hold",reason:"walk_intersects_wall"};
  const views=sequence.map(leg=>r.indicators.map((light,i)=>{
    const stop=limits[i];
    return stop===null||light.state==="unconfirmed"?null:partitions(r,leg,light,stop).visible;
  }));
  const mask=(test:(v:Indicator)=>boolean)=>r.indicators.reduce((bits,v,i)=>test(v)?bits|(1<<i):bits,0);
  const end=mask(v=>v.kind==="door");
  const eligible=stations.map((at,k)=>{
    const index=sequence.findIndex(l=>at<=l.start+l.length+1e-5);
    if(index<0)throw Error("Sample outside walk.");
    const leg=sequence[index],t=Math.max(0,Math.min(1,(at-leg.start)/leg.length));
    const visible=views[index].reduce((bits,f,i)=>f?.(t)?bits|(1<<i):bits,0);
    return visible&~contact[k];
  });
  function assess(selected:number){
    const missed=eligible.map(m=>(m&selected)===0);
    const runs:number[][]=[];
    for(let k=0;k<missed.length;k++)if(missed[k]){
      const first=k;
      while(missed[k+1])k++;
      runs.push([stations[first],stations[k]]);
    }
    return {missed:missed.filter(Boolean).length,firstRunsFt:runs.slice(0,8),runs:runs.length,
      destinationAtEnd:!!(selected&end&eligible.at(-1)!)};
  }
  const existing=assess(mask(v=>v.state==="existing"));
  const withCandidates=assess(mask(v=>v.state!=="unconfirmed"));
  return {result:withCandidates.missed||!withCandidates.destinationAtEnd?"sampled_gap":"no_gap_sampled",
    existing,withCandidates,crossingReview:crossed.map(w=>w.id),
    unresolved:r.indicators.filter((v,i)=>v.state==="unconfirmed"||limits[i]===null).map(v=>v.id)};
}

export const callRoute = {
  note: "One flat walk per item from staffed receiver to patient door. Check continuous geometric visibility including turns, jambs and partial-height screens. Results use distance along the walk in feet. Test closed and open doors separately. Verify group, direction, access, lighting and actual lens visibility independently. Evaluate alternate paths separately.",
  input: routeInput,
  calculate: route,
};
