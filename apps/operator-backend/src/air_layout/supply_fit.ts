import { ductRuns } from "./rectangular_runs.js";
import { rigidSectionRaw, roundSize } from "./runout.js";
import type { SupplySketch } from "./supply_group.js";

export type BranchSizing = {
  totalCfm: number;
  profilesIn: ([number] | [number, number])[];
  outletIn?: [number,number];
  necks?: [string,number][];
  tapProjectionIn?: number;
};
const key = (p: readonly number[]) => p.join(",");
const round = (n:number) => Math.round(n*1e5)/1e5;

// Plan-only low pressure screen. Shared runs use rectangular sections,
// individual runouts use round sections. Keep the declared duty independent.
export function fitSupplyBranch(runs: SupplySketch["runs"], spec: BranchSizing) {
  const delta = spec.totalCfm - runs[0]!.cfm;
  if (Math.abs(delta)>1e-6) return {state:"reconcile_demand" as const, unallocatedCfm:round(delta)};
  const parent = new Map(runs.map((e,i)=>[key(e.to),i+1]));
  const edges = runs.map((e,i)=>({id:i+1,parent:parent.get(key(e.from))??0,a:e.from,b:e.to,
    size:[] as number[],cfm:e.cfm,pickup:false,fpm:0,rate:0}));
  const children = new Map<number,typeof edges>();
  for (const e of edges) {
    const kids = children.get(e.parent)??[];
    kids.push(e);
    children.set(e.parent,kids);
  }
  const sizes = spec.profilesIn.map(size=>{
    const [w,h] = size;
    return {size,area:h===undefined?Math.PI*w*w/4:w*h,d:h===undefined?w:2*w*h/(w+h)};
  }).sort((a,b)=>a.area-b.area);
  const areas = new Map<number,number>();
  const leaves = new Map<number,number>();
  const tapHeight=new Map<number,number>();
  for (const e of [...edges].reverse()) {
    const kids = children.get(e.id)??[];
    const count = kids.reduce((n,x)=>n+leaves.get(x.id)!,0)||1;
    leaves.set(e.id,count);
    e.pickup = !kids.length;
    const floor = Math.max(0,...kids.map(x=>areas.get(x.id)!));
    // Side openings need one inch of material above and below. Propagate
    // this through the straight header, never down the through outlet.
    const required=kids.length<2?0:Math.max(...kids.map(c=>{
      const forward=(e.b[0]-e.a[0])*(c.b[0]-c.a[0])+(e.b[1]-e.a[1])*(c.b[1]-c.a[1])>0;
      return forward ? tapHeight.get(c.id)??0 : (c.size[1]??c.size[0])+2;
    }));
    tapHeight.set(e.id,required);
    const minDiameter = count===1 ? roundSize(e.cfm) : undefined;
    for (const p of sizes) {
      if(required && (p.size[1]??0)<required)continue;
      if(p.size.length!==(count===1?1:2) || p.area+1e-6<floor || p.size[0]<(minDiameter??0)) continue;
      const fpm = 144*e.cfm/p.area;
      const rate = rigidSectionRaw(fpm,p.d).frictionInWgPer100Ft;
      if(rate===null || rate>0.10 || fpm>12000) continue;
      e.size=p.size; e.fpm=round(fpm); e.rate=round(rate); areas.set(e.id,p.area);
      break;
    }
    if(!e.size.length) return {state:"check_profiles" as const,section:e.id,cfm:e.cfm,minHeaderHeightIn:required};
  }
  // Carry an available box profile along its straight rectangular header
  // when it meets the same friction screen. Never rotate a measured outlet.
  const outlet=spec.outletIn;
  const header=outlet && sizes.find(p=>p.size[0]===outlet[0] && p.size[1]===outlet[1]);
  for (const e of edges) {
    if (e.size.length!==2) continue;
    const prev=edges[e.parent-1];
    const sameLine=prev && (prev.b[0]-prev.a[0])*(e.b[0]-e.a[0])+
      (prev.b[1]-prev.a[1])*(e.b[1]-e.a[1])>0;
    const preferred=prev ? (sameLine ? sizes.find(p=>p.size===prev.size) : undefined) : header;
    if(!preferred || (preferred.size[1]??0)<tapHeight.get(e.id)! || preferred.area<areas.get(e.id)!) continue;
    const fpm=144*e.cfm/preferred.area;
    const rate=rigidSectionRaw(fpm,preferred.d).frictionInWgPer100Ft;
    if(rate===null || rate>0.10 || fpm>12000)continue;
    e.size=preferred.size;e.fpm=round(fpm);e.rate=round(rate);
  }
  const outletTransition=outlet?String(outlet)!==String(edges[0]!.size):null;
  const {fabrication:f,rectangular} = ductRuns(edges,{endDrops:true,tapProjectionIn:spec.tapProjectionIn});
  const junctions = edges.filter(e=>(children.get(e.id)?.length??0)>1).map(e=>{
    const kids=children.get(e.id)!;
    const through=kids.find(c=>(c.b[0]-c.a[0])*(e.b[0]-e.a[0])+(c.b[1]-c.a[1])*(e.b[1]-e.a[1])>0);
    return {at:e.id,minHeightIn:tapHeight.get(e.id),through:through?.id??null,branches:kids.filter(c=>c!==through).map(c=>c.id)};
  });
  const transitions=edges.filter(e=>e.parent && String(edges[e.parent-1]!.size)!==String(e.size)
    && !junctions.some(j=>j.branches.includes(e.id))).map(e=>e.id);
  const overlap=f.tight.filter(t=>t[2]<0).length;
  const shortRect=rectangular?.short??[];
  return {state:"screened" as const,outletTransition,sections:edges.map(e=>[e.size,e.fpm,e.rate]),junctions,transitions,
    elbows:f.elbows,tight:f.tight,review:f.review,shortRect,overlap,
    penalty:Number(outletTransition)*4+overlap*25+f.tight.length*10+shortRect.length*4+f.review.length*10+transitions.length*3+
      junctions.filter(j=>j.through===null).length*8,
    key:"Sections in run order [inside inches, fpm, friction per 100 ft]. Junction through null needs a split fitting. Transitions list downstream IDs. Tight [first,last,remaining ft] includes nominal elbow and terminal drop space. Negative means overlap. Check actual tap projection, transitions, necks, clearances and elevations before drafting."};
}
