import {z} from "zod";
import {planOffice} from "./office.js";
import {officeProposal,reviewOfficeProposal} from "./office_review.js";

const inch=z.number().min(-20000).max(20000);
const point=z.tuple([inch,inch]);
const extent=z.number().positive().max(480);
const box=z.tuple([inch,inch,inch,inch]);
const side=z.enum(["left","right","bottom","top"]);
const station=z.string().min(1).max(40).regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/);
const input=z.strictObject({
  use:z.literal("dry_office"),
  units:z.literal("in"),
  room:box,
  door:z.strictObject({wall:side,hinge:point,closedTip:point,openTip:point,height:extent,reserveFloor:box}),
  ceiling:z.strictObject({height:extent,gridOrigin:point,module:z.tuple([extent,extent]),
    reservedAccessTile:box.nullable().optional()}),
  sites:z.record(station,box),
  requirements:z.record(station,z.strictObject({
    service:z.enum(["power","data","both","unknown"]),height:extent.nullable(),
    basis:z.enum(["specified","proposed"]),wall:side.optional()
  })).optional(),
  airGap:z.strictObject({inches:extent,measure:z.enum(["centers","edges"])}).optional(),
  luminaire:z.strictObject({footprint:z.tuple([extent,extent]),count:z.number().int().min(1).max(57).optional(),
    rotate:z.boolean().optional()}).optional(),
  proposal:officeProposal.optional(),
  exclusions:z.strictObject({overhead:z.array(box).max(128).optional(),
    walls:z.array(z.strictObject({side,box})).max(192).optional()}).optional(),
  basis:z.strictObject({grid:z.enum(["measured","assumed"]),backing:z.enum(["screened","unverified"])}),
  assumptions:z.strictObject({taskHeight:extent.optional(),plateSize:z.number().min(1).max(24).optional(),
    pairClearance:z.number().min(.25).max(24).optional(),outletHeight:extent.optional(),
    switchHeight:extent.optional(),latchOffset:extent.optional()}).optional()
}).refine(q=>{
  const keys=Object.keys(q.sites).map(x=>x.toLowerCase());
  return keys.length>=1&&keys.length<=16&&new Set(keys).size===keys.length&&!keys.includes("entry");
},"Use one to sixteen distinct station IDs. ENTRY is reserved for the switch.")
  .refine(q=>!q.requirements||(Object.keys(q.requirements).length===Object.keys(q.sites).length&&
    Object.keys(q.requirements).every(k=>Object.hasOwn(q.sites,k))),
    "Supply one requirement per site, including unknown services.");

export const officeStudy={
  note:"Provisional reservations for ONE rectangular, nonclinical dry office with one inward door, suspended grid, lighting, sensor, supply and return. No existing devices deducted. All in local inches. Boxes [xmin,ymin,xmax,ymax]. Map sites by short ID to usable service areas touching a backing wall. Omit requirements only for an all-pairs power AND data exercise. Otherwise include every site with service, height above floor (null if unresolved), basis and preferred wall if known. Blank schedule means unknown. Mark any assumed service or height proposed. Power reserves a point only. Do not infer a plug, circuit or load. Use airGap for a supplied supply-return minimum with its measurement basis. Enter luminaire.footprint as [x,y] inches for a specified fixture spanning whole tiles. Set rotate only if a quarter turn is allowed. Provide count only for a known quantity. Otherwise geometric estimates need a lighting study. Include swing bounds. Use measured grid origin or flag assumed. Wall exclusions use side and [alongMin,zMin,alongMax,zMax] with along=x for top/bottom or y for left/right. Include glazing, cabinetry, supports and existing devices. Overhead boxes reserve plan extents. Confirm actual geometry and services. No locations for wet, clinical or specialized spaces. To check an edited plan pass proposal:{ceiling,wall} on the identical inputs. A null wall elevation in a proposal keeps plan-only checks and holds that location. Read defects separately from differences. A changed answer needs a new comparison.",
  single:true,
  input,
  calculate(q:z.infer<typeof input>){
    const provisional=q.proposal?reviewOfficeProposal(q,q.proposal):planOffice(q,q.assumptions);
    const review:string[]=[];
    if(q.basis.grid==="assumed")review.push("Recheck the full grid against a reflected ceiling plan.");
    if(q.basis.backing==="unverified")review.push("Inspect wall backing, glazing, support geometry and outlet access.");
    if(q.requirements){
      const trial=Object.keys(q.requirements).filter(k=>q.requirements![k].basis==="proposed");
      if(trial.length)review.push("Provisional service or height for "+trial.join(", ")+". Confirm the actual requirement.");
      review.push("Power is a service reservation. Confirm connection type, circuit class and elevation.");
    }
    return {
      ...provisional,
      ...(q.requirements?{requirements:q.requirements}:{}),
      ...(q.airGap?{airGap:q.airGap}:{}),
      ...(q.luminaire?{luminaire:q.luminaire}:{}),
      units:"in",basis:q.basis,review,authority:"none",placementVerified:false,
      limits:"Concept only. Recheck real box widths, services, linked transforms, mounting faces and a coordinated view. Do not infer load, lighting performance, airflow or compliance from reservations."
    };
  }
};
