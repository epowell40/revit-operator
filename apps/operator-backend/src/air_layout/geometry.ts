import { clearance, contains, dist, distanceTo, edge, shape, type Shape } from "../thermal/geometry.js";
import type { XY, Request } from "./schema.js";

const rad=Math.PI/180;
// Keep geometry and printed floating-point locations consistent at host-foot precision.
const eps=1e-7;
export const round=(x:number)=>Math.round(x*1e7)/1e7;
export function axes(deg:number) {
  const c=Math.cos(deg*rad), s=Math.sin(deg*rad);
  return {deg,c,s,
    local:([x,y]:XY):XY=>[x*c+y*s,-x*s+y*c],
    host:([x,y]:XY):XY=>[x*c-y*s,x*s+y*c]};
}
type Axes=ReturnType<typeof axes>;

export function footprint(rings:XY[][]) {
  // Host curve loops can arrive in either winding or with a hole first.
  const area=(pts:XY[])=>Math.abs(pts.reduce((v,[x,y],i)=>{
    const b=pts[(i+1)%pts.length];
    return v+(x-pts[0][0])*(b[1]-pts[0][1])-(y-pts[0][1])*(b[0]-pts[0][0]);
  },0));
  const sorted=rings.map(pts=>({pts,size:area(pts)})).sort((a,b)=>b.size-a.size);
  return shape(sorted.map(v=>v.pts.flat()));
}
export function major(room:Shape) {
  const e=room.outer.reduce((left,right)=>left.length>=right.length?left:right);
  const a=Math.atan2(e.y,e.x)/rad;
  return axes((a+225)%90-45);
}
export function bounds(pts:XY[],frame:Axes) {
  const p=pts.map(frame.local);
  const x=p.map(a=>a[0]),y=p.map(a=>a[1]);
  const x0=Math.min(...x),x1=Math.max(...x),y0=Math.min(...y),y1=Math.max(...y);
  return {x0,x1,y0,y1,w:x1-x0,h:y1-y0};
}
export function rectangle(xy:XY,sizeIn:XY,frame:Axes,margin=0) {
  const a=(sizeIn[0]/2+margin)/12, b=(sizeIn[1]/2+margin)/12;
  const u:XY=[frame.c,frame.s],v:XY=[-frame.s,frame.c];
  return {xy,frame,a,b,u,v};
}
export type Rect=ReturnType<typeof rectangle>;

function cuts(r:Rect,x:XY,y:XY) {
  const local=(p:XY):XY=>r.frame.local([p[0]-r.xy[0],p[1]-r.xy[1]]);
  const p=local(x),q=local(y);
  let lo=0,hi=1;
  for(let k=0;k<2;k++){
    const limit=(k===0?r.a:r.b)-eps;
    const d=q[k]-p[k];
    if(Math.abs(d)<eps){ if(Math.abs(p[k])>=limit)return false; continue; }
    const a=(-limit-p[k])/d,b=(limit-p[k])/d;
    lo=Math.max(lo,Math.min(a,b));
    hi=Math.min(hi,Math.max(a,b));
    if(hi<lo)return false;
  }
  return true;
}
// A corner or center test alone misses an enclosed hole and concave notches.
export function fits(body:Rect,s:Shape) {
  return contains(s,body.xy)&&!s.edges.some(e=>cuts(body,e.a,e.b));
}
export function overlapsFace(body:Rect,s:Shape){
  return contains(s,body.xy)||s.edges.some(e=>cuts(body,e.a,e.b));
}
const dot=(p:XY,n:XY)=>p[0]*n[0]+p[1]*n[1];
const reach=(r:Rect,n:XY)=>Math.abs(dot(r.u,n))*r.a+Math.abs(dot(r.v,n))*r.b;
export function overlap(a:Rect,b:Rect) {
  const delta:XY=[a.xy[0]-b.xy[0],a.xy[1]-b.xy[1]];
  return [a.u,a.v,b.u,b.v].every(n=>Math.abs(dot(delta,n))<reach(a,n)+reach(b,n)-1e-9);
}
// Disjoint rectangles have a closest vertex-to-edge pair, including the
// parallel case. Project both ways to handle corner and oblique clearances.
export function edgeGap(a:Rect,b:Rect) {
  if(overlap(a,b))return 0;
  function nearest(r:Rect,s:Rect){
    const x=r.xy[0]-s.xy[0],y=r.xy[1]-s.xy[1];
    let best=Infinity;
    for(const u of [-r.a,r.a])for(const v of [-r.b,r.b]){
      const dx=x+u*r.u[0]+v*r.v[0],dy=y+u*r.u[1]+v*r.v[1];
      const du=Math.max(0,Math.abs(dx*s.u[0]+dy*s.u[1])-s.a);
      const dv=Math.max(0,Math.abs(dx*s.v[0]+dy*s.v[1])-s.b);
      best=Math.min(best,du*du+dv*dv);
    }
    return best;
  }
  return Math.sqrt(Math.min(nearest(a,b),nearest(b,a)));
}
export function obstructed(body:Rect,z:number|null,boxes:NonNullable<Request["obstacles"]>,halfHeightFt?:number){
  return boxes.some(({boxFt:[a,b]})=>{
    if(z!==null&&(b[2]<z-(halfHeightFt??.25)||a[2]>z+(halfHeightFt??1)))return false;
    const size:XY=[Math.max(.01,(b[0]-a[0])*12),Math.max(.01,(b[1]-a[1])*12)];
    return overlap(body,rectangle([(a[0]+b[0])/2,(a[1]+b[1])/2],size,axes(0)));
  });
}

