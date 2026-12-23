/** Plan feet. Rectangles use opposite corners [x0, y0, x1, y1]. */
type Point = readonly [number, number];
type Rectangle = readonly [number, number, number, number];
type Terminal = { readonly id: string; readonly xy: Point; readonly cfm: number };

export type SupplyGroupInput = {
  readonly box: { readonly id: string; readonly xy: Point; readonly out: Point };
  readonly terminals: readonly Terminal[];
  /** Wall axes in plan feet with a half-band including duct clearance. */
  readonly walls?: readonly (readonly [number,number,number,number,number])[];
  readonly spine?: readonly Point[];
  readonly obstacles?: readonly Rectangle[];
};

export type SupplySketch = {
  status: 'ok' | 'hold';
  runs: { from: Point; to: Point; cfm: number }[];
  endpoints: Terminal[];
  issues: string[];
};

type Edge = { a: Point; b: Point };
type Station = { p: Point; index: number; distance: number };
type Score = { hits: number; near: number; cost: number };
type Wall = Edge & { half: number };
// A perpendicular crossing is permitted in plan. Penalize length along a
// partition, including the header above an opening. This stays additive at taps.
function parallelFeet(e: Edge, walls: Wall[]) {
  const axis = e.a[0] === e.b[0] ? 1 : 0;
  const across = axis === 0 ? 1 : 0;
  let result = 0;
  for (const w of walls) {
    if (w.a[across] !== w.b[across] || Math.abs(e.a[across]-w.a[across]) > w.half) continue;
    const lo = Math.max(Math.min(e.a[axis],e.b[axis]),Math.min(w.a[axis],w.b[axis]));
    const hi = Math.min(Math.max(e.a[axis],e.b[axis]),Math.max(w.a[axis],w.b[axis]));
    result += Math.max(0,hi-lo);
  }
  return result;
}
const wallWeight = 12;
type Pick = { score: Score; at: Station; path: Edge[] };
type Tree = { score: Score; edges: Edge[]; backs: number };


const gap = 0.1; // feet, a sketching tolerance only
const epsilon = 1e-7;
// A preference, not an engineering limit. Penalize detour beyond Manhattan distance.
const detourWeight = 3;
// Relative search costs in equivalent feet, not fabrication limits or prices.
// Keep short pieces possible where the geometry or a fixed spine requires them.
const shortPiece = (feet: number) => feet < 1 - epsilon ? 8 : 0;
const fittingWeight = 4;
const key = (p: Point) => p[0] + ',' + p[1];
const same = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1];
const length = (a: Point, b: Point) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const finite = (x: number) => Number.isFinite(x) && Math.abs(x) <= 1e8;
const point = (p: Point) => Array.isArray(p) && p.length === 2 && finite(p[0]) && finite(p[1]);
const validId = (s: string) => typeof s === 'string' && s.length <= 128 && s.trim().length > 0;
const held = (why: string): SupplySketch => ({ status: 'hold', runs: [], endpoints: [], issues: [why] });
const better = (x: Score, y: Score) =>
  x.hits !== y.hits ? x.hits < y.hits : x.near !== y.near ? x.near < y.near : x.cost < y.cost;

// Squared distance between two axis-aligned closed envelopes (including lines and points).
function gap2(x: Edge, y: Edge): number {
  const dx = Math.max(0, Math.min(x.a[0], x.b[0]) - Math.max(y.a[0], y.b[0]),
    Math.min(y.a[0], y.b[0]) - Math.max(x.a[0], x.b[0]));
  const dy = Math.max(0, Math.min(x.a[1], x.b[1]) - Math.max(y.a[1], y.b[1]),
    Math.min(y.a[1], y.b[1]) - Math.max(x.a[1], x.b[1]));
  return dx * dx + dy * dy;
}
const on = (p: Point, e: Edge) => gap2({ a: p, b: p }, e) === 0;
const close = (squared: number) => squared <= (gap + epsilon) ** 2;

function overlaps(x: Edge, y: Edge): boolean {
  return Math.max(Math.min(x.a[0], x.b[0]), Math.min(y.a[0], y.b[0])) <
         Math.min(Math.max(x.a[0], x.b[0]), Math.max(y.a[0], y.b[0])) ||
         Math.max(Math.min(x.a[1], x.b[1]), Math.min(y.a[1], y.b[1])) <
         Math.min(Math.max(x.a[1], x.b[1]), Math.max(y.a[1], y.b[1]));
}

