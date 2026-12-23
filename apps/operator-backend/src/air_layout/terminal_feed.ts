import { z } from "zod";
import { straightRoundRaw } from "./runout.js";

const ref=z.string().trim().min(1).max(160);
const diameter=z.number().min(1).max(120);
const length=z.number().nonnegative().max(5000);
const defaultFpm=1500,defaultFriction=.18;
const query=z.strictObject({
  id:z.string().trim().min(1).max(80),
  designCfm:z.number().positive().max(200000).describe("Maximum design airflow through this terminal, including any higher heating requirement."),
  designRef:ref.describe("Schedule, approved air balance or other stated design source. Never substitute a partially connected load."),
  inletIn:diameter.describe("Measured or selected round inlet diameter in inches."),
  runFt:length.describe("Centerline from takeoff to terminal, including offsets and fitting lengths. Omit the shared main."),
  straightFt:length.optional().describe("Uninterrupted matching rigid straight at terminal, downstream of the last fitting, in feet. Omit if unverified."),
  currentFeedIn:diameter.optional().describe("Measured round size upstream of the final transition, if uniform."),
  sizesIn:z.array(diameter).min(1).max(32).optional().describe("Available upstream round sizes. Default even diameters 4 to 36 in."),
  basis:z.enum(["friction","velocity","both"]).default("both"),
  maxFriction:z.number().positive().max(5).default(defaultFriction),
  maxFpm:z.number().positive().max(10000).default(defaultFpm),
  straightD:z.number().positive().max(40).default(3).describe("Project or manufacturer minimum straight inlet length in inlet diameters."),
  longD:z.number().positive().max(100).default(6).describe("Size the upstream feed separately when length exceeds this many inlet diameters.")
});
type Item=z.output<typeof query>;
const show=(v:number)=>Number(v.toFixed(6));
function screen(q:Item,diameterIn:number){
  const {velocityFpm:v,frictionInWgPer100Ft:f}=straightRoundRaw(q.designCfm,diameterIn);
  const velocityOk=v<=q.maxFpm,frictionOk=f===null?null:f<=q.maxFriction;
  const fits=q.basis==="velocity"?velocityOk:q.basis==="friction"?frictionOk:velocityOk&&frictionOk;
  return {diameterIn,fpm:show(v),friction:f===null?null:show(f),velocityOk,frictionOk,fits};
}
function review(q:Item){
  if(q.straightFt!==undefined&&q.straightFt>q.runFt)throw Error("Matching inlet straight exceeds total feed length.");
  const minStraightFt=q.inletIn*q.straightD/12;
  const long=q.runFt>q.inletIn*q.longD/12;
  const available=q.sizesIn??Array.from({length:17},(_,i)=>4+2*i);
  const inlet=screen(q,q.inletIn);
  const current=q.currentFeedIn===undefined?null:screen(q,q.currentFeedIn);
  // Do not propose a neck-down followed by an expansion at the terminal.
  const suggested=long?Array.from(new Set(available)).sort((a,b)=>a-b)
    .filter(d=>d>=q.inletIn).map(d=>screen(q,d)).find(d=>d.fits===true)??null:inlet;
  const checks:string[]=[];
  if(q.runFt<minStraightFt)checks.push("make_room_for_straight_inlet");
  else if(q.straightFt===undefined)checks.push("verify_final_rigid_straight");
  else if(q.straightFt<minStraightFt)checks.push("short_final_rigid_straight");
  if(!suggested)checks.push("no_verified_available_size");
  if(suggested&&suggested.diameterIn!==q.inletIn){
    checks.push("verify_transition_space_before_final_straight");
    if(q.runFt<=minStraightFt)checks.push("no_upstream_transition_space");
  }
  if(!long&&inlet.fits!==true)checks.push("check_short_connection_exception");
  if(current&&current.diameterIn<q.inletIn)checks.push("feed_smaller_than_inlet");
  if(long&&current&&current.fits!==true)checks.push("check_existing_feed_criteria");
  if(q.straightFt===q.runFt&&current&&current.diameterIn!==q.inletIn)
    checks.push("length_conflicts_with_differing_feed_size");
  const relaxedFrom={
    ...(q.maxFpm>defaultFpm?{maxFpm:defaultFpm}:{}),
    ...(q.maxFriction>defaultFriction?{maxFriction:defaultFriction}:{})
  };
  return {id:q.id,designCfm:q.designCfm,designRef:q.designRef,runFt:q.runFt,
    ...(Object.keys(relaxedFrom).length?{relaxedFrom}:{}),
    basis:q.basis,maxFpm:q.maxFpm,maxFriction:q.maxFriction,
    long,longD:q.longD,inlet,minStraightFt:show(minStraightFt),straightFt:q.straightFt??null,
    current,suggested,checks};
}

export const terminalFeedStudy={
  note:"One medium-pressure round terminal feed per row. Design at the stated duty. Default screening uses both 0.18 in. w.g. per 100 ft and 1,500 fpm. Choose friction or velocity alone when directed. Beyond six inlet diameters, size upstream separately and allow a transition before the final three straight diameters at inlet size. These are preliminary office preferences. Check project criteria, physical fitting space and manufacturer instructions. Straight rigid duct at standard air only, 0.0003 ft roughness. Null friction indicates an unsupported Reynolds number. No fitting, flex or device loss included. An existing adequate larger run need not be downsized.",
  input:query,calculate:review,maxBatch:12
};
