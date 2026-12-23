import { z } from "zod";
import { supplyTargetCfm } from "../design/air_preferences.js";
import { roundSize } from "./runout.js";

const id=z.string().trim().min(1).max(36);
const ref=z.string().trim().min(1).max(160);
const feet=z.number().min(-1e6).max(1e6);
const xy=z.tuple([feet,feet]);
const positive=z.number().positive().max(1e6).multipleOf(.01);
const unit=z.strictObject({
  id,xy:xy.describe("Discharge point in plan feet."),out:xy.describe("Axis-aligned outward vector."),
  designCfm:positive.describe("Independent whole-box design duty for this mode, including other pickups."),
  maxCfm:positive.nullable().describe("Confirmed upper limit for this box. Use null if unknown, never copy the duty into a blank schedule field."),
  otherCfm:z.number().min(0).max(1e6).multipleOf(.01)
    .describe("All fixed demand OUTSIDE this area's outlet list, counted once. Use a known zero.")
});

const assignment=z.strictObject({id,box:id});
export const supplySplit=z.strictObject({
  ref:ref.describe("Confirmed single service area, simultaneous mode, revision and complete load sources."),
  areaCfm:positive.describe("Independent design CFM for all listed outlets including fixed ones."),
  boxes:z.array(unit).min(2).max(8),
  fixed:z.array(assignment).max(24)
    .describe("Already assigned outlets in this area. Keep both owner and CFM. List every one in terminals too."),
  keepOwner:z.array(assignment).max(24).optional()
    .describe("Additional outlets tied to a branch. Retain the box in every option, but allow a flow comparison when review is supplied."),
  limitCfm:positive.max(600).optional().describe("Hard per-outlet ceiling. Applies to every comparison."),
  review:z.strictObject({limitCfm:positive.max(450),stepCfm:z.int().min(1).max(100),ref})
    .optional().describe("Optional sourced alternative supply ceiling and increment. Comparison only.")
});

type Split=z.output<typeof supplySplit>;
type Box=Split["boxes"][number];
type Outlet={id:string,cfm:number,xy:readonly [number,number]};
type Part={box:string,terminals:(Outlet&{trialCfm?:number,officeBeforeIn?:number,officeTrialIn?:number})[]};
type Plan={changes:number,delta:number,cost:number,groups:Part[]};
const cents=(n:number)=>Math.round(n*100);
const sum=(a:readonly Outlet[])=>a.reduce((n,t)=>n+cents(t.cfm),0);
const residual=(b:Box)=>cents(b.designCfm)-cents(b.otherCfm);
const better=(a:Plan,b:Plan)=>a.changes!==b.changes?a.changes<b.changes:a.delta!==b.delta?a.delta<b.delta:a.cost<b.cost;
const scope="Advisory only. Groups cover the listed area. Include other pickups before sketching or sizing the full discharge. No changes or connection proof. Confirm ownership, routes, actual necks and runouts, throw, noise, pressure and controls. Continue unaffected groups.";

