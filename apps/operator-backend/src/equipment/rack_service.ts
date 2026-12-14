import { insideRoom, type XY } from "./fire_alarm.js";

/** Rack study geometry in a single room and a single coordinate frame, in feet.
 * Width describes the cabinet itself. Annotation and access zones do not count.
 * Patterns are supplied by the project. No catalog of assumed feeds is built in.
 */
export interface RackBody {
  id: string;
  center: XY;
  face: XY;
  width: number;
  depth: number;
  top: number;
}
export interface RackDuty {
  kind: "ordinary" | "special";
  designation: string;
  channel: string;
}
export interface RackExample {
  evidence: string;
  slots: RackDuty[][];
}
export interface RackStudy {
  boundary: XY[][];
  racks: RackBody[];
  examples: RackExample[];
}
type Candidate = RackDuty & { rack: string; ordinal: number; center: XY; above: number };
type Survey = {
  members: string[];
  reason?: string;
  evidence?: string;
  candidates: Candidate[];
};

const sub = (p: XY, q: XY) => ({x: p.x - q.x, y: p.y - q.y});
const cross = (a: XY, b: XY) => a.x * b.y - a.y * b.x;
const dot = (a: XY, b: XY) => a.x * b.x + a.y * b.y;
const right = (n: XY) => ({x: n.y, y: -n.x});
const finite = (p: XY) => Number.isFinite(p.x) && Number.isFinite(p.y);
const shift = (p: XY, u: XY, a: number) => ({x: p.x + a*u.x, y: p.y + a*u.y});

// First actual face in the row direction. A room core also breaks a row.
function edgeDistance(p: XY, v: XY, boundary: XY[][]) {
  let nearest = Infinity;
  for (const loop of boundary) for (const [i,a] of loop.entries()) {
    const e = sub(loop[(i+1)%loop.length],a);
    const den = cross(v,e);
    if (Math.abs(den) < 1e-8) continue;
    const t = cross(sub(a,p),e)/den, u = cross(sub(a,p),v)/den;
    if (t >= 0 && u >= -1e-7 && u <= 1+1e-7) nearest = Math.min(nearest,t);
  }
  return nearest;
}

function corners(r: RackBody) {
  const tangent = right(r.face);
  return [-1,1].flatMap(i => [-1,1].map(j =>
    shift(shift(r.center, tangent, i*r.width/2), r.face, j*r.depth/2)));
}
function overlaps(a: RackBody,b: RackBody) {
  // Separating axis test on the actual rectangular cabinet outlines.
  const m = corners(a), n = corners(b);
  return [a.face,b.face,right(a.face),right(b.face)].every(u => {
    const a0 = m.map(p=>dot(p,u)), b0 = n.map(p=>dot(p,u));
    return Math.min(Math.max(...a0),Math.max(...b0))-Math.max(Math.min(...a0),Math.min(...b0)) > .02;
  });
}

/** Return provisional duties over a rack, never XYZ placement instructions.
 * A top datum is a lower bound, not an assumed mounting height. Independent
 * support, coordination, configuration and branch decisions remain required.
 */
export function studyRackRows({boundary,racks,examples}: RackStudy): Survey[] {
  if (!boundary.length || boundary.some(b=>b.length<3 || !b.every(finite)) ||
      boundary.reduce((n,b)=>n+b.length,0)>16000 || racks.length>200) throw Error("Invalid rack study scope");
  const ids = new Set<string>();
  const bySize = new Map<number,RackExample>();
  for (const e of examples) {
    if (!e.evidence.trim() || !e.slots.length || bySize.has(e.slots.length) ||
        e.slots.some(row=>!row.length || row.length>64 ||
          row.some(d=>!["ordinary","special"].includes(d.kind) || !d.designation.trim() || !d.channel.trim())))
      throw Error("Resolve incomplete or competing rack examples");
    bySize.set(e.slots.length,e);
  }
  for (const a of racks) {
    if (!a.id.trim() || ids.has(a.id) || !finite(a.center) || !finite(a.face) ||
        Math.abs(dot(a.face,a.face)-1)>.0001 || !Number.isFinite(a.top) ||
        ![a.width,a.depth].every(x=>Number.isFinite(x)&&x>0&&x<=10)) throw Error("Check rack identity or geometry");
    ids.add(a.id);
    if (![a.center,...corners(a)].every(p=>insideRoom(p,boundary)))
      throw Error("Check room or rack extent");
    // All four edges must also stay in the room near returns and narrow shafts.
    for (const [n,size] of [[a.face,a.depth],[right(a.face),a.width]] as const) {
      const w=n===a.face?a.width:a.depth;
      for (const sign of [-1,1]) {
        const p=shift(shift(a.center,right(n),sign*w/2),n,-size/2);
        if (edgeDistance(p,n,boundary)<size) throw Error("Rack crosses a room boundary");
      }
    }
    for (const loop of boundary) for (const p of loop) {
      const offset = sub(p,a.center);
      if (Math.abs(dot(offset,a.face))<a.depth/2 && Math.abs(cross(offset,a.face))<a.width/2)
        throw Error("Rack over a room opening");
    }
  }
  const edges=racks.map(()=>new Set<number>());
  for (let i=0;i<racks.length;i++) for (let j=i+1;j<racks.length;j++) {
    const a=racks[i], b=racks[j], d=sub(b.center,a.center);
    if (overlaps(a,b)) throw Error("Overlapping rack bodies");
    const span=Math.hypot(d.x,d.y);
    if (Math.abs(dot(a.face,b.face))<.996 || Math.max(Math.abs(dot(d,a.face)),Math.abs(dot(d,b.face)))>.34 ||
        span-(a.width+b.width)/2>2.0 || Math.abs(a.top-b.top)>.5) continue;
    if (edgeDistance(a.center,{x:d.x/span,y:d.y/span},boundary)<span) continue;
    edges[i].add(j); edges[j].add(i);
  }
  const seen=new Set<number>(), result:Survey[]=[];
  for (let i=0;i<racks.length;i++) {
    if (seen.has(i)) continue;
    const queue=[i];
    seen.add(i);
    for (const j of queue) for (const k of edges[j]) if (!seen.has(k)) {seen.add(k);queue.push(k);}
    const n=racks[i].face, axis=right(n), row=queue.map(j=>racks[j]);
    row.sort((a,b)=>dot(sub(a.center,b.center),axis));
    const out:Survey={members:row.map(a=>a.id),candidates:[]};
    result.push(out);
    if (row.some(a=>Math.abs(dot(sub(a.center,row[0].center),n))>.35)) {
      out.reason="Not a straight row"; continue;
    }
    const example=bySize.get(row.length);
    if (!example) {out.reason="No example for this row size";continue;}
    if (row.length>1) {
      const a=row[0], b=row[row.length-1];
      const first=edgeDistance(a.center,{x:-axis.x,y:-axis.y},boundary)-a.width/2;
      const last=edgeDistance(b.center,axis,boundary)-b.width/2;
      if (!Number.isFinite(first+last) || Math.abs(first-last)<.65 ||
          (Math.min(first,last)>3.0 && Math.min(first,last)>.55*Math.max(first,last))) {
        out.reason="No distinct wall end";continue;
      }
      if (last<first) row.reverse();
    }
    out.members=row.map(a=>a.id);
    out.evidence=example.evidence;
    out.candidates=row.flatMap((r,index)=>example.slots[index].map((d,ordinal)=>({
      ...d, rack:r.id, ordinal:ordinal+1, center:{...r.center}, above:r.top
    })));
  }
  return result;
}
