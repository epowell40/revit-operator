import {storageAllowance, type StorageExample, type StorageRequest, type StorageRun} from "./paired_storage.js";

type XY=readonly [number,number];
type Slot={run:number;index:number};
export type DensityStudy = "pooled"|"upper"|"larger";
const distance=(a:XY,b:XY)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
function upperQuartile(values:number[]){
  const xs=[...values].sort((a,b)=>a-b);
  const index=(xs.length-1)*.75,i=Math.floor(index);
  return xs[i]!+(xs[Math.ceil(index)]!-xs[i]!)*(index-i);
}
function measure(r:StorageRun){
  const a=r.stations;
  if(!a.length||!a.every(q=>Array.isArray(q)&&q.length===2&&q.every(Number.isFinite)))
    throw Error("Need supported stations");
  const offsets=a.map(q=>distance(a[0]!,q));
  const length=offsets.at(-1)!;
  for(let i=1;i<a.length;i++){
    const step=distance(a[i]!,a[i-1]!);
    if(step<.02||step>.500001||Math.abs(step-(offsets[i]!-offsets[i-1]!))>.000001)
      throw Error("Split runs at openings, bends and reversals");
  }
  // Only the interval between measured stations is known to be clear.
  return {offsets,length};
}

/** A geometry comparison for dedicated, currently empty equipment storage.
 * Use actual, continuously supported samples common to both heights.
 * Every proposed station is a pair. Empty spaces count towards all rates.
 * No inferred branch mix or electrical connection comes from this calculation.
 */
export function storageFrontage(
  target:StorageRequest, examples:readonly StorageExample[], runs:readonly StorageRun[], mode:DensityStudy="larger"
){
  if(!["pooled","upper","larger"].includes(mode))throw Error("Unknown density study");
  if(examples.length>250||runs.length>120||runs.reduce((n,r)=>n+r.stations.length,0)>5000)
    throw Error("Subdivide the storage comparison");
  const budget=storageAllowance(target,examples);
  if(!budget)return null;
  if(examples.some(s=>s.key.trim().toUpperCase()===target.key.trim().toUpperCase()||
      s.level.trim().toUpperCase()===target.level.trim().toUpperCase())||
      examples.length!==budget.evidence.rooms||new Set(examples.map(s=>s.key.trim().toUpperCase())).size!==examples.length)
    throw Error("Supply distinct, eligible examples on other physical floors");
  const areaQ3=upperQuartile(examples.map(p=>p.area));
  const rateQ3=upperQuartile(examples.map(p=>p.marks.length/p.area));
  const expanded=mode==="upper"||mode==="larger"&&target.area>areaQ3;
  const ceiling=Math.floor((budget.evidence.largest-target.entry.length)/2);
  const pairs=expanded?Math.max(budget.pairs,Math.min(ceiling,budget.pairs+2,
    Math.ceil((target.area*rateQ3-target.entry.length)/2))):budget.pairs;
  const pitch=budget.pitch, measured=runs.map(measure);
  const xy=(p:Slot)=>runs[p.run]!.stations[p.index]!;
  const counts=measured.map(()=>0);
  let stations:Slot[]=[];
  const bank=(run:number,n:number,kept:Slot[])=>{
    const {length,offsets}=measured[run]!;
    if(length<2||length<(pitch-.15)*(n-1)+.2)return;
    const step=Math.min(length/n,pitch*1.5,n===1?length:(length-.2)/(n-1));
    const used=target.entry.concat(kept.map(xy)), result:Slot[]=[];
    for(let i=0;i<n;i++){
      const goal=length/2+step*(i-(n-1)/2);
      const index=offsets.reduce((best,v,j)=>Math.abs(v-goal)<Math.abs(offsets[best]!-goal)-1e-7?j:best,0);
      const mark=xy({run,index});
      if(used.some(x=>distance(x,mark)<pitch-.4))return;
      result.push({run,index});used.push(mark);
    }
    return result;
  };
  // Apportion by usable wall length (Sainte-Laguë), adjusting the whole
  // bank on that segment each time. Never shift an existing reservation.
  for(let i=0;i<pairs;i++){
    const rank=measured.map(({length},run)=>({run,score:length/(2*counts[run]!+1)}))
      .sort((a,b)=>b.score-a.score||a.run-b.run);
    const before=stations.length;
    for(const {run} of rank){
      const kept=stations.filter(s=>s.run!==run);
      const row=bank(run,counts[run]!+1,kept);
      if(!row)continue;
      counts[run]!++;
      stations=[...kept,...row];
      break;
    }
    if(stations.length===before)break;
  }
  return {budget,mode,areaQ3,rateQ3,pairs,stations,unplaced:pairs-stations.length,
    review:"Check available cart frontage, charging loads, pairing, wall details and source."};
}