// Called after supply_sketch validates its original terminal list. Use integral
// hundredths throughout. Never infer a design share from a controller maximum.
export function splitSupply(q:Split,terminals:readonly Outlet[]){
  const {boxes,fixed,review}=q;
  const base=Math.min(supplyTargetCfm,q.limitCfm??supplyTargetCfm);
  const ids=new Set([...boxes,...terminals].map(x=>x.id));
  const retained=[...fixed,...(q.keepOwner??[])];
  const owners=new Map(retained.map(f=>[f.id,f.box]));
  const immutable=new Set(fixed.map(f=>f.id));
  if(ids.size!==boxes.length+terminals.length||owners.size!==retained.length||
      retained.some(f=>!boxes.some(b=>b.id===f.box)||!terminals.some(t=>t.id===f.id)))
    throw Error("Use distinct box and outlet IDs and assign each retained outlet to a listed box once.");
  if(boxes.some(b=>(b.out[0]===0)===(b.out[1]===0))||
      new Set([...boxes,...terminals].map(p=>p.xy.join(","))).size!==ids.size)
    throw Error("Use separate plan points and nonzero, axis-aligned discharge directions.");
  if(terminals.some(t=>Math.abs(cents(t.cfm)/100-t.cfm)>1e-9||cents(t.cfm)<=0))
    throw Error("Use positive outlet CFM to at most two decimal places.");
  if(review&&q.limitCfm!==undefined&&review.limitCfm>q.limitCfm)
    throw Error("The alternative cannot exceed the explicit outlet limit.");

  const rows=boxes.map(b=>{
    const kept=terminals.filter(t=>immutable.has(t.id)&&owners.get(t.id)===b.id);
    const tied=retained.filter(f=>f.box===b.id).length;
    const available=residual(b)-sum(kept);
    const minimum=(limit:number)=>Math.max(tied,kept.length+Math.ceil(Math.max(0,available)/cents(limit)));
    return {box:b.id,designCfm:b.designCfm,maxCfm:b.maxCfm,otherCfm:b.otherCfm,
      areaCfm:residual(b)/100,unfixedCfm:available/100,headroomCfm:b.maxCfm===null?null:(cents(b.maxCfm)-cents(b.designCfm))/100,
      fixedCount:kept.length,retainedCount:tied,minCount:minimum(base),...(review?{trialMinCount:minimum(review.limitCfm)}:{})};
  });
  const baselineMinimum=rows.reduce((n,r)=>n+r.minCount,0);
  const unverifiedMax=rows.filter(r=>r.maxCfm===null).map(r=>r.box);
  const data={ref:q.ref,unverifiedMax,baselineMinimum,areaCfm:q.areaCfm,listedCfm:sum(terminals)/100,
    allocatedCfm:boxes.reduce((s,b)=>s+residual(b),0)/100,limitCfm:base,rows,
    scope:unverifiedMax.length?scope+" Unknown box maximums remain unverified. These are duty comparisons only.":scope};
  const hold=(reason:string)=>({...data,status:"hold" as const,reason});
  if(rows.some(r=>r.headroomCfm!==null&&r.headroomCfm<0))return hold("box_over_schedule");
  if(rows.some(r=>r.unfixedCfm<0))return hold("fixed_load_exceeds_design");
  if(data.allocatedCfm!==q.areaCfm||data.listedCfm!==q.areaCfm)return hold("reconcile_area_demand");
  const highest=Math.max(base,review?.limitCfm??base);
  if(terminals.some(t=>immutable.has(t.id)&&t.cfm>highest))return hold("fixed_outlet_over_limit");

  function block(b:Box,a:Outlet[],cap:number,step?:number):Plan|undefined{
    if(a.some(t=>owners.has(t.id)&&owners.get(t.id)!==b.id))return;
    const values=new Map<string,number>();
    if(sum(a)!==residual(b)||a.some(t=>cents(t.cfm)>cap)){
      if(!step)return;
      const open=a.filter(t=>!immutable.has(t.id)).sort((x,y)=>y.cfm-x.cfm||x.id.localeCompare(y.id));
      const free=residual(b)-sum(a)+sum(open);
      if(!open.length||free%step||free<open.length*step)return;
      const ticks=free/step;
      // Remainder goes to the highest existing settings first.
      open.forEach((t,i)=>values.set(t.id,step*(Math.floor(ticks/open.length)+Number(i<ticks%open.length))));
    }
    let cost=0,changes=0,delta=0,total=0;
    const points:Part["terminals"]=[];
    for(const t of a){
      const x=t.xy[0]-b.xy[0],y=t.xy[1]-b.xy[1];
      cost+=Math.abs(x)+Math.abs(y)+3*Math.max(0,-x*Math.sign(b.out[0])-y*Math.sign(b.out[1]));
      const value=values.get(t.id)??cents(t.cfm);
      if(value<=0||value>cap)return;
      total+=value;
      const difference=Math.abs(value-cents(t.cfm));
      if(difference){changes++;delta+=difference;}
      points.push({id:t.id,xy:t.xy,cfm:t.cfm,...(difference?{trialCfm:value/100,officeBeforeIn:roundSize(t.cfm),officeTrialIn:roundSize(value/100)}:{})});
    }
    if(total!==residual(b))return;
    return {cost,changes,delta,groups:[{box:b.id,terminals:points}]};
  }

  // Each axis gives a stable sequence of service strips. The best prefix
  // cannot decrease the options for the suffix. A miss is not infeasibility.
  function solve(cap:number,step?:number){
    let best:Plan|undefined;
    for(const axis of [0,1]){
      const order=(a:Pick<Outlet,"id"|"xy">,b:Pick<Outlet,"id"|"xy">)=>
        a.xy[axis]-b.xy[axis]||a.xy[1-axis]-b.xy[1-axis]||a.id.localeCompare(b.id);
      const list=[...terminals].sort(order);
      let prefix=new Map<number,Plan>([[0,{cost:0,changes:0,delta:0,groups:[]}]]);
      for(const b of [...boxes].sort(order)){
        const next=new Map<number,Plan>();
        for(const [start,p] of prefix)for(let end=start;end<=list.length;end++){
          const piece=block(b,list.slice(start,end),cents(cap),step);
          if(!piece)continue;
          const plan={cost:p.cost+piece.cost,changes:p.changes+piece.changes,
            delta:p.delta+piece.delta,groups:p.groups.concat(piece.groups)};
          const old=next.get(end);
          if(!old||better(plan,old))next.set(end,plan);
        }
        prefix=next;
      }
      const all=prefix.get(list.length);
      if(all&&(!best||better(all,best)))best=all;
    }
    return best;
  }

  const same=solve(base);
  if(same)return {...data,status:"comparison" as const,groups:same.groups};
  if(review){
    const step=cents(review.stepCfm);
    const trial=(review.limitCfm>base?solve(review.limitCfm):undefined)??
      solve(Math.min(base,review.limitCfm),step)??(review.limitCfm>base?solve(review.limitCfm,step):undefined);
    if(trial)return {...data,status:"review" as const,review,changedOutlets:trial.changes,groups:trial.groups,
      warning:"Comparison only. Verify actual families and runout sizes before changing settings, and stay within the requested scope. Trial diameters use the office convention. Retain all fixed settings, assignments and box duties."};
  }
  const min=rows.reduce((n,r)=>n+Math.min(r.minCount,r.trialMinCount??r.minCount),0);
  return hold(min>terminals.length?"insufficient_count_at_limits":"no_contiguous_candidate_in_two_sweeps");
}
