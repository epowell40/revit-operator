import {z} from "zod";
import {airDistance, type Box} from "./office.js";

// Rectangular grid fields only. A reservation is the complete patch of ceiling
// kept for a device, not necessarily the catalogue face or the size of a symbol.
const inch=z.number().min(-20000).max(20000);
const period=z.number().min(1).max(480);
const point=z.tuple([inch,inch]);
const box=z.tuple([inch,inch,inch,inch]).refine(([l,b,r,t])=>r>l&&t>b,"Positive rectangle required");
const tag=z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$/);
const row=z.tuple([tag,inch,inch,inch,inch]);
const input=z.strictObject({
  units:z.literal("in"),room:box,gridOrigin:point,module:z.tuple([period,period]),
  reservations:z.array(row).min(1).max(60),
  excluded:z.array(box).max(96).optional(),
  projections:z.array(row).max(48).optional(),
  airGap:z.strictObject({inches:z.number().positive().max(480),measure:z.enum(["edges","centers"])}).optional(),
  movable:z.array(z.number().int().nonnegative().max(59)).max(8).optional()
}).refine(q=>q.projections?.every(([,l,b,r,t])=>r>l&&t>b)??true,"Positive projection rectangles required")
  .refine(q=>!q.movable||q.movable.every(i=>i<q.reservations.length)&&new Set(q.movable).size===q.movable.length,
    "Movable entries must be unique zero-based reservation indices")
  .refine(q=>!q.airGap||["supply","return"].every(role=>q.reservations.some(r=>r[0].toLowerCase()===role)),
    "For airGap label both supply and return using those words regardless of case");
type Q=z.infer<typeof input>;
type Entry=z.infer<typeof row>;
const bounds=([,l,b,r,t]:Entry):Box=>[l,b,r,t];
const eps=1e-7;
const inRoom=(a:Box,r:Box)=>a[0]>=r[0]-eps&&a[1]>=r[1]-eps&&a[2]<=r[2]+eps&&a[3]<=r[3]+eps;
const span=(a:Box,b:Box,k:number)=>Math.min(a[k+2],b[k+2])-Math.max(a[k],b[k]);
const overlap=(a:Box,b:Box)=>span(a,b,0)>eps&&span(a,b,1)>eps;
const clean=(x:number)=>Math.round(x*1e8)/1e8;
const snap=(x:number,origin:number,module:number)=>origin+Math.round((x-origin)/module)*module;
const valid=(b:Box)=>b[2]>b[0]&&b[3]>b[1];
const onGrid=(b:Box,q:Q)=>[0,1].every(i=>b[i+2]-b[i]>=q.module[i]-eps)&&
  b.every((x,i)=>Math.abs(x-snap(x,q.gridOrigin[i%2],q.module[i%2]))<=eps);
function gap(q:Q,i:number,b:Box,j:number,c:Box){
  const a=q.reservations[i][0].toLowerCase(),z=q.reservations[j][0].toLowerCase();
  if(!q.airGap||!((a==="supply"&&z==="return")||(z==="supply"&&a==="return")))return;
  return airDistance(b,c,q.airGap);
}
function findings(q:Q,boxes:Box[]){
  const issues=new Map<string,Set<number>>();
  function mark(code:string,...rows:number[]){
    if(!issues.has(code))issues.set(code,new Set());
    for(const i of rows)issues.get(code)!.add(i);
  }
  let closest:number|undefined,limitingPair:number[]|undefined;
  const supplyRows:number[]=[],returnRows:number[]=[];
  const gridErrors:{row:number;maxOffsetIn:number}[]=[];
  let badAir=false;
  for(const [i,b] of boxes.entries()){
    const role=q.reservations[i][0].toLowerCase();
    if(role==="supply")supplyRows.push(i);
    if(role==="return")returnRows.push(i);
    if(!valid(b)){
      mark("invalid_extent",i);
      if(role==="supply"||role==="return")badAir=true;
      continue;
    }
    if(!inRoom(b,q.room))mark("outside_field",i);
    if(!onGrid(b,q)){
      mark("off_grid",i);
      if(gridErrors.length<8)gridErrors.push({row:i,maxOffsetIn:clean(Math.max(...b.map((x,k)=>
        Math.abs(x-snap(x,q.gridOrigin[k%2],q.module[k%2])))))});
    }
    if(q.excluded?.some(c=>overlap(c,b)))mark("excluded_area",i);
    for(let j=0;j<i;j++){
      if(!valid(boxes[j]))continue;
      if(overlap(boxes[j],b))mark("overlap",j,i);
      const distance=gap(q,i,b,j,boxes[j]);
      if(distance!==undefined){
        if(closest===undefined||distance<closest){
          closest=distance;
          limitingPair=role==="supply"?[i,j]:[j,i];
        }
        if(distance<q.airGap!.inches-eps)mark("air_spacing",j,i);
      }
    }
  }
  const problems=Array.from(issues,([code,rows])=>({code,rows:[...rows].sort((a,b)=>a-b)}));
  return {problems,...(gridErrors.length?{gridErrors}:{}),...(q.airGap?{air:{...q.airGap,supplyRows,returnRows,
    minimumIn:badAir||closest===undefined?null:clean(closest),limitingPair:badAir?null:limitingPair}}:{})};
}
function projections(q:Q,boxes:Box[]){
  let count=0;
  const examples:{row:number;projection:number;spanIn:number[]}[]=[];
  for(const [i,b] of boxes.entries()){
    if(!valid(b))continue;
    for(const [j,item] of (q.projections??[]).entries()){
      const c=bounds(item);
      if(!overlap(b,c))continue;
      count++;
      if(examples.length<24)examples.push({row:i,projection:j,spanIn:[clean(span(b,c,0)),clean(span(b,c,1))]});
    }
  }
  return {count,examples,omitted:count-examples.length};
}

