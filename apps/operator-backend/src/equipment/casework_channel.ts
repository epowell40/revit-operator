import type { XY } from "./fire_alarm.js";

/** One independently identified, two-sided island in a single room.
 * XY is in model feet. AFF is the physical plate center in inches.
 * Data plates supply geometry only. They never create a power request.
 */
export interface IslandPlate {
  id: string;
  center: XY;
  face: XY;
  affIn: number;
  widthIn: number;
  heightIn: number;
  depthIn: number;
  service: "power" | "data";
}
export interface IslandBrief {
  section: string;
  returns?: string;
  kind: "empty-channel" | "prewired" | "unknown";
  plates: IslandPlate[];
}
export interface SupportEnvelope {
  evidence: string;
  role: "counter" | "end";
  center: XY;
  normal: XY;
  lengthFt: number;
  depthFt: number;
  bottomIn: number;
  heightIn: number;
  members: { id: string; center: XY; affIn: number; shiftIn: number; face: XY; service: "power" | "data" }[];
}
export type IslandStudy = { status: "review"; supports: SupportEnvelope[] } |
  { status: "held"; reason: string; supports: [] };

const dot = (u:XY, v:XY) => u.x * v.x + u.y * v.y;
const times = (u:XY, k:number) => ({x:u.x*k, y:u.y*k});
const right = (v: XY) => ({x:v.y, y:-v.x});
const combine = (u:XY, a:number, v:XY, b:number) => ({x:u.x*a+v.x*b, y:u.y*a+v.y*b});
const good = (v:XY) => Number.isFinite(v.x) && Number.isFinite(v.y);
const hold = (reason:string): IslandStudy => ({status:"held",reason,supports:[]});
const low = (a:number[]) => Math.min(...a);
const high = (a:number[]) => Math.max(...a);
const middle = (a:number[]) => (low(a) + high(a))/2;
const range = (a:number[]) => high(a) - low(a);

// Accommodate minor differences in the recorded depth only. A shift along
// the bank or a height change requires independent coordination.
const toleranceIn = 0.25;
const marginIn = 0.25;
const axis = (p:IslandPlate, u:XY) => dot(p.center,u);
const power = (p:IslandPlate) => p.service === "power";
function fitted(p:IslandPlate, u:XY, d:number) {
  const dz = d-axis(p,u);
  return {id:p.id, center:combine(p.center,1,u,dz), affIn:p.affIn, shiftIn:12*Math.abs(dz), face:u,service:p.service};
}
function vertical(ps:IslandPlate[]) {
  const bottomIn = low(ps.map(p=>p.affIn-p.heightIn/2))-marginIn;
  const top = high(ps.map(p=>p.affIn+p.heightIn/2))+marginIn;
  return {bottomIn, heightIn:top-bottomIn};
}
function collision(row:IslandPlate[], t:XY) {
  return row.some((a,i)=>row.slice(0,i).some(b=>
    Math.abs(axis(a,t)-axis(b,t))*12 < (a.widthIn+b.widthIn)/2 + .1 &&
    Math.abs(a.affIn-b.affIn) < (a.heightIn+b.heightIn)/2+.1));
}

/** Estimate space for a coordinated set of empty channels. No support
 * is deemed to exist or to be clear. The caller must check the whole room
 * footprint, physical obstructions, actual host, access and feed independently.
 * The end pairs locate the extent of the island. Do not guess from the last plug.
 */
