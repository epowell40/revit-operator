import {fileURLToPath} from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {createDesktopPdfSaveBoundary,type DesktopPdfObserver} from '../src/assignments/desktop_pdf_save_boundary.js';
import {registerDesktopPdfHost,revokeDesktopPdfHost} from '../src/assignments/desktop_pdf_host_authority.js';
import {createAssignmentKernelForGoalV2,assignmentSpecFromGoalV2} from '../src/assignments/assignment_kernel_v2_factory.js';
import {getAssignmentKernelSnapshotV2,appendCurrentAssignmentKernelEventV2,createAssignmentKernelV2} from '../src/assignments/assignment_kernel_v2_store.js';
import {openAssignmentKernelOperationV2,markAssignmentKernelOperationDispatchStartedV2,settleAssignmentKernelOperationV2} from '../src/assignments/assignment_kernel_v2_execution.js';
import {DESKTOP_PDF_SAVE,pendingDesktopPdfSaves,selectDesktopPdfArtifact,type DesktopPdfReceipt} from '../src/domain/assignment-kernel/desktop_pdf_save.js';
import {createGoal,getGoal,getGoalStoragePath,__testOnlyResetGoalListCache} from '../src/goals/service.js';
import {storeEvidence} from '../src/evidence/evidence_store.js';
import {deriveAssignmentOutcomeV2} from '../src/domain/assignment-kernel/outcome.js';
import {resultObservationEligibilityV2} from '../src/domain/assignment-kernel/result_delivery.js';
import {buildAssignmentResultDeliveryV2} from '../src/assignments/assignment_kernel_v2_result_delivery.js';
import {deriveAndSettleAssignmentKernelV2} from '../src/assignments/assignment_kernel_v2_lifecycle.js';
import {manageAssignmentWorkPlan} from '../src/assignments/assignment_work_plan.js';
import {pendingWorkPlanArtifactsV2} from '../src/domain/assignment-kernel/work_plan.js';
import {runWithRequestContext} from '../src/request_context.js';
import {createOperatorBackendAuth} from '../src/operator_backend_auth.js';
import {projectExecutionContinuation} from '../src/assignments/execution_continuation.js';
const sourceDesktop=new URL('../../operator-desktop/',import.meta.url);
const desktopRoot=fs.existsSync(new URL('server.js',sourceDesktop))?sourceDesktop:new URL('../../../operator-desktop/',import.meta.url);
const reports=await import(new URL('work_report.mjs',desktopRoot).href);
import {createDesktopPdfHostRoute} from '../src/assignments/desktop_pdf_host_route.js';
import {signDesktopHostRequest} from '@revitoperator/assignment-kernel-v2-contracts/desktop-host-channel';
import {runInNewContext} from 'node:vm';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';
const {createDesktopPdfHostClient}=await import(new URL('desktop_pdf_host_client.mjs',desktopRoot).href);
const {createDesktopInputAuthority}=await import(new URL('desktop_input_authority.mjs',desktopRoot).href);

