import { insideRoom, type XY } from "./fire_alarm.js";

// The physical planner accepts only feasible design points. Annotation bounds
// belong exclusively to the subsequent view pass. Reach is a project input.
type Region = XY[][];
type Candidate = XY & { id: string; reachFt: number; penalty?: number };
const det = (a:XY,b:XY,c:XY) => (b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
const edges = (loops:Region) => loops.flatMap(l=>l.map((p,j)=>[p,l[(j+1)%l.length]]));
const finite = (p:XY) => Number.isFinite(p.x)&&Number.isFinite(p.y);
function validate(loops:Region) {
  if (!loops.length || loops.some(l=>l.length<3||!l.every(finite))) throw Error("invalid room");
}

// Greedy coverage of interior targets. No certification from samples.
// Deterministic tie breaking and a reverse deletion pass bound the result.
export function layoutStudy(loops:Region, targets:XY[], options:Candidate[],
    shape:"disk"|"square", limit:number, separationFt:number) {
  validate(loops);
  if (!Number.isInteger(limit)||limit<1||!Number.isFinite(separationFt)||separationFt<0||
      !["square","disk"].includes(shape)||!targets.length||
      !targets.every(p=>finite(p)&&insideRoom(p,loops))||
      options.some(d=>!d.id||!finite(d)||!Number.isFinite(d.reachFt)||d.reachFt<=0||
        !Number.isFinite(d.penalty??0))||new Set(options.map(o=>o.id)).size!==options.length)
    throw Error("invalid layout study");
  const walls=edges(loops);
  const pool=options.filter(d=>insideRoom(d,loops)&&!walls.some(([a,b])=>
    Math.abs(det(a,b,d))<1e-8&&(d.x-a.x)*(d.x-b.x)+(d.y-a.y)*(d.y-b.y)<=0))
    .map(d=>{
      const hits:number[]=[];
      targets.forEach((p,i)=>{
        const dx=Math.abs(p.x-d.x),dy=Math.abs(p.y-d.y);
        if ((shape==="disk"?Math.hypot(dx,dy):Math.max(dx,dy))>d.reachFt) return;
        if (!walls.some(([a,b])=>det(d,p,a)*det(d,p,b)<=0&&det(a,b,p)*det(a,b,d)<0)) hits.push(i);
      });
      return {d,hits};
    }).sort((a,b)=>(a.d.penalty??0)-(b.d.penalty??0)||a.d.id.localeCompare(b.d.id));
  const counts=new Uint32Array(targets.length);
  const used:typeof pool=[];
  while (used.length<limit) {
    let best:typeof pool[number]|undefined, gain=0;
    for (const row of pool) {
      if (used.some(({d})=>Math.hypot(d.x-row.d.x,d.y-row.d.y)<separationFt)) continue;
      let added=0;
      for (const i of row.hits) if (!counts[i]) added++;
      if (added>gain) { gain=added;best=row; }
    }
    if (!best) break;
    used.push(best);
    for (const i of best.hits) counts[i]++;
  }
  for(let j=used.length-1;j>=0;j--) if(used[j].hits.every(k=>counts[k]>1)){
    for(const i of used[j].hits) counts[i]--;
    used.splice(j,1);
  }
  return {selected:used.map(r=>r.d.id),misses:targets.filter((_,i)=>!counts[i])};
}

type Box = {left:number;bottom:number;right:number;top:number};
const proper=(b:Box)=>[b.left,b.bottom,b.right,b.top].every(Number.isFinite)&&b.left<b.right&&b.bottom<b.top;
const overlap=(a:Box,b:Box)=>a.left<=b.right&&b.left<=a.right&&a.bottom<=b.top&&b.bottom<=a.top;

// Use measured, padded view-space bounds in the same coordinates as the
// room loops. A linked room may have a movable host-owned view tag.
export function tagOffset(loops:Region, tag:Box, editable:boolean, obstacles:Box[], offsets:XY[]) {
  validate(loops);
  if (![tag,...obstacles].every(proper)||!offsets.every(finite)) throw Error("invalid annotation bounds");
  if (!obstacles.some(o=>overlap(tag,o))) return {state:"clear"} as const;
  if (!editable) return {state:"fixed"} as const;
  const walls=edges(loops);
  for (const {x,y} of [...offsets].sort((a,b)=>Math.hypot(a.x,a.y)-Math.hypot(b.x,b.y))){
    const box={left:tag.left+x,right:tag.right+x,top:tag.top+y,bottom:tag.bottom+y};
    if (obstacles.some(o=>overlap(box,o))) continue;
    // Reject any wall span touching the proposed bounds, including holes.
    if (!insideRoom({x:box.left,y:box.bottom},loops)||walls.some(([a,b])=>overlap(box,{
      left:Math.min(a.x,b.x),right:Math.max(a.x,b.x),top:Math.max(a.y,b.y),bottom:Math.min(a.y,b.y)}))) continue;
    return {state:"move",x,y} as const;
  }
  return {state:"no-fit"} as const;
}
