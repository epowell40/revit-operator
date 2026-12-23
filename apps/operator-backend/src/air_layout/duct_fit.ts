import {tipShapes,reviewTips} from "./duct_outlets.js";
import {measureService,serviceShapes} from "./duct_service.js";
import {z} from "zod";
import {coversRoute,wallCheck,wallWindow} from "./wall_pass.js";
import {minFeet,rectFeet} from "./rectangular_runs.js";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const zeroId=z.union([id,z.literal(0)]);
const ft=z.number().min(-1e7).max(1e7);
const size=z.number().positive().max(240);
const inch=z.number().positive().max(1e7);
const cut=z.tuple([id,ft,ft,ft,ft,ft,ft,size,z.union([size,z.literal(0)]),inch,z.int().min(0).max(2)]);
const bend=z.tuple([id,id,z.number().positive().lt(180),size,inch,inch,zeroId,zeroId]);
const input=z.strictObject({
  source:z.literal("duct_ends"),levelId:id,phaseId:id,
  cuts:z.array(cut).max(64),held:z.array(id).max(64),
  turns:z.array(bend).max(128),uncertain:z.array(id).max(128),other:z.int().nonnegative().max(128),
  ...wallWindow,...serviceShapes,...tipShapes
});
type Q=z.infer<typeof input>;
const round=(n:number)=>Math.round(n*1e4)/1e4;
const eps=1e-5;

