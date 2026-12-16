import { z } from "zod";
import { add, cross, distinct, dot, id, minus, point, rounded, scale, segment, type Point } from "./common.js";
import { boundary } from "./inventory.js";
import { uninterrupted } from "./side.js";

const normal = point.refine(p => Math.abs(Math.hypot(...p) - 1) < .001, "Supply a measured unit horizontal direction.");
const face = z.strictObject({
  id: id.describe("Unique owner, side and face key."),
  normal: normal.describe("Physical outward normal from the wall material."),
  slices: z.array(z.strictObject({
    affIn: z.number().min(-240).max(480),
    spansFt: z.array(segment).max(32).describe("Disjoint XY segments on the trimmed face at this AFF. Preserve holes and profile steps.")
  })).min(2).max(12)
});
const input = z.strictObject({
  frame: id.describe("One source, level, phase and registered coordinate frame."),
  id, insertionFt: point, facing: normal.describe("Measured raw family facing. Sign is checked against room geometry."),
  roomId: id, ringsFt: z.array(z.array(point).min(3).max(384)).min(1).max(12),
  missingOwners: z.array(id).max(128).describe("Unavailable or unmeasured boundary owners. Include unknown edges."),
  faces: z.array(face).max(128),
  spanIn: z.tuple([z.number().nonnegative().max(360),z.number().nonnegative().max(360)])
    .refine(([left,right]) => left+right>0).optional()
    .describe("Verified distances left and right from insertion as seen from the served room. Omit when unknown."),
  reachIn: z.number().positive().max(36).optional().describe("Plane search distance. Defaults to 12 inches.")
});
type Scope=z.infer<typeof input>;
const unit=(p:Point)=>scale(p,1/Math.hypot(...p));
const at=(p:Point)=>p.map(rounded);
const eps=1e-5; // feet, accommodates coordinates from the six-decimal survey
function profile(f:Scope["faces"][number], origin:Point, required:Scope["spanIn"]) {
  const n=unit(f.normal), right:Point=[-n[1],n[0]];
  const end=f.slices.flatMap(s=>s.spansFt)[0]?.[0];
  if (!end) return;
  const delta=dot(minus(origin,end),n), foot=add(origin,scale(n,-delta));
  let left=-Infinity, high=Infinity;
  for (const layer of f.slices) {
    const spans=layer.spansFt.map(seg=>{
      const ds=seg.map(q=>minus(q,foot));
      if(ds.some(d=>Math.abs(dot(d,n))>eps))throw Error("A face has inconsistent planes or normals.");
      const a=dot(ds[0],right),b=dot(ds[1],right);
      return [Math.min(a,b),Math.max(a,b)];
    }).sort((a,b)=>a[0]-b[0]);
    if(spans.some(([lo],i)=>i>0 && lo<spans[i-1][1]-eps))throw Error("Overlapping face intervals.");
    const span=spans.find(([a,b])=>a < -eps && b > eps);
    if(!span)return;
    left=Math.max(left,span[0]);
    high=Math.min(high,span[1]);
  }
  if(required && (-left < required[0]/12+eps || high < required[1]/12+eps))return;
  return {foot,delta,availableIn:[rounded(-left*12),rounded(high*12)]};
}
function calculate(s:Scope) {
  if(!distinct(s.faces.map(f=>f.id)) || !distinct(s.missingOwners))throw Error("Resolve repeated face or missing owner IDs.");
  for(const loop of s.ringsFt) {
    const twice=loop.slice(2).reduce((v,p,i)=>v+cross(minus(loop[i+1],loop[0]),minus(p,loop[0])),0);
    if(Math.abs(twice)<1e-8)throw Error("Invalid room outline.");
  }
  const heights=s.faces[0]?.slices.map(row=>row.affIn)??[];
  if(heights.some((h,i)=>i>0 && h<=heights[i-1]) || s.faces.some(f=>f.slices.length!==heights.length
    || f.slices.some((r,i)=>r.affIn!==heights[i])))throw Error("Use the same increasing sample heights on every face.");
  const room={id:s.roomId,ringsFt:s.ringsFt}, axis=unit(s.facing);
  const probes=(origin:Point,n:Point)=>[2,6,12].map(i=>{
    const d=boundary(add(origin,scale(n,i/12)),room);
    return d < -eps ? "inside" : d > eps ? "outside" : "edge";
  });
  // A recessed origin can put the first probe exactly on the room finish.
  // Still require two strictly internal points and an uninterrupted approach.
  const clear=(p:Point,n:Point)=>uninterrupted([room],p,n,room.id,boundary(p,room)<-eps,2/12+eps);
  const front=probes(s.insertionFt,axis),back=probes(s.insertionFt,scale(axis,-1));
  const valid=[front,back].map(a=>a[0]!=="outside" && a[1]==="inside" && a[2]==="inside");
  const measured={frame:s.frame,id:s.id,roomId:s.roomId,positive:front,negative:back,
    affIn:heights,faces:s.faces.length,missingOwners:s.missingOwners,spanIn:s.spanIn??null};
  const held=(reason:string)=>({...measured,status:"hold",reason,reference:null});
  if(valid[0]===valid[1] || (valid[0]?back:front).some(p=>p!=="outside"))return held("Room side is ambiguous at the insertion.");
  const inward=valid[0]?axis:scale(axis,-1);
  if(!clear(s.insertionFt,inward))return held("The occupied approach crosses a boundary.");
  const ranked=[];
  const rejected={angle:0,profile:0,distance:0,room:0};
  for(const f of s.faces){
    const n=unit(f.normal);
    if(dot(n,inward)<.999){rejected.angle++;continue;}
    const p=profile(f,s.insertionFt,s.spanIn);
    if(!p){rejected.profile++;continue;}
    if(Math.abs(12*p.delta)>(s.reachIn??12)+12*eps){rejected.distance++;continue;}
    if(!probes(p.foot,n).every(p=>p==="inside")||!clear(p.foot,n)){rejected.room++;continue;}
    ranked.push({id:f.id,normal:at(n),xyFt:at(p.foot),distanceIn:rounded(Math.abs(12*p.delta)),
      offsetIntoRoomIn:rounded(12*p.delta),availableIn:p.availableIn});
  }
  ranked.sort((a,b)=>a.distanceIn-b.distanceIn||a.id.localeCompare(b.id));
  const results={inward:at(inward),rejected,candidates:ranked.length,alternatives:ranked.slice(0,6)};
  if(!ranked.length)return {...held("No measured continuous span met the sample checks."),...results};
  if(ranked.length>1 && ranked[1].distanceIn<=ranked[0].distanceIn+.01)
    return {...held("Competing layers within 0.01 in. Confirm the actual host."),...results};
  return {...measured,...results,status:"provisional",reference:ranked[0],
    review:"Geometric reference only. Check missing owners, competing layers, assembly extents, openings between samples and actual backing."};
}
export const backingStudy = {
  input, calculate, single:true,
  note:"Compare one assembly against every measured side face of the served room. Heights are samples. Unknown width tests only the insertion. The nearest aligned candidate is a provisional reference. Resolve competing layers, openings and support before use."
};
