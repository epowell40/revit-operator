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
const study=z.strictObject({
  version:z.literal(1),requestHash:digest,processId:id,documentSession:z.string().min(1),
  path:z.string().min(1),fingerprint:digest,link:id,symbol:id,level:label,view:id,
  faceOrientation:z.literal('local_y_up').optional(),
  batches:z.array(z.array(point).min(1).max(60)).min(1).max(32)
});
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
  return [`Registered architecture-derived power plan for this assignment. Linked wall hosts in link ${plan.link}, symbol ${plan.symbol}, view ${plan.view}, level ${plan.level}. Batches 1 through ${plan.batches.length} in order have counts ${plan.batches.map(b=>b.length).join(',')}. Call native__invoke exactly like ${JSON.stringify(example)}. This host expands each batch into ordinary bestEffort placements with duplicate checking before native admission. Set dryRun false for an authorized apply. Change only batch and dryRun. These are known wall-face points. The native projection limit is 0.01 ft in three dimensions. Check faceAxesVerified for points with pinned normals or local_y_up, and faceAxesPostCommitVerified after apply. Verify physical results independently, including host ID, level, coordinates and the served side. Hold shifted or unresolved positions and account for each once. Registration grants no write authority.`];
}

export function resolvePowerBatch(tool:string,args:Record<string,unknown>,lookup:()=>ReturnType<typeof registeredPowerPlan>){
  if(tool!=='revit_call_tool'||!args.body||typeof args.body!=='object'||!Object.hasOwn(args.body,'power_plan'))return args;
  const request=command.safeParse(args),entry=lookup();
  if(!request.success||!entry||request.data.body.power_plan!==entry.key)throw Error('power_plan_request_invalid');
  const {batch,dryRun}=request.data.body, {plan}=entry, points=plan.batches[batch-1];
  if(!points)throw Error('power_plan_batch_out_of_range');
  return {...args,body:{familySymbolId:plan.symbol,levelName:plan.level,viewId:plan.view,
    behavior:'bestEffort',dryRun,idempotency:{enabled:true,toleranceFt:0.01},
    instances:points.map(p=>({x:p.x,y:p.y,z:p.aff/12,coordinateMode:'absolute_model',maxHostProjectionFt:0.01,
      ...(plan.faceOrientation?{faceOrientation:plan.faceOrientation}:{}),
      ...(p.normal?{expectedFaceNormal:[...p.normal,0]}:{}),
      hostElementId:plan.link,linkedHostElementId:p.wall,parameters:{Comments:p.comment}}))}};
}
