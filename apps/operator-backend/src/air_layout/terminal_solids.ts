import {z} from "zod";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ft=z.number().min(-1e7).max(1e7);
const box=z.tuple([id,z.int().min(1).max(80),ft,ft,ft,ft,ft,ft]);
export const solidShapes={
  casings:z.array(box).max(64).default([]).describe("Optional same-survey [terminal ID,solid count,min x,y,z,max x,y,z]. All visible positive-volume solids at fine detail, including modeled access. Keep the original family bounds for comparison.")
};
type Casing=z.infer<typeof box>;

// A port or member mismatch can turn an apparently clear slide into an
// impossible one. Never shrink bounds to an unvalidated subassembly.
export function casingMap(casings:Casing[],ids:Set<number>){
  const result=new Map<number,Casing>();
  for(const row of casings){
    const [key,,x,y,z,X,Y,Z]=row;
    if(!ids.has(key)||result.has(key)||!(x<X&&y<Y&&z<Z))
      throw Error("Check casing survey keys and solid extents.");
    result.set(key,row);
  }
  return result;
}
export function casingBounds(family:number[],row:Casing|undefined,ports:number[][]){
  if(!row)return family;
  const b=row.slice(2);
  if(![0,1,2].every(i=>family[i]<family[i+3]&&b[i]>=family[i]-.0003&&b[i+3]<=family[i+3]+.0003&&
     ports.every(p=>p[i]>=b[i]-.00001&&p[i]<=b[i+3]+.00001)))
    throw Error("Keep family extents and both air ports with the measured casing.");
  return b;
}
