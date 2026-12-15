import { z } from "zod";
const id=z.int().positive();
const bit=z.union([z.literal(0),z.literal(1)]);
const point=z.tuple([z.number(),z.number(),z.number()]);
const label=z.string().max(240);
export const connector=z.tuple([z.int().nonnegative(),z.array(z.tuple([id,z.int().nonnegative()])).max(8),
  point.nullable(),label,label,bit]);

export function ports(connections:z.output<typeof connector>[]){
  return connections.map(([port,links,xyz,direction,system,gap])=>({
    id:port,refs:links.map(([id,port])=>({id,port})),x:xyz?.[0],y:xyz?.[1],z:xyz?.[2],
    direction:direction||undefined,system:system||undefined,incomplete:!!gap
  }));
}