function pathOf(vertices: readonly Point[]): Edge[] {
  const path: Edge[] = [];
  for (let i = 1; i < vertices.length; ++i) {
    const a = vertices[i-1]!, b = vertices[i]!;
    if (!same(a, b)) path.push({ a, b });
  }
  return path;
}

// An addition can meet the tree only at its first point. Every terminal remains a leaf.
function checkPath(path: Edge[], prior: Edge[], ends: Terminal[], obstacles: Edge[]): Score | null {
  if (!path.length || (!prior.length && path[0]!.b[0] <= path[0]!.a[0])) return null;
  const score = { hits: 0, near: 0, cost: 0 };
  for (const [i, e] of path.entries()) {
    const len = length(e.a, e.b);
    if (len < epsilon || (e.a[0] !== e.b[0] && e.a[1] !== e.b[1])) return null;
    if (len <= gap + epsilon) ++score.near;
    score.cost += len;
    for (let j = 0; j < i; ++j) {
      const f = path[j]!, d = gap2(e, f);
      if (!d && (j !== i-1 || overlaps(e, f))) return null;
      if (d && close(d)) ++score.near;
    }
    for (const f of prior) {
      const d = gap2(e, f);
      if (!d && (i !== 0 || !on(e.a, f) || overlaps(e, f))) return null;
      if (d && close(d)) ++score.near;
    }
    for (const t of ends) {
      const d = gap2(e, { a: t.xy, b: t.xy });
      if (!d && (i !== path.length-1 || !same(t.xy, e.b))) return null;
      if (d && close(d)) ++score.near;
    }
    for (const r of obstacles) {
      const d = gap2(e, r);
      if (!d) ++score.hits;
      else if (close(d)) ++score.near;
    }
  }
  return score;
}


// Try projected taps first, then nearby free stations. No fourth arm at an existing tee.
function stations(edges: Edge[], goal: Point, root: Point, leaves: Set<string>, offset: number, tipOnly: boolean): Station[] {
  if (!edges.length) return [{ p: root, index: -1, distance: 0 }];
  const degree = new Map<string, number>();
  for (const e of edges) for (const p of [e.a, e.b]) degree.set(key(p), (degree.get(key(p)) ?? 0) + 1);
  const distance = new Map([[key(root), 0]]);
  const candidates = new Map<string, Station>();
  for (const [index, e] of edges.entries()) {
    const d = distance.get(key(e.a))!;
    distance.set(key(e.b), d + length(e.a, e.b));
    if (tipOnly && index !== edges.length-1) continue;
    const k = e.a[0] === e.b[0] ? 1 : 0;
    const low = Math.min(e.a[k], e.b[k]), high = Math.max(e.a[k], e.b[k]);
    const projected = Math.max(low, Math.min(goal[k], high));
    const cuts = tipOnly ? [e.b[k]] : [projected, low, high, projected-offset, projected+offset, (low+high)/2];
    for (const v of cuts) {
      if (v < low || v > high) continue;
      const p: Point = k === 0 ? [v, e.a[1]] : [e.a[0], v];
      const id = key(p);
      if (same(root, p) || leaves.has(id) || (degree.get(id) ?? 0) >= 3 || candidates.has(id)) continue;
      const split = v !== low && v !== high;
      if (split && Math.min(v-low, high-v) <= gap + epsilon) continue;
      candidates.set(id, { p, index: split ? index : -1, distance: d + length(p, e.a) });
    }
  }
  return [...candidates.values()].sort((a, b) => length(a.p, goal) - length(b.p, goal) || a.distance - b.distance).slice(0, 16);
}