function center(pts:XY[]):XY{
  return [pts.reduce((n,p)=>n+p[0],0)/pts.length,pts.reduce((n,p)=>n+p[1],0)/pts.length];
}
export function sampling(room:Shape) {
  const frame=major(room), b=bounds(room.loops[0],frame);
  const pitch=Math.max(.45,b.w/44,b.h/44);
  const nx=Math.max(1,Math.ceil(b.w/pitch)),ny=Math.max(1,Math.ceil(b.h/pitch));
  const pts:XY[]=[];
  for(let i=0;i<nx;i++)for(let j=0;j<ny;j++){
    const p=frame.host([b.x0+b.w*(i+.5)/nx,b.y0+b.h*(j+.5)/ny]);
    if(contains(room,p))pts.push(p);
  }
  return {frame,pts:pts.length?pts:[room.center]};
}
// Equal-area splits on a sampled footprint follow bends and voids. Occupancy
// steers the center within each cell and never creates an extra flow duty.
export function targets(room:Shape,n:number,anchors:Request["anchors"],supply:boolean) {
  const {frame,pts}=sampling(room);
  const loads=(supply?anchors??[]:[]).filter(x=>/work\s*(?:station|point)|computer|cpu|staffed|pc\b/i.test(x.kind))
    .map(x=>x.xyFt).filter(p=>contains(room,p));
  function divide(region:XY[],count:number,cues:XY[]):XY[]{
    if(count<1)return [];
    const p=center(region);
    if(count===1){
      const base=contains(room,p)?p:region.reduce((a,b)=>dist(a,p)<dist(b,p)?a:b);
      if(!cues.length)return [base];
      const goal=center(cues),factor=Math.min(.72,.3+.11*cues.length);
      const aim:XY=[base[0]+factor*(goal[0]-base[0]),base[1]+factor*(goal[1]-base[1])];
      return [contains(room,aim)?aim:base];
    }
    if(region.length<2)return Array.from({length:count},()=>p);
    const b=bounds(region,frame);
    const k=b.w>=b.h?0:1;
    const axis=(v:XY)=>frame.local(v)[k];
    const left=Math.floor(count/2);
    const sorted=[...region].sort((a,b)=>axis(a)-axis(b));
    const stop=Math.min(sorted.length-1,Math.max(1,Math.round(sorted.length*left/count)));
    const mid=(axis(sorted[stop-1])+axis(sorted[stop]))/2;
    return [...divide(sorted.slice(0,stop),left,cues.filter(a=>axis(a)<mid)),
      ...divide(sorted.slice(stop),count-left,cues.filter(a=>axis(a)>=mid))];
  }
  return divide(pts,n,loads);
}
export function entries(room:Shape,q:Request){
  return (q.doors??[]).flatMap(d=>{
    if(dist(...d.spanFt)<.25)return [];
    const door=edge(...d.spanFt);
    const p=center(d.spanFt);
    for(const sign of [1,-1]){
      const aim:XY=[p[0]-sign*door.y*1.8,p[1]+sign*door.x*1.8];
      if(clearance(room,aim)>=.5&&room.outer.some(e=>distanceTo(p,e)<=1.5))return [{id:d.id,aim}];
    }
    return [];
  });
}
