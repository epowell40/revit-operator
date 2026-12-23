import {routeLimits,crossesLimit} from "./route_limits.js";
import {feedAxis,headerOption} from "./supply_header.js";
import { fitSupplyBranch } from "./supply_fit.js";
import { z } from "zod";
import { ductRouteIntent } from "./duct_route_intent.js";
import { ductTreeStudy } from "./duct_tree.js";
import { compareSupplyGroup } from "./supply_group.js";
import { splitSupply, supplySplit } from "./supply_split.js";

// Keep leaf IDs and loads compatible with the existing section calculation.
const load = ductTreeStudy.input.shape.sections.element.shape.load.unwrap();
const feet = z.number().min(-1e6).max(1e6);
const xy = z.tuple([feet, feet]);
const input = z.strictObject({
  limits:routeLimits.optional(),
  feed:feedAxis.optional(),
  box: z.strictObject({
    id: load.shape.id,
    xy: xy.describe("Discharge connector in plan feet."),
    out: xy.describe("Nonzero axis-aligned outward direction vector.")
  }).optional().describe("For a single discharge route. Omit when comparing a split."),
  split:supplySplit.optional().describe("For several boxes in one service area. Omit box, spine, walls and obstacles."),
  terminals: z.array(load.extend({xy})).min(1).max(24)
    .describe("Assigned supplies for one box or the complete split area. Unique IDs, plan feet and positive design CFM."),
  sizing: ductTreeStudy.input.shape.sizing.unwrap().extend({
    transitionFt:z.number().nonnegative().max(20).optional().describe("Measured outlet transition length in feet. Keep side openings beyond the full fitting."),
    dropsFt:z.array(z.tuple([load.shape.id,z.number().min(-1000).max(1000)])).max(24).optional()
      .describe("Terminal ID and signed vertical feet from planned final horizontal centerline down to collar. Do not substitute the ceiling height."),
    maxFlexFt:z.number().positive().max(100).optional().describe("Project limit when flex is intended. Omit for rigid drops."),
    outletIn:z.tuple([z.number().positive().max(240),z.number().positive().max(240)]).optional().describe("Measured rectangular discharge, width and height in inches."),
    necks:z.array(z.tuple([load.shape.id,z.number().positive().max(240)])).max(24).optional().describe("Pairs of terminal ID and measured round neck inches. Omitted diameters remain unknown."),
    tapProjectionIn:z.number().min(0).max(60).optional()
  }).optional().describe("For upward outlets only, give independent totalCfm and allowed profilesIn for low pressure rectangular shared ducts and round drops. Optional tap projection beyond main face in inches. Omit for plan only."),
  spine: z.array(xy).min(2).max(32).optional()
    .describe("If supplied, fixes the orthogonal path starting at the outlet in its discharge direction."),
  walls: z.array(z.tuple([feet,feet,feet,feet,feet.positive()])).max(128).optional()
    .describe("Local wall axes [x0,y0,x1,y1,halfBandFt]. Axis-aligned only. Include headers over doors. Half-band is half wall thickness plus duct half-width and clearance. Penalizes parallel runs, allows perpendicular crossings."),
  obstacles: z.array(z.tuple([feet,feet,feet,feet])).max(32).optional()
    .describe("Plan envelopes [x0,y0,x1,y1] in the same feet. Include relevant clearances.")
}).refine(q=>q.split?!q.limits&&!q.box&&!q.spine&&!q.obstacles&&!q.walls&&!q.sizing&&!q.feed:!!q.box&&(!q.feed||!!q.sizing&&!q.spine),
  "Supply either one box with optional routing details or one split without routing details.");

