import { z } from "zod";
import { supplyTargetCfm } from "../design/air_preferences.js";

// Inclusive upper bounds for ONE unmarked, low-pressure round branch. This
// is an office convention, not a capacity calculation or a code requirement.
// Never extrapolate the last row or turn a zero balance into a new device.
const bands=[[100,6],[200,8],[400,10],[600,12]] as const;
export function roundSize(cfm:number){
  return cfm>0?bands.find(([limit])=>cfm<=limit)?.[1]:undefined;
}

// ASHRAE Fundamentals 2025, ch. 21, IP equations 18, 19 and 21. Standard
// air and e=0.0003 ft, consistent with the straight duct friction chart.
// A device pressure sample is a different quantity. Do not combine them
// without an actual length, fitting losses and the correct pressure basis.
export function straightRoundRaw(cfm:number,diameterIn:number){
  return rigidSectionRaw(576*cfm/(Math.PI*diameterIn**2),diameterIn);
}

// For a rectangle use actual velocity and hydraulic diameter.
export function rigidSectionRaw(velocity:number,diameterIn:number){
  const re=8.5*diameterIn*velocity;
  const velocityFpm=velocity;
  if(re<4000)return {velocityFpm,frictionInWgPer100Ft:null};
  let reciprocalRoot=7;
  for(let i=0;i<16;i++)
    reciprocalRoot=-2*Math.log10(12*.0003/(3.7*diameterIn)+2.51*reciprocalRoot/re);
  const loss=1200*.075*(velocity/1097)**2/(diameterIn*reciprocalRoot**2);
  return {velocityFpm,frictionInWgPer100Ft:loss};
}

export function straightRound(cfm:number,diameterIn:number){
  const {velocityFpm,frictionInWgPer100Ft:loss}=straightRoundRaw(cfm,diameterIn);
  return {velocityFpm:Math.round(velocityFpm),frictionInWgPer100Ft:loss===null?null:Number(loss.toFixed(5))};
}

export const runoutGuide="For ordinary louvered ceiling supplies match the round neck and low-pressure runout per device. Use 6, 8, 10 and 12 in through 100, 200, 400 and 600 CFM respectively. Zero gets no outlet. Do not extend this table above 600. Preserve explicit drawing sizes, review discrepancies and check the actual schedule, throw, pressure and noise separately. Never resolve a conflict by silently adding a reducer.";

const ref=z.string().trim().min(1).max(160);
const dimension=z.strictObject({diameterIn:z.number().positive().max(120),ref});
const query=z.strictObject({
  id:z.string().trim().min(1).max(96).optional(),
  role:z.enum(["supply","return","exhaust"]),
  cfm:z.number().min(0).max(50000).describe("Flow at one final outlet. Do not send a room or main total here."),
  branch:dimension.optional().describe("Round size explicitly shown on the branch. Keep the drawing or measured reference."),
  neck:dimension.optional().describe("Verified round device neck. Never enter face or ceiling module dimensions.")
});
function review(q:z.output<typeof query>){
  if(!q.cfm)return {...q,action:"no_positive_duty",target:null};
  const suggested=roundSize(q.cfm);
  const diameterIn=q.branch?.diameterIn??suggested;
  const checks:string[]=[];
  if(!suggested)checks.push("beyond_round_branch_schedule");
  if(suggested&&q.branch&&q.branch.diameterIn!==suggested)checks.push("explicit_branch_differs_from_default");
  if(q.cfm>supplyTargetCfm&&q.role==="supply")checks.push("compare_multiple_supplies");
  if(!diameterIn)return {...q,action:"review",target:null,checks};
  const same=q.neck&&q.branch?diameterIn===q.neck.diameterIn:null;
  if(same===false)checks.push("resolve_runout_neck_mismatch");
  if(q.neck&&suggested&&q.neck.diameterIn!==suggested)checks.push("neck_differs_from_default");
  if(!q.neck&&q.role!=="supply")checks.push("verify_register_connection");
  const loss=straightRound(q.cfm,diameterIn);
  if(loss.frictionInWgPer100Ft===null)checks.push("outside_turbulent_screen");
  else if(loss.frictionInWgPer100Ft>.1)checks.push("above_friction_target");
  return {...q,action:checks.length?"review":"preliminary",target:{
    diameterIn,basis:q.branch?"explicit":"office",officeDiameterIn:suggested??null,
    preferredNeckIn:q.role==="supply"?diameterIn:null,observedMatch:same,
    neckMatchesOffice:q.neck&&suggested?q.neck.diameterIn===suggested:null,
    branchMatchesOffice:q.branch&&suggested?q.branch.diameterIn===suggested:null,...loss
  },checks};
}

export const runoutStudy={
  note:"Size or compare one final round branch per row, excluding mains, terminal inlets and special air patterns. "+runoutGuide+
    " For an unmarked round return or exhaust branch use the same sizes and verify its register connection separately. Friction is straight rigid duct at standard air only. Include flex, fittings and device losses separately.",
  input:query,calculate:review,maxBatch:20
};
export function runoutGuidance(text:string){
  if(!/\b(?:run[ -]?outs?|duct(?:work)?|round taps?|diffusers?|air (?:device|terminal)s?)\b/i.test(text)||
     !/\b(?:run[ -]?outs?|necks?|(?:branch|tap|duct) siz(?:es?|ing)|round taps?|reducers?|friction)\b/i.test(text)||
     /\b(?:hydronic|piping|plumbing)\b/i.test(text))return "";
  return "Use operator_design_study air_runout to compare per-device CFM, explicit branch sizes and round necks. For existing devices pass one air_runouts survey readOperationId at a time and check held rows. Use air_layout for room loads and type selection. "+runoutGuide+
    " Read the low-pressure branch table, units, project exceptions and actual family geometry first. Distinguish CFM from nearby GPM and preserve any explicitly dimensioned branch.";
}
