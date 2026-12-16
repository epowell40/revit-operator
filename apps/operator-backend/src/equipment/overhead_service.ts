/** Supplemental coordination points, never a circuit assignment or a floor box.
 * All ids (including room/type) are qualified by the source model and instance.
 * XYZ and the outer boundary of each equipment instance are in host model feet.
 * Use the actual family transform, which can differ from Location.Point.
 */
type XYZ = readonly [number, number, number];
export interface LiftInstance {
  id: string;
  room: string;
  familyType: string;
  description: string;
  floorZ: number;
  origin: XYZ;
  x: XYZ;
  y: XYZ;
  bounds: readonly [XYZ, XYZ];
}
export interface RaisedService {
  id: string;
  room: string;
  position: XYZ;
  use: "power" | "mixed" | "other";
}
export interface LiftConnection {
  instance: string;
  room: string;
  origin: "measured" | "repeated";
  position: XYZ;
  evidence: string[];
  verify: "connection at lift";
}
type Match = {mark: RaisedService; uv: [number, number, number]};
const validId = (k: string) => typeof k === "string" && !!k.trim();
const triple = (v: XYZ) => Array.isArray(v) && v.length === 3 && [v[0],v[1],v[2]].every(Number.isFinite);
const dot = (a: XYZ, b: XYZ) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const contains = (s: LiftInstance, p: XYZ) =>
  p.every((v,i) => s.bounds[0][i] - 1e-4 <= v && v <= s.bounds[1][i] + 1e-4);

export function overheadLift(description: string) {
  const s = description.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  return /\b(?:CEILING|CLG|OVERHEAD)\b/.test(s)
    && /\b(?:LIFT|HOIST)\b/.test(s)
    && /\b(?:PAT|PATIENT|PERSON|RESIDENT|BARIATRIC|TRANSFER)\b/.test(s)
    && !/\b(?:MOBILE|PORTABLE|FLOOR|FUTURE|EXCLUDED|EXCLUDE|BY OTHERS|NO POWER)\b/.test(s);
}

function validate(lift: LiftInstance) {
  if (!validId(lift.room) || !validId(lift.familyType) || !validId(lift.description)
      || !Number.isFinite(lift.floorZ) || !triple(lift.origin) || !triple(lift.x) || !triple(lift.y)
      || !Array.isArray(lift.bounds) || lift.bounds.length !== 2
      || !triple(lift.bounds[0]) || !triple(lift.bounds[1])
      || lift.bounds[0].some((v,i) => v >= lift.bounds[1][i])
      || Math.abs(lift.x[2]) > 1e-6 || Math.abs(lift.y[2]) > 1e-6
      || Math.abs(dot(lift.x,lift.x)-1) > 1e-5 || Math.abs(dot(lift.y,lift.y)-1) > 1e-5
      || Math.abs(dot(lift.x,lift.y)) > 1e-5) throw Error("Invalid lift frame");
}

function local(lift: LiftInstance, mark: RaisedService): Match {
  const [a,b,c] = lift.origin;
  const [x,y,z] = mark.position;
  const d: XYZ = [x-a,y-b,z-c];
  return {mark, uv: [dot(d,lift.x), dot(d,lift.y), d[2]]};
}

function world(lift: LiftInstance, [u,v,z]: XYZ): XYZ {
  return [lift.origin[0]+u*lift.x[0]+v*lift.y[0],lift.origin[1]+u*lift.x[1]+v*lift.y[1],lift.origin[2]+z];
}

const delta = (a: XYZ,b: XYZ) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);
const matchTolerance = 0.5 / 12;
const byId = (a: {id: string}, b: {id: string}) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** The caller rechecks the actual room polygon, mounting and other trades.
 * Do not infer a missing second connection at a partly marked device.
 * Unassociated or ambiguous marks in the target room prevent extrapolation.
 */