async function workspace(fn:(root:string)=>Promise<void>){
 const before=process.env.OPERATOR_WORKSPACE_ROOT,root=fs.mkdtempSync(path.join(os.tmpdir(),'desktop-pdf-journal-'));
 process.env.OPERATOR_WORKSPACE_ROOT=root;__testOnlyResetGoalListCache();
 try{await fn(root);}finally{__testOnlyResetGoalListCache();if(before===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;else process.env.OPERATOR_WORKSPACE_ROOT=before;
 assert(root.startsWith(os.tmpdir()+path.sep));fs.rmSync(root,{recursive:true,force:true});}
}
function fixture(root:string,policySatisfiedFixture=false,resultDeliveryRequired=false,advisory=false){
 const goal=createGoal({title:'Save reviewed PDF',objective:'Save and independently verify the edited PDF.',acceptance_criteria:['Current PDF saved and read back'],status:'active',
 related_session_id:'desktop-test',created_by:'host-test',work_budget:{requested_effect:'apply',document_fingerprint:'native-untouched'}});
 if(policySatisfiedFixture||advisory){
  const spec=assignmentSpecFromGoalV2({goal,run_id:'desktop-test-run'});
  // Isolate the save completion barrier with all OTHER criteria explicitly
  // admitted as policy-evaluated fixture conditions. No production spec edits.
  createAssignmentKernelV2(goal.id,{...spec,result_delivery_required:resultDeliveryRequired,work_plan_required:false,
   ...(advisory?{execution_policy:{mode:'local_advisory_v1' as const,selected_by:'trusted_local_host' as const,session_id:spec.binding.session_id,document_fingerprint:spec.binding.document_fingerprint!,max_turns:4,max_provider_calls:20,max_operations:100,max_total_tokens:100000,max_wall_clock_ms:600000}}:{}),
   criteria:spec.criteria.map(c=>({...c,semantic_fact_requirements:[],evidence_policy:c.evidence_policy?{...c.evidence_policy,required_fact_ids:[]}:undefined}))});
 }else createAssignmentKernelForGoalV2({goal,run_id:'desktop-test-run'});
 const binding=getAssignmentKernelSnapshotV2(goal.id)!.current_binding;
 const token=registerDesktopPdfHost(binding,'test-observer','scope-1',()=>{});
 const destination=path.join(root,goal.id+'-new-result.pdf'),bytes=Buffer.from('%PDF-1.7\nsynthetic isolated file bytes');
 const intent={host_id:'test-observer',scope_id:'scope-1',document_observation_id:'observed-synthetic-tab',destination_key:destination,source_sha256:'e'.repeat(64),artifact_role:'checked-markup'};
 let saves=0,proof:DesktopPdfReceipt|undefined;
 const observer:DesktopPdfObserver={
  async prepareSave(){return {intent,destination_absent:!fs.existsSync(destination) as true};},
  async save(i,id,guard){guard();saves++;assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.operations[id].dispatch_authority,'desktop_host');
   assert(getAssignmentKernelSnapshotV2(goal.id)!.unresolved_unknown_operation_ids.includes(id),'unknown durable before input');
   fs.writeFileSync(destination,bytes,{flag:'wx'});
   proof={schema:'operator.desktop-pdf-receipt.v1',save:{intent:i,operation_id:id,observation_id:'save-observed',sequence:1,completed:true,pending_dialog:false,editor_dirty:false,
    file:{identity:'fixture-file-id',key:destination,sha256:createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length}}};
   return {receipt:proof,bytes};},
  async readback(){if(!proof)throw Error('positive save observation absent');return {receipt:{...proof,readback:{observation_id:'reopened-observation',sequence:2,reopened:{...proof.save.file},content_verified:true}},bytes:fs.readFileSync(destination)};}
 };
 return {goal,binding,token,intent,observer,destination,bytes,get saves(){return saves;},get proof(){return proof;},boundary:createDesktopPdfSaveBoundary(token,observer)};
}
test('actor JSON cannot register admission authority; missing observer fails before input',()=>workspace(async root=>{
 const f=fixture(root),s=getAssignmentKernelSnapshotV2(f.goal.id)!;
 for(const token of [undefined,{},JSON.parse(JSON.stringify(f.token)),{host_id:'test-observer',scope_id:'scope-1',trusted:true}])
  assert.throws(()=>openAssignmentKernelOperationV2({snapshot:s,controller_request_id:'a',provider_turn_id:'b',capability_id:DESKTOP_PDF_SAVE,classified_effect:'apply',arguments:{desktop_pdf_intent:f.intent}},token),/host_authority/);
 assert.equal(f.saves,0);assert.equal(Object.keys(getAssignmentKernelSnapshotV2(f.goal.id)!.operations).length,0);
}));
test('durable save plus independent readback selects exact artifact; save alone cannot close out',()=>workspace(async root=>{
 const f=fixture(root),saved=await f.boundary.save(f.binding,'first'),id=saved.result.operation_id;
 assert.equal(saved.snapshot.operations[id].persistent_effect,'applied');assert.deepEqual(pendingDesktopPdfSaves(saved.snapshot),[id]);
 assert.equal(selectDesktopPdfArtifact(saved.snapshot,id),null);
 __testOnlyResetGoalListCache();assert.deepEqual(pendingDesktopPdfSaves(getAssignmentKernelSnapshotV2(f.goal.id)!),[id]);
 const verified=await f.boundary.readback(f.binding,id,'read-1');assert.equal(verified?.save.file.sha256,f.proof!.save.file.sha256);
 __testOnlyResetGoalListCache();assert.deepEqual(pendingDesktopPdfSaves(getAssignmentKernelSnapshotV2(f.goal.id)!),[]);
 assert.equal(f.boundary.select(f.binding,id)?.readback?.observation_id,'reopened-observation');assert.equal(f.saves,1);
 await assert.rejects(()=>f.boundary.save(f.binding,'first'),/collision|replay|repeat/);assert.equal(f.saves,1);
}));
test('preexisting same-name/same-byte artifact is content only, not a current save',()=>workspace(async root=>{
 const f=fixture(root);fs.writeFileSync(f.destination,f.bytes);
 await assert.rejects(()=>f.boundary.save(f.binding,'collision'),/destination_collision/);
 assert.equal(f.saves,0);assert.equal(Object.keys(getAssignmentKernelSnapshotV2(f.goal.id)!.operations).length,0);
}));
test('pending overwrite after possible input remains unknown; old bytes cannot satisfy readback',()=>workspace(async root=>{
 const f=fixture(root),original=f.observer.save;
 f.observer.save=async(...args)=>{const r=await original(...args);return {...r,receipt:{...r.receipt,save:{...r.receipt.save,pending_dialog:true}} as any};};
 await assert.rejects(()=>f.boundary.save(f.binding,'pending'),/proof_required/);
 let s=getAssignmentKernelSnapshotV2(f.goal.id)!,id=Object.keys(s.operations)[0];assert.deepEqual(s.unresolved_unknown_operation_ids,[id]);
 f.observer.readback=async()=>({receipt:{...f.proof!,save:{...f.proof!.save,completed:false},readback:{observation_id:'file-only',sequence:2,reopened:f.proof!.save.file,content_verified:true}} as any,bytes:f.bytes});
 await assert.rejects(()=>f.boundary.readback(f.binding,id,'bad-read'),/proof_required/);
 s=getAssignmentKernelSnapshotV2(f.goal.id)!;assert.equal(selectDesktopPdfArtifact(s,id),null);assert(s.unresolved_unknown_operation_ids.includes(id));
}));
test('lost acknowledgment survives restart and reconciles from positive host save/readback without replay',()=>workspace(async root=>{
 const f=fixture(root),original=f.observer.save;
 f.observer.save=async(...args)=>{await original(...args);throw Error('lost acknowledgment');};
 await assert.rejects(()=>f.boundary.save(f.binding,'lost'),/lost acknowledgment/);
 __testOnlyResetGoalListCache();const s=getAssignmentKernelSnapshotV2(f.goal.id)!,id=s.unresolved_unknown_operation_ids[0];
 assert.equal(s.operations[id].result?.status,'failed_after_dispatch');assert.equal(f.saves,1);
 const fresh=createDesktopPdfSaveBoundary(registerDesktopPdfHost(f.binding,'test-observer','scope-1',()=>{}),f.observer);
 assert(await fresh.readback(f.binding,id,'reconcile'));
 __testOnlyResetGoalListCache();const after=getAssignmentKernelSnapshotV2(f.goal.id)!;
 assert.equal(after.operations[id].result?.status,'failed_after_dispatch','original failure is immutable');
 assert.equal(after.operations[id].persistent_effect,'applied');assert.equal(f.saves,1);assert.equal(after.outcome,'active','save is not the whole workflow');
}));
test('crash-prefix replay from the real durable store leaves dispatched save unknown until independent proof',()=>workspace(async root=>{
 const f=fixture(root),saved=await f.boundary.save(f.binding,'crash'),id=saved.result.operation_id,file=getGoalStoragePath(f.goal.id)!;
 const record=JSON.parse(fs.readFileSync(file,'utf8')),events=record.assignment_kernel_v2.events;
 const boundary=events.findIndex((e:any)=>e.event_type==='desktop_pdf_save_dispatch_started');assert(boundary>=0);
 // Reconstruct the exact durable prefix a process death before ack would leave.
 record.assignment_kernel_v2.events=events.slice(0,boundary+1);fs.writeFileSync(file,JSON.stringify(record));__testOnlyResetGoalListCache();
 const crashed=getAssignmentKernelSnapshotV2(f.goal.id)!;assert.equal(crashed.operations[id].result,undefined);assert(crashed.unresolved_unknown_operation_ids.includes(id));
 assert(await f.boundary.readback(f.binding,id,'after-restart'));assert.equal(f.saves,1);
}));
test('revocation after input retains unknown accounting; Pause before admission emits nothing',()=>workspace(async root=>{
 const f=fixture(root),original=f.observer.save;
 f.observer.save=async(...args)=>{const r=await original(...args);revokeDesktopPdfHost(f.token);return r;};
 await assert.rejects(()=>f.boundary.save(f.binding,'revoked'),/revoked/);
 assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.unresolved_unknown_operation_ids.length,1);
 const g=fixture(root);appendCurrentAssignmentKernelEventV2({goal_id:g.goal.id,binding:g.binding,event_id:'pause',actor:'authenticated-user',body:{event_type:'execution_control_requested',action:'pause',command_id:'pause',expected_command_id:null}});
 await assert.rejects(()=>g.boundary.save(g.binding,'paused'),/control_not_ready/);assert.equal(g.saves,0);
}));
test('foreign readback bytes cannot settle a saved artifact',()=>workspace(async root=>{
 const f=fixture(root),saved=await f.boundary.save(f.binding,'bytes'),id=saved.result.operation_id,original=f.observer.readback;
 f.observer.readback=async(...args)=>({...await original(...args),bytes:Buffer.from('other')});
 await assert.rejects(()=>f.boundary.readback(f.binding,id,'wrong-bytes'),/bytes_mismatch/);
 assert.deepEqual(pendingDesktopPdfSaves(getAssignmentKernelSnapshotV2(f.goal.id)!),[id]);
}));
test('a later failed readback cannot fall back to earlier positive artifact proof',()=>workspace(async root=>{
 const f=fixture(root),saved=await f.boundary.save(f.binding,'latest-read'),id=saved.result.operation_id;
 assert(await f.boundary.readback(f.binding,id,'first-positive'));
 const read=f.observer.readback;
 f.observer.readback=async(...args)=>({...await read(...args),bytes:Buffer.from('changed after verification')});
 await assert.rejects(()=>f.boundary.readback(f.binding,id,'later-negative'),/bytes_mismatch/);
 assert.equal(f.boundary.select(f.binding,id),null);
 assert.deepEqual(pendingDesktopPdfSaves(getAssignmentKernelSnapshotV2(f.goal.id)!),[id]);
}));
test('Pause during preparation and stale scope reject before any input',()=>workspace(async root=>{
 const f=fixture(root),prepare=f.observer.prepareSave;
 f.observer.prepareSave=async(...args)=>{const value=await prepare(...args);appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'pause-during-prepare',actor:'authenticated-user',body:{event_type:'execution_control_requested',action:'pause',command_id:'pause2',expected_command_id:null}});return value;};
 await assert.rejects(()=>f.boundary.save(f.binding,'race'),/control_not_ready/);assert.equal(f.saves,0);
 const g=fixture(root);const wrong=createDesktopPdfSaveBoundary(registerDesktopPdfHost(g.binding,'test-observer','foreign-scope',()=>{}),g.observer);
 await assert.rejects(()=>wrong.save(g.binding,'scope'),/intent_invalid/);assert.equal(g.saves,0);
}));
test('native/MCP apply rules remain closed; desktop requires its dedicated dispatch boundary',()=>workspace(async root=>{
 const f=fixture(root),snapshot=getAssignmentKernelSnapshotV2(f.goal.id)!;
 const lease=openAssignmentKernelOperationV2({snapshot,controller_request_id:'probe',provider_turn_id:'host',capability_id:DESKTOP_PDF_SAVE,classified_effect:'apply',arguments:{desktop_pdf_intent:f.intent}},f.token);
 markAssignmentKernelOperationDispatchStartedV2(lease);
 assert.throws(()=>appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'fake-native',actor:'native-host',body:{event_type:'native_dispatch_recorded',operation_id:lease.operation_id}}),/native_dispatch_forbidden/);
 assert.throws(()=>appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'fake-mcp',actor:'mcp',body:{event_type:'operation_dispatch_recorded',authority:'mcp',operation_id:lease.operation_id}}),/non_native_mutation_dispatch_forbidden/);
 assert.equal(f.saves,0);assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.operations[lease.operation_id].dispatch_state,'dispatching');
}));
test('evidence writer failure recovers existing Observation without another save',()=>workspace(async root=>{
 const f=fixture(root);let failures=1;
 const boundary=createDesktopPdfSaveBoundary(f.token,f.observer,{storeEvidence:(...args)=>{if(failures-->0)throw Error('simulated disk failure');return storeEvidence(...args);}});
 await assert.rejects(()=>boundary.save(f.binding,'retain'),/simulated disk failure/);
 const id=Object.keys(getAssignmentKernelSnapshotV2(f.goal.id)!.operations)[0];
 assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.operations[id].settlement_state,'retaining_observation');
 assert.equal(selectDesktopPdfArtifact(getAssignmentKernelSnapshotV2(f.goal.id)!,id),null);
 __testOnlyResetGoalListCache();assert(await boundary.readback(f.binding,id,'recover-observation'));assert.equal(f.saves,1);
}));
test('same readback request recovers committed result/Observation before reconciliation without new observation or input',()=>workspace(async root=>{
 for(const retainObservation of [true,false]){
  const f=fixture(root),save=f.observer.save;f.observer.save=async(...args)=>{await save(...args);throw Error('ack lost');};
  await assert.rejects(()=>f.boundary.save(f.binding,'interrupted'),/ack lost/);
  const id=getAssignmentKernelSnapshotV2(f.goal.id)!.unresolved_unknown_operation_ids[0];assert(await f.boundary.readback(f.binding,id,'same-read'));
  const file=getGoalStoragePath(f.goal.id)!,record=JSON.parse(fs.readFileSync(file,'utf8')),events=record.assignment_kernel_v2.events;
  const reconciliation=events.findIndex((e:any)=>e.event_type==='reconciliation_recorded');assert(reconciliation>0);
  record.assignment_kernel_v2.events=events.slice(0,reconciliation-(retainObservation?0:1));
  fs.writeFileSync(file,JSON.stringify(record));__testOnlyResetGoalListCache();
  f.observer.readback=async()=>{throw Error('must reuse durable readback proof');};
  assert(await f.boundary.readback(f.binding,id,'same-read'));assert.equal(f.saves,1);
  assert(await f.boundary.readback(f.binding,id,'same-read'));
  assert.equal((getGoal(f.goal.id)!.assignment_kernel_v2 as any).events.filter((e:any)=>e.event_type==='reconciliation_recorded').length,1);
 }
}));
test('pending save blocks success only, preserving hard failure, input and review precedence',()=>workspace(async root=>{
 const f=fixture(root),saved=await f.boundary.save(f.binding,'precedence'),s=saved.snapshot;
 assert.equal(deriveAssignmentOutcomeV2({...s,pending_input_variable_ids:['missing']}),'awaiting_user_input');
 assert.equal(deriveAssignmentOutcomeV2({...s,pending_review_ids:['review']}),'awaiting_user_review');
 assert.equal(deriveAssignmentOutcomeV2({...s,progress_blocker:{code:'blocked'} as any}),'blocked');
 assert.equal(deriveAssignmentOutcomeV2({...s,provider_budget_exhausted:true}),'failed');
 assert.equal(deriveAssignmentOutcomeV2({...s,execution_failure_ids:['failure'],execution_failures:{failure:{error_class:'provider'} as any}}),'failed');
 const criteria=s.spec.criteria.map((c,i)=>({...c,required:true}));
 const passing={...s,spec:{...s.spec,criteria,result_delivery_required:false,work_plan_required:false},criteria:Object.fromEntries(criteria.map(c=>[c.criterion_id,{criterion_id:c.criterion_id,status:'pass',basis:'desired_state_equivalence'}]))} as any;
 assert.notEqual(deriveAssignmentOutcomeV2(passing),'complete');
 passing.spec.criteria.push({...criteria[0],criterion_id:'failed'});passing.criteria.failed={criterion_id:'failed',status:'failed'};
 assert.equal(deriveAssignmentOutcomeV2(passing),'active','complete_with_issues also needs the saved artifact');
}));
test('closeout and unproved reconciliation cannot bypass current save/readback',()=>workspace(async root=>{
 const f=fixture(root),saved=await f.boundary.save(f.binding,'closeout'),id=saved.result.operation_id;
 assert.throws(()=>appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'early-closeout',actor:'operator-work-plan',body:{event_type:'review_requested',review_id:'review',work_unit_ids:[],reason:'done',completion_proposal:{} as any}}),/desktop_pdf_readback_pending/);
 const g=fixture(root),save=g.observer.save;g.observer.save=async(...args)=>{await save(...args);throw Error('ack lost');};
 await assert.rejects(()=>g.boundary.save(g.binding,'unknown'),/ack lost/);
 const unknown=getAssignmentKernelSnapshotV2(g.goal.id)!.unresolved_unknown_operation_ids[0];
 assert.throws(()=>appendCurrentAssignmentKernelEventV2({goal_id:g.goal.id,binding:g.binding,event_id:'fake-reconcile',actor:'desktop-pdf-host',body:{event_type:'reconciliation_recorded',operation_id:unknown,resolved_effect:'applied',observation_ids:[]}}),/reconciliation_proof_required/);
 assert.equal(selectDesktopPdfArtifact(getAssignmentKernelSnapshotV2(f.goal.id)!,id),null);
}));
test('real canonical non-advisory completion is possible only after save and independent readback',()=>workspace(async root=>{
 const f=fixture(root,true),saved=await f.boundary.save(f.binding,'positive-completion'),id=saved.result.operation_id;
 for(const criterion of saved.snapshot.spec.criteria)appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'policy:'+criterion.criterion_id,actor:'test-policy-evaluator',body:{event_type:'criterion_evaluated',evaluation:{criterion_id:criterion.criterion_id,status:'pass',basis:'policy',supporting_operation_ids:[],supporting_facts:[],evaluator_authority:criterion.accepted_evaluator_authority_ids[0],reason:'All other admitted fixture conditions satisfied',evaluated_at:new Date().toISOString()}}});
 assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.outcome,'active','save alone cannot complete');
 assert.throws(()=>appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'premature-terminal',actor:'test',body:{event_type:'assignment_terminal',outcome:'complete',reason:'premature'}}),/terminal_outcome_invalid/);
 assert(await f.boundary.readback(f.binding,id,'positive-readback'));
 assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.outcome,'complete');
 appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'verified-terminal',actor:'test',body:{event_type:'assignment_terminal',outcome:'complete',reason:'Save and independent readback verified; other fixture conditions satisfied'}});
 __testOnlyResetGoalListCache();assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.terminal,true);
}));

