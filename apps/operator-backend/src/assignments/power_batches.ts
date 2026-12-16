import {createHash} from 'node:crypto';
import {readFileSync,statSync} from 'node:fs';
import {z} from 'zod';
import {trustedLocalExperimentHost} from './local_advisory_policy.js';
import type {assignmentKernelV2ForBinding} from './assignment_kernel_v2_factory.js';

const id=z.int().positive();
const label=z.string().min(1).max(120).regex(/^[A-Za-z0-9 _.,|:+()/&-]+$/);
const digest=z.string().regex(/^[a-f0-9]{64}$/);
const point=z.strictObject({x:z.number().min(-50000).max(50000),y:z.number().min(-50000).max(50000),
  aff:z.number().min(1).max(120),wall:id,comment:label,
  normal:z.tuple([z.number(),z.number()]).refine(([x,y])=>Math.abs(x*x+y*y-1)<=1e-6).optional()});
// Immutable switch settings for the named annotation profile only. The
// symbols have to be checked for these instance parameters in the actual
// document. A printed branch hint does not create or validate a circuit.
const graphics=z.strictObject({profile:z.literal('counter_54in'),aboveCounter:z.boolean(),
  emergency:z.boolean(),usb:z.boolean()});
const elevatedPoint=point.required({normal:true}).extend({graphics:graphics.optional()});
function plateParameters(p:z.infer<typeof point> & {graphics?:z.infer<typeof graphics>}){
  const common={Comments:p.comment};
  if(!p.graphics)return common;
  const g=p.graphics;
  return {...common,'Counter 54in':g.aboveCounter?'1':'0',Emergency:g.emergency?'1':'0',
    ...(g.usb?{'Text Side 1':'U'}:{})};
}
// Version 1 is retained for existing zero-datum fixtures. The model base
// and the symbol for each version 2 batch come only from the sealed study.
const groundStudy=z.strictObject({
  version:z.literal(1),requestHash:digest,processId:id,documentSession:z.string().min(1),
  path:z.string().min(1),fingerprint:digest,link:id,symbol:id,level:label,view:id,
  faceOrientation:z.literal('local_y_up').optional(),
  batches:z.array(z.array(point).min(1).max(60)).min(1).max(32)
});
const floorStudy=groundStudy.omit({symbol:true}).extend({
  version:z.literal(2),
  levelModelZFt:z.number().min(-50000).max(50000),
  faceOrientation:z.literal('local_y_up'),
  batches:z.array(z.strictObject({
    symbol:id,points:z.array(elevatedPoint).min(1).max(60)
  })).min(1).max(32)
});
const study=z.discriminatedUnion('version',[groundStudy,floorStudy]);

function batchFor(plan:z.infer<typeof study>,index:number){
  if(plan.version===1)return {symbol:plan.symbol,points:plan.batches[index],base:0};
  return {...plan.batches[index],base:plan.levelModelZFt};
}

const command=z.strictObject({method:z.literal('POST'),path:z.literal('/revit/place-families'),
  body:z.strictObject({power_plan:digest,batch:id,dryRun:z.boolean()})});
const hash=(s:string|Buffer)=>createHash('sha256').update(s).digest('hex');
type Owner=NonNullable<ReturnType<typeof assignmentKernelV2ForBinding>>;