function routes(start: Point, end: Point, first: boolean, offset: number, obstacles: Edge[], jogs: boolean): Point[][] {
  const [x, y] = start, [u, v] = end;
  if (!jogs) return x === u || y === v ? [[start, end]] : [[start, [u, y], end], [start, [x, v], end]];
  const out: Point[][] = [];
  let lead = offset;
  const xs = new Set([(x+u)/2, u-offset, u+offset, x+offset]);
  const ys = new Set([(y+v)/2, v-offset, v+offset, y-offset, y+offset]);
  for (const r of obstacles) {
    if (gap2({ a: start, b: end }, r) !== 0) continue;
    if (r.a[0] > x + 2*gap) lead = Math.min(lead, (r.a[0]-x)/2);
    xs.add(r.a[0]-offset); xs.add(r.b[0]+offset);
    ys.add(r.a[1]-offset); ys.add(r.b[1]+offset);
    if (xs.size >= 10) break;
  }
  for (const a of xs) if (v !== y) out.push([start, [a,y], [a,v], end]);
  for (const b of ys) {
    if (!first && x !== u) out.push([start, [x,b], [u,b], end]);
    // A short forward departure lets a box serve a group entirely behind it.
    if (first) out.push([start, [x+lead,y], [x+lead,b], [u,b], end]);
  }
  return out;
}

function attach(edges: Edge[], target: Terminal, root: Point, leaves: Set<string>, ends: Terminal[],
                obstacles: Edge[], offset: number, tipOnly: boolean, walls: Wall[]): boolean {
  const locations = stations(edges, target.xy, root, leaves, offset, tipOnly);
  let pick: Pick | null = null;
  for (const jogs of [false, true]) {
    if (jogs && pick && !pick.path.some(e => parallelFeet(e,walls)>epsilon) && !pick.score.hits && !pick.score.near) break;
    for (const at of jogs ? locations.slice(0, 5) : locations) {
      for (const points of routes(at.p, target.xy, !edges.length, offset, obstacles, jogs)) {
        const path = pathOf(points);
        const score = checkPath(path, edges, ends, obstacles);
        if (!score) continue;
        const excess = at.distance + score.cost - length(root, target.xy);
        score.cost += detourWeight * excess + (path.length-1) * offset;
        for (const e of path) score.cost += shortPiece(length(e.a, e.b)) + wallWeight * parallelFeet(e,walls);
        // A projected tap may leave a sliver on either side of the parent run.
        if (at.index >= 0) {
          const e = edges[at.index]!;
          score.cost += shortPiece(length(e.a, at.p)) + shortPiece(length(at.p, e.b));
        }
        if (!pick || better(score, pick.score)) pick = { score, at, path };
      }
    }
  }
  if (!pick) return false;
  const { at, path } = pick;
  if (at.index >= 0) {
    const e = edges[at.index]!;
    edges.splice(at.index, 1, { a: e.a, b: at.p }, { a: at.p, b: e.b });
  }
  edges.push(...path);
  return true;
}

function evaluate(edges: Edge[], root: Point, ends: Terminal[], obstacles: Edge[]): Tree {
  const score = { hits: 0, near: 0, cost: 0 };
  const lengths = new Map([[key(root), 0]]);
  for (const [i, e] of edges.entries()) {
    const d = length(e.a, e.b);
    lengths.set(key(e.b), lengths.get(key(e.a))! + d);
    score.cost += d + fittingWeight + shortPiece(d);
    if (d <= gap + epsilon) ++score.near;
    for (const r of obstacles) {
      const g = gap2(e, r);
      if (!g) ++score.hits;
      else if (close(g)) ++score.near;
    }
    for (let j = 0; j < i; ++j) {
      const g = gap2(e, edges[j]!);
      if (g > 0 && close(g)) ++score.near;
    }
  }
  let backs = 0;
  for (const t of ends) {
    const extra = lengths.get(key(t.xy))! - length(root, t.xy);
    if (extra > epsilon) { ++backs; score.cost += fittingWeight + detourWeight * extra; }
  }
  return { score, edges, backs };
}

/**
 * Deterministic low-pressure plan sketch, not a physical connection or clearance check.
 * Directed runs split at taps and bends. Plan endpoints are targets for later fit and flex.
 */
export function sketchSupplyGroup(input: SupplyGroupInput): SupplySketch {
  return compareSupplyGroup(input);
}

