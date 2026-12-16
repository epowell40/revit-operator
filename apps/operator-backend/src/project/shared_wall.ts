import { z } from "zod";

// One straight partition in inches. Linear coordinates share a wall axis, elevations
// share a datum. The supplied boxes are rectangular, centered on the devices and
// extend inward from their respective faces. A plan symbol is not a box.
const coordinate = z.number().min(-1e6).max(1e6);
const size = z.number().positive().max(1e4);
const measured = size.nullish();
const box = z.strictObject({widthIn:measured, heightIn:measured, depthIn:measured});
const face = z.strictObject({
  originIn:coordinate, sign:z.union([z.literal(1),z.literal(-1)]),
  devices:z.array(z.strictObject({
    id:z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,31}$/),
    label:z.string().trim().min(1).max(32).regex(/^[^\u0000-\u001f\u007f]+$/),
    alongIn:coordinate, zIn:coordinate.nullable(),
    box:box.nullish(),
    projection:z.strictObject({widthIn:size,heightIn:size}).nullish()
  })).min(1).max(12)
});
const input = z.strictObject({lengthIn:z.number().positive().max(1e6), thicknessIn:size.nullable(), a:face, b:face});
type Partition = z.infer<typeof input>;
type Device = Partition["a"]["devices"][number];
type Ready = Device & {x:number};
type Interval = [number,number];
const eps = 1e-7; // Numerical tolerance in inches. No trade clearance assigned.
const clean = (v:number) => Math.abs(v)<=eps ? 0 : Number(v.toFixed(8));
const at = (center:number|null, size?:number|null):Interval|null =>
  center==null||size==null ? null : [center-size/2,center+size/2];
function span(a:Interval|null,b:Interval|null,limit=Infinity) {
  if(!a||!b)return null;
  return clean(Math.min(a[1],b[1],limit)-Math.max(a[0],b[0],Number.isFinite(limit)?0:-Infinity));
}
// If one span is missing, a known center inside the opposite span can still
// indicate a possible coincidence. Points alone never establish a physical hit.
function potential(value:number|null,delta:number,first?:number|null,second?:number|null){
  return value==null ? Math.abs(delta)<=Math.max(first??0,second??0)/2+eps : value>=0;
}
function orient(side:Partition["a"],length:number){
  const seen=new Set<string>();
  return side.devices.map(d=>{
    const x=side.originIn+side.sign*d.alongIn;
    if(seen.has(d.id))throw Error("Use a unique device ID on each face");
    seen.add(d.id);
    if(x < -eps || x > length+eps)throw Error("Device center outside the shared wall. Verify origins and signs.");
    return {...d,x};
  });
}
function profile(d:Ready,p:Partition){
  const missing:string[]=[],zones:string[]=[];
  const {widthIn:w,heightIn:h,depthIn:t}=d.box??{};
  if(d.zIn==null)missing.push("elevation");
  if(w==null)missing.push("width");
  if(h==null)missing.push("height");
  if(t==null)missing.push("depth");
  function edge(gap:number,side:string){
    if(gap < -eps)zones.push("beyond_"+side);
    else if(gap<=eps)zones.push("touch_"+side);
  }
  if(w!=null){
    edge(d.x-w/2,"start");
    edge(p.lengthIn-d.x-w/2,"end");
  }
  if(t!=null && p.thicknessIn!=null)edge(p.thicknessIn-t,"opposite_face");
  return {id:d.id,label:d.label,xIn:clean(d.x),zIn:d.zIn,missing,zones};
}
function compare(a:Ready,b:Ready,p:Partition){
  const t=p.thicknessIn;
  const x=span(at(a.x,a.box?.widthIn),at(b.x,b.box?.widthIn),p.lengthIn);
  const z=span(at(a.zIn,a.box?.heightIn),at(b.zIn,b.box?.heightIn));
  const depth=t==null||a.box?.depthIn==null||b.box?.depthIn==null ? null :
    span([0,a.box.depthIn],[t-b.box.depthIn,t],t);
  const spans=[x,z,depth];
  if(spans.some(v=>v!=null&&v<0))return null; // A measured gap on one axis rules out box overlap.
  const pair={a:a.id,b:b.id,boxSpanIn:spans};
  if(x!=null&&z!=null&&depth!=null)return {...pair,kind:spans.includes(0)?"contact":"overlap"} as const;
  // Only replace missing dimensions for a planning comparison. An aligned center
  // can identify a potential coincidence, but supplies no width, height or depth.
  const aw=a.box?.widthIn??a.projection?.widthIn,bw=b.box?.widthIn??b.projection?.widthIn;
  const ah=a.box?.heightIn??a.projection?.heightIn,bh=b.box?.heightIn??b.projection?.heightIn;
  const px=x??span(at(a.x,aw),at(b.x,bw),p.lengthIn);
  const pz=z??span(at(a.zIn,ah),at(b.zIn,bh));
  const matchX=potential(px,a.x-b.x,aw,bw);
  const matchZ=a.zIn!=null&&b.zIn!=null&&potential(pz,a.zIn-b.zIn,ah,bh);
  return {...pair,kind:matchX&&matchZ?"projected":"unresolved",planSpanIn:[px,pz]} as const;
}

function calculate(p:Partition){
  const a=orient(p.a,p.lengthIn),b=orient(p.b,p.lengthIn);
  const counts={overlap:0,contact:0,projected:0,unresolved:0,separated:0};
  let unresolvedWithPlanGap=0;
  const exceptions:NonNullable<ReturnType<typeof compare>>[]=[];
  for(const first of a)for(const second of b){
    const pair=compare(first,second,p);
    if(!pair){counts.separated++;continue;}
    counts[pair.kind]++;
    if(pair.kind==="unresolved" && pair.planSpanIn.some(v=>v!=null&&v<0)){
      // A gap drawn between two symbols is useful for triage, never proof of clearance.
      unresolvedWithPlanGap++;
      continue;
    }
    exceptions.push(pair);
  }
  const rank={overlap:0,contact:1,projected:2,unresolved:3};
  exceptions.sort((l,r)=>rank[l.kind]-rank[r.kind]);
  const shown=exceptions.slice(0,20);
  return {
    a:a.map(x=>profile(x,p)),b:b.map(x=>profile(x,p)),thicknessIn:p.thicknessIn,
    compared:a.length*b.length,counts,unresolvedWithPlanGap,exceptions:shown,
    omittedExceptions:exceptions.length-shown.length,
    limits:"Conditional geometry only. Box spans are common lengths along, vertical, inward. Zero means contact. Projected means possible face coincidence only. Plan gaps without measured separation count as unresolved and are excluded from the list. Separated means at least one measured gap. Check missing dimensions, wall build-up, support and project constraints. No offsets, fit, compliance or edit authority."
  };
}

export const wallPairStudy={
  input,calculate,single:true,
  note:"One straight shared wall in inches. Enter opposite faces a and b. Each center x = originIn + sign × alongIn from the shared start. Use one z datum or null. Box dimensions must be actual centered backing boxes with depth measured inward from the face. Use projection only for planning rectangles. Use null for unknown wall thickness. Supply stable IDs per face. All cross-face pairs are compared. Up to 20 exceptions shown, overlaps first."
};
