import { z } from "zod";
import { connectionRule,grilleUpperCfm,supplyTargetCfm } from "../design/air_preferences.js";

const ref=z.string().trim().min(1).max(180);
const id=z.string().trim().min(1).max(96);
const coord=z.number().min(-1e7).max(1e7);
const pos=z.number().positive().max(10000);
const xy=z.tuple([coord,coord]);
const xyz=z.tuple([coord,coord,coord]);
const size=z.tuple([pos.min(.1).max(240),pos.min(.1).max(240)]);
const rings=z.array(z.array(xy).min(3).max(768)).min(1).max(32);
const role=z.enum(["supply","return","exhaust"]);
const mount=z.enum(["ceiling","sidewall","duct"]);
const nc=z.number().min(0).max(80);
const cfm=z.number().min(0).max(50000).refine(n=>Math.abs(n*100-Math.round(n*100))<.000001,"Use CFM to 0.01.");
const angle=z.number().min(-360).max(360);

export const duties=z.strictObject({
  basis:ref.describe("Source and revision of the design balance. Use explicit zero for a confirmed absent stream."),
  supplyCfm:cfm.optional(),returnCfm:cfm.optional(),exhaustCfm:cfm.optional()
}).refine(a=>a.supplyCfm!==undefined||a.returnCfm!==undefined||a.exhaustCfm!==undefined,"Provide measured duties or omit loads.");

export const grid=z.strictObject({
  originFt:xy.describe("Center of a confirmed usable module in host coordinates."),
  pitchIn:size,angleDeg:angle,ref
});
const plane=z.strictObject({
  id,zFt:coord,kind:z.enum(["act","hard","unknown"]),ringsFt:rings,grid:grid.optional()
});
const pressureBasis=z.enum(["total","static","negative_static"]);
const performance=z.strictObject({
  pressureBasis:pressureBasis.optional(),
  ref:ref.describe("Source for the exact model, face, inlet, pattern and application."),
  points:z.array(z.strictObject({
    cfm:pos,nc:nc.nullable().describe("A blank or dash is unknown unless the source defines it."),
    pressureInWg:z.number().nonnegative().max(100).optional()
  })).min(1).max(48)
}).refine(a=>a.points.every((p,i)=>!i||p.cfm>a.points[i-1].cfm),"Sort distinct test points by CFM.");

