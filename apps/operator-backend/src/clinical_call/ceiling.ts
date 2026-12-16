import {z} from "zod";
import {coordinate, distinct, id, point, rounded, type Point} from "./common.js";
import {boundary} from "./inventory.js";

const bounds=z.tuple([coordinate,coordinate,coordinate,coordinate])
  .refine(a=>a[0]<=a[2]&&a[1]<=a[3]);
const ring=z.array(point).min(3).max(768);
export const faceShape=z.strictObject({zFt:coordinate,ringsFt:z.array(ring).min(1).max(32)});
export const edgeRadius=z.number().min(.5).max(18)
  .describe("Inches from center covering the entire device footprint and desired margin. Use the measured half diagonal or larger.");
export const overhead=z.strictObject({
  radiusIn:edgeRadius,floorFt:coordinate,
  corridors:z.array(id).min(1).max(4).refine(distinct),
  surfaces:z.array(z.strictObject({ceiling:id,faces:z.array(faceShape).max(64),
    blocked:bounds.nullable().optional()})).max(128)
}).refine(c=>distinct(c.surfaces.map(s=>s.ceiling))&&c.surfaces.every(s=>
  (s.faces.length||s.blocked!==undefined)&&s.faces.every(f=>f.zFt>c.floorFt&&f.zFt<=c.floorFt+20.00001)));
export type Overhead=z.output<typeof overhead>;

// The full envelope must fit on a single horizontal underside. Check all
// lower and coincident edges, including openings. An upper ceiling cannot
// cover a partial overlap at the step below.
export function supportAt(xy:Point,c:Overhead){
  const radius=c.radiusIn/12+1e-5;
  const hits=[];
  for(const {ceiling,faces,blocked} of c.surfaces){
    if(blocked===null||blocked&&xy[0]>=blocked[0]-radius&&xy[0]<=blocked[2]+radius&&
        xy[1]>=blocked[1]-radius&&xy[1]<=blocked[3]+radius)return;
    for(const f of faces){
      const margin=-boundary(xy,f);
      if(margin>=-radius)hits.push({ceiling,zFt:f.zFt,margin});
    }
  }
  hits.sort((a,b)=>a.zFt-b.zFt);
  const bottom=hits[0];
  if(!bottom||bottom.zFt<c.floorFt+6||bottom.margin<radius||hits[1]&&hits[1].zFt-bottom.zFt<.001)return;
  return {ceiling:bottom.ceiling,zFt:bottom.zFt,edgeIn:rounded(bottom.margin*12),radiusIn:c.radiusIn};
}
