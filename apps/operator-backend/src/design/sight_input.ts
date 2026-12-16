import {isDeepStrictEqual} from "node:util";
import {z} from "zod";
import {coordinate,distance,point} from "../clinical_call/common.js";
import {callRoute,screenWalk} from "../clinical_call/route.js";

const count=z.int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const run=z.tuple([count,count]);
const packet=z.strictObject({
  schema:z.literal("operator.sightlines.v1"),source:count,level:count.positive(),phase:count.positive(),
  floorFt:coordinate,eyeFt:coordinate,spacingIn:z.number().min(3).max(24),
  walkFt:z.array(point).min(2).max(16),stationsFt:z.array(z.number().min(0).max(120.00001)).min(2).max(192),
  targetsFt:z.array(z.tuple([coordinate,coordinate,coordinate])).min(1).max(4),
  selectedOnly:z.boolean(),measured:count,excluded:count,triangles:count,
  geometryGaps:z.array(count).max(320),limits:z.string().max(400),
  intersections:z.array(z.strictObject({
    id:count.positive(),category:z.string().max(100),materialId:z.int(),material:z.string().max(100),
    hits:z.array(z.array(run).max(96)).min(1).max(4)
  })).max(320)
});
const fail=()=>Error("Use current sightlines for one walk, source, level, phase, eye height and spacing. Supply group, source, pathBasis, rangeFt, barriers and indicators in read and target order, without coordinates.");
const hint=callRoute.input.shape.indicators.element.omit({xyFt:true,heightFt:true});
const {group,source:sourceLabel,pathBasis,rangeFt,barriers}=callRoute.input.shape;
const settings=z.strictObject({group,source:sourceLabel,pathBasis,rangeFt,barriers,indicators:z.array(hint).min(1).max(16)});

export function routeFromReads(values:unknown[],shared:unknown){
  if(!values.length||values.length>8)throw fail();
  const parsed=settings.safeParse(shared);
  if(!parsed.success)throw fail();
  const reads=values.map(value=>{
    const v=packet.safeParse(value);
    if(!v.success)throw fail();
    return v.data;
  });
  const {walkFt,stationsFt,source,level,phase,floorFt,eyeFt,spacingIn}=reads[0];
  const definition={walkFt,stationsFt,source,level,phase,floorFt,eyeFt,spacingIn};
  // Revit rounds output coordinates to six decimals. Verify the stations
  // against each measured leg without inferring a missing observation.
  let i=0,at=0;
  if(stationsFt[0]!==0||eyeFt-floorFt<1-1e-5||eyeFt-floorFt>10.00001)throw fail();
  for(let k=1;k<walkFt.length;k++){
    const len=distance(walkFt[k-1],walkFt[k]);
    const start=i;
    at+=len;
    if(len<.0009)throw fail();
    while(i+1<stationsFt.length&&stationsFt[i]<at-.00004)i++;
    const n=i-start;
    if(!n||Math.abs(stationsFt[i]-at)>.00004||len/n>spacingIn/12+.00001||n>1&&(n-1)*spacingIn/12>len+.00001)throw fail();
    for(let j=1;j<=n;j++){
      if(stationsFt[start+j]<=stationsFt[start+j-1]||
        Math.abs(stationsFt[start+j]-(at-len+len*j/n))>.00004)throw fail();
    }
  }
  if(i!==stationsFt.length-1)throw fail();
  const targets=reads.flatMap(r=>r.targetsFt);
  if(targets.length!==parsed.data.indicators.length||new Set(targets.map(v=>v.join())).size!==targets.length)throw fail();
  const contact=stationsFt.map(()=>0);
  let offset=0;
  const surveys=reads.map(r=>{
    for(const [field,v] of Object.entries(definition))if(!isDeepStrictEqual(r[field as keyof typeof r],v))throw fail();
    const ids=new Set<number>();
    for(const piece of r.intersections){
      if(piece.hits.length!==r.targetsFt.length)throw fail();
      ids.add(piece.id);
      for(const [j,ranges] of piece.hits.entries())for(const [lo,hi] of ranges){
        if(lo>hi||hi>=stationsFt.length)throw fail();
        for(let k=lo;k<=hi;k++)contact[k]|=1<<(offset+j);
      }
    }
    offset+=r.targetsFt.length;
    return {selectedOnly:r.selectedOnly,measured:r.measured,excluded:r.excluded,geometryGaps:r.geometryGaps,
      intersected:[...ids],targetCount:r.targetsFt.length};
  });
  const indicators=parsed.data.indicators.map((v,k)=>{
    const [x,y,z]=targets[k];
    if(z<=floorFt||z>floorFt+30.00001)throw fail();
    return {...v,xyFt:[x,y],heightFt:z-floorFt};
  });
  const route=callRoute.input.safeParse({...parsed.data,pathFt:walkFt,eyeFt:eyeFt-floorFt,indicators});
  if(!route.success)throw fail();
  return {method:"call_route",group:route.data.group,pathBasis:route.data.pathBasis,source,level,phase,
    samples:stationsFt.length,walkFt:stationsFt.at(-1),rangeFt:route.data.rangeFt,surveys,indicators,
    ...screenWalk(route.data,stationsFt,contact),
    limits:"Sample screen only. Every intersected surface including glass counts as a potential obstruction. Runs bound missed samples only. Check actual room groups, walk, materials, approach, doors, unmeasured sources, model gaps and continuity between points."};
}
