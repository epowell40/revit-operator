/** Candidate service at verified, unreserved low wall points. All additions
 * are proposals. No mark, count, sheet or example from a target design.
 */
import { corridorGrid, type WallPoint } from "./corridor_grid.js";

type Site = WallPoint & {id:string; use:"fixed"|"clear"|"review"};
type Study = {
  floor:string; cordFt:number; loops:[number,number][][];
  sites:Site[]; allowReview:boolean; convenience:boolean;
  offset?:[number,number];
};
type Row = {site:Site; costs:Float64Array; full:number[]};
const separation=8;
const limit=96;
const distance=(a:Row,b:Row)=>Math.hypot(a.site.x-b.site.x,a.site.y-b.site.y);
const flagged=(r:Row)=>r.site.use==="review";
function order(a:Row,b:Row) {
  return Number(flagged(a))-Number(flagged(b)) || a.site.x-b.site.x || a.site.y-b.site.y ||
    a.site.nx-b.site.nx || a.site.ny-b.site.ny || a.site.aff-b.site.aff ||
    (a.site.id<b.site.id ? -1 : Number(a.site.id>b.site.id));
}

function nearest(samples:number,rows:Row[]) {
  const result=new Float64Array(samples).fill(Infinity);
  for(const r of rows)for(const j of r.full)result[j]=Math.min(result[j],r.costs[j]);
  return result;
}

function summary(rows:Row[],samples:number,length:number) {
  const first=nearest(samples,rows);
  const single=new Uint8Array(samples);
  const prior:Array<Row[]|undefined>=[];
  let remaining=2_000_000;
  for(const r of rows)for(const j of r.full){
    if(single[j]===2)continue;
    const covered=prior[j]??=[];
    if((remaining-=covered.length)<0)throw Error("Consolidate clustered stations");
    if(covered.some(q=>distance(r,q)>=separation))single[j]=2;
    else {single[j]=1;covered.push(r)}
  }
  let nominal=0,short=0,alternative=0,reserve=0,worst=0;
  for(const [j,cost] of first.entries()){
    if(cost<=length){nominal++;worst=Math.max(worst,cost)}
    if(cost<=length*.8)reserve++;
    if(cost<=length/2)short++;
    if(single[j]===2)alternative++;
  }
  return {first,single,report:{
    points:rows.length,samples,nominal,reserve,short,alternative,
    worstReachedFt:nominal ? Math.ceil(worst*100)/100 : null
  }};
}

// Nominal first. Avoid an unusual assembly when it gives comparable reach.
// Remove redundant placements, then redistribute proposals for shorter runs.
// Retain every fixed point even if another station serves its whole area.
function cover(samples:number,length:number,fixed:Row[],pool:Row[]) {
  const selected:Row[]=[];
  const first=nearest(samples,fixed);
  const fits=(r:Row,others:Row[])=>others.every(q=>distance(q,r)>=1.72);
  const options=pool.filter(p=>fits(p,fixed));
  function extend(){
    while(first.some(d=>d>length)){
      let best=0;
      const useful=[];
      for(const p of options){
        let count=0,sum=0;
        for(const j of p.full)if(first[j]>length){count++;sum+=p.costs[j]}
        if(!count||!fits(p,selected))continue;
        useful.push({p,count,mean:sum/count});
        best=Math.max(best,count);
      }
      if(!best)break;
      const {p}=useful.filter(entry=>entry.count>=.88*best).sort((a,b)=>
        Number(flagged(a.p))-Number(flagged(b.p)) || b.count-a.count || a.mean-b.mean || order(a.p,b.p))[0];
      if(selected.length>=limit)throw Error("Subdivide the nominal corridor plan");
      selected.push(p);
      for(const j of p.full)first[j]=Math.min(first[j],p.costs[j]);
    }
  }
  function trim(){
    const counts=new Int32Array(samples);
    for(const p of [...fixed,...selected])for(const j of p.full)counts[j]++;
    for(let i=selected.length-1;i>=0;i--){
      const p=selected[i];
      if(p.full.some(j=>counts[j]===1))continue;
      selected.splice(i,1);
      for(const j of p.full)counts[j]--;
    }
  }
  extend();
  trim();
  let work=60_000_000;
  const penalty=(v:number)=>Math.min(v/length,1.25)**3;
  for(let pass=0;pass<4;pass++){
    let changed=false;
    for(const [i,current] of selected.entries()){
      const others=selected.filter(q=>q!==current);
      const base=nearest(samples,[...fixed,...others]);
      const required=current.full.filter(j=>base[j]>length);
      if(!required.length)continue;
      let best=current,bestGain=0,bestBenefit=-1;
      for(const p of options) {
        if(p.costs[required[0]]>length ||
           !fits(p,others) || required.some(j=>p.costs[j]>length))continue;
        if((work-=p.full.length)<0)throw Error("Subdivide the nominal corridor comparison");
        let gain=0,benefit=0;
        for(const j of p.full){
          if(base[j]>length)gain++;
          if(p.costs[j]<base[j])benefit+=penalty(base[j])-penalty(p.costs[j]);
        }
        if(gain>bestGain || (gain===bestGain && (
          Number(flagged(p))<Number(flagged(best)) ||
          (flagged(p)===flagged(best) && (benefit>bestBenefit+1e-7 ||
          (Math.abs(benefit-bestBenefit)<=1e-7 && (p===current || (best!==current && order(p,best)<0)))))))){
          best=p;bestGain=gain;bestBenefit=benefit;
        }
      }
      if(best!==current){selected[i]=best;changed=true}
    }
    if(!changed)break;
  }
  trim();
  first.set(nearest(samples,[...fixed,...selected]));
  extend();
  trim();
  return selected;
}

