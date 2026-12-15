import { z } from "zod";
import { isDeepStrictEqual } from "node:util";
import { waterNode } from "./pipe_input.js";
import { pipeEndpointsInput } from "../isolation/endpoints.js";

const id=z.int().positive();
const ft=z.number().min(-1e7).max(1e7);
const pt=z.tuple([ft,ft,ft]);
const side=z.enum(["SupplyHydronic","ReturnHydronic"]);
const detail=z.tuple([z.string().max(120),z.string().max(180),pt,z.number().positive(),z.number().positive(),
  z.enum(["open","fork","boundary","unclear","limit","cycle","stop"]),z.int(),z.int(),z.array(id).min(1).max(13)])
  .describe("Measured system type, system, opposite point in ft, length and diameter in ft, trace stop, far open owner and port or -1, reciprocal element path.");
const end=z.tuple([z.literal("end"),id,z.int().nonnegative(),z.int(),z.string().max(120),pt,z.string().max(48),detail.nullable()])
  .describe("Open port, owner, connector, level, system classification, host point in feet, kind and optional rigid-pipe detail.");
const rows=z.array(z.union([waterNode,end])).max(1600);
const survey=z.strictObject({
  schema:z.literal("operator.pipe-drops.v1"),
  source:z.int().nonnegative(),level:id,phase:id,bandFt:z.tuple([ft,ft]),
  count:z.int().min(0).max(1600),page:z.int().min(1).max(6),pages:z.int().min(1).max(6),
  stamp:z.int().min(0).max(2147483646),errors:z.int().nonnegative(),rows
});
const settings=pipeEndpointsInput.pick({tolerance:true}).extend({
  pairedDrops:pipeEndpointsInput.shape.pairedDrops.unwrap(),
  inventoryVerified:z.boolean().describe("Confirm heating service and the full competing inventory across the selected band before counting local intent."),
  ref:pipeEndpointsInput.shape.scope.shape.ref,
  approvedTypes:z.array(z.strictObject({systemType:z.string().trim().min(1).max(120),side,
    ref:pipeEndpointsInput.shape.scope.shape.ref})).max(24).optional().describe("Optional confirmed project heating system type names for nonstandard labeling."),
  offset:z.int().min(0).max(1600).optional()
});
export const dropInput=settings.extend({inventory:survey.omit({page:true,pages:true})});
export type DropInput=z.output<typeof dropInput>;
export type DropEnd=z.output<typeof end>;
export type MeasuredPipe=DropEnd & {7:z.output<typeof detail>};

const invalid=()=>Error("Pass every current pipe_drops page in order with the same source, phase, level, band and stamp. Include shared.ref, inventoryVerified, tolerance and pairedDrops.");
export function dropsFromReads(raw:unknown[],shared:Record<string,unknown>){
  if(raw.length<1||raw.length>6||!settings.safeParse(shared).success)throw invalid();
  const pages=raw.map(v=>{
    const parsed=survey.safeParse(v);
    if(!parsed.success)throw invalid();
    return parsed.data;
  });
  const {rows:_,page:__,pages:n,...scope}=pages[0];
  const all=pages.flatMap(({rows,page,pages,...header},index)=>{
    if(n!==raw.length||pages!==n||page!==index+1||!isDeepStrictEqual(scope,header)||!rows.length&&scope.count)throw invalid();
    return rows;
  });
  if(all.length!==scope.count)throw invalid();
  return {context:{...scope,pages:n},input:{method:"pipe_drops",shared,items:[{inventory:{...scope,rows:all}}]}};
}