export function liftPowerStudy(lifts: readonly LiftInstance[], marks: readonly RaisedService[]) {
  const ids = new Set<string>();
  for (const q of [...lifts, ...marks]) {
    if (!validId(q.id) || ids.has(q.id)) throw Error("Missing or duplicate evidence id");
    ids.add(q.id);
  }
  for (const q of lifts) validate(q);
  const byRoom = new Map<string, LiftInstance[]>();
  const eligible = [...lifts].sort(byId).filter(q => overheadLift(q.description) && q.origin[2]-q.floorZ >= 7);
  for (const q of eligible) {
    const list = byRoom.get(q.room) ?? [];
    list.push(q);
    byRoom.set(q.room, list);
  }
  const direct = new Map<string, Match[]>();
  const unallocated: string[] = [];
  const blocked = new Set<string>();
  for (const mark of [...marks].sort(byId)) {
    if (!validId(mark.room) || !triple(mark.position) || !["power","mixed","other"].includes(mark.use))
      throw Error("Invalid raised service");
    if (mark.use === "other") continue;
    const candidates = (byRoom.get(mark.room) ?? []).filter(q =>
      Math.abs(q.origin[2]-mark.position[2]) <= 1/12 && contains(q,mark.position));
    if (candidates.length !== 1 || mark.use !== "power") {
      blocked.add(mark.room);
      unallocated.push(mark.id);
      continue;
    }
    const owner = candidates[0];
    const list = direct.get(owner.id) ?? [];
    list.push(local(owner,mark));
    direct.set(owner.id,list);
  }
  const connections: LiftConnection[] = [];
  const holds: {id: string; reason: string}[] = [];
  const examples = new Map<string,{id: string; room: string; points: Match[]}[]>();
  for (const q of eligible) {
    const points = direct.get(q.id) ?? [];
    if (points.some((p,i) => points.slice(0,i).some(t => delta(t.uv,p.uv) < 2*matchTolerance))) {
      blocked.add(q.room);
      unallocated.push(...points.map(p => p.mark.id));
      direct.delete(q.id);
    }
  }
  for (const q of eligible) {
    const points = direct.get(q.id);
    if (!points) continue;
    for (const p of points) connections.push({instance:q.id, room:q.room, origin:"measured",
      evidence:[p.mark.id],position:p.mark.position,verify:"connection at lift"});
    if (blocked.has(q.room)) continue;
    const list = examples.get(q.familyType) ?? [];
    list.push({id:q.id,room:q.room,points});
    examples.set(q.familyType,list);
  }
  for (const q of eligible) {
    if (direct.has(q.id)) continue;
    const hold = (reason:string) => holds.push({id:q.id,reason});
    if (blocked.has(q.room)) { hold("resolve unmatched marks"); continue; }
    const peers = (examples.get(q.familyType) ?? []).filter(p => p.room !== q.room);
    if (new Set(peers.map(p => p.room)).size < 2) { hold("need two other marked rooms"); continue; }
    const pattern = peers[0].points;
    const aligned = pattern.map(p => peers.map(ex => ex.points.filter(t => delta(t.uv,p.uv) <= matchTolerance)));
    if (peers.some(ex => ex.points.length !== pattern.length)
        || aligned.some(group => group.some(row => row.length !== 1)
          || group.some((a,i) => group.slice(0,i).some(b => delta(a[0].uv,b[0].uv)>matchTolerance)))) {
      hold("conflicting exemplars"); continue;
    }
    const projected = aligned.map(group => {
      const points = group.map(row => row[0]);
      return {position:world(q,points[0].uv),evidence:points.map(p => p.mark.id)};
    });
    if (projected.some(p => !contains(q,p.position)
        || byRoom.get(q.room)?.some(x => x.id !== q.id && contains(x,p.position)))) {
      hold("ambiguous or off equipment"); continue;
    }
    for (const p of projected) connections.push({instance:q.id,room:q.room,origin:"repeated",
      ...p,verify:"connection at lift"});
  }
  return {connections, holds, unallocated:unallocated.sort()};
}