export function studyIsland(brief:IslandBrief): IslandStudy {
  if (brief.kind!=="empty-channel" || !brief.section?.trim())
    return hold("Identify a documented empty channel, distinct from a manufactured strip.");
  const ps = brief.plates;
  if (ps.length>256 || new Set(ps.map(p=>p.id)).size!==ps.length ||
      ps.some(p=>!p.id.trim() || !["data","power"].includes(p.service) || !good(p.center) || !good(p.face) ||
          Math.abs(Math.hypot(p.face.x,p.face.y)-1)>1e-6 || !Number.isFinite(p.affIn) ||
          p.affIn <= 0 || p.affIn>120 || [p.widthIn,p.heightIn,p.depthIn].some(d=>!Number.isFinite(d)||d<=0||d>12)))
    throw Error("Check plate dimensions, axes and source identities.");
  const top=ps.filter(p=>p.affIn>=32 && p.affIn<=56);
  const ends=ps.filter(p=>p.affIn>=12 && p.affIn<=30);
  const sorted=top.filter(power).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
  if (top.length+ends.length!==ps.length || !sorted.length || !brief.returns?.trim())
    return hold("Confirm the working band and both end panels.");
  const v=sorted[0].face;
  const n=times(v,1/Math.hypot(v.x,v.y)), t=right(n);
  if (top.some(p=>Math.abs(dot(n,p.face))<.999999) || ends.some(p=>Math.abs(dot(t,p.face))<.999999))
    return hold("Split nonparallel rows and verify the returns.");
  const rows=[-1,1].map(sign=>top.filter(p=>sign*dot(n,p.face)>0));
  const caps=[-1,1].map(sign=>ends.filter(p=>sign*dot(t,p.face)>0));
  for (const row of rows) {
    const outlets=row.filter(power);
    const x=outlets.map(p=>axis(p,t)).sort((a,b)=>a-b);
    if (x.length<2 || range(x)<2 || x.some((u,i)=>i>0 && u-x[i-1]>8) ||
        range(row.map(p=>axis(p,n)))*12>2*toleranceIn || range(row.map(p=>p.affIn))>8 ||
        !row.some(p=>!power(p)&&outlets.some(q=>Math.abs(axis(q,t)-axis(p,t))<=1.0)) || collision(row,t))
      return hold("Check power and data plates on each continuous bank.");
  }
  const planes=rows.map(row=>middle(row.map(p=>axis(p,n))));
  const depthFt=planes[1]-planes[0], y=middle(planes);
  const required=rows.map(row=>high(row.map(p=>p.depthIn)));
  if (depthFt*12<required[0]+required[1]+marginIn || depthFt>1 || vertical(top).heightIn>14)
    return hold("Verify the opposed box depths and common channel section.");
  const supports:SupportEnvelope[]=[];
  const limits:number[]=[];
  for (const [i,cap] of caps.entries()) {
    if (cap.length!==2 || cap.filter(power).length!==1 ||
        range(cap.map(p=>p.affIn))>1 || range(cap.map(p=>axis(p,t)))*12>2*toleranceIn ||
        range(cap.map(p=>axis(p,n)))>1.25 || collision(cap,n))
      return hold("Confirm a single matching power and data pair on each return.");
    const x=middle(cap.map(p=>axis(p,t)));
    const left=low(cap.map(p=>axis(p,n)-p.widthIn/24))-marginIn/12;
    const rightEdge=high(cap.map(p=>axis(p,n)+p.widthIn/24))+marginIn/12;
    if (left>y || rightEdge<y || left<y-1.25 || rightEdge>y+1.25)
      return hold("The return is off the service axis.");
    const sign=i?1:-1;
    const depth=(high(cap.map(p=>p.depthIn))+marginIn)/12;
    const face=times(t,sign);
    const band=vertical(cap);
    if (band.bottomIn+band.heightIn>vertical(top).bottomIn)
      return hold("Inspect intersecting end and counter tiers.");
    supports.push({role:"end",evidence:brief.returns,center:combine(t,x-sign*depth/2,n,(left+rightEdge)/2),
      normal:face,lengthFt:rightEdge-left,depthFt:depth,...band,members:cap.map(p=>fitted(p,face,sign*x))});
    limits.push(x);
  }
  const [a,b]=limits;
  const xs=top.map(p=>axis(p,t));
  if (b-a<3 || b-a>60 || low(xs)-a>5 || b-high(xs)>5 ||
      top.some(p=>Math.min(axis(p,t)-a,b-axis(p,t))*12 < p.widthIn/2+marginIn) ||
      rows.some(row=>range(row.map(p=>axis(p,t)))<(b-a)*.45))
    return hold("Verify ends, coverage and full plate width on the same island.");
  supports.unshift({role:"counter",evidence:brief.section,center:combine(t,(a+b)/2,n,y),
    normal:n,lengthFt:b-a,depthFt,...vertical(top),
    members:rows.flatMap((row,i)=>row.map(p=>fitted(p,times(n,i?1:-1),planes[i]*(i?1:-1))))});
  return {status:"review",supports};
}