/** Optional material improvement over a patch of floor beyond half reach.
 * An alternative only earns credit in that long-run area. A compact room
 * already well served by one low needs no additional point by this rule.
 */
function improve(first:Float64Array,single:Uint8Array,initial:Row[],pool:Row[],length:number) {
  const additions:{id:string; shortened:number; secondForLong:number; review:boolean}[]=[];
  const selected:Row[]=[];
  let eligible=pool.filter(r=>initial.every(p=>distance(p,r)>=separation));
  while(eligible.length){
    let best:Row|undefined,score=0,shortened=0,secondForLong=0;
    for(const r of eligible){
      let near=0,backup=0;
      for(const j of r.full){
        if(first[j]<=length/2 || first[j]>length)continue;
        if(r.costs[j]<=length/2)near++;
        if(single[j]===1)backup++;
      }
      // Each measured 1 ft² contributes 1 unit for a short run, 1/2 for
      // an alternative. Require 8x8 useful units, 50% more for review.
      const gain=(2*near+backup)*(flagged(r)?2:3);
      if(gain<6*separation**2)continue;
      if(!best || gain>score || (gain===score && (
        Number(flagged(r))<Number(flagged(best)) ||
        (flagged(best)===flagged(r) && (near>shortened || (near===shortened && order(r,best)<0)))))){
        best=r;score=gain;shortened=near;secondForLong=backup;
      }
    }
    if(!best)break;
    selected.push(best);
    if(selected.length>limit)throw Error("Subdivide the optional corridor comparison");
    additions.push({id:best.site.id,shortened,secondForLong,review:flagged(best)});
    for(const j of best.full){
      first[j]=Math.min(first[j],best.costs[j]);
      single[j]=Math.min(2,single[j]+1);
    }
    const chosen=best;
    eligible=eligible.filter(p=>distance(chosen,p)>=separation);
  }
  return {additions,selected};
}

export function corridorLayout(study:Study){
  const {sites,cordFt,allowReview,convenience}=study;
  if(!Number.isFinite(cordFt)||cordFt<=0||cordFt>150||sites.length>896||
    sites.filter(s=>s.use==="fixed").length>128 || new Set(sites.map(q=>q.id)).size!==sites.length)
    throw Error("Check length, site count and unique wall identities");
  const {nodes,links,launch,evaluate,touches}=corridorGrid(study.loops,study.offset);
  const samples=nodes.length;
  if(samples*sites.length>12_000_000)throw Error("Subdivide the walking study");
  const fixed:Row[]=[],pool:Row[]=[];
  const skipped:{id:string;why:string}[]=[];
  let work=1_200_000,withheld=0;
  for(const site of sites){
    if(site.use==="review" && !allowReview){withheld++;continue}
    const sources=launch(site);
    if(!sources?.length){
      skipped.push({id:site.id,why:sources?"no entry":"check face or side"});
      continue;
    }
    const costs=Float64Array.from(evaluate(sources,cordFt));
    const full:number[]=[];
    for(let i=0;i<samples;i++)if(costs[i]<=cordFt)full.push(i);
    if(!full.length){skipped.push({id:site.id,why:"lead exceeds length"});continue}
    if((work-=full.length)<0)throw Error("Subdivide overlapping circulation sites");
    (site.use==="fixed"?fixed:pool).push({site,costs,full});
  }
  const start=summary(fixed,samples,cordFt);
  // A known point with no verified path must not disappear and cause a
  // competing proposal. Reconcile held fixed points before adding anything.
  const unbound=skipped.filter(s=>sites.some(q=>q.id===s.id&&q.use==="fixed")).length;
  const primary=unbound ? [] : cover(samples,cordFt,fixed,pool);
  const initial=[...fixed,...primary];
  const base=summary(initial,samples,cordFt);
  const optional=convenience && !unbound ? improve(base.first.slice(),base.single.slice(),initial,pool,cordFt) : {additions:[],selected:[]};
  const newPoints=[...primary,...optional.selected];
  if(newPoints.length>limit)throw Error("Subdivide the corridor comparison");
  const result=summary([...initial,...optional.selected],samples,cordFt);
  const missing:[number,number][]=[];
  for(const [j,v] of result.first.entries()){
    if(v>cordFt && missing.length<8)missing.push([nodes[j].x,nodes[j].y]);
    if(v>cordFt && base.first[j]<=cordFt)throw Error("Nominal reach regression");
  }
  return {
    floor:study.floor,cordFt,sampleFt:1,links:links.length,touches,
    before:start.report,base:base.report,after:result.report,
    primary:primary.map(r=>r.site.id),optional:optional.additions,
    review:newPoints.filter(flagged).map(p=>p.site.id),
    heldFixed:unbound,withheld,skippedCount:skipped.length,skipped:skipped.slice(0,12),
    missingSamples:samples-result.report.nominal,missingExamples:missing
  };
}
