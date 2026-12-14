/** Candidate paths between one continuous, fixed worktop and low power.
 * Each path runs horizontally above that deck, vertically at a measured
 * opening, then across the exposed side at the outlet's mounting height.
 * Dimensions are local inches, including XY. Every returned path is an
 * unconfirmed centerline. No cord dimensions or count-through-hole assumed.
 */
import { planBoundary } from "./corridor_grid.js";

type Point = [number,number];
type Item = {key:string; at:Point};
export type WorktopPaths = {
  topIn:number;
  undersideIn:number;
  riseIn:number;
  outline:Point[];
  equipment:(Item & {limitFt?:number})[];
  openings:(Item & {passage:"opening"|"insert"|"closed"})[];
  outlets:(Item & {inward:Point; affIn:number})[];
  blocks:{lowIn:number; highIn:number; outline:Point[]}[];
};

const point=([x,y]:Point)=>({x,y});
const span=([x,y]:Point,[a,b]:Point)=>Math.hypot(x-a,y-b);
const eps=1e-7;
function unique(items:Item[]){
  if(new Set(items.map(p=>p.key)).size!==items.length)throw Error("Duplicate worktop identity");
}
function front(p:Point,o:WorktopPaths["outlets"][number]){
  return (p[0]-o.at[0])*o.inward[0]+(p[1]-o.at[1])*o.inward[1]>eps;
}

export function worktopPaths(input:WorktopPaths){
  const {topIn,undersideIn,riseIn,equipment,openings,outlets,blocks}=input;
  const upper=topIn+riseIn;
  if(!(topIn>undersideIn && undersideIn>0 && riseIn>=0 && Number.isFinite(upper)))
    throw Error("Measure the top, underside and route height");
  unique(equipment);unique(openings);unique(outlets);
  for(const [i,o] of outlets.entries()){
    if(Math.abs(Math.hypot(...o.inward)-1)>1e-5)throw Error("Use a unit face direction");
    if(outlets.slice(0,i).some(q=>span(q.at,o.at)<eps && Math.abs(q.affIn-o.affIn)<eps))
      throw Error("Use each outlet once");
  }
  for(const [i,g] of openings.entries())
    if(openings.slice(0,i).some(q=>span(q.at,g.at)<eps))throw Error("Use each opening once");
  const total=input.outline.length+blocks.reduce((n,b)=>n+b.outline.length,0);
  // The method may run on several independent counters in a batch. Bound
  // both validation work and the device x opening x outlet search.
  if(total>1024 || total*(equipment.length+outlets.length+1)*(openings.length+1)>600000)
    throw Error("Split the worktop survey by surface");
  const surface=planBoundary(input.outline);
  const barriers=blocks.map(b=>{
    if(b.lowIn>=b.highIn)throw Error("Check obstruction heights");
    return {...b,plan:planBoundary(b.outline)};
  });
  function clear(start:Point,end:Point,bottom:number,top:number){
    return !barriers.some(b=>b.lowIn<=top+eps && b.highIn>=bottom-eps &&
      b.plan.intersects(point(start),point(end)));
  }
  const down=openings.map(g=>{
    if(!surface.inside(point(g.at)))throw Error("Opening off top");
    if(g.passage==="closed")return [];
    return outlets.flatMap((o,j)=>
      o.affIn<undersideIn-eps && front(g.at,o) &&
      clear(g.at,g.at,o.affIn,upper) && clear(g.at,o.at,o.affIn,o.affIn)
        ? [{j,outlet:o,below:span(g.at,o.at)+upper-o.affIn}] : []);
  });
  const blocked=openings.flatMap((_,k)=>down[k]!.length?[]:[k]);
  const outside:number[]=[], pending:number[]=[];
  const routes:number[][]=[];
  for(const [i,n] of equipment.entries()){
    const chosen=new Map<number,{k:number;detail:boolean;length:number}>();
    if(!surface.inside(point(n.at)))outside.push(i);
    else for(const [k,g] of openings.entries()){
      if(!down[k]!.length || !surface.encloses(point(n.at),point(g.at)) ||
          !clear(n.at,g.at,upper,upper))continue;
      const detail=g.passage==="insert";
      for(const {j,outlet:o,below} of down[k]!){
        if(!front(n.at,o))continue;
        const length=span(n.at,g.at)+below;
        if(n.limitFt!==undefined && length>12*n.limitFt)continue;
        const previous=chosen.get(j);
        // A shorter trip through an unconfirmed cap does not outrank an
        // unobstructed opening. Keep one candidate per device and outlet.
        if(!previous || (!detail && previous.detail) ||
            (previous.detail===detail && (length<previous.length-eps ||
              Math.abs(length-previous.length)<=eps && g.key<openings[previous.k]!.key)))
          chosen.set(j,{k,detail,length});
      }
    }
    if(!chosen.size)pending.push(i);
    for(const [j,r] of Array.from(chosen).sort((a,b)=>a[0]-b[0]))
      routes.push([i,j,r.k,Math.ceil(r.length*10000/12)/10000]);
  }
  return {routes, outside, pending, blocked,
    review:"Candidate centerlines only. Verify grommets, shared passage, clearance, usable cord and outlet allocation. No plug or circuit credit."};
}
