/** Plan geometry in host feet. The first loop is the exterior, later loops are voids.
 * Points in separate rooms never form a zone just because their centers are close.
 */
export type Point = [number, number];
export type Segment = [number, number, number, number];
export type Box = Segment;
export interface Edge {
  a: Point;
  b: Point;
  length: number;
  x: number;
  y: number;
  box: Box;
}
export interface Shape {
  loops: Point[][];
  outer: Edge[];
  edges: Edge[];
  bounds: Box;
  area: number;
  centroid: Point;
  center: Point;
}
const eps = 1e-7;
export const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export function rounded(p: Point): Point {
  return [Math.round(p[0] * 1000) / 1000 || 0, Math.round(p[1] * 1000) / 1000 || 0];
}
export function boxNear(a: Box, b: Box, gap: number) {
  return a[0] <= b[2] + gap && b[0] <= a[2] + gap && a[1] <= b[3] + gap && b[1] <= a[3] + gap;
}
function outside(p: Point, b: Box) {
  return p[0] < b[0] || p[0] > b[2] || p[1] < b[1] || p[1] > b[3];
}
export function edge(a: Point, b: Point): Edge {
  const length = dist(a,b);
  if (length < eps) throw Error("Zero length segment");
  return {a,b,length,x:(b[0]-a[0])/length,y:(b[1]-a[1])/length,
    box:[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])]};
}
export function line([x1,y1,x2,y2]: Segment) {
  return edge([x1,y1],[x2,y2]);
}
export function at(e: Edge, length: number, left = 0): Point {
  return [e.a[0] + e.x*length - e.y*left, e.a[1] + e.y*length + e.x*left];
}
const along = (p: Point, e: Edge) => (p[0]-e.a[0])*e.x + (p[1]-e.a[1])*e.y;
const side = (p: Point, e: Edge) => (p[1]-e.a[1])*e.x - (p[0]-e.a[0])*e.y;
export function distanceTo(p: Point, e: Edge) {
  const t = along(p,e);
  return t <= 0 ? dist(p,e.a) : t >= e.length ? dist(p,e.b) : Math.abs(side(p,e));
}
function crosses(a: Edge, b: Edge, strict=false) {
  if (!boxNear(a.box,b.box,eps)) return false;
  const straddles = (x:number, y:number) => strict
    ? Math.min(x,y)<-eps && Math.max(x,y)>eps
    : Math.min(x,y)<=eps && Math.max(x,y)>=-eps;
  return straddles(side(a.a,b),side(a.b,b)) && straddles(side(b.a,a),side(b.b,a));
}
function inside(p: Point, loop: Point[]) {
  let yes=false;
  for (let i=0,j=loop.length-1;i<loop.length;j=i++) {
    const a=loop[i], b=loop[j];
    if ((a[1]>p[1]) !== (b[1]>p[1]) &&
        p[0] < (b[0]-a[0]) * (p[1]-a[1]) / (b[1]-a[1]) + a[0]) yes=!yes;
  }
  return yes;
}
export function contains(s:Shape,p:Point) {
  if (outside(p,s.bounds) || !inside(p,s.loops[0])) return false;
  for (let i=1;i<s.loops.length;i++) if (inside(p,s.loops[i])) return false;
  return true;
}
export function clearance(s: Shape,p: Point) {
  if (!contains(s,p)) return -1;
  let r=Infinity;
  for (const e of s.edges) r=Math.min(r,distanceTo(p,e));
  return r;
}
function sameLoop(a:Edge,b:Edge) {
  return a.a===b.a || a.a===b.b || a.b===b.a || a.b===b.b;
}
function ring(flat:number[],voidRing:boolean) {
  if(flat.length%2) throw Error("Room loop requires complete XY pairs");
  const pts:Point[]=[];
  for(let i=0;i<flat.length;i+=2){
    const p:Point=[flat[i],flat[i+1]];
    if(!pts.length || dist(pts[pts.length-1],p)>eps) pts.push(p);
  }
  if(pts.length>1 && dist(pts[0],pts[pts.length-1])<=eps)pts.pop();
  if(pts.length<3)throw Error("Insufficient loop vertices");
  // Remove global offsets before summation. Revit host coordinates may be far from zero.
  const [ox,oy]=pts[0];
  let area2=0,mx=0,my=0;
  for(let i=0;i<pts.length;i++){
    const p=pts[i], q=pts[(i+1)%pts.length];
    const c=(p[0]-ox)*(q[1]-oy)-(q[0]-ox)*(p[1]-oy);
    area2+=c;
    mx+=c*(p[0]+q[0]-2*ox);
    my+=c*(p[1]+q[1]-2*oy);
  }
  if(Math.abs(area2)<eps) throw Error("Zero loop area");
  if((area2>0)===voidRing)pts.reverse();
  const edges=pts.map((a,i)=>edge(a,pts[(i+1)%pts.length]));
  for(let i=0;i<edges.length;i++){
    const a=edges[i], b=edges[(i+1)%edges.length];
    if(a.x*b.x+a.y*b.y < -0.999999999999)throw Error("Ring doubles back");
  }
  return {pts,edges,area:(voidRing?-1:1)*Math.abs(area2)/2,cx:ox+mx/(3*area2),cy:oy+my/(3*area2)};
}
export function shape(flat:number[][]) {
  const n=flat.reduce((v,x)=>v+x.length,0);
  if(!n || n>2048) throw Error("Subdivide or simplify room geometry");
  const rings=flat.map((x,i)=>ring(x,i>0));
  const edges=rings.flatMap(x=>x.edges);
  for(let i=0;i<edges.length;i++)for(let j=0;j<i;j++){
    if(!sameLoop(edges[i],edges[j]) && crosses(edges[i],edges[j]))throw Error("Intersecting room loops");
  }
  const loops=rings.map(r=>r.pts);
  for(let i=1;i<loops.length;i++){
    if(!inside(loops[i][0],loops[0]))throw Error("Void outside room");
    for(let j=1;j<i;j++){
      if(inside(loops[i][0],loops[j]) || inside(loops[j][0],loops[i]))throw Error("Overlapping voids");
    }
  }
  const area=rings.reduce((a,r)=>a+r.area,0);
  if(area<=0.01)throw Error("Insufficient usable area");
  const centroid:Point=[rings.reduce((a,r)=>a+r.area*r.cx,0)/area,rings.reduce((a,r)=>a+r.area*r.cy,0)/area];
  const xs=loops[0].map(p=>p[0]),ys=loops[0].map(p=>p[1]);
  const s:Shape={loops,edges,outer:rings[0].edges,area,centroid,center:centroid,
    bounds:[Math.min(...xs),Math.min(...ys),Math.max(...xs),Math.max(...ys)]};
  const center=interiorPoint(s,centroid,[]);
  if (!center)throw Error("No reliable interior point");
  s.center=center;
  return s;
}

