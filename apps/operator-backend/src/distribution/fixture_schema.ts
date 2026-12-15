import { z } from "zod";

const id=z.int().positive();
const source=z.int().nonnegative();
const label=z.string().trim().min(1).max(200);
const n=z.number().min(-1e6).max(1e6);
const point=z.tuple([n,n]);
const xyz=z.tuple([n,n,n]);
export const part=z.strictObject({
  source,id,typeId:id,
  class:z.enum(["wc","sink","shower","shower_head","service_sink","fountain","hopper","dialysis_box",
    "ice","filter","pod","counter","equipment","other_equipment","accessory","urinal","bath","washer","eyewash","other"]),
  family:label.optional(),type:label.optional(),designation:label.optional(),
  roomKey:label.optional(),owner:id.optional(),
  originFt:xyz,bodyFt:xyz.optional(),bboxFt:z.tuple([point,point]).optional(),
  facingXY:point.optional(),side:z.enum(["front","back","unknown"]).optional(),alternateSide:z.boolean().optional(),
  roomBasis:z.enum(["side_probe","body"]).optional().describe("Unique roomKey from the selected side probe or linked body. Neither establishes a connection."),
  basinRef:label.optional().describe("For a sink integrated into casework, evidence for the basin location at bodyFt."),
  coldPort:z.strictObject({id:label,pointFt:xyz}).optional().describe("Optional measured domestic cold inlet of this host marker, in the same frame. No connection inferred."),
  note:label.optional()
}).superRefine((p,c)=>{
  if(p.roomBasis&&(!p.roomKey||(p.roomBasis==="body"?!p.bodyFt:!p.facingXY||!p.side||p.side==="unknown")))
    c.addIssue({code:"custom",message:"A room witness needs one room and the corresponding side or body."});
  if(p.owner===p.id||p.basinRef&&(!p.bodyFt||p.class!=="counter")||
     p.bboxFt&&p.bboxFt[0].some((v,k)=>v>=p.bboxFt![1][k])||
     p.facingXY&&Math.abs(Math.hypot(...p.facingXY)-1)>.02)
    c.addIssue({code:"custom",message:"Check parent, body, envelope and normalized facing."});
});
export type Fixture=z.infer<typeof part>;

const inlets=z.array(z.number().positive().max(36)).min(1).max(16).nullable().optional();
const schedule=z.strictObject({designation:label,ref:label,fixture:label,
  coldRoughIn:inlets,hotRoughIn:inlets,
  coldRunoutIn:z.number().positive().max(36).nullable().optional(),
  hotRunoutIn:z.number().positive().max(36).nullable().optional()
});
const field=z.enum(["positive","dash","unknown"]);
const signals=z.strictObject({
  port:z.boolean().optional(),field:field.optional(),rough:field.optional()
});
export const fixtureInput=z.strictObject({
  frame:label.describe("One aligned floor and applicable phases. All identity keys include the source instance."),
  architecture:z.array(part).max(640).describe("Use measured room side and body rather than relying on an insertion in a wall. Classify integrated fixtures explicitly."),
  markers:z.array(part).max(480).describe("Current taggable and schedulable fixtures, including distinct coincident owners. Keep unconnected markers."),
  types:z.array(z.strictObject({source,typeId:id,ref:label,cold:signals.optional(),hot:signals.optional()})).max(160).optional(),
  schedule:z.array(schedule).max(160).optional().describe("Preserve suffixes. One inlet per number in inches. Null means a printed dash, omitted means unknown."),
  packageRef:label.optional().describe("Reference to an applicable prefabricated bathroom package scope."),
  report:z.enum(["summary","assemblies","markers","types","sites"]).optional(),
  start:z.int().nonnegative().max(2048).optional()
});
export type FixtureRequest=z.infer<typeof fixtureInput>;