export const selection=z.strictObject({
  typeId:id.nullable().describe("Null for an unbound schedule row. Never invent a Revit type ID."),mark:id,product:id,role,mount,
  style:z.enum(["louvered","fixed_blade","perforated","adjustable","special"]),
  faceIn:size,neckIn:z.union([z.tuple([pos.max(120)]),size]),moduleIn:size,
  minCfm:cfm.optional(),maxCfm:pos.optional(),
  ncLimit:nc.optional(),performance:performance.optional(),
  ref,flags:z.array(ref).max(6).optional()
}).refine(a=>a.maxCfm===undefined||(a.minCfm??0)<=a.maxCfm,"Check the type flow range.");
export const catalog=z.array(selection).max(64).refine(a=>new Set(a.map(t=>t.typeId===null?JSON.stringify([t.role,t.mark,t.product,t.faceIn,t.neckIn]):"type/"+t.typeId)).size===a.length,"Scope each physical type once.");
export const policy=z.strictObject({
  estimateCfmFt2:z.number().positive().max(10).optional(),
  grilleScreen:z.strictObject({
    grossFpm:z.number().min(50).max(1500),ref
  }).optional().describe("Optional gross rectangular neck velocity for preliminary reservations when no flow rating is known. Not a tested capacity or core velocity."),
  grillePlan:z.strictObject({limitCfm:pos.max(grilleUpperCfm),ref}).optional().describe("600 CFM default per return or exhaust grille even when a larger unit is rated. Give a reason for a project adjustment up to 800 CFM."),
  finalConnections:z.strictObject({
    supply:connectionRule.optional(),return:connectionRule.optional(),exhaust:connectionRule.optional()
  }).optional().describe("Verified service-specific flex permissions, stricter length limits or rigid-only details. Use a project reference. Omit if unknown."),
  compactCleanFt2:z.number().min(0).max(500).optional().describe("Rough single-supply allowance in small clean support only. Zero disables."),
  supplyReturnSeparation:z.strictObject({
    minFt:z.number().positive().max(100),basis:z.enum(["centers","edges"]),ref
  }).optional().describe("Documented minimum supply-to-return spacing in plan. State whether measured between centers or edges. Do not infer a default."),
  supplyLimitCfm:pos.max(supplyTargetCfm).optional(),ncLimit:nc.optional(),pressureLimitInWg:pos.optional(),pressureBasis:pressureBasis.optional(),
  supplyStyle:z.enum(["louvered","perforated"]).optional(),
  marginIn:z.number().min(0).max(24).optional()
});
export const service=z.strictObject({
  use:z.enum(["ordinary","supply_only","supply_exhaust","exhaust_only","special","exclude"]),
  basis:z.enum(["documented","inferred"]).optional().describe("Use inferred for a preliminary interpretation of a previously unresolved room. A designer or project direction is documented."),
  ref
}).refine(s=>s.basis!=="inferred"||s.use!=="exclude","Do not omit an area on the strength of an inference.");
export const airInput=z.strictObject({
  frame:ref.describe("Stable host coordinate frame, including source, level and phase."),
  id,name:ref,department:ref.optional(),areaFt2:z.number().positive().max(100000).optional(),floorFt:coord,ringsFt:rings,
  ceilingStatus:z.enum(["observed","unknown","open"]).describe("Only use open for confirmed absence. Missing evidence stays unknown."),
  ceilings:z.array(plane).max(64).optional(),
  doors:z.array(z.strictObject({id,spanFt:z.tuple([xy,xy]),basis:ref})).max(24).optional(),
  anchors:z.array(z.strictObject({id,kind:ref,xyFt:xy})).max(96).optional(),
  obstacles:z.array(z.strictObject({
    id,kind:ref,boxFt:z.tuple([xyz,xyz]).refine(([a,b])=>a.every((n,i)=>n<=b[i]),"Order host min/max.")
  })).max(192).optional(),obstaclesComplete:z.boolean().optional(),
  connection:z.strictObject({
    id,peerName:ref,kind:z.enum(["room_separator","verified_open","possible_open"]),
    openLengthFt:pos,ref,
  }).optional().describe("Use a measured opening or a documented provisional non-wall edge, with direct contact and barriers screened. A shared wall is insufficient."),
  supports:z.array(z.strictObject({
    id,mount:z.enum(["sidewall","duct"]),faceFt:xyz,inwardDeg:angle,clearIn:size,roles:z.array(role).min(1).max(3),ref
  })).max(96).optional().describe("Measured feasible centers, clear dimensions and discharge directions for an open ceiling."),
  existingAirIds:z.array(id).max(144).optional().describe("Existing terminals in or beside this space, including low outlets. Reconcile service before adding any devices."),
  loads:duties.optional(),
  service:service.optional(),
  catalog:catalog.optional(),policy:policy.optional()
}).refine(a=>a.ceilingStatus==="observed"||!a.ceilings?.length,"Confirm surveyed faces or omit them for unknown/open ceilings.")
  .refine(a=>[a.ceilings,a.supports,a.doors].every(rows=>!rows||new Set(rows.map(x=>x.id)).size===rows.length),
    "Do not duplicate the same face, support or opening.");
export type Request=z.output<typeof airInput>;
export type Grade=z.output<typeof selection>;
export type Duty=z.output<typeof role>;
export type Mount=z.output<typeof mount>;
export type XY=z.output<typeof xy>;
export type XYZ=z.output<typeof xyz>;
export type Device={
  role:Duty,cfm:number|null,basis:string,positionFt:[number,number,number|null]|null,
  mount:Mount|"unknown",typeId:string|null,mark:string|null,product:string|null,
  neckIn:number[]|null,faceIn:XY|null,moduleIn:XY|null,angleDeg:number,ceilingId:string|null,
  supportId:string|null,checks:string[],selectionRef:string|null,
  acoustic:{limit:number,testCfm:number|null,nc:number|null,status:"missing"|"exact"|"upper_sample"|"below_range"|"over_limit"|"straddles_target",lowerCfm:number|null,lowerNc:number|null,ref:string|null},
  runout?:{diameterIn:number,preferredNeckIn:number,velocityFpm:number,frictionInWgPer100Ft:number|null,
    match:"selected"|"schedule_only"|"review_selection",reviewMark?:string,
    splitReview?:{outlets:number,highCfm:number,lowCfm:number,reason:"verify_noise_at_split_flow"},
    acousticConflict?:{limit:number,sampleCfm:number|null,sampleNc:number|null}},
  grillePlan?:{limitCfm:number,ref:string,largerInlet?:"preferred"|"verify_alternative",quantityBasis?:"estimated_supply"},
  grilleScreen?:{grossFpm:number,targetFpm:number,ref:string},
  samplePressureInWg:number|null,samplePressureBasis:string|null,selectionNotes:string[]
};