function positiveProof(proof:DesktopPdfReceipt):DesktopPdfReceipt {
 const save={...proof.save};delete save.editor_dirty;
 save.persistence={kind:'save_as_new_destination',dispatch_observation_id:'save-dispatched',completed_observation_id:save.observation_id,destination_was_absent:true,overwrite_confirmed:false};
 return {...proof,save,...(proof.readback?{readback:{...proof.readback,persistence:{kind:'normal_close_reopen' as const,
   close_observation_id:'closed-without-discard',reopen_observation_id:proof.readback.observation_id,discard_used:false as const,pending_dialog:false as const,
   source_text_verified:true as const,completion_annotations_verified:true as const}}}:{})};
}
test('positive new-destination save and non-discard reopen need no invented dirty flag',()=>workspace(async root=>{
 const f=fixture(root),save=f.observer.save,read=f.observer.readback;
 f.intent.source_sha256=createHash('sha256').update(f.bytes).digest('hex');
 f.observer.save=async(...args)=>{const o=await save(...args);return {...o,receipt:positiveProof(o.receipt)};};
 f.observer.readback=async(...args)=>{const o=await read(...args);return {...o,receipt:positiveProof(o.receipt)};};
 const result=await f.boundary.save(f.binding,'positive-basis'),id=result.result.operation_id;
 assert.equal(result.result.desktop_pdf_receipt!.save.editor_dirty,undefined);
 assert.equal(f.boundary.select(f.binding,id),null);
 const verified=await f.boundary.readback(f.binding,id,'positive-reopen');assert(verified);
 assert.equal(verified.save.file.sha256,verified.save.intent.source_sha256,'identical bytes are legitimate with positive current save/reopen provenance');
 f.observer.readback=async(...args)=>{const o=await read(...args),receipt=positiveProof(o.receipt);(receipt.readback!.persistence as any).discard_used=true;return {...o,receipt};};
 await assert.rejects(()=>f.boundary.readback(f.binding,id,'discarded'),/proof_required/);
 assert.equal(f.boundary.select(f.binding,id),null,'new failed read invalidates old proof');
}));
test('host transport authenticates scope revision and rejects unsigned, tampered and replayed commands',()=>workspace(async root=>{
 const f=fixture(root),token='synthetic-channel-key-32-bytes-long',route=createDesktopPdfHostRoute(token);
 const base={binding:f.binding,host_id:'test-observer',scope_id:'scope-1',scope_revision:1,action:'register'};
 assert.throws(()=>route(base),/authentication_required/);
 const signed:any=signDesktopHostRequest(token,base);assert(route(signed));assert.throws(()=>route(signed),/replay/);
 const forged:any=signDesktopHostRequest(token,structuredClone(base));forged.payload.scope_revision=2;assert.throws(()=>route(forged),/authentication_required/);
 const call=(action:string,extra:any={})=>route(signDesktopHostRequest(token,{...base,action,...extra}));
 assert.throws(()=>call('save_begin',{request_id:'bad-scope',prepared:{intent:f.intent,destination_absent:true}}),/intent_scope_mismatch/);
 const intent={...f.intent,scope_revision:1};
 const begun:any=call('save_begin',{request_id:'bound',prepared:{intent,destination_absent:true}});
 assert(call('save_guard',{operation_id:begun.operation_id}));
 call('save_finish',{operation_id:begun.operation_id});
 assert.throws(()=>call('save_guard',{operation_id:begun.operation_id}),/no_longer_admitted/);
 call('register',{scope_revision:2});
 assert.throws(()=>call('save_finish',{scope_revision:2,operation_id:begun.operation_id}),/scope_mismatch/);
 assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.unresolved_unknown_operation_ids.length,1);
}));
test('real backend HTTP branch rejects browser, remote and hosted callers before host registration',async()=>{
 const source=fs.readFileSync(path.resolve('src/index.ts'),'utf8');
 const start=source.indexOf("    if(req.method==='POST'&&url.pathname===DESKTOP_PDF_HOST_PATH){"),end=source.indexOf('    if (req.method === "POST" && url.pathname === "/session/new")',start);
 assert(start>0&&end>start);
 let registrations=0;
 for(const [mode,remote,origin,status] of [['shared_token','127.0.0.1',undefined,200],['shared_token','127.0.0.1','http://browser',403],['shared_token','10.0.0.1',undefined,403],['principal_jwt','127.0.0.1',undefined,403]]){
  // Exact runtime branch with HTTP/JSON boundaries controlled, no listening server.
  const fn=runInNewContext('(async()=>{'+source.slice(start,end)+'})',{
    req:{method:'POST',headers:{origin},socket:{remoteAddress:remote}},url:{pathname:'/internal/desktop-pdf-host/v1'},
    authMode:mode,DESKTOP_PDF_HOST_PATH:'/internal/desktop-pdf-host/v1',res:{},readJson:async()=>({}),
    writeJson:(_res:any,status:number,body:any)=>({status,body}),desktopPdfHostRoute:()=>{registrations++;return {registered:true};}});
  assert.equal((await fn()).status,status);
 }
 assert.equal(registrations,1);
 assert.match(source,/if \(pathname === DESKTOP_PDF_HOST_PATH\) return true;/,'normal token authentication remains mandatory');
});
test('actual evidence result delivery presents the verified PDF and canonically closes without another provider call',()=>workspace(async root=>{
 const f=fixture(root,true,true),saved=await f.boundary.save(f.binding,'deliver-save'),id=saved.result.operation_id;
 for(const criterion of saved.snapshot.spec.criteria)appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'policy:'+criterion.criterion_id,actor:'test-policy-evaluator',body:{event_type:'criterion_evaluated',evaluation:{criterion_id:criterion.criterion_id,status:'pass',basis:'policy',supporting_operation_ids:[],supporting_facts:[],evaluator_authority:criterion.accepted_evaluator_authority_ids[0],reason:'Other fixture conditions satisfied',evaluated_at:new Date().toISOString()}}});
 assert.equal(resultObservationEligibilityV2(getAssignmentKernelSnapshotV2(f.goal.id)!,saved.observation!.observation_id),'ineligible');
 await f.boundary.readback(f.binding,id,'deliver-read');
 const s=getAssignmentKernelSnapshotV2(f.goal.id)!,read=Object.values(s.operations).find(op=>op.input.save_operation_id===id)!;
 const observation_id=read.observation_ids[0],path=['desktop_pdf_receipt','save','file','key'];
 assert.equal(resultObservationEligibilityV2(s,observation_id),'result');assert.equal(s.outcome,'active','report is still required');
 const delivery=buildAssignmentResultDeliveryV2(s,[{label:'Verified checked PDF',observation_id,path}]);
 assert.equal(delivery.items[0].value,f.destination);
 assert.throws(()=>buildAssignmentResultDeliveryV2(s,[{label:'Unsupported status',observation_id,path:['desktop_pdf_receipt','save','completed']}]),/select_verified_file_fields/);
 appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'actual-result',actor:'operator-result-delivery',body:{event_type:'result_delivered',delivery}});
 const terminal=deriveAndSettleAssignmentKernelV2(f.binding,'Verified file reported');
 assert.equal(terminal.terminal,true);assert.equal(terminal.outcome,'complete');assert.equal(Object.keys(terminal.provider_calls).length,0);
 __testOnlyResetGoalListCache();assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.terminal,true);
}));
test('a later readback failure removes the earlier PDF from canonical report eligibility',()=>workspace(async root=>{
 const f=fixture(root),saved=await f.boundary.save(f.binding,'report-freshness');await f.boundary.readback(f.binding,saved.result.operation_id,'read-ok');
 const s=getAssignmentKernelSnapshotV2(f.goal.id)!,read=Object.values(s.operations).find(op=>op.input.save_operation_id===saved.result.operation_id)!;
 assert.equal(resultObservationEligibilityV2(s,read.observation_ids[0]),'result');
 f.observer.readback=async()=>{throw Error('reopen mismatch');};await assert.rejects(()=>f.boundary.readback(f.binding,saved.result.operation_id,'read-new'),/reopen mismatch/);
 assert.equal(resultObservationEligibilityV2(getAssignmentKernelSnapshotV2(f.goal.id)!,read.observation_ids[0]),'ineligible');
}));