export function compareSupplyGroup(input: SupplyGroupInput, cost?: (runs: SupplySketch['runs']) => number): SupplySketch {
  const box = input?.box;
  if (!box || !validId(box.id) || !point(box.xy) || !point(box.out))
    return held('Provide a box ID, location and discharge direction.');
  if (!Array.isArray(input.terminals) || !input.terminals.length || input.terminals.length > 24)
    return held('Sketch one group of 1–24 supply terminals.');
  const spine = input.spine === undefined ? [] : input.spine;
  const blocks = input.obstacles === undefined ? [] : input.obstacles;
  if (!Array.isArray(spine) || (input.spine !== undefined && spine.length < 2) || spine.length > 32 ||
      !Array.isArray(blocks) || blocks.length > 32)
    return held('Use 2–32 points for an optional spine and at most 32 plan obstacles.');

  // Work with the discharge pointing along +X. Axis swaps and signs preserve the endpoints.
  const axis = Math.abs(box.out[0]) >= Math.abs(box.out[1]) ? 0 : 1;
  const side = axis === 0 ? 1 : 0;
  const forward = box.out[axis];
  if (Math.abs(forward) <= epsilon || Math.abs(box.out[side]) > Math.abs(forward) * 1e-6)
    return held('A nonzero axis-aligned discharge is needed for an orthogonal sketch.');
  const sign = Math.sign(forward);
  const local = (p: Point): Point => [sign * p[axis], p[side]];
  const world = (p: Point): Point => axis === 0 ? [sign * p[0], p[1]] : [p[1], sign * p[0]];
  const root = local(box.xy);
  const ids = new Set([box.id.trim()]);
  const ends: Terminal[] = [];
  for (const t of input.terminals) {
    if (!t || !validId(t.id) || !point(t.xy) || !Number.isFinite(t.cfm) || t.cfm <= 0)
      return held('Every terminal needs an ID, finite location and positive CFM.');
    if (ids.has(t.id.trim())) return held('Box and terminal IDs must be unique.');
    ids.add(t.id.trim());
    const xy = local(t.xy);
    if (length(root, xy) < epsilon || ends.some(e => length(e.xy, xy) < epsilon))
      return held('Separate coincident terminal and box locations before sketching.');
    ends.push({ id: t.id, xy, cfm: t.cfm });
  }
  const obstacles: Edge[] = [];
  for (const r of blocks) {
    if (!Array.isArray(r) || r.length !== 4 || !point([r[0], r[1]]) || !point([r[2], r[3]]) || r[0] === r[2] || r[1] === r[3])
      return held('Each plan obstacle needs two finite opposite corners with positive area.');
    const a = local([r[0], r[1]]), b = local([r[2], r[3]]);
    obstacles.push({ a: [Math.min(a[0], b[0]), Math.min(a[1], b[1])], b: [Math.max(a[0], b[0]), Math.max(a[1], b[1])] });
  }
  obstacles.sort((a, b) => a.a[0]-b.a[0] || a.a[1]-b.a[1] || a.b[0]-b.b[0] || a.b[1]-b.b[1]);
  for (const p of spine) if (!point(p)) return held('Invalid spine coordinate.');
  if (input.walls !== undefined && (!Array.isArray(input.walls) || input.walls.length > 128))
    return held('Provide up to 128 local wall bands.');
  const walls: Wall[] = [];
  for (const w of input.walls ?? []) {
    if (!Array.isArray(w) || w.length !== 5 || !w.every(finite) || w[4] <= 0 ||
        (w[0] === w[2]) === (w[1] === w[3]))
      return held('Use distinct axis-aligned wall endpoints and a positive half-band in feet.');
    walls.push({a:local([w[0],w[1]]),b:local([w[2],w[3]]),half:w[4]});
  }
  const trunk = pathOf(spine.map(local));
  if (spine.length && (!same(spine[0]!, box.xy) || trunk.length !== spine.length-1 || !checkPath(trunk, [], ends, obstacles)))
    return held('Start the spine at the box along its outlet. Use simple, nonzero orthogonal legs without crossing a terminal.');

  if (!Number.isFinite(ends.reduce((n,t)=>n+t.cfm,0))) return held('Total CFM is outside the supported numeric range.');
  const leaves = new Set(ends.map(t => key(t.xy)));
  const tip = trunk.length ? trunk[trunk.length-1]!.b : root;
  const pending = ends.filter(t => !same(t.xy, tip));
  const needTip = trunk.length > 0 && !leaves.has(key(tip));
  const reach = Math.max(...ends.map(t => length(root, t.xy)));
  const offset = Math.max(1, Math.min(2, reach/10)); // search spacing only, never a size or allowance
  const sorted = [...pending].sort((a, b) => length(tip, b.xy)-length(tip, a.xy) ||
    a.xy[0]-b.xy[0] || a.xy[1]-b.xy[1]);
  const anchors = new Set([sorted[0], sorted[sorted.length-1]]);
  if (sorted.length > 1) {
    anchors.add(sorted.reduce((a, b) => a.xy[1] > b.xy[1] ? a : b));
    anchors.add(sorted.reduce((a, b) => a.xy[1] < b.xy[1] ? a : b));
    anchors.add(sorted.reduce((a, b) => a.xy[0] > b.xy[0] ? a : b));
  }

  function trace(edges: Edge[]): SupplySketch['runs'] {
    const flows = new Map<string, number>();
    for (const t of ends) flows.set(key(t.xy), t.cfm);
    const runs: SupplySketch['runs'] = [];
    for (let i = edges.length-1; i >= 0; --i) {
      const { a, b } = edges[i]!;
      const cfm = flows.get(key(b));
      if (!cfm || !Number.isFinite(cfm)) throw Error('A run did not resolve to a finite positive terminal demand.');
      const next = (flows.get(key(a)) ?? 0) + cfm;
      if (!Number.isFinite(next)) throw Error('Total CFM is outside the supported numeric range.');
      flows.set(key(a), next);
      runs.push({ from: world(a), to: world(b), cfm });
    }
    return runs.reverse();
  }
  // At most five starting orders. A supplied spine is fixed and its tip must carry real duty.
  let best: Tree | null = null;
  const choices: Tree[] = [];
  const span = (tree:Tree) => tree.edges.reduce((n,e)=>n+length(e.a,e.b),0);
  const parallel = (tree:Tree) => tree.edges.reduce((n,e)=>n+parallelFeet(e,walls),0);
  // Compare a few tap offsets for ordinary branches. Bound work on dense groups.
  const strides = ends.length <= 10 ? new Set([offset, 1, 2, 4]) : [offset];
  const search = cost && ends.length <= 10 ? new Set([...strides, 3, 5, 6]) : strides;
  for (const stride of search) for (const anchor of anchors) {
    const order = anchor ? [anchor, ...sorted.filter(x => x !== anchor)] : [];
    const edges = trunk.slice();
    if (!order.every((t, i) => attach(edges, t, root, leaves, ends, obstacles, stride, needTip && i === 0, walls))) continue;
    const candidate = evaluate(edges, root, ends, obstacles);
    for (const e of edges) candidate.score.cost += wallWeight * parallelFeet(e,walls);
    if (cost) choices.push(candidate);
    if ((!best || better(candidate.score, best.score)) && Array.from(strides).includes(stride)) best = candidate;
  }
  if (!best) best = choices[0] ?? null;
  if (!best) return held('No simple tree found in the bounded search. Adjust the spine, separate close targets or split the group.');

  if (cost) {
    // Use the unsized plan as a reference. Never buy fitting room with
    // additional wall overlap or a large detour.
    const maxParallel = parallel(best) + epsilon;
    const maxSpan = span(best)*1.15 + epsilon;
    let winner = Infinity;
    for (const option of choices) {
      if (option.score.hits !== best.score.hits || option.score.near !== best.score.near ||
          parallel(option)>maxParallel || span(option)>maxSpan) continue;
      const score = option.score.cost + cost(trace(option.edges));
      if (score < winner) { winner = score; best = option; }
    }
  }
  const runs = trace(best.edges);
  const issues: string[] = [];
  if (best.score.hits) issues.push('Run/obstacle contacts in plan (' + best.score.hits + '), including boundary touches. Check elevation.');
  if (best.backs) issues.push('Terminal paths with a plan reversal (' + best.backs + '). Review the approach.');
  const conflicts = best.edges.filter(e => parallelFeet(e,walls)>epsilon).length;
  if (conflicts) issues.push('Runs parallel inside wall bands (' + conflicts + '). Review before placing.');
  const short = best.edges.filter(e => shortPiece(length(e.a, e.b)) > 0).length;
  if (short) issues.push('Plan sections under 12 inches (' + short + '). Check fitting space and final runouts.');
  if (best.score.near) issues.push('Short runs or close pairs within 0.1 ft (' + best.score.near + '). Verify fitting space.');
  return { status: 'ok', runs, endpoints: ends.map(t => ({ id: t.id, xy: world(t.xy), cfm: t.cfm })), issues };
}