// A backend-pinned local experiment. No caller-supplied paths, parameter maps,
// authorization, transaction options or alternate destinations.
export function registeredPowerPlan(owner:Owner,env=process.env,trusted=trustedLocalExperimentHost(env)){
  const file=env.OPERATOR_POWER_STUDY_PATH, pin=env.OPERATOR_POWER_STUDY_SHA256?.toLowerCase();
  if(!file||!pin||env.REVIT_OPERATOR_MODE!=='local'||!trusted)return;
  const {spec,current_binding:b}=owner.snapshot, target=owner.goal.work_budget;
  if(spec.execution_policy?.mode!=='local_advisory_v1'||spec.requested_effect!=='apply'||!target)return;
  try{
    if(statSync(file).size>1024*1024)return;
    const raw=readFileSync(file);
    if(hash(raw)!==pin)return;
    const plan=study.parse(JSON.parse(raw.toString('utf8')));
    if(hash(spec.source_user_request.trim())!==plan.requestHash||target.document_session_id!==plan.documentSession
      ||target.document_path!==plan.path||target.revit_process_id!==plan.processId
      ||b.document_fingerprint?.replace(/^sha256:/,'')!==plan.fingerprint)return;
    const key=hash(JSON.stringify([pin,b.session_id,b.assignment_id,b.run_id,b.generation]));
    return {key,plan};
  }catch{return;}
}

export function powerPlanGuidance(owner:Owner){
  const entry=registeredPowerPlan(owner);
  if(!entry)return [];
  const {key,plan}=entry;
  const example={tool:'revit_call_tool',arguments:{method:'POST',path:'/revit/place-families',
    body:{power_plan:key,batch:1,dryRun:true}}};
  const heights=plan.version===1?'at model Z 0 ft':`at model Z ${plan.levelModelZFt} ft`;
  const counts=plan.batches.map((_,index)=>{
    const {symbol,points}=batchFor(plan,index);
    return `${index+1} (${points.length} of symbol ${symbol})`;
  }).join(', ');
  return [`Registered architecture-derived power plan for this assignment. Linked wall hosts in link ${plan.link}, view ${plan.view}, level ${plan.level} ${heights}. Confirm this model elevation in the host before placing. Batch order is ${counts}. Call native__invoke exactly like ${JSON.stringify(example)}. This host expands each batch into ordinary bestEffort placements with duplicate checking before native admission. Set dryRun false for an authorized apply. Change only batch and dryRun. These are known wall-face points. The native projection limit is 0.01 ft in three dimensions. Check faceAxesVerified for points with pinned normals or local_y_up, and faceAxesPostCommitVerified after apply. Verify physical results independently, including host ID, level, coordinates and the served side. Hold shifted or unresolved positions and account for each once. Registration grants no write authority.`];
}

export function resolvePowerBatch(tool:string,args:Record<string,unknown>,lookup:()=>ReturnType<typeof registeredPowerPlan>){
  if(tool!=='revit_call_tool'||!args.body||typeof args.body!=='object'||!Object.hasOwn(args.body,'power_plan'))return args;
  const request=command.safeParse(args),entry=lookup();
  if(!request.success||!entry||request.data.body.power_plan!==entry.key)throw Error('power_plan_request_invalid');
  const {batch,dryRun}=request.data.body;
  return {...args,body:preparePowerBatch(entry.plan,batch,dryRun)};
}

// Pure input to native family placement. Useful for inspecting a sealed
// batch offline. No file access, authority, command routing or dispatch.
export function preparePowerBatch(input:unknown,batch:number,dryRun:boolean){
  const plan=study.parse(input);
  id.parse(batch);
  z.boolean().parse(dryRun);
  if(batch>plan.batches.length)throw Error('power_plan_batch_out_of_range');
  const {symbol,points,base}=batchFor(plan,batch-1);
  return {familySymbolId:symbol,levelName:plan.level,viewId:plan.view,
    behavior:'bestEffort',dryRun,idempotency:{enabled:true,toleranceFt:0.01},
    instances:points.map(p=>({x:p.x,y:p.y,z:base+p.aff/12,coordinateMode:'absolute_model',maxHostProjectionFt:0.01,
      ...(plan.faceOrientation?{faceOrientation:plan.faceOrientation}:{}),
      ...(p.normal?{expectedFaceNormal:[...p.normal,0]}:{}),
      hostElementId:plan.link,linkedHostElementId:p.wall,parameters:plateParameters(p)}))};
}
