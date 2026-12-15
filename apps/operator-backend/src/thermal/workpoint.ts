import { z } from "zod";
import { key, point } from "./schema.js";
import { shape } from "./geometry.js";

// An occupied counter can represent a local bay of the circulation space.
// Architectural evidence is separate from any subsequent service trace.
const side=z.strictObject({
  p: point, q: point, ref: key, peer: key.optional(),
  kind:z.enum(["wall","sharedUnverified","sharedOpen","blocked","unknown"])
    .describe("Shared spans need a measured common edge with the named peer. Confirm openings separately. Retain walls, glass and barriers.")
});
const input=z.strictObject({
  id:key, occupiedStaffUse:z.boolean(),
  evidence:z.array(key).max(96).describe("Model or detail references supporting a staffed work position, e.g. desk, equipment and chair."),
  dedicated:z.boolean(),
  conflicts:z.array(key).max(32).describe("Known control, use, boundary, exposure or service incompatibilities."),
  unverified:z.array(key).max(32).describe("Outstanding checks. Do not downgrade known conflicts."),
  ring:z.array(side).max(160).describe("One ordered complete simple perimeter in host XY feet. Split spans at changes of backing or peer. Use [] for holes or incomplete measurement."),
  circulation:z.array(key).max(64).describe("IDs of verified local circulation spaces in the same phase and coordinate frame."),
  snapFt:z.number().positive().max(.05).describe("Measured endpoint registration tolerance in feet.")
});
type Station = z.infer<typeof input>;
type Side = z.infer<typeof side>;
type Pt = readonly [number, number];
const delta = (p: Pt, q: Pt): Pt => [p[0]-q[0], p[1]-q[1]]
const norm = (p: Pt) => Math.hypot(...p)
const dot = (p: Pt, q: Pt) => p[0]*q[0] + p[1]*q[1]
const gap = (p: Pt, q: Pt) => norm(delta(p,q))
const unit = (p: Pt): Pt => [p[0]/norm(p),p[1]/norm(p)]
const axis = (s: Side) => unit(delta(s.q,s.p))
const samePlane = (a: Side,b: Side,t: number) => {
  const v = axis(a), u = delta(b.q,a.p)
  return dot(v,axis(b))>0 && Math.abs(v[0]*u[1]-v[1]*u[0])<=t
}
const openSide = (s: Side) => s.kind==="sharedOpen" || s.kind==="sharedUnverified"

function workpoint(st: Station) {
  const stop = (reason: string) => ({status:"hold" as const,id:st.id,reason})
  if(st.dedicated || st.conflicts.length) return stop("dedicated or incompatible service")
  if(!st.occupiedStaffUse || !st.evidence.some(id=>id.trim())) return stop("occupied workstation unsubstantiated")
  const t=st.snapFt, edges=st.ring
  if(!Number.isFinite(t) || t<=0 || edges.length<4) return stop("no simple perimeter")
  if(edges.some((e,i)=>!e.ref || e.p.length!==2 || e.q.length!==2 ||
    ![...e.p,...e.q].every(Number.isFinite) || gap(e.p,e.q)===0 ||
    gap(e.q,edges[(i+1)%edges.length].p)>t)) return stop("incomplete perimeter")
  try { shape([edges.flatMap(e=>e.p)]); } catch { return stop("unreliable room perimeter"); }
  if(edges.some(e=>e.kind!=="wall" && !openSide(e))) return stop("blocked or unknown side")
  const shared=edges.filter(openSide)
  const peer=shared[0]?.peer
  if(!peer || peer===st.id || !st.circulation.includes(peer) || shared.some(e=>e.peer!==peer))
    return stop("no single adjoining circulation space")
  // Begin at the first non-wall after the back. This also handles backs split across the ring start.
  const start=edges.findIndex((e,i)=>openSide(e) && edges[(i+edges.length-1)%edges.length].kind==="wall")
  if(start<0) return stop("no measured backing")
  const ordered=[...edges.slice(start),...edges.slice(0,start)]
  const groups: Side[]=[]
  for(const e of ordered) {
    const prev=groups[groups.length-1]
    if(prev && openSide(prev)===openSide(e) && samePlane(prev,e,t)){
      groups[groups.length-1]={...prev,q:e.q}
    } else groups.push(e)
  }
  if(groups.length!==4 || !groups.slice(0,3).every(openSide) || groups[3].kind!=="wall")
    return stop("need a connected three-sided counter with a continuous backing")
  const [left,front,right,back]=groups
  const u=axis(front)
  if(groups.some(e=>gap(e.p,e.q)<=t) ||
     Math.abs(dot(u,delta(left.p,left.q)))>t || Math.abs(dot(u,delta(right.p,right.q)))>t ||
     Math.abs(gap(left.p,left.q)-gap(right.p,right.q))>t || dot(axis(left),axis(right))>=0 ||
     Math.abs(gap(back.p,back.q)-gap(front.p,front.q))>t || dot(u,axis(back))>=0)
    return stop("offset or irregular frontage, inspect manually")
  const outward=unit(delta(left.q,left.p))
  const verify = new Set(st.unverified)
  if(shared.some(e=>e.kind==="sharedUnverified"))verify.add("direct air communication and absence of intervening screen")
  return {
    id:st.id, status:"review" as const, circulation:peer, frontFt:[front.p,front.q] as const, outward,
    supportRefs:[...new Set(edges.map(e=>e.ref))], workRefs:st.evidence, verify:[...verify],
    decision:"Can the staffed point represent only the adjacent corridor bay? Confirm local service limits, air distribution and sensor suitability before grouping.",
  }
}

export const workpointStudy = {
  input, calculate: workpoint,
  note: "Review a projecting staffed counter and just its facing corridor bay. Verify local work use and each side. Keep unresolved communication explicit. A shared corridor ID cannot merge separate stations or establish a terminal count. Check service independently."
};