/** Search within the actual footprint. Anchor candidates stay away from holes and edges. */
export function interiorPoint(s: Shape,target: Point,prior: Point[]) {
  const [x0,y0,x1,y1]=s.bounds;
  let best:Point|undefined, score=-Infinity;
  const minSpacing=Math.min(5,Math.sqrt(s.area)*.25);
  const consider=(candidate:Point)=>{
    const p=rounded(candidate);
    const radius=clearance(s,p);
    if(radius<=.002)return;
    const spread=prior.length?Math.min(...prior.map(q=>dist(q,p))):0;
    if(prior.length && spread < minSpacing)return;
    const value=Math.min(radius,4)-.31*dist(target,p)+.72*spread;
    if(value>score+eps){score=value;best=p;}
  };
  consider(target);
  consider(s.centroid);
  const steps=16;
  for(let i=0;i<steps;i++)for(let j=0;j<steps;j++){
    consider([x0+(x1-x0)*(i+.5)/steps,y0+(y1-y0)*(j+.5)/steps]);
  }
  if(!best)for(const e of s.outer)consider(at(e,e.length/2,.02));
  for(let k=0;k<4 && best;k++){
    const p:Point=best;
    const delta=1/(steps*(2**(k+1)));
    for(const dx of [-1,0,1])for(const dy of [-1,0,1])consider([p[0]+dx*(x1-x0)*delta,p[1]+dy*(y1-y0)*delta]);
  }
  return best;
}


/**
 * Exact integration for straight survey segments, including concave rooms and
 * holes. Between successive vertex and crossing x-coordinates the occupied
 * intervals vary linearly, so each slab needs only its midpoint sample.
 * Return Infinity for impractical cases, forcing an explicit geometry hold.
 */