function report(q:Q){
  const ids=[q.levelId,q.phaseId,...q.held,...q.cuts.map(v=>v[0]),...q.turns.map(v=>v[0]),...q.uncertain,...q.units.map(v=>v[0]),...q.flex.map(v=>v[0]),...q.devices.map(v=>v[0])];
  const count=q.cuts.length+q.held.length+q.units.length+q.flex.length+q.devices.length;
  if(!count||count>64||new Set(ids).size!==ids.length||
     q.turns.length+q.uncertain.length+q.other>2*q.cuts.length)
    throw Error("Use 1–64 distinct host pieces, their end fittings, phase and level from one duct_fit read.");
  const tight:[number,number][]=[],short:[number,number][]=[],open:[number,number][]=[];
  const lengths=new Map<number,number>();
  const outside:number[]=[];
  let rect=0,ft=0;
  if(!q.wallsFt&&(q.wallHeld!==undefined||q.wallAreaFt||q.wallBandFt)||
     q.wallAreaFt&&!(q.wallAreaFt[0]<q.wallAreaFt[2]&&q.wallAreaFt[1]<q.wallAreaFt[3])||
     q.wallBandFt&&q.wallBandFt[0]>=q.wallBandFt[1])throw Error("Check the full-story wall survey.");
  const legs=q.cuts.flatMap(([id,x,y,z,X,Y,Z,w,h,across,ends])=>{
    const length=Math.hypot(X-x,Y-y,Z-z);
    if(length<eps||across>Math.hypot(w,h)+eps||across<Math.min(w,h||w)-eps)
      throw Error("Check the measured straight length and projected width.");
    lengths.set(id,12*length);ft+=length;
    if(ends)open.push([id,ends]);
    if(length<minFeet-eps)tight.push([id,round(length*12)]);
    if(h>0){rect++;if(length<rectFeet-eps)short.push([id,round(length)]);}
    if(!q.wallsFt)return [];
    const a=[x,y,z],b=[X,Y,Z],r=Math.hypot(w,h)/24;
    if(!coversRoute([a,b],r,q.wallAreaFt)||q.wallBandFt&&
        (Math.min(z,Z)<q.wallBandFt[0]||Math.max(z,Z)>q.wallBandFt[1])){
      outside.push(id);return [];
    }
    // Plan projection of a pitched leg includes part of its cross-section
    // beyond each centerline end. A conservative extension is sufficient
    // here because every such encounter already requires review.
    const plan=Math.hypot(X-x,Y-y);
    if(plan>eps&&Math.abs(Z-z)>eps){
      const scale=r*Math.abs(Z-z)/length/plan;
      a[0]-=scale*(X-x);a[1]-=scale*(Y-y);
      b[0]+=scale*(X-x);b[1]+=scale*(Y-y);
    }
    return [{id,parent:0,a,b,size:[across]}];
  });
  const aux=measureService(q);
  outside.push(...aux.outside);
  const outlets=reviewTips(q,aux.service.check);
  const wallPieces=count-q.held.length-q.devices.length;
  const wall=wallCheck(q.wallsFt,legs,[],undefined,true);
  // Replacing two short-radius elbows can consume a straight twice.
  // Charge each cut at both ends and never count a possible gain.
  const reserve=new Map<number,number>();
  const types=new Map<number,[number,number]>();
  const compact:[number,number,number,number,number][]=[],unknownEnds:number[]=[];
  const adjacency=new Map<number,number>();
  for(const [id,type,deg,w,s,t,u,v]of q.turns){
    if(u===v||!lengths.has(u)&&!lengths.has(v))throw Error("Check elbow neighbours in this read.");
    const target=1.5*w*Math.tan(deg*Math.PI/360);
    const stats=types.get(type)??[0,0];stats[0]++;types.set(type,stats);
    if(Math.min(s,t)+eps<target){
      compact.push([id,round(deg),round(w),round(Math.min(s,t)),round(target)]);
      stats[1]++;
      if(!lengths.has(u)||!lengths.has(v))unknownEnds.push(id);
    }
    for(const [key,setback]of [[u,s],[v,t]]){
      if(!lengths.has(key))continue;
      const used=(adjacency.get(key)??0)+1;
      if(used>2)throw Error("More than two elbow ends on a straight cut.");
      adjacency.set(key,used);
      if(target>setback+eps)reserve.set(key,(reserve.get(key)??0)+target-setback);
    }
  }
  for(const [id,ends] of open)if((adjacency.get(id)??0)+ends>2)throw Error("Check open and occupied duct ends.");
  const squeezed:[number,number][]=[];
  for(const [id,spent]of reserve){
    const left=lengths.get(id)!-spent;
    if(left<minFeet*12-eps)squeezed.push([id,round(left)]);
  }
  return {selected:count,measured:count-q.held.length,rigid:q.cuts.length,feet:round(ft),held:q.held,open,
    ...(q.devices.length?{outlets}:{}),
    ...(q.flex.length||q.units.length?{service:aux.service}:{}),
    straight:{minIn:minFeet*12,tight,rectangular:rect,underFive:short},
    elbows:{count:q.turns.length,byType:[...types].map(([id,r])=>[id,...r]),
      compact,squeezed,unknownEnds,unclassified:q.uncertain,otherFittings:q.other},
    ...(wall?{wall:{...wall,outside,measured:wallPieces-outside.length,
      complete:wallPieces>0&&!q.held.length&&!outside.length&&!q.wallHeld&&!!q.wallBandFt&&!!q.wallAreaFt}}:{}),
    key:"Open [duct,free ends]. Tight [duct,in] after fittings. UnderFive [rect duct,ft] is a cut list. Check sustained size before changing. ByType [type,total,short setback]. Compact [elbow,deg,turn width in,shorter setback in,1.5W tangent in]. Squeezed [duct,in remaining] if reserving larger bends at both ends. Negative means overlap. UnknownEnds lack both adjacent cuts. Crossings [duct,wall].",
    limits:"Check short chains and unnecessary fittings first. Preserve service and justified local exceptions. Setbacks do not prove radius or replacement fit. Check taps, transitions, insulation, access and wall openings separately. Counts concern the selected pieces only. No proof of continuity."};
}
export const ductFitStudy={
  input,calculate:report,maxBatch:1,
  note:"Use duct_fit with its survey readOperationId after drafting a batch. Pair with fresh same-revision duct_walls via readOperationIds for full-story screening. Check full walls above openings. For outlet reviews select devices plus any final flex. First read device ceiling source and type cues. On paired wall reads, optionally pass shared.flexPolicy with ref, allowed services, and confirmed hard and accessible [source,type] pairs. When the project permits flex above hard ceilings with panel access, use hardWithPanel and cite only verified device-specific panels. Trace the full approach. Keep loose ends separate."
};