test('declared checked artifact survives restart and cannot be claimed or completed without its own source proof',()=>workspace(async root=>{
 const prior=process.env.REVIT_OPERATOR_MODE;process.env.REVIT_OPERATOR_MODE='local';
 try{await runWithRequestContext({operator_backend_auth:createOperatorBackendAuth('shared_token','synthetic-test',{OPERATOR_API_BASE_URL:'http://127.0.0.1:7007'})},async()=>{
 for(const advisory of [false,true]){
  const f=fixture(root,true,true,advisory),item={item_id:'checked',description:'Return checked redlines',source_basis:'Attached source',artifact:{role:'checked-markup' as const,source_sha256:f.intent.source_sha256}};
  manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[item],assumptions:[]}});
  __testOnlyResetGoalListCache();let s=getAssignmentKernelSnapshotV2(f.goal.id)!;
  assert.equal(pendingWorkPlanArtifactsV2(s).length,1);
  if(!advisory){
   const ready={...s,criteria:Object.fromEntries(s.spec.criteria.map(c=>[c.criterion_id,{criterion_id:c.criterion_id,status:'pass',basis:'desired_state_equivalence'}])),spec:{...s.spec,result_delivery_required:false}} as any;
   assert.equal(deriveAssignmentOutcomeV2(ready),'active','Unattempted required save blocks successful closeout');
   const failed=s.spec.criteria[0].criterion_id;ready.criteria[failed].status='partial';
   assert.equal(deriveAssignmentOutcomeV2({...ready,work_unit_states:Object.fromEntries(Object.keys(s.work_unit_states).map(k=>[k,'complete']))}),'active','Partial success cannot bypass the obligation');
   assert.equal(deriveAssignmentOutcomeV2({...ready,progress_blocker:{reason:'actual blocker'}}),'blocked');
  }
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'checked',operation_ids:[]}),/references_required|proof_missing/);
  if(advisory){
   assert.throws(()=>appendCurrentAssignmentKernelEventV2({goal_id:f.goal.id,binding:f.binding,event_id:'forged-claim',actor:'operator-work-plan',body:{event_type:'work_plan_item_claimed',item_id:'checked',operation_ids:[]}}),/artifact_claim_not_proof/);
   assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:{claimed_completed:['Everything done'],remaining_work:[],uncertainties:[]}}),/artifact_pending/);
  }
  const saved=await f.boundary.save(f.binding,'obligated'),id=saved.result.operation_id;
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'checked',operation_ids:[id]}),/artifact_unverified/);
  await f.boundary.readback(f.binding,id,'checked-read');
  const wrong={...item,item_id:'wrong-source',artifact:{...item.artifact,source_sha256:'a'.repeat(64)}};
  manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[wrong],assumptions:[]}});
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'wrong-source',operation_ids:[id]}),/artifact_unverified/);
  manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'checked',operation_ids:[id]});
  s=getAssignmentKernelSnapshotV2(f.goal.id)!;
  assert.deepEqual(pendingWorkPlanArtifactsV2(s).map(i=>i.item_id),['wrong-source']);
  assert.equal(s.work_plan_claims?.length??0,0,'artifact completion is verified even under advisory geometry policy');
  const status=manageAssignmentWorkPlan({binding:f.binding,action:'status',start:0});
  assert.equal(status.work_plan?.scope.items.find(i=>i.item_id==='checked')?.completed_at!=null,true);
  // Binding changes and invalidated input must not carry old file authority.
  assert.equal(selectDesktopPdfArtifact({...s,current_binding:{...s.current_binding,generation:2}},id),null);
  assert.equal(selectDesktopPdfArtifact({...s,input_invalidated_operation_ids:[id]},id),null);
  f.observer.readback=async()=>{throw Error('new observation failed');};
  await assert.rejects(()=>f.boundary.readback(f.binding,id,'later-failed'),/new observation failed/);
  s=getAssignmentKernelSnapshotV2(f.goal.id)!;assert.deepEqual(pendingWorkPlanArtifactsV2(s).map(i=>i.item_id),['checked','wrong-source']);
  const later=manageAssignmentWorkPlan({binding:f.binding,action:'status'});
  assert.equal(later.work_plan?.scope.items.find(i=>i.item_id==='checked')?.completed_at,null);
 }
 });}finally{if(prior===undefined)delete process.env.REVIT_OPERATOR_MODE;else process.env.REVIT_OPERATOR_MODE=prior;}
}));
test('real canonical PDF progress reaches the already-scheduled request with current paths and unchanged screenshots',()=>workspace(async root=>{
 const f=fixture(root,true,true),state=()=>getAssignmentKernelSnapshotV2(f.goal.id)!;
 manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'checked',description:'Return marked PDF',source_basis:'Attachment',artifact:{role:'checked-markup',source_sha256:f.intent.source_sha256}}],assumptions:[]}});
 const source=fs.readFileSync(new URL('server.js',desktopRoot),'utf8');
 const start=source.indexOf('    const retainedContext = await retainComputerProviderContext(response,toolOutputs,nativeRequest);');
 const stop=source.indexOf('    addComputerEvent(`Follow-up response received:',start);assert(start>0&&stop>start);
 const tracker={},assignment={...f.binding,kernel_version:2,goal_id:f.goal.id},requests:any[]=[];
 const invoke=async(s=state())=>{
  const retained={status:'retained',execution_continuation:projectExecutionContinuation(s)},before=structuredClone(retained);
  const image={type:'computer_call_output',call_id:'current-screen',output:{type:'computer_screenshot',image_url:'data:image/png;base64,current'}},toolOutputs=[image];
  const previous=requests.length;
  await runInNewContext('(async()=>{'+source.slice(start,stop)+'})()',{
   ...reports,appendObservationStreakFeedback:()=>{},observationStreak:{},getComputerActions:()=>[],observationFailed:false,steeringInput:null,
   computerState:{sidecarAssignment:assignment},response:{id:'existing-response'},toolOutputs,nativeRequest:{},draftingContinuationProgress:{},executionReserveProgress:tracker,outputs:[],
   retainComputerProviderContext:async()=>retained,addComputerEvent:()=>{},updateComputerProgress:()=>{},step:3,requestedModel:'no-provider',requestedReasoning:'high',instructions:'unchanged',tools:[],modelEvidenceScope:null,transientGatewayRetrySafe:false,
   requestResponse:async(body:any)=>{requests.push(body);return {id:'next-response'};}
  });
  assert.equal(requests.length,previous+1,'one scheduled request, no status or additional provider call');
  const body=requests.at(-1);assert.strictEqual(body.input[0],image);assert.equal(body.previous_response_id,'existing-response');assert.deepEqual(retained,before);
  return body.input.slice(1).map((i:any)=>i.content?.[0]?.text??'').join('\n');
 };
 assert.match(await invoke(),/save_not_attempted/);assert.equal(await invoke(),'','unchanged canonical stage is not repeated');
 const saved=await f.boundary.save(f.binding,'progress-save'),id=saved.result.operation_id;
 assert.match(await invoke(),/readback_unverified/);
 await f.boundary.readback(f.binding,id,'progress-read');
 const positive=await invoke();assert.match(positive,/persisted_and_read_back/);assert(positive.includes(JSON.stringify(f.destination)));assert(positive.includes('"pending_items":["checked"]'));
 manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'checked',operation_ids:[id]});
 assert((await invoke()).includes('"pending_items":[]'));
 f.observer.readback=async()=>{throw Error('fresh reopen unavailable');};await assert.rejects(()=>f.boundary.readback(f.binding,id,'progress-failed'),/fresh reopen unavailable/);
 const failed=await invoke();assert.match(failed,/readback_unverified/);assert(!failed.includes(JSON.stringify(f.destination)),'old positive path cannot be advertised');
 for(const held of [{...state(),execution_control:{state:'paused'}},{...state(),unresolved_unknown_operation_ids:[id],quiescent:false}]){
  assert.equal((projectExecutionContinuation(held as any) as any).checked_pdf_progress,undefined);
  assert.equal(await invoke(held as any),'','hard hold supplies no action cue');
 }
 assert.equal(Object.keys(state().provider_calls).length,0,'test made no paid provider calls');
}));

