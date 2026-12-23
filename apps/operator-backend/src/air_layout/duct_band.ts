import {wallRoute,wallWindow,checkWallBand} from "./wall_pass.js";
import {z} from "zod";

// Same host feet and obstacle classes as duct_taps. Only a measured small
// level pressure-water pipe earns class 2. Keep gravity and unclear runs fixed.
const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ft=z.number().min(-1e7).max(1e7);
const pair=z.tuple([ft,ft]);
const size=z.number().positive().max(240);
const box=z.tuple([id,z.int().min(0).max(3),ft,ft,ft,ft,ft,ft]);
const input=z.strictObject({
  ...wallWindow,
  source:z.literal("host_bounds"),levelId:id.optional(),phaseId:id.optional(),
  axis:z.enum(["X","Y"]),extentFt:pair.describe("Start and end along the axis, either direction."),
  lateralFt:pair.describe("Centerline range along Y for X runs or X for Y runs, low to high."),
  elevationFt:pair.describe("Centerline Z range, low to high. Keep the full section above ceiling and below structure."),
  preferredFt:pair.optional().describe("Preferred lateral and Z in those ranges. Defaults to the middle."),
  widthIn:size,heightIn:size,clearanceIn:z.number().min(0).max(240),
  stepIn:z.number().min(.25).max(48).default(3),limit:z.int().min(1).max(5).default(3),
  boxes:z.array(box).max(512).describe("[ID,kind,minX,minY,minZ,maxX,maxY,maxZ]. 0 fixed or unknown, 1 major, 2 small pressure pipe, 3 wall."),
  held:z.array(id).max(128).describe("IDs without usable bounds. Use [] if none."),
  retry:z.enum(["alone","split"]).optional(),
  complete:z.boolean().describe("False for a capped, partial or uncertain search of the full padded region.")
});
type Request=z.output<typeof input>;
type Sample={i:number,j:number,counts:number[],cost:number};
const eps=1e-7;
function samples([lo,hi]:[number,number],preferred:number,step:number){
  if(lo>preferred||preferred>hi)throw Error("Order both centerline bands and keep the preference inside.");
  if((hi-lo)/step>511)throw Error("Narrow the bands or increase stepIn. Maximum 512 samples per axis.");
  const result=[preferred];
  for(const end of [lo,hi]){
    if(end===preferred)continue;
    const sign=Math.sign(end-preferred);
    for(let k=1;k*step<Math.abs(end-preferred)-eps;k++)result.push(preferred+sign*k*step);
    result.push(end);
  }
  if(result.length>512)throw Error("Include endpoints in the 512 samples per axis.");
  return result.sort((a,b)=>a-b);
}
function bound(v:number[],value:number,after=false){
  let lo=0,hi=v.length;
  while(lo<hi){const mid=(lo+hi)>>>1;if(v[mid]<value||after&&v[mid]===value)lo=mid+1;else hi=mid;}
  return lo;
}
function compare(a:Sample,b:Sample){
  // Structure, non-negotiable slopes and unknowns first. One small water
  // line cannot outweigh mechanical mains or a wall penetration.
  for(const k of [0,1,4,5,3,6])if(a.counts[k]!==b.counts[k])return a.counts[k]-b.counts[k];
  return a.cost-b.cost||a.counts[2]-b.counts[2]||a.i-b.i||a.j-b.j;
}
export const ductBandPlan=input.pick({
  axis:true,extentFt:true,lateralFt:true,elevationFt:true,preferredFt:true,
  widthIn:true,heightIn:true,clearanceIn:true,stepIn:true,limit:true
});
export function ductBandAxes(q:z.output<typeof ductBandPlan>){
  const [start,end]=q.extentFt;
  if(Math.abs(end-start)<eps)throw Error("A duct needs a nonzero run.");
  const [p,h]=q.preferredFt??[(q.lateralFt[0]+q.lateralFt[1])/2,(q.elevationFt[0]+q.elevationFt[1])/2];
  const u=samples(q.lateralFt,p,q.stepIn/12),z=samples(q.elevationFt,h,q.stepIn/12);
  if(u.length*z.length>65536)throw Error("Narrow the bands or increase stepIn. Maximum 65536 centerline samples.");
  return {start,end,p,h,u,z};
}