export const supplySketchStudy = {
  input, single:true,
  note:"Use split for one area with several boxes. Give each duty including other pickups, maxCfm (null if unknown), and fixed assignments. Use keepOwner for owner-only constraints. Compare unchanged settings first. Give review for a sourced alternative. Then use box for one assigned discharge route. For duct_tree add elevations and inside profiles, use only terminal loads and reconcile full duty. Check offsets, fittings, access and final flex separately.",
  calculate(q:z.output<typeof input>) {
    if(q.split)return splitSupply(q.split,q.terminals);
    const box=q.box!;
    const sizing=q.sizing;
    const drops=new Map(sizing?.dropsFt);
    if(drops.size!==(sizing?.dropsFt?.length??0)||[...drops.keys()].some(id=>!q.terminals.some(t=>t.id===id)))
      throw Error("Use one vertical drop per measured assigned terminal.");
    const necks=new Map(sizing?.necks);
    if(necks.size!==(sizing?.necks?.length??0)||[...necks.keys()].some(id=>!q.terminals.some(t=>t.id===id)))
      throw Error("Use each measured terminal neck once and only for assigned devices.");
    const tree = compareSupplyGroup({...q,box},sizing ? runs=>{
      const fit=fitSupplyBranch(runs,sizing);
      return fit.state==="screened"?fit.penalty:1e6;
    }:undefined);
    if (tree.status === "hold") return {status:"hold", issues:tree.issues};
    // Run end stations replace repeated coordinates and a second list of leaves.
    const stations = new Map<string,number>([[box.xy.join(","),0]]);
    const leaves = new Map<string,string>();
    for (const t of tree.endpoints) leaves.set(t.xy.join(","), t.id);
    const runs = tree.runs.map((r,i)=>{
      const parent = stations.get(r.from.join(","));
      const end = r.to.join(",");
      if (parent===undefined || stations.has(end)) throw Error("Check the proposed supply tree.");
      stations.set(end,i+1);
      const terminal = leaves.get(end);
      return {parent,toFt:r.to,cfm:r.cfm,...(terminal ? {terminal} : {})};
    });
    const issues = [...tree.issues];
    if (runs.length > 48) issues.push("Over 48 sections. For duct_tree size subtrees and carry each full duty upstream once.");
    const fit=sizing?fitSupplyBranch(tree.runs,sizing):undefined;
    const header=fit?.state==="screened"&&sizing&&!q.spine?headerOption({...q,box,sizing},
      new Map(runs.flatMap((r,i)=>r.terminal?[[r.terminal,(fit.sections[i]![0] as number[])[0]!] as const]:[])),q.feed):undefined;
    if(q.limits){
      const conflicts=tree.runs.flatMap((r,i)=>{
        const width=fit?.state==="screened"?(fit.sections[i]![0] as number[])[0]!:0;
        return crossesLimit(q.limits,r.from,r.to,width/24)?[i+1]:[];
      });
      if(conflicts.length)return {status:"hold",issues:[...issues,"Fixed route enters a prohibited area on runs "+conflicts.join(", ")+". Replan before drafting."],...(header?.state==="concept"?{header}:{})};
      if(fit?.state!=="screened")issues.push("Centerlines only. Check full widths before drafting.");
    }
    const vertical:{terminal:string;dropFt:number;minRigidFt?:number;remainingFt:number}[]=[];
    if(fit?.state==="screened"){
      if(fit.outletTransition!==false)issues.push(fit.outletTransition?"Review the box discharge transition.":"Confirm discharge dimensions.");
      for(const [i,r] of runs.entries()){
        if(!r.terminal)continue;
        const neck=necks.get(r.terminal);
        const size=fit.sections[i]![0] as number[];
        const drop=drops.get(r.terminal);
        if(drop!==undefined){
          const remainingFt=drop-1.5*size[0]!/12;
          const limit=sizing?.maxFlexFt;
          vertical.push({terminal:r.terminal,dropFt:drop,remainingFt:Number(remainingFt.toFixed(4)),
            ...(limit===undefined?{}:{minRigidFt:Number(Math.max(0,drop-limit).toFixed(4))})});
          if(remainingFt<1-1e-7)issues.push("Check vertical room after the nominal turn at "+r.terminal+".");
          if(limit!==undefined && drop>limit+1e-7)issues.push("Allow rigid descent or lower the branch at "+r.terminal+" before flex.");
        }
        if(neck===undefined)issues.push("Confirm neck for "+r.terminal+".");
        else if(Math.abs(neck-size[0]!)>1e-5)issues.push("Check "+r.terminal+" neck "+neck+" in versus run "+size[0]+" in.");
      }
    }
    if(fit && fit.state!=="screened") issues.push("Sizing held. Check independent duty or available profiles.");
    if(fit?.state==="screened" && fit.tight.length) issues.push("Review straight lengths after fitting allowances.");
    return {status:"proposed",...(fit?{fit}:{}),...(header?{header}:{}),...(vertical.length?{vertical,
      verticalKey:"Signed drop in feet. Remaining after nominal 1.5D rigid turn. Minimum non-flex descent uses elevation only. Check actual developed flex length, fittings and access separately."}:{}),box:box.id,startFt:box.xy,runs,issues,
      scope:"Plan feet. Parent 0 is the outlet. Run ends are numbered from 1. CFM is downstream design demand. Size only after confirming full duty. No connection or clearance proof."};
  }
};

// Narrow the existing duct advice. This does not enable a new class of tasks.
export function supplySketchGuidance(s:string) {
  if (!ductRouteIntent(s) ||
      !/\b(?:hook|tie|(?:re)?connect(?:ing)?|(?:re)?rout(?:e|ing)|sketch|finish|extend|pick up|lay out)\b/i.test(s)) return "";
  const branch=/\b(?:supply|discharge)(?: air)? (?:branch(?:es)?|runouts?|drops?|outlets?)\b/i.test(s);
  const group=/\b(?:diffusers?|air devices?|supply registers?)\b/i.test(s) &&
    /\b(?:vavs?|atus?|terminal units?|box(?:es)?)\b/i.test(s);
  if (!(branch||group) || (!branch && /\b(?:returns?|exhausts?)\b/i.test(s) && !/\bsupply\b/i.test(s))) return "";
  return "Use supply_sketch for one box discharge and its assigned outlets before sizing with duct_tree. For one diffuser prefer directRound from the outlet without a side tap. For multiple diffusers prefer a straight capped header with independent side taps, at least 2 inches taller than side branches. Prefer short five-foot multiples, first tap at least 18 inches from outlet and clear of transition, opposing taps staggered a foot. Keep three inlet diameters straight after bends and transitions. Compare header against the fixed tree. If box movement is in scope, include feed in upstream-to-downstream order. Favor upstream placement on the service side and avoid immediate turns back. Use side takeoffs only. Allow room for bell mouths, balancing dampers and a foot of rigid duct. Prefer a common trunk over parallel long round runs. Provide serviceExclusions for trauma, resuscitation, operating and sterile rooms. Compare available feeds before choosing the lowest-cost accessible location. Measure the outlet transition and include transitionFt. Verify the box outlet remains connected after all taps are placed. Check flexStart even on runs with elbows. Verify flex paths stay within the partition and actual length limit. For upward outlets include sizing with known duty and available profiles. Include dropsFt from planned branch to collar and maxFlexFt when flex is intended. Supply limits with the building outline, measured columns, stairs, shafts, elevators, electrical, IT, TR, TDR, TSER, telephone and fire alarm rooms. Keep accessible ceilings preferable. Include local wall bands across doors when available. Check flagged short sections and partition overlaps before drafting. For a shared area, try split first to reconcile nearby outlets against each box duty and known maximum. Do not invent a missing limit. Continue independent groups.";
}