test('actual Sidecar client, server dispatch and PowerShell guard join canonical save/reopen; OS emissions are spied', {skip:process.platform!=='win32'},()=>workspace(async root=>{
 const f=fixture(root),signingToken='synthetic-channel-key-32-bytes-long',route=createDesktopPdfHostRoute(signingToken);
 const authority=createDesktopInputAuthority({getCurrentBinding:()=>f.binding});let inputCalls=0,guardChecks=0;
 const host={host_id:'test-observer',scope_id:'scope-1',prepareSave:f.observer.prepareSave,
   async saveAs(intent:any,id:string,{dispatch,guard,transition}:any){
     assert.equal(getAssignmentKernelSnapshotV2(f.goal.id)!.operations[id].dispatch_authority,'desktop_host');
     const saveAs=JSON.parse(await transition('save_as'));assert.equal(saveAs.error,null);assert.deepEqual(saveAs.emissions,['^+s']);assert.equal(saveAs.os_input_sent,false);
     await assert.rejects(transition('open_document'),/not_admitted/);
     const result=JSON.parse(await dispatch(['-Action','type','-TextBase64',Buffer.from('A\nB').toString('base64')]));
     assert.equal(result.os_input_sent,false);assert.equal(result.error,null);assert.deepEqual(result.emissions,['A','{ENTER}','B']);inputCalls++;
     const saved=await f.observer.save(intent,id,()=>{});await guard();return {...saved,receipt:positiveProof(saved.receipt)};
   },
   async readback(intent:any,id:string,{dispatch,transition}:any){
     await assert.rejects(transition('save_as'),/not_admitted/);
     for(const [name,token] of [['close_document','^w'],['open_document','^o']]){
       const reopened=JSON.parse(await transition(name));assert.equal(reopened.error,null);assert.deepEqual(reopened.emissions,[token]);assert.equal(reopened.os_input_sent,false);
     }
     const result=JSON.parse(await dispatch(['-Action','keypress','-KeysJsonBase64',Buffer.from(JSON.stringify(['CTRL','C'])).toString('base64')]));
     assert.equal(result.os_input_sent,false);assert.equal(result.error,null);
     const read=await f.observer.readback(intent,id);return {...read,receipt:positiveProof(read.receipt)};
   }};
 authority.enroll(f.binding,{assertControl:async()=>{},authorizeInput:async()=>{guardChecks++;return true;},captureScoped:async()=>{throw Error('not exercised');},pdfPersistence:host},{revision:7,expires_at:Date.now()+60000});
 const source=fs.readFileSync(fileURLToPath(new URL('server.js',desktopRoot)),'utf8');
 const start=source.indexOf('async function runDesktopScript(args,'),end=source.indexOf('\nfunction stripHtmlError',start);
 const run=runInNewContext(source.slice(start,end)+';runDesktopScript',{
  computerState:{stopRequested:false},desktopInputAuthority:authority,NATIVE_OWNED_INPUT_AUTHORITY:Symbol('private'),computerInputScopeBinding:()=>f.binding,
  POWERSHELL_BIN:'pwsh',DESKTOP_SCRIPT:fileURLToPath(new URL('test/desktop_input_authority_driver.ps1',desktopRoot)),process,
  computerControlIndicator:{inputStopEvent:()=>''},desktopReadinessObligation:()=>({filename:''}),execFileAsync:promisify(execFile)});
 const client=createDesktopPdfHostClient({inputAuthority:authority,getBinding:()=>f.binding,getSigningToken:()=>signingToken,runDesktopScript:run,allocateDestination:async()=>f.destination,isLocalBackend:()=>true,
  backendFetch:async(_path:string,options:any)=>{try{return Response.json(route(JSON.parse(options.body)));}catch(error){return Response.json({error:String(error)},{status:409});}}});
 assert.equal(client.available(),true);const result=await client.save('actual-owner-path');
 assert(result.artifact);assert.equal(inputCalls,1);assert(guardChecks>=5);
 __testOnlyResetGoalListCache();const snapshot=getAssignmentKernelSnapshotV2(f.goal.id)!;
 assert.deepEqual(snapshot.unresolved_unknown_operation_ids,[]);assert.equal(Object.keys(snapshot.operations).length,2);
 assert.equal(result.artifact.save.intent.scope_revision,7);
 assert.throws(()=>route(signDesktopHostRequest(signingToken,{action:'select',binding:{...f.binding,generation:2},host_id:'test-observer',scope_id:'scope-1',scope_revision:7,operation_id:result.artifact.save.operation_id})),/binding_changed/);
}));

