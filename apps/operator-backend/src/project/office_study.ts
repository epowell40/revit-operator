import {z} from "zod";
import {planOffice} from "./office.js";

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
  exclusions:z.strictObject({overhead:z.array(box).max(128).optional(),
    walls:z.array(z.strictObject({side,box})).max(192).optional()}).optional(),
  basis:z.strictObject({grid:z.enum(["measured","assumed"]),backing:z.enum(["screened","unverified"])}),
  assumptions:z.strictObject({taskHeight:extent.optional(),plateSize:z.number().min(1).max(24).optional(),
    pairClearance:z.number().min(.25).max(24).optional(),outletHeight:extent.optional(),
    switchHeight:extent.optional(),latchOffset:extent.optional()}).optional()
}).refine(q=>{
  const keys=Object.keys(q.sites).map(x=>x.toLowerCase());
  return keys.length>=1&&keys.length<=16&&new Set(keys).size===keys.length&&!keys.includes("entry");
},"Use one to sixteen distinct station IDs. ENTRY is reserved for the switch.");

export const officeStudy={
  note:"Provisional reservations for ONE rectangular, nonclinical dry office with one inward door, suspended grid, lighting, sensor, supply and return. No existing devices deducted. All in local inches. Boxes [xmin,ymin,xmax,ymax]. Sites is an object mapping short station IDs requiring power AND data to actual service areas touching a backing wall. Include swing bounds. Use measured grid origin or flag assumed. Wall exclusions use side and [alongMin,zMin,alongMax,zMax] with along=x for top/bottom or y for left/right. Include glazing, cabinetry, supports and existing devices. Overhead boxes reserve plan extents. Confirm actual geometry and services. No locations for wet, clinical or specialized spaces.",
  single:true,
  input,
  calculate(q:z.infer<typeof input>){
    const provisional=planOffice(q,q.assumptions);
    const review:string[]=[];
    if(q.basis.grid==="assumed")review.push("Recheck the full grid against a reflected ceiling plan.");
    if(q.basis.backing==="unverified")review.push("Inspect wall backing, glazing, support geometry and outlet access.");
    return {
      ...provisional,
      units:"in",basis:q.basis,review,authority:"none",placementVerified:false,
      limits:"Concept only. Recheck real box widths, services, linked transforms, mounting faces and a coordinated view. Do not infer load, lighting performance, airflow or compliance from reservations."
    };
  }
};
