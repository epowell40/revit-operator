import {z} from "zod";

// Preliminary office preferences, not system permissions or rated capacities.
// A large catalog value never increases the project's distribution limit.
export const supplyTargetCfm=400;
export const grilleDefaultCfm=600;
export const grilleUpperCfm=800;
export const flexLimitFt=6;

export const connectionRule=z.strictObject({
  flex:z.enum(["permitted","rigid_required"]),
  maxFlexFt:z.number().positive().max(flexLimitFt).optional(),
  ref:z.string().trim().min(1).max(160)
}).refine(x=>x.flex==="permitted"||x.maxFlexFt===undefined,
  "Do not specify a flex allowance when a rigid connection is required.");

export function finalApproach(rule?:z.infer<typeof connectionRule>){
  const rigid=rule?.flex==="rigid_required";
  return {
    preference:rigid?"rigid_per_detail":rule?"short_flex":"short_flex_if_permitted",
    maxFlexFt:rigid?0:(rule?.maxFlexFt??flexLimitFt),
    basis:rule?.ref??"Office preference only. Verify service, listing, pressure, application and details."
  };
}

export const acousticGuidance="Plan a few feet of flex, at most 6 ft on each final supply, return and exhaust connection where permitted. Check project scope, service, pressure, host ceiling and path first. Keep flex out of partitions including above openings. Check hard-ceiling details. If panel access is required, verify the panel serves that specific approach. Keep the approach straight and supported. Check bends, compression, entry turbulence, nearby sources and field noise separately from catalog NC. Where needed put the balancing damper on accessible dedicated rigid duct as far from the device as practical, near the takeoff. Preserve the proven single-outlet terminal-unit exception.";