for(const failure of ['lost_ack','revoked_after_admission'])test(`PDF transition ${failure} stays canonical unknown with no readback or automatic save replay`,()=>workspace(async root=>{
 const f=fixture(root),key='synthetic-transition-key-32-bytes-long',route=createDesktopPdfHostRoute(key);
 const authority=createDesktopInputAuthority({getCurrentBinding:()=>f.binding});let emitted=0,readbacks=0;
 authority.enroll(f.binding,{assertControl:async()=>{},authorizeInput:async()=>true,captureScoped:async()=>{throw Error('not used');},pdfPersistence:{
  host_id:'test-observer',scope_id:'scope-1',prepareSave:f.observer.prepareSave,
  saveAs:async(_intent:any,id:string,{transition}:any)=>{
   assert(getAssignmentKernelSnapshotV2(f.goal.id)!.unresolved_unknown_operation_ids.includes(id));
   await transition('save_as');throw Error('unreachable');
  },readback:async()=>{readbacks++;throw Error('must not read after unknown dispatch');}
 }},{revision:1,expires_at:Date.now()+60000});
 const client=createDesktopPdfHostClient({inputAuthority:authority,getBinding:()=>f.binding,getSigningToken:()=>key,isLocalBackend:()=>true,allocateDestination:async()=>f.destination,
  runDesktopScript:async(args:string[])=>authority.run(args,f.binding,async()=>{emitted++;throw Error('lost input acknowledgment');}),
  backendFetch:async(_path:string,options:any)=>{try{
   const command=JSON.parse(options.body),result=route(command);
   if(failure==='revoked_after_admission'&&command.payload.action==='save_begin')authority.revoke();
   return Response.json(result);
  }catch(error){return Response.json({error:String(error)},{status:409});}}
 });
 await assert.rejects(client.save('lost-transition'),failure==='lost_ack'?/lost input acknowledgment/:/revoked/);
 __testOnlyResetGoalListCache();let snapshot=getAssignmentKernelSnapshotV2(f.goal.id)!;
 const expectedEmissions=failure==='lost_ack'?1:0;
 assert.equal(emitted,expectedEmissions);assert.equal(readbacks,0);assert.equal(snapshot.unresolved_unknown_operation_ids.length,1);
 const id=snapshot.unresolved_unknown_operation_ids[0];assert.equal(snapshot.operations[id].persistent_effect,'unknown');assert.equal(selectDesktopPdfArtifact(snapshot,id),null);
 assert(snapshot.operations[id].result,'accounting after revocation retains the admitted attempt');
 await assert.rejects(client.save('lost-transition'),/host_rejected|enrollment_required/);
 snapshot=getAssignmentKernelSnapshotV2(f.goal.id)!;assert.equal(Object.keys(snapshot.operations).length,1);assert.equal(emitted,expectedEmissions);assert.equal(readbacks,0);
}));