export function overlapArea(a:Shape,b:Shape) {
  const lo=Math.max(a.bounds[0],b.bounds[0]),hi=Math.min(a.bounds[2],b.bounds[2]);
  if(hi-lo<=eps || Math.min(a.bounds[3],b.bounds[3])-Math.max(a.bounds[1],b.bounds[1])<=eps)return 0;
  const nodes=new Set([lo,hi]);
  for(const s of [a,b])for(const e of s.edges)if(lo<e.a[0] && e.a[0]<hi)nodes.add(e.a[0]);
  for(const e of a.edges)for(const f of b.edges){
    if(!boxNear(e.box,f.box,eps))continue;
    const x=side(e.a,f),y=side(e.b,f);
    if(x*y<0 && side(f.a,e)*side(f.b,e)<0){
      const cut=e.a[0]+(e.b[0]-e.a[0])*x/(x-y);
      if(lo<cut&&cut<hi)nodes.add(cut);
    }
    if(nodes.size*(a.edges.length+b.edges.length)>2000000)return Infinity;
  }
  const cuts=[...nodes].sort((x,y)=>x-y);
  function sample(s:Shape,x:number){
    const values:number[]=[];
    for(const e of s.edges){
      if((x<e.a[0])!==(x<e.b[0]))values.push(e.a[1]+(x-e.a[0])*(e.b[1]-e.a[1])/(e.b[0]-e.a[0]));
    }
    return values.sort((u,v)=>u-v);
  }
  let area=0;
  for(let k=1;k<cuts.length;k++){
    const dx=cuts[k]-cuts[k-1];
    if(dx<=eps)continue;
    const x=cuts[k]-.5*dx;
    const left=sample(a,x),right=sample(b,x);
    if(left.length%2||right.length%2)return Infinity;
    let i=0,j=0;
    while(i<left.length && j<right.length){
      const dy=Math.min(left[i+1],right[j+1])-Math.max(left[i],right[j]);
      if(dy>0)area+=dx*dy;
      if(left[i+1]<right[j+1])i+=2;
      else j+=2;
    }
  }
  return area;
}
function cover(e: Edge,f: Edge,gap:number,opposed:boolean) {
  if(!boxNear(e.box,f.box,gap))return;
  const dot=e.x*f.x+e.y*f.y;
  if((opposed? -dot : Math.abs(dot))<.9848)return; // within roughly 10 degrees
  const a=along(f.a,e),b=along(f.b,e);
  const lo=Math.max(0,Math.min(a,b)), hi=Math.min(e.length,Math.max(a,b));
  if(hi-lo<=eps)return;
  const g1=side(at(e,lo),f), g2=side(at(e,hi),f);
  if(Math.max(Math.abs(g1),Math.abs(g2))>gap+eps)return;
  return {lo,hi};
}
// Union all intervals to avoid counting overlapping shell layers more than once.
function coverage(e:Edge, others:Edge[],gap:number,opposed:boolean) {
  const runs=others.map(f=>cover(e,f,gap,opposed)).filter(x=>x!==undefined).sort((a,b)=>a.lo-b.lo);
  let length=0,end=0;
  for(const {lo,hi} of runs){length+=Math.max(0,hi-Math.max(end,lo));end=Math.max(end,hi);}
  return length;
}
export function commonWall(a:Shape,b:Shape,gap:number) {
  if(!boxNear(a.bounds,b.bounds,gap))return 0;
  return a.edges.reduce((n,e)=>n+coverage(e,b.edges,gap,true),0);
}
const angleDelta=(a:number,b:number)=>Math.abs((a-b+540)%360-180);
export function directions(angles:number[]) {
  const unique:number[]=[];
  for(const a of angles.map(v=>((v%360)+360)%360).sort((a,b)=>a-b)){
    if(!unique.some(b=>angleDelta(a,b)<22.5))unique.push(a);
  }
  return unique;
}
export function exposure(s:Shape,shell:Edge[],gap:number) {
  const near=shell.filter(f=>boxNear(s.bounds,f.box,gap));
  const runs:{angle:number,feet:number}[]=[];
  for(const e of s.edges){
    const n=coverage(e,near,gap,false);
    if(n<=0)continue;
    const angle=(Math.atan2(e.y,-e.x)*180/Math.PI+360)%360;
    const old=runs.find(x=>angleDelta(x.angle,angle)<10);
    if(old)old.feet+=n;
    else runs.push({angle,feet:n});
  }
  return directions(runs.filter(x=>x.feet>=1.5).map(x=>Math.round(x.angle)));
}
export function similarExposure(a:number[],b:number[]) {
  return a.length===b.length && a.length<=1 && (!a.length || angleDelta(a[0],b[0])<22.5);
}