// Small local suggestions only. Keep orientation, span and every other row.
// A bounded miss does not disprove feasibility. Never present a partial repair
// as the new input or move a fixed reservation to make the trial work.
function corrections(q:Q,boxes:Box[],before:ReturnType<typeof findings>){
  const moving=q.movable;
  if(!moving?.length||!before.problems.length)return;
  const changed: {row:number;reservation:Entry}[]=[];
  const trial=boxes.slice();
  const [dx,dy]=q.module,[ox,oy]=q.gridOrigin;
  for(const i of moving){
    if(!findings(q,trial).problems.some(f=>f.rows.includes(i)))continue;
    const b=boxes[i],width=b[2]-b[0],height=b[3]-b[1];
    if(!valid(b)||Math.abs(width-snap(width,0,dx))>eps||Math.abs(height-snap(height,0,dy))>eps)continue;
    const l=snap(b[0],ox,dx),bottom=snap(b[1],oy,dy);
    let best:Box|undefined,min=Infinity;
    for(let u=-2;u<=2;u++)for(let v=-2;v<=2;v++){
      const x=l+u*dx,y=bottom+v*dy;
      const at:Box=[clean(x),clean(y),clean(x+width),clean(y+height)];
      const d=Math.hypot(x-b[0],y-b[1]);
      if(d>=min||d<=eps||!inRoom(at,q.room)||!onGrid(at,q))continue;
      if(q.excluded?.some(c=>overlap(at,c)))continue;
      if(q.projections?.some(p=>overlap(at,bounds(p))&&!overlap(b,bounds(p))))continue;
      if(trial.some((c,j)=>{
        if(i===j||!valid(c))return false;
        const dist=gap(q,i,at,j,c);
        return overlap(at,c)||(dist!==undefined&&dist<q.airGap!.inches-eps);
      }))continue;
      min=d;best=at;
    }
    if(best){trial[i]=best;changed.push({row:i,reservation:[q.reservations[i][0],...best]});}
  }
  return {changed,...findings(q,trial),projected:projections(q,trial),
    limits:"Local trial in requested order, up to two modules from the nearest grid corner per axis, avoiding new projection overlaps. A missed move does not rule out alternatives. Review design intent and access. Recheck the entire final array."};
}

export const ceilingGridStudy={
  input,maxBatch:2,
  note:"Check the exact final whole-tile reservations in one rectangular field per item. Use local grid axes in inches and any measured crossing as gridOrigin. All rectangles are [left,bottom,right,top]. reservations and optional projections use [role,left,bottom,right,top]. Repeated roles are allowed. excluded contains hard keep-outs. projections are context only, such as furniture or a door sweep envelope. For airGap use roles supply and return (case-insensitive). Check the listed rows. Other names are excluded from spacing. The limiting pair lists supply first. Preserve precision in conversions. Optional movable lists zero-based rows eligible for local suggestions. Include fixed devices too. Check required counts and actual fixture dimensions separately.",
  calculate(q:Q){
    const boxes=q.reservations.map(bounds),before=findings(q,boxes);
    const trial=corrections(q,boxes,before);
    return {state:before.problems.length?"HOLD":"REVIEW",reservations:boxes.length,
      ...before,projected:projections(q,boxes),...(trial?{trial}:{}),
      basis:"Zero-based rows. First eight grid offsets where applicable, measured from reservation edges to nearest grid lines. Area overlap in plan only. Touching edges are allowed. Review missing scope, actual grid, heights, coverage, service and support independently. No placement or clearance verified."};
  }
};