function review(q:Request){
  const ids=[...q.boxes.map(b=>b[0]),...q.held,...[q.levelId,q.phaseId].filter(x=>x!==undefined)];
  if(new Set(ids).size!==ids.length||q.boxes.some(([,,x,y,z,X,Y,Z])=>x>X||y>Y||z>Z))
    throw Error("Use distinct IDs and ordered host bounds in a single coordinate frame.");
  const {start,end,p,h,u,z}=ductBandAxes(q);
  if(q.retry){
    if(q.complete||q.boxes.length||q.held.length)throw Error("A held band cannot contain measured geometry.");
    const half=(start+end)/2;
    const {axis,extentFt,lateralFt,elevationFt,preferredFt,widthIn,heightIn,clearanceIn,stepIn,limit}=q;
    const spec={axis,extentFt,lateralFt,elevationFt,preferredFt,widthIn,heightIn,clearanceIn,stepIn,limit};
    const split=q.retry==="split",canSplit=Math.abs(end-start)>=.02;
    const again=split?(canSplit?[{...spec,extentFt:[start,half]},{...spec,extentFt:[half,end]}]:[]):[spec];
    return {source:q.source,levelId:q.levelId??null,phaseId:q.phaseId??null,status:"hold" as const,complete:false,
      held:[],measured:0,samples:0,hits:[],options:[],retry:q.retry,individualRequests:again,
      limits:!split?"Too much data together. Retry only this band in its own duct_band survey.":
        canSplit?"Survey each half separately. Check a common centerline and elevation across both halves, including the joint. Narrow the search if still dense.":
        "Narrow the lateral or elevation range. The extent is too short to split."};
  }
  const a=q.axis==="X"?2:3,b=a===2?3:2;
  checkWallBand(q,q.elevationFt[0],q.elevationFt[1]);
  // One plan check per lateral sample, reused at every elevation.
  const wallsByRow=u.map(y=>{
    const point=(s:number)=>a===2?[s,y]:[y,s],pad=Math.sign(end-start)*q.clearanceIn/12;
    return wallRoute(q.wallsFt,[point(start-pad),point(end+pad)],q.widthIn+2*q.clearanceIn,[],q.wallAreaFt);
  });
  const gap=q.clearanceIn/12+eps,r=q.widthIn/24+gap,t=q.heightIn/24+gap;
  const left=Math.min(start,end)-gap,right=Math.max(start,end)+gap;
  const stride=z.length+1;
  const planes=Array.from({length:4},()=>new Int32Array((u.length+1)*stride));
  // Project each expanded box to a rectangle in lateral/elevation space.
  // Inclusive physical overlap, half-open sample indices. Only four writes
  // per box. Recover counts by prefix sums without retesting every owner.
  const blocks=[];
  for(const v of q.boxes){
    if(v[a]>right||v[a+3]<left)continue;
    const i=bound(u,v[b]-r),j=v[1]===3?0:bound(z,v[4]-t);
    const x=bound(u,v[b+3]+r,true),y=v[1]===3?z.length:bound(z,v[7]+t,true);
    if(i>=x||j>=y)continue;
    const plane=planes[v[1]];
    plane[i*stride+j]++;plane[i*stride+y]--;plane[x*stride+j]--;plane[x*stride+y]++;
    blocks.push({id:v[0],kind:v[1],i,j,x,y});
  }
  const best:Sample[]=[];
  for(let i=0;i<u.length;i++)for(let j=0;j<z.length;j++){
    const at=i*stride+j;
    const counts=planes.map(plane=>{
      if(i)plane[at]+=plane[at-stride];
      if(j)plane[at]+=plane[at-1];
      if(i&&j)plane[at]-=plane[at-stride-1];
      return plane[at];
    });
    // As in duct_taps, allow a short shift to avoid one small water line.
    const wall=wallsByRow[i];
    counts.push(wall?.alongOrSkew??0,wall?.issues??0,wall?.square??0);
    const candidate={i,j,counts,cost:Math.sqrt((u[i]-p)**2+(z[j]-h)**2)+2*counts[2]};
    let k=best.length;
    while(k&&compare(candidate,best[k-1])<0)k--;
    if(k<q.limit){best.splice(k,0,candidate);if(best.length>q.limit)best.pop();}
  }
  const hits:number[][]=[];
  for(const d of blocks){
    const row=[d.id,d.kind];
    best.forEach(({i,j},k)=>{if(i>=d.i&&i<d.x&&j>=d.j&&j<d.y)row.push(k+1);});
    if(row.length>2)hits.push(row);
  }
  const complete=q.complete&&!q.held.length&&!q.wallHeld;
  return {source:q.source,levelId:q.levelId??null,phaseId:q.phaseId??null,complete,
    held:[...q.held].sort((m,n)=>m-n),measured:q.boxes.length,samples:u.length*z.length,
    options:best.map(({i,j,counts:[fixed,major,small,walls]},k)=>{
      const point=(s:number)=>a===2?[s,u[i],z[j]]:[u[i],s,z[j]];
      const wall=wallsByRow[i];
      return {...(wall?{wallPlan:wall}:{}),option:k+1,aFt:point(start),bFt:point(end),fixed,major,walls,small,
        status:fixed||major?"hold":!complete?"incomplete":walls||small||wall?.issues||wall?.square?"coordinate":"screened"};
    }),
    hits:hits.sort((m,n)=>m[0]-n[0]),
    limits:"Hits are [owner ID,kind,affected option numbers...]. 0 fixed or unknown, 1 major, 2 small pressure pipe, 3 wall. Sampled padded host bounds only. Check links, actual solids, service access, insulation, fittings and penetrations separately. No clearance proof or authority to move obstacles."};
}
export const ductBandStudy={
  input,calculate:review,maxBatch:4,
  note:"Compare each straight horizontal duct independently across lateral and elevation bands. Send the read ID even for a mixed result. A held row with retry lists individualRequests to survey separately. Never route from its empty bounds. Use outside dimensions including insulation. Clearance applies on every side including ends. Use survey duct_band once for all candidates, in host feet and duct_taps box classes. Check linked and option geometry separately. Sample endpoints and preference. Rank by fixed, major and wall contacts, then shift from preference plus a two-foot coordination cost per small pressure pipe. Pass readOperationId or [duct_band,duct_walls,...] as same-revision readOperationIds. Cross low and full walls squarely. Check every opening."
};
