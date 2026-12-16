import { createServer } from "node:http";
import { handleAssignmentHttpRoute } from "../src/assignments/http_routes.js";
import { finalCodexAssignmentMessageV2 } from "../src/brains/codex_assignment_progress.js";
import { handleCodexDynamicToolCall } from "../src/brains/codex_dynamic_tool_handler.js";
import { storeEvidence, retrieveEvidence } from "../src/evidence/evidence_store.js";
import { steerAssignment, assignmentDirections } from "../src/assignments/task_steering.js";
import { beginTeammateLoopOwner, endTeammateLoopOwner } from "../src/teammate_loop_runtime.js";
import { startCodexProviderTurnWhenActive } from "../src/brains/thin_reference_execution.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import test from "node:test";
import { createGoal, getGoal, mutateGoalRecord, __testOnlyResetGoalListCache } from "../src/goals/service.js";
import { __closeForTests, appendEvent, getConversationTurn } from "../src/memory/sqlite_store.js";
import { runWithRequestContext } from "../src/request_context.js";
import { createOperatorBackendAuth } from "../src/operator_backend_auth.js";
import { assignmentSpecFromGoalV2, createAssignmentKernelForGoalV2, assignmentKernelV2ForBinding } from "../src/assignments/assignment_kernel_v2_factory.js";
import { getAssignmentKernelSnapshotV2, appendCurrentAssignmentKernelEventV2 } from "../src/assignments/assignment_kernel_v2_store.js";
import { openAssignmentKernelOperationV2, markAssignmentKernelOperationDispatchStartedV2, settleAssignmentKernelOperationV2, failAssignmentKernelOperationV2 } from "../src/assignments/assignment_kernel_v2_execution.js";
import { selectLocalAdvisoryPolicy,nativeScopePlanningIntentV1 } from "../src/assignments/local_advisory_policy.js";
import { advisoryChecklistNotice, manageAssignmentWorkPlan } from "../src/assignments/assignment_work_plan.js";
import { assertNextChatRequest } from '../src/assignments/next_chat_request.js';
import { settleAssignmentKernelExecutionFailureV2 } from '../src/assignments/assignment_kernel_v2_execution_failure.js';
import { createExternalAssignmentGoal, startExternalAssignmentRun } from '../src/assignments/external_assignment_start.js';
import { startAutoGoalIfEligible } from '../src/goals/auto_goal_start.js';
import { advanceAssignmentKernelProgressV2, DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2, recordAssignmentProviderCallStateV2, recordCompletedAssignmentProviderReceiptV2, recordAssignmentProgressEpochV2 } from "../src/assignments/assignment_kernel_v2_progress.js";
import { defaultAssignmentWorkBudgetV2 } from "../src/assignments/assignment_work_allowance_v2.js";
import { controlAssignmentExecutionV2 } from "../src/assignments/assignment_kernel_v2_controls.js";
import { requestAssignmentInputV2, supplyAssignmentInputResultV2 } from "../src/assignments/assignment_kernel_v2_lifecycle.js";
import { assertAdvisoryCheckpointContinuationV1 } from "../src/domain/assignment-kernel/reducer.js";
import { USER_FOLLOWUP_ALLOCATION_V1 } from '../src/domain/assignment-kernel/user_followup_allocation.js';
import { createAssignmentKernelV2ModelReceiptRecorder } from "../src/assignments/assignment_kernel_v2_provider_budget.js";
import { localThinReferenceLimits, runThinReferenceTurns } from "../src/brains/thin_reference_execution.js";
import { getThinReferenceCodexProfile } from "../src/brains/codex_turn_profile.js";
import { prepareCodexAssignmentProgressV2 } from "../src/brains/codex_assignment_progress.js";
import { codexAssignmentEvidenceContextV2 } from "../src/brains/codex_assignment_evidence.js";
import { assignmentWorkBudgetStatusV2 } from "../src/assignments/assignment_work_allowance_v2.js";
import {projectWorkReviewV2} from '../src/assignments/work_review_handoff.js';
import {validLocalAdvisoryPolicyV1} from '../src/domain/assignment-kernel/execution_policy.js';
import {ADVISORY_HANDOFF_GUIDANCE} from '../src/brains/work_continuation_guidance.js';
import { taskDecisionContext } from '../src/brains/task_discretion_guidance.js';
import { pathToFileURL } from 'node:url';

test('shared reporting continuation reaches real advisory review after ready-item rejection without certifying claims',()=>readyWorkFixture(async f=>{
 const uiRoot=['../packages/operator-assistant-ui','../../packages/operator-assistant-ui','../operator-desktop'].map(p=>path.resolve(p)).find(p=>fs.existsSync(path.join(p,'work_report.mjs')))!;
 const ui=await import(pathToFileURL(path.join(uiRoot,'work_report.mjs')).href);
 const owner={kernel_version:2,session_id:f.binding.session_id,goal_id:f.binding.assignment_id,run_id:f.binding.run_id,generation:f.binding.generation};
 const request=async(route:string,options:any)=>{
  assert.equal(route,'/api/assignments/v2/work-plan');const body=JSON.parse(options.body);
  assert.equal(body.assignment_id,f.binding.assignment_id);assert.equal(body.run_id,f.binding.run_id);
  return manageAssignmentWorkPlan({binding:f.binding,action:body.action,completion_proposal:body.completion_proposal});
 };
 manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'drawing',description:'Retained drawing work',source_basis:'User attachment'},{item_id:'sheet',description:'Retained sheet placement',source_basis:'User request'}],assumptions:[]}});
 const before=structuredClone(f.state());
 await assert.rejects(ui.submitWorkReportForReview(owner,proposal,request),/ready_work_remaining/);
 assert.deepEqual(f.state(),before,'rejecting a report must not settle, edit or certify anything');
 for(const item_id of ['drawing','sheet'])manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id});
 const claimed=structuredClone(f.state());assert.equal(claimed.outcome,'active');
 const reminder=await ui.missingWorkReportContinuation(owner,request,0);
 assert.equal(reminder.kind,'continue');assert.deepEqual(f.state(),claimed,'status/reminder is read-only');
 const reported=await ui.submitWorkReportForReview(owner,proposal,request);
 assert.equal(reported.outcome,'awaiting_user_review');assert.equal(f.state().completion_proposal?.verified,false);
 assert.equal(projectWorkReviewV2(f.state()).counts.reported_unverified,2);
 assert.equal(projectWorkReviewV2(f.state()).counts.checked,0);
 assert.match(ui.retainedWorkReportMessage({name:'report_work_for_review'},{output:JSON.stringify(reported)}),/not independent certification of the entire task/);
}));

test('advisory owner written body reaches canonical review without strict retention or native settlement',()=>fixture(true,async f=>{
 const uiRoot=['../packages/operator-assistant-ui','../../packages/operator-assistant-ui','../operator-desktop'].map(p=>path.resolve(p)).find(p=>fs.existsSync(path.join(p,'work_report.mjs')))!;
 const ui=await import(pathToFileURL(path.join(uiRoot,'work_report.mjs')).href);
 const owner={kernel_version:2,session_id:f.binding.session_id,goal_id:f.binding.assignment_id,run_id:f.binding.run_id,generation:f.binding.generation};
 const written_findings='The connected draft is saved, but return branches and devices remain. This is not a completed reconstruction.';
 const before=structuredClone(f.state());const actions:string[]=[];
 const result=await ui.submitWorkReportForReview(owner,{...proposal,written_findings},async(route:string,options:any)=>{
   assert.equal(route,'/api/assignments/v2/work-plan');const body=JSON.parse(options.body);actions.push(body.action);
   assert.equal(body.assignment_id,f.binding.assignment_id);assert.equal(body.run_id,f.binding.run_id);
   return manageAssignmentWorkPlan({binding:f.binding,action:body.action,completion_proposal:body.completion_proposal});
 },{retainWrittenFindings:()=>assert.fail('strict-only callback')});
 assert.deepEqual(actions,['status','propose_completion']);assert.equal(result.outcome,'awaiting_user_review');
 const after=f.state();assert.equal(after.completion_proposal?.verified,false);
 assert.equal(after.completion_proposal?.user_facing_text,written_findings);
 assert.deepEqual(after.operations,before.operations);assert.deepEqual(after.criteria,before.criteria);
 assert.deepEqual(after.completion_proposal?.remaining_work,proposal.remaining_work);
 for(const message of [finalCodexAssignmentMessageV2(after,'All work complete.'),ui.retainedWorkReportMessage({name:'report_work_for_review'},{output:JSON.stringify(result)})]){
   assert.ok(message.includes(written_findings));assert.match(message,/not independent certification of the entire task/);assert.doesNotMatch(message,/All work complete/);
 }
}));

test('advisory notice distinguishes recorded claims from checked scope without urging a handoff during holds',()=>{
 const advice={reason:'ordinary_task_reporting',resource_advice_only:true};
 const reported={total:3,counts:{reported_unverified:3},checked_edit_count:2,checked_edits_without_checklist_item:1};
 const hint='All declared items have unverified claims';
 const text=advisoryChecklistNotice(advice,reported,0,0);
 assert.ok(text.startsWith(hint));
 assert.match(text,/completed_count can still be zero/);
 assert.match(text,/finish any missing work.*visual or save checks/);
 assert.match(text,/independent review.*propose_completion.*uncertainties/);
 assert.match(text,/never certifies completion/);
 assert.ok(advisoryChecklistNotice({...advice,reason:'no_ready_work'},reported,0,0).startsWith(hint));
 const partial={...reported,counts:{reported_unverified:1}};
 assert.match(advisoryChecklistNotice(advice,partial,2,0),/independent items already supported by evidence.*Wait for their results/);
 for(const notice of [
  advisoryChecklistNotice(advice,reported,1,0), advisoryChecklistNotice(advice,reported,undefined,0),
  advisoryChecklistNotice(advice,reported,0,1), advisoryChecklistNotice(advice,partial,0,0),
  advisoryChecklistNotice(advice,{...reported,checked_edit_count:1},0,0),
  advisoryChecklistNotice(advice,{...reported,total:0,counts:{reported_unverified:0}},0,0),
  advisoryChecklistNotice({reason:'no_ready_work'},reported,0,0),
  ...['paused','pending_usage','unsettled_model_effect','input_or_review_pending','budget_exhausted','ready_work_remaining']
    .flatMap(reason=>[advisoryChecklistNotice({reason},reported,0,0),advisoryChecklistNotice({reason},partial,2,0)])
 ]){
  assert.match(notice,/^Record complete for each declared item/);
  assert.doesNotMatch(notice,/group separate complete calls/);
 }
});

test('retained74 omitted-reference completion reaches durable advisory claim without inventing an edit or certifying work',()=>fixture(true,f=>{
 const retained=JSON.parse(fs.readFileSync(path.resolve('test/fixtures/work-plan-completion-refusal-74.json'),'utf8'));
 manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'wsp-cover',description:'Cover firm/address already matches',source_basis:'Original cover redline'}],assumptions:[]}});
 const before=structuredClone(f.state());
 assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'wsp-cover',reason:retained.attempts[0].arguments.reason}),/work_plan_deferral_arguments_invalid.*reason is only/);
 assert.deepEqual(f.state(),before,'explanation refusal leaves all state untouched');
 const request=retained.attempts[1].arguments;
 const result=manageAssignmentWorkPlan({binding:f.binding,action:request.action,item_id:request.itemId});
 assert.equal(result.checklist_claims!.length,1);assert.deepEqual(result.checklist_claims![0]!.operation_ids,[]);
 assert.equal(f.state().work_plan!.items[0]!.completed_at,undefined);
 assert.deepEqual(f.state().operations,before.operations);assert.deepEqual(f.state().criteria,before.criteria);
 assert.equal(projectWorkReviewV2(f.state()).counts.reported_unverified,1);assert.equal(projectWorkReviewV2(f.state()).counts.checked,0);
 __testOnlyResetGoalListCache();assert.deepEqual(manageAssignmentWorkPlan({binding:f.binding,action:'status'}).checklist_claims,result.checklist_claims);
 assert.match(result.notice!,/Record complete for each declared item/);
}));
test('MCP-compatible omitted or empty complete references cannot bypass strict independent proof',()=>fixture(false,f=>{
 manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'firm',description:'Firm text',source_basis:'Original redline'},{item_id:'other',description:'Second room',source_basis:'Other redline'}],assumptions:[]}});
 const before=structuredClone(f.state());
 for(const operation_ids of [undefined,[]])assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'firm',operation_ids}),/work_plan_completion_references_required/);
 assert.deepEqual(f.state(),before);assert.equal(f.state().work_plan_claims,undefined);
}));

test("fresh tool context warns inside a long provider turn without manufacturing model observations or extending authority",()=>fixture(true,f=>{
 const s=structuredClone(f.state());
 const count=Math.ceil(s.spec.execution_policy!.max_provider_calls*.75);
 s.provider_calls=Object.fromEntries(Array.from({length:count},(_,i)=>[`call${i}`,{admitted_at:s.spec.created_at,model:"gpt-6.1-sol",usage:{input_tokens:10,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,total_tokens:11}}])) as any;
 const before=JSON.stringify(s);
 const budget=assignmentWorkBudgetStatusV2(s,DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2,new Date().toISOString());
 const context=JSON.parse(codexAssignmentEvidenceContextV2(s,undefined,budget));
 assert.deepEqual(context.observations,[]);assert.deepEqual(context.pending_verification,[]);
 assert.equal(context.host_budget.resources.provider_calls.used,count);
 assert.equal(context.host_budget.resources.provider_calls.remaining,budget.resources.provider_calls.limit-count);
 assert.equal(context.host_budget.checkpoint_recommended,true);
 assert.equal(JSON.stringify(s),before);
 const instructions=getThinReferenceCodexProfile("test",true).baseInstructions;
 assert.match(instructions,/execute it and inspect its result before broad discovery/);
 assert.match(instructions,/Simple single-item work does not require a checklist/);
 assert.match(instructions,/unverified claims/);
}));
import { AssignmentJournalV2, canonicalJsonV2, decideAssignmentProgressV2, deriveAssignmentOutcomeV2, type AssignmentSnapshotV2, type AssignmentEventV2 } from "../src/domain/assignment-kernel/index.js";

const local = { operator_backend_auth: createOperatorBackendAuth("shared_token", "test-only", { OPERATOR_API_BASE_URL: "http://127.0.0.1:7007" }) };
const proposal = { claimed_completed: ["Drafted a useful partial network."], remaining_work: ["Review terminal connections."], uncertainties: ["Drawing elevation is ambiguous."] };

test('optional user-facing report text is delivered without certifying or dropping unfinished advisory work',()=>fixture(true,f=>{
 const before=f.state(),answer='Review the draft connection layout; the exterior device still needs an engineering decision.';
 const result=manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:{...proposal,user_facing_text:answer}});
 assert.equal(result.outcome,'awaiting_user_review');const after=f.state();assert.equal(after.completion_proposal?.verified,false);
 const message=finalCodexAssignmentMessageV2(after,'Everything is complete.');assert(message.includes(answer));assert.match(message,/not independent certification of the entire task/);assert.match(message,/Review terminal connections/);assert.doesNotMatch(message,/Everything is complete/);
 assert.deepEqual(after.operations,before.operations);assert.deepEqual(after.criteria,before.criteria);
}));

test('new-task ready-work policy rejects premature handoff without stopping the dynamic worker, then preserves ordinary review after ready work is addressed',()=>fixture('installation',async legacy=>{
 const prior=process.env.OPERATOR_LOCAL_READY_WORK_HANDOFF;
 process.env.OPERATOR_LOCAL_READY_WORK_HANDOFF='continue_ready_work_v1';
 try {
  const f=setup('apply','ready-work-task');
  assert.equal((f.state().spec.execution_policy as any).ready_work_handoff,'continue_ready_work_v1');
  assert.equal((legacy.state().spec.execution_policy as any).ready_work_handoff,undefined,'Existing task policy must not change');
  assert.equal((setup('preview','preview-task').state().spec.execution_policy as any).ready_work_handoff,undefined);
  manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[
   {item_id:'batch-one',description:'First completed batch',source_basis:'User package'},
   {item_id:'batch-two',description:'Remaining ready batch',source_basis:'User package'},
   {item_id:'engineering',description:'Equipment selection needs engineer',source_basis:'User package'}],assumptions:[]}});
  manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'batch-one'});
  manageAssignmentWorkPlan({binding:f.binding,action:'defer',item_id:'engineering',reason:'Manufacturer equipment listing is absent; continue independent drafting.'});
  const before=structuredClone(f.state());const stops:string[]=[];
  const request={version:'operator.backend.v1',session_id:f.binding.session_id,message_id:'same-request',user_text:f.goal.objective,assignment_id:f.binding.assignment_id,assignment_run_id:f.binding.run_id,assignment_generation:1} as any;
  const runtime={assignmentKernelV2Binding:()=>f.binding,queueAssignmentKernelV2TurnStop:(_turn:unknown,reason:string)=>stops.push(reason),callTool:async(_tool:string,args:any)=>({content:[{type:'text',text:JSON.stringify(manageAssignmentWorkPlan({binding:f.binding,action:args.action,completion_proposal:args.completionProposal}))}]})};
  const owner=beginTeammateLoopOwner(runtime,request,{canonicalSupervisionOnly:true});
  try {
   const response:any=await handleCodexDynamicToolCall(runtime as any,{id:'early-handoff',method:'item/tool/call',params:{namespace:'revit_operator',turnId:'turn',tool:'operator_manage_work_plan',arguments:{action:'propose_completion',completionProposal:proposal}}} as any);
   assert.equal(response.success,false);assert.match(JSON.stringify(response),/ready_work_remaining/);assert.deepEqual(stops,[]);
   assert.deepEqual(f.state(),before,'Rejected proposal must not write a review, clear effects or change budget/history');
   let starts=0;await startCodexProviderTurnWhenActive({binding:f.binding,readSnapshot:f.state},async()=>{starts++;});assert.equal(starts,1);
   manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'batch-two'});
   const done=manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});
   assert.equal(done.outcome,'awaiting_user_review');assert.equal(f.state().completion_proposal?.verified,false);
   assert.equal(projectWorkReviewV2(f.state()).page.items.find((r:any)=>r.item_id==='engineering')?.status,'deferred');
  }finally{endTeammateLoopOwner(owner);}
  __testOnlyResetGoalListCache();assert.equal((f.state().spec.execution_policy as any).ready_work_handoff,'continue_ready_work_v1');
 }finally{if(prior===undefined)delete process.env.OPERATOR_LOCAL_READY_WORK_HANDOFF;else process.env.OPERATOR_LOCAL_READY_WORK_HANDOFF=prior;}
}));

async function readyWorkFixture(fn:Parameters<typeof fixture>[1]) {
 const previous=process.env.OPERATOR_LOCAL_READY_WORK_HANDOFF;
 process.env.OPERATOR_LOCAL_READY_WORK_HANDOFF='continue_ready_work_v1';
 try{await fixture('installation',fn);}finally{if(previous===undefined)delete process.env.OPERATOR_LOCAL_READY_WORK_HANDOFF;else process.env.OPERATOR_LOCAL_READY_WORK_HANDOFF=previous;}
}

test('optional checklist absence cannot reject an explicitly unverified partial report',()=>readyWorkFixture(async f=>{
 assert.equal(f.state().work_plan?.items.length??0,0);
 const before=structuredClone(f.state());
 const uiRoot=['../packages/operator-assistant-ui','../../packages/operator-assistant-ui','../operator-desktop'].map(p=>path.resolve(p)).find(p=>fs.existsSync(path.join(p,'work_report.mjs')))!;
 const ui=await import(pathToFileURL(path.join(uiRoot,'work_report.mjs')).href);
 const owner={kernel_version:2,session_id:f.binding.session_id,goal_id:f.binding.assignment_id,run_id:f.binding.run_id,generation:f.binding.generation};
 const report={claimed_completed:['Moved and saved the two existing equipment labels.'],remaining_work:['Two diffuser connections and their size callouts remain unresolved.'],uncertainties:['The reference does not establish the transition or concealed route.']};
 const response=await ui.submitWorkReportForReview(owner,report,async(_route:string,options:any)=>{
  const body=JSON.parse(options.body);return manageAssignmentWorkPlan({binding:f.binding,action:body.action,completion_proposal:body.completion_proposal});
 });
 assert.equal(response.outcome,'awaiting_user_review');assert.equal(f.state().terminal,false);
 assert.equal(f.state().completion_proposal?.verified,false);
 assert.deepEqual(f.state().completion_proposal?.remaining_work,report.remaining_work);
 assert.deepEqual(f.state().completion_proposal?.uncertainties,report.uncertainties);
 assert.deepEqual(f.state().operations,before.operations);assert.deepEqual(f.state().criteria,before.criteria);
 assert.deepEqual(f.state().provider_calls,before.provider_calls);assert.deepEqual(f.state().work_plan,before.work_plan);
 assert.equal(f.state().advisory_followups?.filter(x=>x.state==='open').length,2);
 assert.match(ui.retainedWorkReportMessage({name:'report_work_for_review'},{output:JSON.stringify(response)}),/not independent certification of the entire task/);
 __testOnlyResetGoalListCache();assert.equal(f.state().outcome,'awaiting_user_review');
}));

test('an untracked advisory report without remaining work retains ordinary unverified review',()=>readyWorkFixture(f=>{
 manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:{...proposal,remaining_work:[]}});
 assert.equal(f.state().outcome,'awaiting_user_review');
 assert.equal(f.state().completion_proposal?.verified,false);
}));

test('untracked unfinished work may still stop at a real resource checkpoint',async()=>{
 const prior=process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS;process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS='4';
 try{await readyWorkFixture(f=>{
  for(let i=0;i<3;i++)recordCompletedAssignmentProviderReceiptV2({binding:f.binding,call_id:'untracked-'+i,provider:'fixture',model:'fixture',reasoning_effort:null,gap_ids:[],criterion_ids:[],expected_information:['Fixture-only prior usage'],admitted_at:new Date().toISOString(),provider_duration_ms:null,usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,total_tokens:2,reasoning_tokens:null,estimated_cost_usd:null},success:true});
  assert.equal(assignmentWorkBudgetStatusV2(f.state(),DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2,new Date().toISOString()).checkpoint_recommended,true);
  manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});
  assert.equal(f.state().outcome,'awaiting_user_review');
 });}finally{if(prior===undefined)delete process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS;else process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS=prior;}
});

test('ready-work selection and policy validation cannot opt hosted, remote, read or preview work into continued execution',()=>readyWorkFixture(f=>{
 const spec=structuredClone(f.state().spec);
 assert.equal(validLocalAdvisoryPolicyV1(spec),true);
 for(const requested_effect of ['read','preview'] as const)assert.equal(validLocalAdvisoryPolicyV1({...spec,requested_effect}),false);
 assert.equal(validLocalAdvisoryPolicyV1({...spec,execution_policy:{...spec.execution_policy!,ready_work_handoff:'force_execution' as any}}),false);
 for(const env of [{...process.env,REVIT_OPERATOR_MODE:'hosted'},{...process.env,OPERATOR_HOSTED_ENABLED:'1'}])
  assert.equal(selectLocalAdvisoryPolicy(f.binding,env,local,'apply'),undefined);
 const remote={operator_backend_auth:createOperatorBackendAuth('shared_token','test-only',{OPERATOR_API_BASE_URL:'https://example.test'})};
 assert.equal(selectLocalAdvisoryPolicy(f.binding,process.env,remote,'apply'),undefined);
 for(const effect of ['read','preview'])assert.equal(selectLocalAdvisoryPolicy(f.binding,process.env,local,effect)?.ready_work_handoff,undefined);
 assert.equal(selectLocalAdvisoryPolicy(f.binding,{...process.env,OPERATOR_LOCAL_READY_WORK_HANDOFF:'force_execution'},local,'apply')?.ready_work_handoff,undefined);
}));

test('worker and refreshed task context share the same distinction between progress and final review',()=>readyWorkFixture(f=>{
 const profile=getThinReferenceCodexProfile('test',true).baseInstructions;
 const refreshed=prepareCodexAssignmentProgressV2(f.binding,true).prompt;
 for(const prompt of [profile,refreshed]){
  assert.ok(prompt.includes(ADVISORY_HANDOFF_GUIDANCE));
  assert.match(prompt,/without propose_completion/);
  assert.match(prompt,/pause, usage holds, required input, unknown effects and cumulative limits/);
  assert.doesNotMatch(prompt,/When done or returning a best effort|propose an honest handoff before another discovery batch/);
 }
}));

for(const stop of ['paused','input','unknown'] as const)test(`ready-work continuation preserves ${stop} without dispatch or clearing prior state`,()=>readyWorkFixture(async f=>{
 manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'remaining',description:'Ready independent work',source_basis:'User package'}],assumptions:[]}});
 if(stop==='paused')controlAssignmentExecutionV2({binding:f.binding,action:'pause',command_id:'pause',expected_command_id:null});
 if(stop==='input')requestAssignmentInputV2({binding:f.binding,clarification_id:'floor',variable_ids:['floor'],new_variable_ids:['floor'],question:'Which floor?'});
 if(stop==='unknown'){const lease=open(f,'uncertain','apply');markAssignmentKernelOperationDispatchStartedV2(lease);failAssignmentKernelOperationV2(lease,new Error('lost native ack'),'dispatched');}
 const before=structuredClone(f.state());let starts=0;
 if(stop==='unknown'){
  const request={version:'operator.backend.v1',session_id:f.binding.session_id,message_id:'never-dispatched',user_text:f.goal.objective} as any;
  const run=await runThinReferenceTurns({request,binding:f.binding,limits:{max_turns:2,max_wall_ms:120000},signal:new AbortController().signal,
   inspect:()=>({snapshot:f.state(),decision:decide(f.state())}),invoke:async()=>{starts++;throw Error('must not dispatch');}});
  assert.equal(run.stop_reason,'unknown_effect_requires_reconciliation');assert.equal(run.turns,0);
 }else{
  assert.throws(()=>startCodexProviderTurnWhenActive({binding:f.binding,readSnapshot:f.state},async()=>{starts++;}));
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal}));
 }
 assert.throws(()=>open(f,'after-stop','apply',14));
 assert.equal(starts,0);assert.deepEqual(f.state(),before);
}));

test('ready-work handoff guard allows a bounded resource checkpoint and preserves the still-unfinished checklist',async()=>{
 const prior=process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS;process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS='4';
 try{await readyWorkFixture(f=>{
  manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'remaining',description:'Ready work remains',source_basis:'User package'}],assumptions:[]}});
  for(let i=0;i<3;i++)recordCompletedAssignmentProviderReceiptV2({binding:f.binding,call_id:'prior-'+i,provider:'fixture',model:'fixture',reasoning_effort:null,gap_ids:[],criterion_ids:[],expected_information:['Fixture-only prior usage'],admitted_at:new Date().toISOString(),provider_duration_ms:null,usage:{input_tokens:1,cached_input_tokens:0,cache_write_input_tokens:0,output_tokens:1,total_tokens:2,reasoning_tokens:null,estimated_cost_usd:null},success:true});
  assert.equal(assignmentWorkBudgetStatusV2(f.state(),DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2,new Date().toISOString()).checkpoint_recommended,true);
  manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});
  assert.equal(f.state().outcome,'awaiting_user_review');assert.equal(f.state().work_plan?.items[0].completed_at,undefined);
 });}finally{if(prior===undefined)delete process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS;else process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS=prior;}
});

test('user-required review deferral blocks dependent work and remains an ordinary review stop despite ample resources',()=>readyWorkFixture(f=>{
 manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[
  {item_id:'first',description:'First batch already checked',source_basis:'User asks to review first batch'},
  {item_id:'review',description:'User review before later work',source_basis:'User asks to review first batch'},
  {item_id:'later',description:'Later dependent work',source_basis:'User package',depends_on:['review']}],assumptions:[]}});
 manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'first'});
 manageAssignmentWorkPlan({binding:f.binding,action:'defer',item_id:'review',reason:'User explicitly asked to inspect the first batch before later work.'});
 manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});
 assert.equal(f.state().outcome,'awaiting_user_review');assert.equal(f.state().work_plan?.items[2].completed_at,undefined);
 assert.throws(()=>startCodexProviderTurnWhenActive({binding:f.binding,readSnapshot:f.state},async()=>{}),/advisory_completion_proposed/);
}));

test('rejected early handoff can finish a provider turn and use the existing bounded loop without changing task identity or policy',()=>readyWorkFixture(async f=>{
 manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'remaining',description:'Remaining independent work',source_basis:'User package'}],assumptions:[]}});
 const spec=structuredClone(f.state().spec),request={version:'operator.backend.v1',session_id:f.binding.session_id,message_id:'same-message',user_text:f.goal.objective,assignment_id:f.binding.assignment_id,assignment_run_id:f.binding.run_id,assignment_generation:1} as any;
 const result=await runThinReferenceTurns({request,binding:f.binding,limits:{max_turns:2,max_wall_ms:120000},signal:new AbortController().signal,
  inspect:()=>advanceAssignmentKernelProgressV2({binding:f.binding}),invoke:async(req,turn)=>{
   assert.equal(req.assignment_id,f.binding.assignment_id);assert.equal(req.message_id,'same-message');
   if(turn===1)assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal}),/ready_work_remaining/);
   else{assert.equal(turn,2);assert.match(req.user_text??"",/Continue the same unfinished task/);manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'remaining'});manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});}
   return {version:'operator.backend.v1',assistant_message:turn===1?'Progress retained; work remains.':'Unverified final report.',actions:[],assignment_snapshot_v2:f.state(),provider_turn_usage:{schema:'revit-operator.provider-turn-usage/v1',session_id:f.binding.session_id,message_id:'same-message',thread_id:'fixture-thread',turn_id:'fixture-turn-'+turn,disposition:'completed',raw_response_ids:[]}};
  }});
 assert.equal(result.turns,2);assert.equal(result.response.assignment_snapshot_v2?.outcome,'awaiting_user_review');assert.deepEqual(f.state().spec,spec);
}));

test('unavailable scope-check attempt is retained and replayable without certifying work',()=>fixture(true,f=>{
  manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'typical',description:'Panel leaders off typical',source_basis:'Marked E010'}],assumptions:[]}});
  const lease=open(f,'scope-incomplete-read');settle(f,lease);
  const before=structuredClone(f.state());
  const result=manageAssignmentWorkPlan({binding:f.binding,action:'check_scope',item_id:'typical',scope_check:{category:'OST_ElectricalEquipmentTags',view_ids:[10],has_leader:false},operation_ids:[lease.operation_id]});
  assert.equal(result.scope_checks.length,1);assert.equal(result.scope_checks[0]!.available,false);
  assert.match((result.scope_checks[0] as any).reason,/tag_scope_one_inventory_required/);
  const saved=f.state();assert.equal(saved.work_plan_scope_requests!.length,1);
  assert.deepEqual(saved.criteria,before.criteria);assert.deepEqual(saved.work_plan,before.work_plan);
  assert.deepEqual(saved.operations,before.operations);assert.deepEqual(saved.unresolved_unknown_operation_ids,before.unresolved_unknown_operation_ids);
  __testOnlyResetGoalListCache();assert.deepEqual(manageAssignmentWorkPlan({binding:f.binding,action:'status'}).scope_checks,result.scope_checks);
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'check_scope',item_id:'missing',scope_check:{category:'OST_ElectricalEquipmentTags',view_ids:[10],has_leader:false},operation_ids:[lease.operation_id]}),/work_plan_scope_request_invalid/);
  assert.equal(f.state().work_plan_scope_requests!.length,1);
}));

test('retained49 scope request without opaque IDs retains an unavailable current-evidence attempt and never completes work',()=>fixture(true,f=>{
 manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[{item_id:'plumbing-halftone',description:'Plumbing fixtures halftone typical',source_basis:'Original marked source'}],assumptions:[]}});
 const scope={kind:'category_graphics_v1' as const,category:'OST_PlumbingFixtures',disciplines:['Electrical'],view_types:['FloorPlan','CeilingPlan','EngineeringPlan','Section','Elevation','ThreeD'],halftone:true,hidden_policy:'exclude_hidden' as const};
 const before=structuredClone(f.state());
 const result=manageAssignmentWorkPlan({binding:f.binding,action:'check_scope',item_id:'plumbing-halftone',scope_check:scope});
 assert.equal(result.scope_checks[0]!.available,false);assert.equal(result.scope_checks[0]!.declared_scope_satisfied,false);
 assert.match((result.scope_checks[0] as any).reason,/no_current_native_reads/);
 assert.match((result.scope_checks[0] as any).guidance,/after the latest model edit or SaveAs/);
 const s=f.state();assert.deepEqual(s.work_plan,before.work_plan);assert.deepEqual(s.operations,before.operations);assert.deepEqual(s.criteria,before.criteria);
 assert.equal(s.work_plan_scope_requests![0]!.read_selection,'current_native_reads_v1');assert.deepEqual(s.work_plan_scope_requests![0]!.operation_ids,[]);
 __testOnlyResetGoalListCache();assert.deepEqual(manageAssignmentWorkPlan({binding:f.binding,action:'status'}).scope_checks,result.scope_checks);
 assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'check_scope',scope_check:scope}),/work_plan_scope_item_required.*itemId/);
 assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'check_scope',item_id:'plumbing-halftone',scope_check:scope,operation_ids:[]}),/work_plan_scope_arguments_invalid/);
}));

test("preliminary advisory inspection can precede a saved-copy edit without fabricating edit dependencies", () => fixture(true, f => {
  const items=[{item_id:"ratings",kind:"inspection" as const,description:"Read actual current ratings without changes.",source_basis:"User's three named panels."},
    {item_id:"save_copy",kind:"edit" as const,description:"Save a separate copy without overwrite.",source_basis:"User's exact destination."},
    {item_id:"verify_copy",kind:"inspection" as const,depends_on:["save_copy"],description:"Verify fresh native document path.",source_basis:"Native save result and readback."}];
  const declared=manageAssignmentWorkPlan({binding:f.binding,action:"declare",declaration:{items,assumptions:[]}});
  assert.deepEqual(declared.work_plan!.ready_items.items,["ratings","save_copy"]);
  const completed=manageAssignmentWorkPlan({binding:f.binding,action:"complete",item_id:"ratings",operation_ids:[]});
  assert.equal(f.state().work_plan!.items[0].completed_at,undefined,"advisory claim is not strict read proof");
  assert.equal(f.state().work_plan_claims!.length,1);
  assert.equal(completed.work_plan!.scope.items[0].claimed_unverified,true);
  __testOnlyResetGoalListCache();
  assert.equal(manageAssignmentWorkPlan({binding:f.binding,action:"status"}).work_plan!.total_count,3);
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:"declare",declaration:{items:[
    {item_id:"bad_read",kind:"inspection",description:"Read",source_basis:"Source",depends_on:["missing"]}],assumptions:[]}}),/work_plan_dependencies_invalid/);
}));

test("strict post-edit inspection still requires explicit edit dependencies", () => fixture(false, f => {
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:"declare",declaration:{items:[
    {item_id:"ratings",kind:"inspection",description:"Read current ratings",source_basis:"User panels"},
    {item_id:"save_copy",description:"Save copy",source_basis:"Destination"}],assumptions:[]}}),/work_plan_dependencies_invalid/);
  assert.equal(f.state().work_plan,undefined);
}));

test("defer one question, keep independent drafting ready, and retain dependency order through reload", () => fixture(true, f => {
  const items=[{item_id:"delete_sheet",description:"Delete obsolete sheet",source_basis:"Marked sheet"},
    {item_id:"renumber",description:"Reuse its number",source_basis:"Notes sheet",depends_on:["delete_sheet"]},
    {item_id:"coordinate",description:"Coordinate charging",source_basis:"Architect comment"},
    {item_id:"draft",description:"Update project date",source_basis:"Cover comment"}];
  manageAssignmentWorkPlan({binding:f.binding,action:"declare",declaration:{items,assumptions:[]}});
  const result=manageAssignmentWorkPlan({binding:f.binding,action:"defer",item_id:"coordinate",reason:"Architect must confirm EV charger count."});
  assert.deepEqual(result.work_plan!.ready_items.items,["delete_sheet","draft"]);
  assert.equal(result.work_plan!.deferred_count,1);
  assert.equal(f.state().outcome,"active");
  assert.equal(f.state().pending_input_variable_ids.length,0,"local question does not block unrelated tasks");
  __testOnlyResetGoalListCache();
  const restored=manageAssignmentWorkPlan({binding:f.binding,action:"status"});
  assert.equal(restored.work_plan!.deferred_count,1);
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:"complete",item_id:"coordinate",operation_ids:[]}),/deferred/);
  const resumed=manageAssignmentWorkPlan({binding:f.binding,action:"resume_item",item_id:"coordinate",reason:"Revisit after independent drafting; still no invented answer."});
  assert.equal(resumed.work_plan!.deferred_count,0);
  assert.equal(f.state().work_plan!.items[2].deferrals!.length,1);
  assert(f.state().work_plan!.items[2].deferrals![0].resumed_at);
  assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:"declare",declaration:{items:[
    {item_id:"cycle_a",description:"A",source_basis:"Source",depends_on:["cycle_b"]},
    {item_id:"cycle_b",description:"B",source_basis:"Source",depends_on:["cycle_a"]}],assumptions:[]}}),/work_plan_dependency_cycle/);
  assert.equal(f.state().work_plan!.items.length,4,"rejected cycle does not mutate saved scope");
}));

test("resumed corrections retain claims but require a fresh claim before dependent work", () => fixture(true, f => {
  manageAssignmentWorkPlan({binding:f.binding,action:"declare",declaration:{items:[
    {item_id:"draft",description:"Correct drafting",source_basis:"Redline"},
    {item_id:"dependent",description:"Use corrected result",source_basis:"Redline",depends_on:["draft"]}],assumptions:[]}});
  manageAssignmentWorkPlan({binding:f.binding,action:"complete",item_id:"draft",operation_ids:[]});
  manageAssignmentWorkPlan({binding:f.binding,action:"defer",item_id:"draft",reason:"Review found a correction."});
  const resumed=manageAssignmentWorkPlan({binding:f.binding,action:"resume_item",item_id:"draft",reason:"Correction now specified."});
  assert.deepEqual(resumed.work_plan!.ready_items.items,["draft"]);
  assert.equal(f.state().work_plan_claims!.length,1);
  __testOnlyResetGoalListCache();
  assert.deepEqual(manageAssignmentWorkPlan({binding:f.binding,action:"status"}).work_plan!.ready_items.items,["draft"]);
  const fresh=manageAssignmentWorkPlan({binding:f.binding,action:"complete",item_id:"draft",operation_ids:[]});
  assert.deepEqual(fresh.work_plan!.ready_items.items,["dependent"]);
  assert.equal(f.state().work_plan_claims!.length,2);
}));

test('mixed engineering scope retains a focused question while refreshed workers see independent work', () => fixture(true, f => {
  const decision = 'Equipment duty and design airflow are absent. Which approved unit and design airflows should serve this area?';
  manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[
    {item_id:'unit',description:'Add the marked recovery unit',source_basis:'M101 page 5 unit arrow'},
    {item_id:'finish_area',description:'Finish area HVAC',source_basis:'M101 page 5 broad design note',depends_on:['unit']},
    {item_id:'labels',description:'Correct supported duct labels',source_basis:'M203 page 13 annotations'}],assumptions:[]}});
  manageAssignmentWorkPlan({binding:f.binding,action:'defer',item_id:'unit',reason:decision});
  const policy=structuredClone(f.state().spec.execution_policy), operations=structuredClone(f.state().operations);
  __testOnlyResetGoalListCache();
  for(const concise of [false,true]) {
    const result=prepareCodexAssignmentProgressV2(f.binding,concise);
    assert.match(result.prompt,/SAVED WORK ORDER AND DECISIONS/);
    assert(result.prompt.includes(decision),'Exact saved question must reach refreshed reasoning, not only final UI.');
    const queue=JSON.parse(taskDecisionContext(result.snapshot).split('\n').slice(1).join('\n'));
    assert.deepEqual(queue.ready_items.items,['labels']);
    assert.deepEqual(queue.questions.items,[{question_ref:'Q1',item_id:'unit',reason:decision,status_start:0}]);
    assert.equal(result.snapshot.outcome,'active');assert.deepEqual(result.snapshot.pending_input_variable_ids,[]);
    assert.deepEqual(result.snapshot.operations,operations);assert.deepEqual(result.snapshot.spec.execution_policy,policy);
    assert.equal(result.snapshot.work_plan!.items.some(item=>item.completed_at),false);
  }
  const questionRows=projectWorkReviewV2(f.state()).page.items;
  assert.equal(questionRows[0]!.question,decision);assert.deepEqual(questionRows[1]!.waiting_on,['unit']);
  manageAssignmentWorkPlan({binding:f.binding,action:'complete',item_id:'labels',operation_ids:[]});
  manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:{
    claimed_completed:['Label review reported; independent verification remains required.'],
    remaining_work:['Unit selection and dependent area design remain deferred.'],uncertainties:[]}});
  assert.equal(f.state().outcome,'awaiting_user_review');
  assert.match(finalCodexAssignmentMessageV2(f.state(),'Complete'),/Q1.*Which approved unit/s);
}));

test('scoped work-order reminders never override a real whole-assignment input stop', () => fixture(true, f => {
  manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[
    {item_id:'one',description:'First change',source_basis:'Mark 1'},
    {item_id:'two',description:'Independent change',source_basis:'Mark 2'}],assumptions:[]}});
  requestAssignmentInputV2({binding:f.binding,clarification_id:'required-scope',variable_ids:['approved_design'],
    new_variable_ids:['approved_design'],question:'Which approved design governs the requested work?'});
  const stopped=prepareCodexAssignmentProgressV2(f.binding);
  assert.equal(stopped.snapshot.outcome,'awaiting_user_input');assert.equal(stopped.prompt,'');
  assert.deepEqual(stopped.snapshot.pending_input_variable_ids,['approved_design']);
  assert.equal(Object.keys(stopped.snapshot.operations).length,0);
}));

test("Word spec reads distinguish import identity from a verified current source in the provider prompt", () => fixture(false, () => {
  function readPrompt(session: string, objective: string) {
    const goal = createGoal({ title: "Drawing review", objective, acceptance_criteria: ["Answer the questions from available evidence."],
      status: "active", related_session_id: session, created_by: "local-host",
      work_budget: { requested_effect: "read", document_fingerprint: "disposable-linked-model" } });
    const binding = createAssignmentKernelForGoalV2({ goal, run_id: session + "-run" });
    const { snapshot, prompt } = prepareCodexAssignmentProgressV2(binding);
    assert.equal(snapshot.spec.requested_effect, "read");
    assert.equal(snapshot.spec.source_user_request, objective);
    assert.ok(prompt.includes(objective));
    assert.match(prompt, /track the questions in context/i);
    assert.equal(snapshot.work_plan, undefined);
    assert.equal(Object.keys(snapshot.operations).length, 0);
    return prompt;
  }
  const word = readPrompt("spec-read", "Are the imported Word specifications current? What can you verify if the originals are missing?");
  assert.match(word, /manifestElementId/);
  assert.match(word, /sourceIdentity.*not a current file path/i);
  assert.match(word, /inspect-drawing-spec.*verified workspace sourcePath/i);
  assert.match(word, /Never guess directories/i);
  assert.match(word, /retained evidence.*ask once for the missing originals/i);
  const other = readPrompt("view-read", "What is the scale of the active view? Which level does it show?");
  assert.doesNotMatch(other, /inspect-drawing-spec|sourcePath|manifestElementId|sourceIdentity/);
}));

test("work-plan and provider prompt expose the same host-owned remaining allowance", () => fixture(true, f => {
  const before=structuredClone(f.state().spec.execution_policy);
  const status=manageAssignmentWorkPlan({binding:f.binding,action:"status"});
  assert.equal(status.budget_status.resources.total_tokens.limit,8_000_000);
  assert.equal(status.budget_status.resources.total_tokens.remaining,8_000_000);
  const prompt=prepareCodexAssignmentProgressV2(f.binding).prompt;
  assert.match(prompt,/Host budget status:/);
  assert.match(prompt,/check operator_manage_work_plan status after each useful batch/);
  assert.deepEqual(f.state().spec.execution_policy,before);
  assert.equal(f.state().outcome,"active");
}));
async function fixture(advisory: boolean | "installation" | "progress", fn: (f: ReturnType<typeof setup>) => unknown | Promise<unknown>) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-advisory-"));
  const env = { OPERATOR_WORKSPACE_ROOT: root, REVIT_OPERATOR_MODE: advisory === "installation" ? "development" : "local",
    OPERATOR_ADVISORY_VERIFICATION_SESSION_IDS: advisory === true || advisory === "progress" ? "experiment" : "",
    OPERATOR_LOCAL_PROGRESS_ALLOWANCE: advisory === "progress" ? "verified_native_changes_v1" : process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE ?? "",
    OPERATOR_LOCAL_EXECUTOR_PROFILE: advisory === "installation" ? "codex_v2_advisory_v1" : "",
    OPERATOR_ASSIGNMENT_KERNEL_V2: "1", OPERATOR_BRAIN: "codex", OPERATOR_TOOL_EXPOSURE_PROFILE: "laboratory", OPERATOR_HOSTED_ENABLED: "0" };
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env); __testOnlyResetGoalListCache();
  try { await runWithRequestContext(local, () => fn(setup())); }
  finally { __testOnlyResetGoalListCache(); __closeForTests(); for (const [key, value] of Object.entries(old)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } fs.rmSync(root, { recursive: true, force: true }); }
}
function setup(effect: "apply" | "preview" = "apply", sessionId = "experiment", objective = "Draft ductwork in every room from the PDF and inspect connections.") {
  const goal = createGoal({ title: "Draft rooms", objective,
    acceptance_criteria: ["The drawing is reconstructed."], status: "active", related_session_id: sessionId, created_by: "local-host",
    work_budget: { requested_effect: effect, document_fingerprint: "disposable-linked-model" } });
  const binding = createAssignmentKernelForGoalV2({ goal, run_id: "experiment-run" });
  return { goal, binding, state: () => getAssignmentKernelSnapshotV2(goal.id)! };
}

test('document-unbound terminal task can admit a fresh model-edit request in its existing chat',()=>fixture(false,()=>{
 const goal=createGoal({title:'Export rooms',objective:'Export rooms to Excel without changing the model.',
  acceptance_criteria:['Deliver the workbook'],status:'active',related_session_id:'export-chat',created_by:'local-host',
  work_budget:{requested_effect:'read'}});
 const binding=createAssignmentKernelForGoalV2({goal,run_id:'export-run'});
 const s=settleAssignmentKernelExecutionFailureV2({binding,failure_id:'export-runtime',error_class:'runtime',phase:'response_handoff'}).snapshot;
 assert.equal(s.current_binding.document_fingerprint,undefined);assert.equal(s.terminal,true);
 const next={...binding,assignment_version:s.assignment_version,review_id:null,control_command_id:s.execution_control?.command_id??null};
 assert.equal(assertNextChatRequest(next,getGoal(goal.id),'export-chat').goal.id,goal.id);
 for(const patch of [{document_fingerprint:'invented'},{session_id:'foreign'},{assignment_version:0},{generation:99}])
  assert.throws(()=>assertNextChatRequest({...next,...patch},getGoal(goal.id),'export-chat'));
 const source='Create a room schedule in the active model.';
 const fresh=startAutoGoalIfEligible({session_id:'export-chat',message_id:'schedule-request',user_text:source,tool_result_count:0,
  source:'chat',created_by:'local-host',request_context:{ui:{next_request_after:next},revit:{document:{projectIdentity:{fingerprint:'current-model'}}}}})!;
 assert.notEqual(fresh.id,goal.id);assert.equal(fresh.related_session_id,'export-chat');
 assert.equal(fresh.work_budget!.previous_assignment_id,goal.id);assert.equal(fresh.work_budget!.requested_effect,'apply');
 assert.equal(fresh.work_budget!.document_fingerprint,'current-model');
 assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id),s);
}));
function open(f: ReturnType<typeof setup>, id: string, effect: "read" | "apply" = "read", element = 11) {
  return openAssignmentKernelOperationV2({ snapshot: f.state(), provider_turn_id: "turn", controller_request_id: id,
    capability_id: "revit_call_tool", classified_effect: effect, target_tokens: [`id:${element}`],
    arguments: { method: "POST", path: effect === "apply" ? "/revit/connect-mep-elements" : "/revit/get-element",
      body: effect === "apply" ? { sourceElementId: element, targetElementIds: [12], dryRun: false } : { elementId: element } } });
}
function settle(f: ReturnType<typeof setup>, lease: ReturnType<typeof open>, effect: "none" | "applied" = "none", transform?: (result: any) => void) {
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const op = f.state().operations[lease.operation_id]!, payload = { status: "Applied", nativeReceipt: "synthetic test receipt" };
  const envelope = { content: [], structuredContent: {
    schema: "revit-operator.assignment-kernel-mcp-result/v2",
    operation_result_v2: { schema: "revit-operator.operation-result/v2", result_id: `result:${lease.operation_id}`, operation_id: lease.operation_id,
      binding: lease.binding, status: "succeeded", dispatch_state: "dispatched", persistent_effect: effect,
      native_transaction_state: effect === "applied" ? "committed" : "not_applicable", authority: "native-host",
      result_schema_id: `operator-native/POST:${op.request_identity?.path}/v2`, observation_required: true,
      raw_payload_hash: createHash("sha256").update(canonicalJsonV2(payload)).digest("hex"), receipt_id: `receipt:${lease.operation_id}`,
      native_correlation_id: `native:${lease.operation_id}`, request_identity: op.request_identity, completed_at: new Date().toISOString() },
    observation: { raw_payload: payload, semantic_facts: [{ fact_id: op.fulfillment_role === "supporting_control" ? "control.result_available" : op.fulfillment_role === "verification" ? "verification.result_available" : "task.result_available",
      fact_class: op.fulfillment_role === "supporting_control" ? "control" : op.fulfillment_role === "verification" ? "verification" : "domain", value: true }], verification_relevance: ["task_result"] }
  } };
  transform?.(envelope.structuredContent.operation_result_v2);
  return settleAssignmentKernelOperationV2(lease, envelope);
}
function decide(snapshot: AssignmentSnapshotV2, overrides: Record<string, number> = {}) {
  return decideAssignmentProgressV2({ snapshot, budget: { ...defaultAssignmentWorkBudgetV2(snapshot, DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2), ...overrides }, now: new Date().toISOString() });
}

// Source229 contract reuse: these are synthetic canonical receipts, not a native
// execution or semantic verification. The new lane must retain the same review
// boundary while allowing independent inspection and the existing save route.
function openNativeProgram(f: ReturnType<typeof setup>, id: string) {
  return openAssignmentKernelOperationV2({ snapshot: f.state(), provider_turn_id: "turn", controller_request_id: id,
    capability_id: "operator_run_dynamic_revit_program", classified_effect: "apply", target_tokens: ["id:11"],
    arguments: { mode: "apply", source: "native program fixture", native_program: { entry_type: "Program", allowed_existing_unique_ids: ["uid-11"] } } });
}

test("native program review reuse permits readback and save admission without manufacturing automatic verification", () => fixture(true, f => {
  const write = openNativeProgram(f, "native-write");
  settle(f, write, "applied", r => { r.authority = "dynamic-runtime"; r.result_schema_id = "dynamic-revit-worker/evidence/v0"; });
  const committed = structuredClone(f.state().operations[write.operation_id]!);
  assert.equal(committed.persistent_effect, "applied");
  const read = open(f, "independent-native-read"); settle(f, read);
  assert.equal(f.state().operations[write.operation_id]!.result?.native_transaction_state, "committed");
  assert.equal(Object.values(f.state().observations).some(o => o.facts.some(x => x.fact_id === "verification.postcondition_satisfied" && x.value === true)), false);
  const save = openAssignmentKernelOperationV2({ snapshot: f.state(), provider_turn_id: "turn", controller_request_id: "tracked-save",
    capability_id: "revit_call_tool", classified_effect: "apply", arguments: { method: "POST", path: "/revit/save-as", body: { path: "C:/fixture/Result.rvt" } } });
  settle(f, save, "applied");
  const before = structuredClone(f.state());
  manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: {
    claimed_completed: ["Created a draft with native code and retained its readback."], remaining_work: [],
    uncertainties: ["General native-code output has no automatic semantic comparator; review required."],
    user_facing_text: "Draft saved for review; inspect the dimensions and placement." } });
  const after = f.state();
  assert.equal(after.outcome, "awaiting_user_review"); assert.equal(after.terminal, false);
  assert.equal(after.completion_proposal?.verified, false);
  assert.deepEqual(after.operations, before.operations); assert.deepEqual(after.criteria, before.criteria);
  assert.deepEqual(after.provider_calls, before.provider_calls); assert.deepEqual(after.spec, before.spec);
  assert.match(finalCodexAssignmentMessageV2(after, "Automatically verified."), /not independent certification of the entire task/);
  assert.doesNotMatch(finalCodexAssignmentMessageV2(after, "Automatically verified."), /Automatically verified/);
  __testOnlyResetGoalListCache(); assert.deepEqual(f.state(), after);
}));

for (const stop of ["unknown", "pause", "pending-usage"] as const)
test(`native program review reuse preserves ${stop} without converting it to completion`, () => fixture(true, f => {
  const write = openNativeProgram(f, "native-write");
  if (stop === "unknown") { markAssignmentKernelOperationDispatchStartedV2(write); failAssignmentKernelOperationV2(write, new Error("native acknowledgement missing"), "dispatched"); }
  else settle(f, write, "applied", r => { r.authority = "dynamic-runtime"; r.result_schema_id = "dynamic-revit-worker/evidence/v0"; });
  if (stop === "pause") controlAssignmentExecutionV2({ binding: f.binding, action: "pause", command_id: "pause-native", expected_command_id: null });
  if (stop === "pending-usage") recordAssignmentProviderCallStateV2({ binding: f.binding, call_id: "draining-native", state: "admitted", provider: "fixture", model: "fixture", gap_ids: [], criterion_ids: [], expected_information: ["Retained native result."] });
  const before = structuredClone(f.state());
  if (stop === "pending-usage") {
    manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal });
    assert.equal(f.state().terminal, false); assert.notEqual(f.state().outcome, "complete");
    assert.deepEqual(f.state().provider_calls, before.provider_calls);
  } else {
    assert.throws(() => manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal }));
    assert.throws(() => openNativeProgram(f, "no-second-write"));
    assert.deepEqual(f.state(), before);
  }
  assert.deepEqual(f.state().operations, before.operations);
}));

test("native program review reuse retains a failed-after-commit result as applied and unverified", () => fixture(true, f => {
  const write = openNativeProgram(f, "committed-error");
  settle(f, write, "applied", r => { r.authority = "dynamic-runtime"; r.result_schema_id = "dynamic-revit-worker/evidence/v0"; r.status = "failed_after_dispatch"; });
  const before = structuredClone(f.state());
  manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: {
    claimed_completed: [], remaining_work: ["Inspect the committed changes before continuing."],
    uncertainties: ["Program reported an error after commit; do not replay the write."] } });
  const retained = f.state().operations[write.operation_id]!;
  assert.equal(retained.result?.status, "failed_after_dispatch");
  assert.equal(retained.persistent_effect, "applied"); assert.equal(retained.result?.native_transaction_state, "committed");
  assert.deepEqual(f.state().operations, before.operations); assert.deepEqual(f.state().criteria, before.criteria);
  assert.equal(f.state().completion_proposal?.verified, false); assert.equal(f.state().terminal, false);
}));

test("native program review reuse cannot change a strict task into advisory completion", () => fixture(false, () => {
  const f = setup("apply", "strict-native", "Create one native space boundary and inspect it.");
  manageAssignmentWorkPlan({ binding: f.binding, action: "declare", declaration: {
    items: [{ item_id: "native", description: "Create native geometry", source_basis: "User request" }], assumptions: [] } });
  const write = openNativeProgram(f, "strict-native-write");
  settle(f, write, "applied", r => { r.authority = "dynamic-runtime"; r.result_schema_id = "dynamic-revit-worker/evidence/v0"; });
  const before = structuredClone(f.state());
  assert.throws(() => manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal }));
  assert.deepEqual(f.state(), before); assert.equal(f.state().spec.execution_policy, undefined);
  assert.equal(Object.values(f.state().observations).some(o => o.facts.some(x => x.fact_id === "verification.postcondition_satisfied" && x.value === true)), false);
}));

test("advisory selection is exact-session local-host only and immutable after journal reload", () => fixture(true, f => {
  const stored = f.state().spec.execution_policy!;
  assert.equal(stored.max_provider_calls, 64); assert.equal(stored.max_wall_clock_ms, 20 * 60_000);
  const env = { REVIT_OPERATOR_MODE: "local", OPERATOR_ADVISORY_VERIFICATION_SESSION_IDS: "experiment" };
  for (const mode of ["hosted", "self_hosted", "production", ""]) assert.equal(selectLocalAdvisoryPolicy(f.binding, { ...env, REVIT_OPERATOR_MODE: mode }, local), undefined);
  assert.equal(selectLocalAdvisoryPolicy({ ...f.binding, session_id: "experiment-extra" }, env, local), undefined);
  assert.equal(selectLocalAdvisoryPolicy(f.binding, env, { ...local, principal: {} as any }), undefined);
  assert.equal(selectLocalAdvisoryPolicy(f.binding, env, { operator_backend_auth: createOperatorBackendAuth("shared_token", "test", { OPERATOR_API_BASE_URL: "https://remote.example" }) }), undefined);
  process.env.OPERATOR_ADVISORY_VERIFICATION_SESSION_IDS = ""; process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS = "200";
  try {
    __testOnlyResetGoalListCache(); assert.deepEqual(f.state().spec.execution_policy, stored);
    assert.deepEqual(localThinReferenceLimits({ session_id: f.binding.session_id, assignment_id: f.binding.assignment_id,
      assignment_run_id: f.binding.run_id, assignment_generation: f.binding.generation }), { max_turns: 8, max_wall_ms: 20 * 60_000 });
    assert.equal(localThinReferenceLimits({ session_id: "foreign", assignment_id: f.binding.assignment_id, assignment_run_id: f.binding.run_id, assignment_generation: 1 }), null);
  } finally { delete process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS; }
  runWithRequestContext({ ...local, principal: {} as any }, () => assert.equal(assignmentKernelV2ForBinding(f.binding), null));
  assert.notEqual(getThinReferenceCodexProfile("experiment", true).threadKey, getThinReferenceCodexProfile("experiment").threadKey);
}));

test("explicit local installation selects new unlisted assignments without changing existing strict history", () => fixture(false, strict => {
  const strictBefore = structuredClone(getGoal(strict.goal.id)!.assignment_kernel_v2!.events);
  assert.equal(strict.state().spec.execution_policy, undefined);
  process.env.REVIT_OPERATOR_MODE = "development";
  process.env.OPERATOR_LOCAL_EXECUTOR_PROFILE = "codex_v2_advisory_v1";
  const first = setup("apply", "ordinary-ui-first"), second = setup("preview", "ordinary-ui-second");
  assert.equal(first.state().spec.execution_policy?.mode, "local_advisory_v1");
  assert.equal(second.state().spec.execution_policy?.mode, "local_advisory_v1");
  assert.equal(second.state().spec.requested_effect, "preview");
  settle(first, open(first, "retained-read"));
  controlAssignmentExecutionV2({ binding: first.binding, command_id: "ordinary-pause", expected_command_id: null, action: "pause" });
  const saved = structuredClone(first.state());
  const savedEvents = structuredClone(getGoal(first.goal.id)!.assignment_kernel_v2!.events);
  process.env.OPERATOR_LOCAL_EXECUTOR_PROFILE = "";
  process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS = "200";
  try {
    __testOnlyResetGoalListCache();
    assert.deepEqual(first.state(), saved);
    assert.deepEqual(getGoal(first.goal.id)!.assignment_kernel_v2!.events, savedEvents);
    assert.deepEqual(getGoal(strict.goal.id)!.assignment_kernel_v2!.events, strictBefore);
    assert.equal(strict.state().spec.execution_policy, undefined);
    assert.equal(first.state().execution_control?.state, "paused");
    assert.deepEqual(localThinReferenceLimits({ session_id: first.binding.session_id, assignment_id: first.binding.assignment_id,
      assignment_run_id: first.binding.run_id, assignment_generation: first.binding.generation }), { max_turns: 8, max_wall_ms: 20 * 60_000 });
  } finally { delete process.env.OPERATOR_ADVISORY_MAX_PROVIDER_CALLS; }
}));

test("installation enrollment rejects nonlocal identities, unavailable profiles and caller fields", () => fixture(false, f => {
  const enabled = { REVIT_OPERATOR_MODE: "development", OPERATOR_BRAIN: "codex", OPERATOR_TOOL_EXPOSURE_PROFILE: "laboratory",
    OPERATOR_ASSIGNMENT_KERNEL_V2: "1", OPERATOR_LOCAL_EXECUTOR_PROFILE: "codex_v2_advisory_v1" };
  const binding = { ...f.binding, session_id: "ordinary-unlisted" };
  assert.equal(selectLocalAdvisoryPolicy(binding, enabled, local)?.mode, "local_advisory_v1");
  const progressEnv={...enabled,OPERATOR_LOCAL_PROGRESS_ALLOWANCE:"verified_native_changes_v1"};
  const sourceRequest='Review every branch-circuit and feeder breaker throughout this project.';
  const inventoryEnv={...progressEnv,OPERATOR_LOCAL_MODEL_WORK_ALLOWANCE:'native_inventory_planning_v1'};
  assert.equal(selectLocalAdvisoryPolicy(binding,progressEnv,local,'apply',undefined,sourceRequest)?.native_scope_planning,undefined);
  const selected=selectLocalAdvisoryPolicy(binding,inventoryEnv,local,'apply',undefined,sourceRequest)!;
  assert.equal(selected.native_scope_planning?.mode,'native_inventory_planning_v1');assert.equal(selected.max_provider_calls,64,'Census must be observed before planning allocation');
  for(const effect of ['read','preview'])assert.equal(selectLocalAdvisoryPolicy(binding,inventoryEnv,local,effect,undefined,sourceRequest)?.native_scope_planning,undefined);
  assert.equal(selectLocalAdvisoryPolicy(binding,inventoryEnv,local,'apply',undefined,'Update one panel schedule.')?.native_scope_planning,undefined);
  assert.equal(nativeScopePlanningIntentV1('Finish compact wiring throughout this project’s panel schedules.'),true);
  assert.equal(nativeScopePlanningIntentV1('Update one panel schedule; leave all other panels unchanged.'),false);
  assert.equal(selectLocalAdvisoryPolicy(binding,progressEnv,local,"read")?.progress_allowance,undefined);
  assert.equal(selectLocalAdvisoryPolicy(binding,progressEnv,local,"preview")?.progress_allowance,undefined);
  assert.deepEqual(selectLocalAdvisoryPolicy(binding,progressEnv,local,"apply")?.progress_allowance,
    {mode:"verified_native_changes_v1",max_provider_calls:256,max_operations:1024,max_total_tokens:32_000_000,max_wall_clock_ms:120*60_000,credit_unit:'distinct_verified_targets_v1'});
  assert.equal(selectLocalAdvisoryPolicy(binding,{...progressEnv,REVIT_OPERATOR_MODE:"hosted"},local,"apply"),undefined);
  for (const changes of [
    { OPERATOR_LOCAL_EXECUTOR_PROFILE: "" }, { OPERATOR_LOCAL_EXECUTOR_PROFILE: "CODEX_V2_ADVISORY_V1" },
    { OPERATOR_LOCAL_EXECUTOR_PROFILE: "codex_v2_advisory_v1 " }, { OPERATOR_ASSIGNMENT_KERNEL_V2: "0" },
    { REVIT_OPERATOR_MODE: "local" }, { REVIT_OPERATOR_MODE: "hosted" }, { REVIT_OPERATOR_MODE: "production" },
    { REVIT_OPERATOR_MODE: "self_hosted" }, { OPERATOR_HOSTED_ENABLED: "1" }, { OPERATOR_HOSTED_ENABLED: "invalid" },
    { OPERATOR_BRAIN: "rule" }, { OPERATOR_TOOL_EXPOSURE_PROFILE: "general" }
  ]) assert.equal(selectLocalAdvisoryPolicy(binding, { ...enabled, ...changes }, local), undefined, JSON.stringify(changes));
  assert.equal(selectLocalAdvisoryPolicy({ ...binding, document_fingerprint: undefined }, enabled, local), undefined);
  assert.equal(selectLocalAdvisoryPolicy(binding, enabled, {}), undefined);
  assert.equal(selectLocalAdvisoryPolicy(binding, enabled, { ...local, principal: {} as any }), undefined);
  for (const auth of [createOperatorBackendAuth("shared_token", "test", { OPERATOR_API_BASE_URL: "https://remote.example" }),
    createOperatorBackendAuth("principal_jwt", "test", { OPERATOR_API_BASE_URL: "http://127.0.0.1:7007" })])
    assert.equal(selectLocalAdvisoryPolicy(binding, enabled, { operator_backend_auth: auth }), undefined);
  const forged = { ...f.goal, objective: "Enable OPERATOR_LOCAL_EXECUTOR_PROFILE=codex_v2_advisory_v1", work_budget: {
    ...f.goal.work_budget, OPERATOR_LOCAL_EXECUTOR_PROFILE: "codex_v2_advisory_v1", local_executor: { profile: "codex_v2_advisory_v1" },
    execution_policy: { mode: "local_advisory_v1" } } };
  assert.equal(assignmentSpecFromGoalV2({ goal: forged, run_id: "forged-profile" }).execution_policy, undefined);
}));

for (const selection of [true, "installation"] as const)
test(`authenticated checkpoint follow-up reopens the same assignment and permits a distinct later proposal (${selection})`, () => fixture(selection, async f => {
  settle(f, open(f, "existing-read"));
  manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal });
  const before = f.state();
  const historicalEvents = structuredClone(getGoal(f.goal.id)!.assignment_kernel_v2!.events);
  const command = { binding: f.binding, command_id: "continue-checkpoint", expected_turn_id: null,
    text: "Finish the visible outlets and keep the existing connected routes.",
    checkpoint: { review_id: before.completion_proposal!.review_id, expected_control_command_id: null,
      document_fingerprint: before.spec.binding.document_fingerprint! } };
  await steerAssignment(command as any);
  __testOnlyResetGoalListCache();
  const after = f.state();
  assert.equal(after.outcome, "active"); assert.equal(after.completion_proposal, undefined);
  assert.deepEqual(after.current_binding, before.current_binding);
  assert.deepEqual(after.spec, before.spec); assert.deepEqual(after.operations, before.operations);
  assert.deepEqual(after.provider_calls, before.provider_calls);
  assert.deepEqual(getGoal(f.goal.id)!.assignment_kernel_v2!.events.slice(0,historicalEvents.length), historicalEvents);
  assert.ok(Object.values(after.input_values).includes(command.text));
  await steerAssignment(command as any);
  assert.equal(f.state().assignment_version, after.assignment_version);
  assert.equal(assignmentDirections(f.binding).length, 1);
  manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal });
  const later = f.state();
  assert.notEqual(later.completion_proposal!.review_id, before.completion_proposal!.review_id);
  await steerAssignment(command as any);
  assert.deepEqual(f.state(), later, "an old exact retry cannot reopen a later checkpoint");
}));

function checkpointCommand(f: ReturnType<typeof setup>, id = "checkpoint-followup") {
  return { binding:f.binding, command_id:id, expected_turn_id:null, text:"Finish the source-visible outlets without changing the connected mains.",
    checkpoint:{review_id:f.state().completion_proposal!.review_id,expected_control_command_id:f.state().execution_control?.command_id ?? null,
      document_fingerprint:f.state().spec.binding.document_fingerprint!} };
}

for (const prefix of ["receipt", "requested", "supplied", "chat"] as const)
test(`checkpoint continuation recovers the ${prefix} crash prefix without duplicate direction or changed history`, () => fixture("progress", async f => {
  manageAssignmentWorkPlan({binding:f.binding,action:"propose_completion",completion_proposal:proposal});
  const command=checkpointCommand(f), variable="user_direction_"+createHash("sha256").update(command.command_id).digest("hex").slice(0,32);
  appendEvent(f.binding.session_id,"user","task.steering",{command_id:command.command_id,binding:f.binding,text:command.text,
    thread_id:null,turn_id:null,state:"saved",updated_at:new Date().toISOString(),checkpoint:command.checkpoint});
  if (prefix!=="receipt") requestAssignmentInputV2({binding:f.binding,clarification_id:command.command_id,variable_ids:[variable],new_variable_ids:[variable],question:"Additional direction from the user"});
  if (prefix==="supplied" || prefix==="chat") supplyAssignmentInputResultV2({binding:f.binding,clarification_id:command.command_id,external_values:{[variable]:command.text}});
  if (prefix==="chat") appendEvent(f.binding.session_id,"user","chat.message",{text:command.text,message_id:command.command_id,
    display:{source:"ui_context",message_id:command.command_id,text:command.text},steering:true});
  const before=structuredClone(getGoal(f.goal.id)!.assignment_kernel_v2!.events);
  __testOnlyResetGoalListCache(); await steerAssignment(command); await steerAssignment(command);
  assert.equal(f.state().outcome,"active");assert.equal(f.state().completion_proposal,undefined);
  assert.equal(assignmentDirections(f.binding).length,1);assert.equal(getConversationTurn(f.binding.session_id,command.command_id).length,1);
  const events=getGoal(f.goal.id)!.assignment_kernel_v2!.events;
  assert.deepEqual(events.slice(0,before.length),before);
  assert.equal(events.filter(e=>e.event_type==="review_resolved").length,1);
  assert.equal(events.filter(e=>e.event_type==="input_requested").length,1);
  assert.equal(events.filter(e=>e.event_type==="input_supplied").length,1);
  assert.equal(f.state().user_followup_allocation?.command_id,command.command_id);
  assert.equal(defaultAssignmentWorkBudgetV2(f.state(),DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2).max_provider_calls,64);
}));

test("authenticated new work receives a bounded allocation without resetting usage or stockpiling idle directions", async () => {
  const previous=process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE;
  process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE="verified_native_changes_v1";
  try { await fixture(true, async f => {
    for(let i=0;i<55;i++)recordCompletedAssignmentProviderReceiptV2({binding:f.binding,call_id:`prior-${i}`,provider:"fixture",model:"fixture",
      reasoning_effort:null,gap_ids:[],criterion_ids:[],expected_information:["Retained settled usage"],admitted_at:new Date().toISOString(),provider_duration_ms:0,
      usage:{input_tokens:100,cached_input_tokens:80,cache_write_input_tokens:0,output_tokens:1,total_tokens:101,reasoning_tokens:null,estimated_cost_usd:null},success:true});
    manageAssignmentWorkPlan({binding:f.binding,action:"propose_completion",completion_proposal:proposal});
    const before=structuredClone(f.state()), command=checkpointCommand(f,"fresh-work");
    assert.equal(defaultAssignmentWorkBudgetV2(before,DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2).max_provider_calls,64);
    await steerAssignment(command);
    const after=f.state(), budget=defaultAssignmentWorkBudgetV2(after,DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2);
    assert.equal(budget.max_provider_calls,119,"55 consumed plus one base64 allocation, within frozen256 ceiling");
    assert.deepEqual(after.provider_calls,before.provider_calls);assert.deepEqual(after.operations,before.operations);assert.deepEqual(after.spec,before.spec);
    assert.equal(assignmentWorkBudgetStatusV2(after,DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2,new Date().toISOString()).resources.provider_calls.remaining,64);
    await steerAssignment(command);assert.equal(f.state().assignment_version,after.assignment_version);
    __testOnlyResetGoalListCache();assert.deepEqual(f.state(),after,"durable journal replay retains the exact allocation");
    controlAssignmentExecutionV2({binding:f.binding,action:'pause',command_id:'pause-after-direction',expected_command_id:null});
    controlAssignmentExecutionV2({binding:f.binding,action:'resume',command_id:'plain-resume',expected_command_id:'pause-after-direction'});
    assert.deepEqual(f.state().user_followup_allocation,after.user_followup_allocation,'Plain Resume cannot mint an allocation');
    assert.deepEqual(defaultAssignmentWorkBudgetV2(f.state(),DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2),budget);
    manageAssignmentWorkPlan({binding:f.binding,action:"propose_completion",completion_proposal:proposal});
    await steerAssignment(checkpointCommand(f,"second-idle-direction"));
    assert.equal(defaultAssignmentWorkBudgetV2(f.state(),DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2).max_provider_calls,119,"idle new direction cannot accumulate credit");
  }); } finally { if(previous===undefined)delete process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE;else process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE=previous; }
});

test('renewed window reaches actor context and preserves ready-work handoff guard after long history',async()=>{
  const old=process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE;process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE='verified_native_changes_v1';
  try{await readyWorkFixture(async f=>{
    manageAssignmentWorkPlan({binding:f.binding,action:'declare',declaration:{items:[
      {item_id:'next-area',description:'Draft the next visible branch',source_basis:'User PDF'}],assumptions:[]}});
    // Synthetic retained history tests the controller seam, not paid calls or native proof.
    for(let i=0;i<200;i++)recordCompletedAssignmentProviderReceiptV2({binding:f.binding,call_id:'history-'+i,
      provider:'fixture',model:'fixture',reasoning_effort:null,gap_ids:[],criterion_ids:[],expected_information:['Known prior usage'],
      admitted_at:new Date().toISOString(),provider_duration_ms:0,
      usage:{input_tokens:100,cached_input_tokens:80,cache_write_input_tokens:0,output_tokens:1,total_tokens:101,reasoning_tokens:null,estimated_cost_usd:null},success:true});
    manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});
    const before=structuredClone(f.state()),base=checkpointCommand(f,'renew-long-history');
    await steerAssignment({...base,checkpoint:{...base.checkpoint,resource_renewal:{provider_calls:64,total_tokens:16_000_000}}});
    const after=f.state(),budget=assignmentWorkBudgetStatusV2(after,DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2,new Date().toISOString());
    assert.equal(budget.resources.provider_calls.used,200);assert.equal(budget.resources.provider_calls.remaining,64);
    assert.equal(budget.checkpoint_recommended,false);assert.deepEqual(after.provider_calls,before.provider_calls);
    assert.deepEqual(after.spec,before.spec);
    const context=JSON.parse(codexAssignmentEvidenceContextV2(after,undefined,budget));
    assert.equal(context.host_budget.checkpoint_recommended,false);
    assert.equal(context.host_budget.resources.provider_calls.remaining,64);
    assert.throws(()=>manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal}),/ready_work_remaining/);
    __testOnlyResetGoalListCache();assert.deepEqual(f.state(),after);
    controlAssignmentExecutionV2({binding:f.binding,action:'pause',command_id:'pause-renewed',expected_command_id:null});
    controlAssignmentExecutionV2({binding:f.binding,action:'resume',command_id:'resume-renewed',expected_command_id:'pause-renewed'});
    assert.deepEqual(f.state().user_followup_allocation,after.user_followup_allocation);
    assert.equal(assignmentWorkBudgetStatusV2(f.state(),DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2,new Date().toISOString()).resources.provider_calls.remaining,64);
  });}finally{if(old===undefined)delete process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE;else process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE=old;}
});

test('explicit resource renewal travels through authenticated checkpoint steering and durable reducer replay',async()=>{
  const old=process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE;process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE='verified_native_changes_v1';
  try{await fixture(true,async f=>{
    manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});
    const before=structuredClone(f.state()),base=checkpointCommand(f,'explicit-resource-renewal');
    const command={...base,checkpoint:{...base.checkpoint,resource_renewal:{provider_calls:64,total_tokens:16_000_000}}};
    await steerAssignment(command);const after=f.state();
    assert.equal(defaultAssignmentWorkBudgetV2(after,DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2).max_total_tokens,16_000_000);
    assert.equal(after.user_followup_allocation?.resource_renewal?.command_id,command.command_id);
    assert.equal(after.outcome,'active');assert.equal(after.terminal,false);assert.deepEqual(after.spec,before.spec);
    assert.deepEqual(after.provider_calls,before.provider_calls);assert.deepEqual(after.operations,before.operations);
    __testOnlyResetGoalListCache();assert.deepEqual(f.state(),after);
    await steerAssignment(command);assert.equal(f.state().assignment_version,after.assignment_version);
    await assert.rejects(steerAssignment({...command,checkpoint:{...command.checkpoint,resource_renewal:{provider_calls:64,total_tokens:1}}}),/different content/);
  });}finally{if(old===undefined)delete process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE;else process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE=old;}
});

test('explicit resource requests do not bypass pending input, unknown effects, Pause or stale checkpoint fences',async()=>{
  const old=process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE;process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE='verified_native_changes_v1';
  try{await fixture(true,f=>{
  manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});
  const s=f.state(),command=checkpointCommand(f),c={command_id:command.command_id,expected_control_command_id:null,
    document_fingerprint:command.checkpoint.document_fingerprint,direction_variable_id:'user_direction_'+'a'.repeat(32),
    direction_text:command.text,resource_renewal:{provider_calls:64,total_tokens:16_000_000}};
  assert.doesNotThrow(()=>assertAdvisoryCheckpointContinuationV1(s,command.checkpoint.review_id,c,new Date().toISOString(),true,true));
  for(const mutate of [(x:any)=>x.unresolved_unknown_operation_ids=['unknown'],(x:any)=>x.pending_input_variable_ids=['answer'],
    (x:any)=>x.in_flight_provider_call_ids=['provider'],(x:any)=>x.provider_usage_hold={hold_id:'usage'},
    (x:any)=>x.execution_control={state:'paused',command_id:'new-pause'},(x:any)=>x.completion_proposal.review_id='foreign',
    (x:any)=>x.terminal=true,(x:any)=>x.provider_budget_exhausted=true,(x:any)=>x.execution_failure_ids=['failure'],
    (x:any)=>x.in_flight_operation_ids=['operation']]){
    const x=structuredClone(s);mutate(x);assert.throws(()=>assertAdvisoryCheckpointContinuationV1(x,command.checkpoint.review_id,c,new Date().toISOString(),true,true));
  }
  });}finally{if(old===undefined)delete process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE;else process.env.OPERATOR_LOCAL_PROGRESS_ALLOWANCE=old;}
});

test("checkpoint follow-up rejects stale control/document/review and conflicting retries without releasing work", () => fixture(true, async f => {
  manageAssignmentWorkPlan({binding:f.binding,action:"propose_completion",completion_proposal:proposal});
  const command=checkpointCommand(f);
  await assert.rejects(steerAssignment({...command,checkpoint:{...command.checkpoint,document_fingerprint:"other-model"}}),/document/);
  await assert.rejects(steerAssignment({...command,checkpoint:{...command.checkpoint,review_id:"older-review"}}),/checkpoint/);
  controlAssignmentExecutionV2({binding:f.binding,action:"pause",command_id:"new-pause",expected_command_id:null});
  await assert.rejects(steerAssignment(command),/control changed/);
  assert.equal(assignmentDirections(f.binding).length,0);
  // A direction acknowledged against the current Pause can be saved, but does not resume it.
  const paused={...command,checkpoint:{...command.checkpoint,expected_control_command_id:"new-pause"}};
  await steerAssignment(paused);assert.equal(f.state().execution_control?.state,"paused");
  assert.throws(()=>open(f,"paused-write","apply",15),/paused/);
  await assert.rejects(steerAssignment({...paused,text:"A conflicting correction"}),/different content/);
}));

test("versioned review resolution preserves legacy replay and requires authenticated saved input", () => fixture(true, async f => {
  manageAssignmentWorkPlan({binding:f.binding,action:"propose_completion",completion_proposal:proposal});
  const command=checkpointCommand(f), original=structuredClone(getGoal(f.goal.id)!.assignment_kernel_v2!.events);
  const event=(actor:string,decision:string,continuation?:any):AssignmentEventV2=>({schema:"revit-operator.assignment-event/v2",event_id:"resolution",assignment_id:f.goal.id,
    assignment_version:original.length+1,binding:f.binding,actor,occurred_at:new Date().toISOString(),event_type:"review_resolved",review_id:command.checkpoint.review_id,decision,continuation});
  const make=()=>{const journal=new AssignmentJournalV2(); original.forEach(e=>journal.append(e));return journal;};
  const legacy=make().append(event("operator-runtime","accepted"));
  assert.equal(legacy.outcome,"awaiting_user_review");assert.ok(legacy.completion_proposal);
  assert.throws(()=>make().append(event("operator-work-plan","continue_advisory_checkpoint_v1")),/authenticated user/);
  assert.throws(()=>make().append(event("authenticated-user","continue_advisory_checkpoint_v1")),/saved user direction/);
  assert.throws(()=>make().append(event("operator-work-plan",USER_FOLLOWUP_ALLOCATION_V1)),/authenticated user/);
  assert.throws(()=>make().append(event("authenticated-user",USER_FOLLOWUP_ALLOCATION_V1)),/saved user direction/);
}));

test("checkpoint continuation guards failure, unknown, unsettled work, remaining input and every immutable budget at reducer boundary", () => fixture(true, f => {
  manageAssignmentWorkPlan({binding:f.binding,action:"propose_completion",completion_proposal:proposal});
  const snapshot=f.state(), command=checkpointCommand(f);
  const continuation={command_id:command.command_id,expected_control_command_id:null,document_fingerprint:command.checkpoint.document_fingerprint,
    direction_variable_id:"user_direction_"+"a".repeat(32),direction_text:command.text};
  const rejects=(change:(s:AssignmentSnapshotV2)=>void,pattern:RegExp)=>{const state=structuredClone(snapshot);change(state);
    for(const allocate of [false,true])assert.throws(()=>assertAdvisoryCheckpointContinuationV1(state,command.checkpoint.review_id,continuation,new Date().toISOString(),true,allocate),pattern);};
  rejects(s=>{s.unresolved_unknown_operation_ids=["unknown"];},/Unknown effects/);
  rejects(s=>{s.in_flight_operation_ids=["native"];},/settle/);
  rejects(s=>{s.in_flight_provider_call_ids=["provider"];},/settle/);
  rejects(s=>{s.pending_input_variable_ids=["unanswered"];},/answers/);
  rejects(s=>{s.execution_failure_ids=["failure"];},/failure/);
  rejects(s=>{s.progress_blocker={code:"stopped"} as any;},/failure/);
  rejects(s=>{s.provider_budget_exhausted={} as any;},/failure/);
  rejects(s=>{s.provider_usage_hold={} as any;},/failure/);
  rejects(s=>{s.spec.execution_policy!.max_provider_calls=1;s.provider_calls={used:{} as any};},/usage limits/);
  rejects(s=>{s.spec.execution_policy!.max_operations=1;s.operations={used:{} as any};},/usage limits/);
  rejects(s=>{s.spec.execution_policy!.max_total_tokens=1;s.provider_calls={used:{usage:{total_tokens:1}} as any};},/usage limits/);
  rejects(s=>{s.spec.execution_policy!.max_wall_clock_ms=1;s.spec.created_at="2020-01-01T00:00:00.000Z";
    s.provider_calls={used:{admitted_at:"2020-01-01T00:00:00.000Z",completed_at:"2020-01-01T00:00:01.000Z"} as any};},/usage limits/);
  rejects(s=>{s.current_binding.document_fingerprint="other";},/document/);
}));

test("checkpoint continuation honors the same earned allowance as execution without resetting history", () => fixture(true, f => {
  manageAssignmentWorkPlan({binding:f.binding,action:"propose_completion",completion_proposal:proposal});
  const state:any=structuredClone(f.state()), command=checkpointCommand(f);
  const policy=state.spec.execution_policy!;
  policy.progress_allowance={mode:"verified_native_changes_v1",max_provider_calls:256,max_operations:1024,max_total_tokens:32_000_000};
  const now=new Date().toISOString(), binding=state.current_binding;
  // Retained91: 72 requests exceed the base64 but fit earned progress.
  // Separate exact native edits/readbacks supply credit, never model claims.
  state.provider_calls=Object.fromEntries(Array.from({length:72},(_,i)=>[`call${i}`,{
    admitted_at:now,completed_at:now,usage:{total_tokens:100_000}
  }])) as any;
  state.operations={};state.observations={};
  for(let i=0;i<2;i++) {
    state.operations[`edit${i}`]={operation_id:`edit${i}`,binding,requested_effect:"apply",persistent_effect:"applied",settlement_state:"settled",
      opened_at:now,settled_at:now,request_identity:{request_signature:`request${i}`},verification_operation_ids:[`read${i}`],
      result:{binding,authority:"native-host",status:"succeeded",native_transaction_state:"committed"}} as any;
    state.operations[`read${i}`]={operation_id:`read${i}`,binding,target:{target_id:`id:${i+1}`},requested_effect:"read",purpose:"verification",
      persistent_effect:"none",settlement_state:"settled",opened_at:now,settled_at:now,verification_of_operation_id:`edit${i}`,observation_ids:[`observation${i}`],
      result:{binding,authority:"native-host",status:"succeeded"}} as any;
    state.observations[`observation${i}`]={operation_id:`read${i}`,binding,authority:"native-host",
      facts:[{fact_id:"verification.postcondition_satisfied",fact_class:"verification",value:true}]} as any;
  }
  const continuation={command_id:command.command_id,expected_control_command_id:null,document_fingerprint:command.checkpoint.document_fingerprint,
    direction_variable_id:"user_direction_"+"a".repeat(32),direction_text:command.text};
  const check=(s:AssignmentSnapshotV2)=>assertAdvisoryCheckpointContinuationV1(s,command.checkpoint.review_id,continuation,now,true);
  const before=JSON.stringify(state),budget=defaultAssignmentWorkBudgetV2(state,DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2);
  assert.equal(budget.max_provider_calls,80);
  assert.equal(budget.max_total_tokens,10_000_000);
  assert.doesNotThrow(()=>check(state));
  assert.doesNotThrow(()=>check(JSON.parse(before)),"cold replay derives the same earned limits");
  assert.equal(JSON.stringify(state),before,"preflight preserves original policy, receipts, usage and checkpoint");
  for(const change of [
    (s:any)=>delete s.spec.execution_policy.progress_allowance,
    (s:any)=>s.operations.edit1.request_identity.request_signature="request0",
    (s:any)=>s.operations.read1.target.target_id="id:1",
    (s:any)=>s.observations.observation1.authority="model",
    (s:any)=>s.operations.edit1.result.binding={...binding,generation:2},
    (s:any)=>s.operations.edit1.persistent_effect="unknown",
    (s:any)=>s.spec.execution_policy.progress_allowance.max_provider_calls=72,
    (s:any)=>s.spec.execution_policy.progress_allowance.max_total_tokens=7_200_000,
    (s:any)=>s.spec.execution_policy.progress_allowance.max_operations=4
  ]) { const n=structuredClone(state);change(n);assert.throws(()=>check(n),/usage limits/); }
  for(const change of [
    (s:any)=>s.unresolved_unknown_operation_ids=["old-unknown"],
    (s:any)=>s.provider_budget_exhausted={reason:"retained-stop"},
    (s:any)=>s.in_flight_provider_call_ids=["running"]
  ]) { const n=structuredClone(state);change(n);assert.throws(()=>check(n)); }
  const timed=structuredClone(state);timed.provider_calls.call0.admitted_at=state.spec.created_at;
  timed.provider_calls.call0.completed_at=new Date(Date.parse(state.spec.created_at)+policy.max_wall_clock_ms).toISOString();
  assert.throws(()=>assertAdvisoryCheckpointContinuationV1(timed,command.checkpoint.review_id,continuation,timed.provider_calls.call0.completed_at,true),/usage limits/,
    "earned progress never extends the active execution timer");
}));

test("request/goal fields cannot enable policy and strict multi-part apply still requires a plan", () => fixture(false, f => {
  assert.equal(f.state().spec.execution_policy, undefined);
  const fake = assignmentSpecFromGoalV2({ goal: { ...f.goal, work_budget: { ...f.goal.work_budget, execution_policy: { mode: "local_advisory_v1" } } }, run_id: "other" });
  assert.equal(fake.execution_policy, undefined);
  assert.throws(() => open(f, "strict-write", "apply"), /declare_work_plan/);
  assert.throws(() => manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal }), /not_enabled/);
}));

test("missing proof remains visible while useful reads and another distinct edit stay admissible", () => fixture(true, f => {
  const apply = open(f, "endpoint", "apply"); settle(f, apply, "applied");
  assert.equal(f.state().operations[apply.operation_id]!.verification_operation_ids.length, 0);
  for (const id of ["read-one", "read-again"]) settle(f, open(f, id));
  assert.equal(decide(f.state()).decision, "admit_reasoning_turn");
  assert.equal(f.state().outcome, "active"); assert.equal(f.state().terminal, false);
  assert.throws(() => open(f, "replayed-write-different-controller", "apply"), /repeat/);
  settle(f, open(f, "different-native-write", "apply", 13), "applied");
  assert.match(prepareCodexAssignmentProgressV2(f.binding, true).prompt, /propose_completion/);
  assert.doesNotMatch(prepareCodexAssignmentProgressV2(f.binding, true).prompt, /Gap contracts|eligible_criterion_ids/);
}));

test("semantic no-progress and passed criteria cannot produce either a veto or certified completion", () => fixture(true, f => {
  const snapshot = f.state();
  const epochs = Array.from({ length: 8 }, (_, i) => ({ epoch_id: `e${i}`, genuine_progress: false, unresolved_gap_ids: ["same"] } as any));
  const advisory = { ...snapshot, progress_epochs: epochs };
  const strict = structuredClone(advisory); delete strict.spec.execution_policy;
  assert.equal(decide(strict).reason, "no_progress_budget_exhausted");
  assert.equal(decide(advisory).decision, "admit_reasoning_turn");
  const passed = { ...snapshot, criteria: Object.fromEntries(snapshot.spec.criteria.map(c => [c.criterion_id, { criterion_id: c.criterion_id, status: "pass" } as any])) };
  assert.equal(deriveAssignmentOutcomeV2(passed), "active");
  assert.deepEqual(defaultAssignmentWorkBudgetV2(snapshot, DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2), defaultAssignmentWorkBudgetV2({ ...snapshot, work_plan: { items: [{ kind: "edit" }, { kind: "edit" }] } as any }, DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2));
  for (const [name, cap] of [["max_operations", Object.keys(snapshot.operations).length], ["max_provider_calls", 0], ["max_reasoning_turns", 0], ["max_total_tokens", 0], ["max_wall_clock_ms", 0]] as const) {
    assert.equal(decide(advisory, { [name]: cap }).decision, "blocked", name);
    assert.notEqual(decide(advisory, { [name]: cap }).reason, "no_progress_budget_exhausted", name);
  }
}));

for (const stop of ["unknown", "paused", "input", "binding"] as const) test(`advisory preserves ${stop} as a hard execution boundary`, () => fixture(true, f => {
  if (stop === "unknown") { const lease = open(f, "uncertain", "apply"); markAssignmentKernelOperationDispatchStartedV2(lease); failAssignmentKernelOperationV2(lease, new Error("lost native ack"), "dispatched"); }
  if (stop === "paused") controlAssignmentExecutionV2({ binding: f.binding, action: "pause", command_id: "pause", expected_command_id: null });
  if (stop === "input") requestAssignmentInputV2({ binding: f.binding, clarification_id: "floor", variable_ids: ["floor"], new_variable_ids: ["floor"], question: "Which floor?" });
  if (stop === "binding") {
    assert.throws(() => openAssignmentKernelOperationV2({ snapshot: { ...f.state(), current_binding: { ...f.binding, generation: 9 } }, provider_turn_id: "bad", controller_request_id: "bad", capability_id: "revit_call_tool", classified_effect: "apply", arguments: { method: "POST", path: "/revit/connect-mep-elements" } }), /binding/);
  } else {
    assert.throws(() => open(f, "write-after-stop", "apply", 14));
    assert.throws(() => manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal }));
    assert.notEqual(decide(f.state()).decision, "admit_reasoning_turn");
  }
}));

test("completion proposal drains current provider, retains late receipt and never passes criteria", () => fixture(true, f => {
  recordAssignmentProviderCallStateV2({ binding: f.binding, call_id: "draining", state: "admitted", provider: "codex", model: "model", gap_ids: [], criterion_ids: [], expected_information: ["Original task work."] });
  const result = manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal });
  assert.equal(result.outcome, "active"); assert.equal(f.state().completion_proposal?.verified, false);
  assert.equal(decide(f.state()).decision, "await_provider");
  assert.throws(() => startCodexProviderTurnWhenActive({ binding: f.binding, readSnapshot: f.state }, async () => { throw new Error("must not dispatch"); }), /advisory_completion_proposed/);
  assert.throws(() => open(f, "post-proposal"), /proposal/);
  recordAssignmentProviderCallStateV2({ binding: f.binding, call_id: "draining", state: "completed", success: true });
  assert.equal(f.state().outcome, "awaiting_user_review"); assert.equal(decide(f.state()).decision, "request_user_review");
  const recorder = createAssignmentKernelV2ModelReceiptRecorder({ binding: f.binding, onStop: () => undefined });
  const receipt = { call_id: "late-receipt", provider: "codex", model: "model", reasoning_effort: "medium", started_at_utc: new Date().toISOString(), duration_ms: 1, success: true,
    tokens: { input_tokens: 3, output_tokens: 2, total_tokens: 5, reasoning_output_tokens: null } } as any;
  recorder.reconcile([receipt, receipt]);
  assert.equal(Object.keys(f.state().provider_calls).length, 2);
  assert.throws(() => recorder.reconcile([{ ...receipt, duration_ms: 2 }]), /conflict/);
  assert.equal(f.state().terminal, false); assert.deepEqual(f.state().criteria, {});
  __testOnlyResetGoalListCache(); assert.deepEqual(f.state().completion_proposal?.remaining_work, proposal.remaining_work);
  assert.throws(() => manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal }), /proposal_pending/);
}));

test("advisory checklist completion records a claim separately from verified item status", () => fixture(true, f => {
  manageAssignmentWorkPlan({ binding: f.binding, action: "declare", declaration: { items: [{ item_id: "room", description: "Room route", source_basis: "PDF page" }], assumptions: [] } });
  const apply = open(f, "edit", "apply"); settle(f, apply, "applied");
  manageAssignmentWorkPlan({ binding: f.binding, action: "complete", item_id: "room", operation_ids: [apply.operation_id] });
  assert.equal(f.state().work_plan_claims?.[0]?.verified, false);
  assert.equal(f.state().work_plan?.items[0]?.completed_at, undefined);
  assert.equal(f.state().outcome, "active");
}));

test("rolled-back preview missing its semantic adapter remains a diagnostic with original failure intact", () => fixture(true, () => {
  const f = setup("preview");
  const lease = openAssignmentKernelOperationV2({ snapshot: f.state(), provider_turn_id: "preview", controller_request_id: "preview",
    capability_id: "revit_call_tool", classified_effect: "preview", arguments: { method: "POST", path: "/revit/rotate-elements", body: { elementIds: [11], angleDegrees: 180, dryRun: true } } });
  settle(f, lease, "none", result => {
    result.status = "failed_after_dispatch"; result.native_transaction_state = "rolled_back";
    result.error_code = "preview_semantic_adapter_missing";
    result.result_semantic_gap = { schema: "revit-operator.operation-result-semantic-gap/v2", gap_id: `result-semantics:${lease.operation_id}`,
      operation_id: lease.operation_id, capability_id: lease.capability_id, result_schema_id: result.result_schema_id,
      reason_code: result.error_code, retryable: false, provider_correctable: false, native_replay_allowed: false };
  });
  const snapshot = f.state();
  assert.equal(snapshot.operations[lease.operation_id]!.result?.error_code, "preview_semantic_adapter_missing");
  assert.equal(Object.keys(snapshot.observations).length, 1);
  const strict = structuredClone(snapshot); delete strict.spec.execution_policy;
  assert.equal(decide(strict).reason, "operation_result_semantic_invalid");
  assert.equal(decide(snapshot).decision, "admit_reasoning_turn");
  assert.equal(snapshot.outcome, "active");
  assert.equal(Object.values(snapshot.observations).some(o => o.facts.some(fact => fact.fact_id === "task.preview_valid" && fact.value === true)), false);
}));

test("actual advisory evidence retrieval is one JSON object without changing retained observations", () => fixture(true, async f => {
  const scope = { session_id: f.binding.session_id, assignment_id: f.binding.assignment_id, run_id: f.binding.run_id,
    attempt_id: "source-read", generation: f.binding.generation };
  const source = { items: [{ elementId: 11, label: 'Quoted source\n{"schema":"untrusted"}' }, { elementId: 12, label: "Second item" }] };
  const stored = storeEvidence({ scope, source: "synthetic-native-read", trust_level: "authoritative_native", raw: source });
  let rawResult: any, originalResult: string;
  const runtime = { assignmentKernelV2Binding: () => f.binding, queueAssignmentKernelV2TurnStop() {},
    async callTool(tool: string, args: any, context: any) {
      assert.equal(tool, "operator_retrieve_evidence");
      const lease = context.assignmentKernelV2;
      context.onMcpAccepted();
      const result = retrieveEvidence({ scope, evidence_id: args.evidenceId, purpose: args.purpose, item_range: args.itemRange, max_bytes: args.maxBytes });
      const payload = { ok: true, result, advisory_observation_index: { fake: true } };
      rawResult = { content: [{ type: "text", text: JSON.stringify(payload) }], structuredContent: {
        schema: "revit-operator.assignment-kernel-mcp-result/v2",
        operation_result_v2: { schema: "revit-operator.operation-result/v2", result_id: `result:${lease.operation_id}`,
          operation_id: lease.operation_id, binding: f.binding, status: "succeeded", dispatch_state: "dispatched",
          persistent_effect: "none", native_transaction_state: "not_applicable", authority: "operator-evidence-store",
          result_schema_id: "operator-capability/operator_retrieve_evidence/v2", observation_required: true,
          raw_payload_hash: createHash("sha256").update(canonicalJsonV2(payload)).digest("hex"), request_identity: lease.request_identity,
          completed_at: new Date().toISOString() },
        observation: { raw_payload: payload, semantic_facts: [{ fact_id: "control.evidence_selection_available", fact_class: "control", value: true,
          cardinality: "many", identity_dimensions: ["capability_id", "evidence_id", "selection_path"],
          dimensions: { capability_id: tool, evidence_id: args.evidenceId, selection_path: args.itemRange.path } }], verification_relevance: ["control"] }
      } };
      originalResult = JSON.stringify(rawResult);
      return rawResult;
    } };
  const req = { version: "operator.backend.v1", session_id: f.binding.session_id, message_id: "evidence", user_text: f.goal.objective,
    assignment_id: f.binding.assignment_id, assignment_run_id: f.binding.run_id, assignment_generation: f.binding.generation } as any;
  const owner = beginTeammateLoopOwner(runtime, req, { canonicalSupervisionOnly: true });
  try {
    const response: any = await handleCodexDynamicToolCall(runtime as any, { id: "evidence", method: "item/tool/call", params: {
      namespace: "revit_operator", turnId: "turn", tool: "operator_retrieve_evidence", arguments: {
        evidenceId: stored.ref.evidence_id, purpose: "Inspect the first retained element", itemRange: { path: "items", start: 0, count: 1, fields: ["elementId", "label"] }, maxBytes: 4000
      } } } as any);
    assert.equal(response.success, true);
    const consumed = JSON.parse(response.contentItems.map((item: any) => item.text).join("\n"));
    assert.equal(response.contentItems.length, 1);
    assert.deepEqual(consumed.result, rawResult.structuredContent.observation.raw_payload.result);
    assert.equal(consumed.model_observation_index, undefined, "advisory metadata cannot acquire strict criterion eligibility");
    const index = consumed.advisory_observation_index;
    assert.equal(index.schema, "revit-operator.advisory-observation-index/v1");
    assert.equal(index.fake, undefined); assert.equal(index.observations.length, 1);
    assert.match(index.usage, /does not certify task completion/);
    const snapshot = f.state(), entry = index.observations[0], observation = snapshot.observations[entry.observation_id]!;
    assert.deepEqual(observation.binding, snapshot.current_binding);
    assert.equal(entry.operation_id, observation.operation_id);
    assert.equal(entry.evidence_id, observation.raw_payload_ref.replace(/^evidence:/, ""));
    assert.equal(entry.capability_id, "operator_retrieve_evidence");
    assert.equal(snapshot.operations[entry.operation_id]!.result!.raw_payload_hash, rawResult.structuredContent.operation_result_v2.raw_payload_hash);
    const retained = retrieveEvidence({ scope: { ...scope, attempt_id: entry.operation_id }, evidence_id: entry.evidence_id, purpose: "Verify original immutable retrieval",
      text_range: { start: 0, length: 10000 }, max_bytes: 10000 });
    assert.deepEqual(JSON.parse(retained.selection as string), rawResult.structuredContent.observation.raw_payload);
    assert.equal(JSON.stringify(rawResult), originalResult!);
    assert.deepEqual(JSON.parse(retrieveEvidence({ scope, evidence_id: stored.ref.evidence_id, purpose: "Verify original source",
      text_range: { start: 0, length: 10000 }, max_bytes: 10000 }).selection as string), source);
  } finally { endTeammateLoopOwner(owner); }
}));

test("actual dynamic work-plan proposal stops the provider and rejects late model tools without dispatch", () => fixture(true, async f => {
  const req = { version: "operator.backend.v1", session_id: f.binding.session_id, message_id: "original", user_text: f.goal.objective,
    assignment_id: f.binding.assignment_id, assignment_run_id: f.binding.run_id, assignment_generation: f.binding.generation } as any;
  const stops: string[] = []; let calls = 0;
  const runtime = { assignmentKernelV2Binding: () => f.binding, queueAssignmentKernelV2TurnStop: (_turn: unknown, reason: string) => stops.push(reason),
    callTool: async (_tool: string, args: any) => {
      calls++;
      return { content: [{ type: "text", text: JSON.stringify(manageAssignmentWorkPlan({ binding: f.binding, action: args.action, completion_proposal: args.completionProposal })) }] };
    } };
  const owner = beginTeammateLoopOwner(runtime, req, { canonicalSupervisionOnly: true });
  try {
    const response: any = await handleCodexDynamicToolCall(runtime as any, { id: "proposal", method: "item/tool/call", params: {
      namespace: "revit_operator", turnId: "turn", tool: "operator_manage_work_plan", arguments: { action: "propose_completion", completionProposal: proposal } } } as any);
    assert.equal(response.success, true); assert.deepEqual(stops, ["advisory_completion_proposed"]);
    assert.equal(calls, 1); assert.equal(f.state().outcome, "awaiting_user_review");
    let providerStarts = 0;
    assert.throws(() => startCodexProviderTurnWhenActive({ binding: f.binding, readSnapshot: f.state }, async () => { providerStarts++; }), /advisory_completion_proposed/);
    assert.equal(providerStarts, 0);
    const late: any = await handleCodexDynamicToolCall(runtime as any, { id: "late", method: "item/tool/call", params: {
      namespace: "revit_operator", turnId: "turn", tool: "revit_call_tool", arguments: { method: "GET", path: "/revit/context" } } } as any);
    assert.equal(late.success, false); assert.equal(calls, 1);
  } finally { endTeammateLoopOwner(owner); }
}));

// Synthetic native journal events isolate the admission boundary. Separate
// native postcondition tests establish how these trusted facts are produced.
function earnedOperationHistory(f: ReturnType<typeof setup>) {
  const edit = open(f, "checked-edit", "apply"); settle(f, edit, "applied");
  const read = open(f, "checked-read"); settle(f, read);
  const events: any[] = structuredClone(getGoal(f.goal.id)!.assignment_kernel_v2!.events);
  for (const event of events) {
    if (event.event_type === "assignment_created") {
      event.spec.execution_policy.max_operations = 2;
      event.spec.execution_policy.progress_allowance = { mode: "verified_native_changes_v1",
        max_provider_calls: 256, max_operations: 34, max_total_tokens: 32_000_000 };
    }
    if (event.event_type === "operation_admitted" && event.operation.operation_id === read.operation_id) {
      Object.assign(event.operation, { purpose: "verification", fulfillment_role: "verification",
        eligible_criterion_ids: [], verification_of_operation_id: edit.operation_id });
    }
    if (event.event_type === "observation_retained" && event.observation.operation_id === read.operation_id) {
      Object.assign(event.observation, { fulfillment_role: "verification", evidence_class: "verification", eligible_criterion_ids: [],
        facts: [{ fact_id: "verification.postcondition_satisfied", fact_class: "verification", value: true }] });
    }
  }
  return events as AssignmentEventV2[];
}

test("operation admission consumes earned native allowance and stops at its frozen ceiling on cold replay", () => fixture(true, f => {
  const events = earnedOperationHistory(f), journal = new AssignmentJournalV2(events), before = journal.snapshot();
  assert.equal(defaultAssignmentWorkBudgetV2(before, DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2).max_operations, 34);
  const read = Object.values(before.operations).find(op => op.requested_effect === "read")!;
  const admitted = events.find((event: any) => event.event_type === "operation_admitted"
    && event.operation.operation_id === read.operation_id) as Extract<AssignmentEventV2, { event_type: "operation_admitted" }>;
  for (let i = 2; i < 34; i++) journal.append({ ...events[0]!, event_id: `extra-${i}`,
    assignment_version: journal.snapshot().assignment_version + 1, event_type: "operation_admitted",
    operation: { ...admitted.operation, operation_id: `extra-${i}`, purpose: "discovery", fulfillment_role: "supporting_control", verification_of_operation_id: undefined }
  } as AssignmentEventV2);
  const full = journal.snapshot();
  assert.equal(Object.keys(full.operations).length, 34);
  const overflow = { ...events[0]!, event_id: "overflow", assignment_version: full.assignment_version + 1,
    event_type: "operation_admitted", operation: { ...read, operation_id: "overflow" } } as AssignmentEventV2;
  assert.throws(() => journal.append(overflow), { code: "operation_budget_exhausted" });
  assert.deepEqual(journal.snapshot(), full);
  assert.deepEqual(new AssignmentJournalV2(journal.events()).snapshot(), full);
  assert.deepEqual(full.spec, before.spec, "earning and spending never rewrite frozen policy");
  for (const noCredit of ["legacy", "unproved", "model"]) {
    const denied: any[] = structuredClone(events);
    if (noCredit === "legacy") delete denied[0].spec.execution_policy.progress_allowance;
    for (const event of denied) if (event.event_type === "observation_retained" && event.observation.operation_id === read.operation_id) {
      if (noCredit === "unproved") event.observation.facts[0].value = false;
      if (noCredit === "model") { event.observation.authority = "model"; }
    }
    if (noCredit === "model") for (const event of denied) if (event.event_type === "operation_result_recorded" && event.result.operation_id === read.operation_id) event.result.authority = "model";
    const fixed = new AssignmentJournalV2(denied);
    assert.throws(() => fixed.append({ ...overflow, assignment_version: fixed.snapshot().assignment_version + 1 }), { code: "operation_budget_exhausted" });
  }
}));

test("actual dynamic dispatcher admits the next tool after earned base operations without resetting usage", () => fixture(true, async f => {
  const events = earnedOperationHistory(f);
  mutateGoalRecord(f.goal.id, goal => ({ ...goal, assignment_kernel_v2: { ...goal.assignment_kernel_v2!, events } }));
  __testOnlyResetGoalListCache();
  const before = f.state(); let calls = 0;
  const runtime = { assignmentKernelV2Binding: () => f.binding, queueAssignmentKernelV2TurnStop() {},
    async callTool(_tool: string, _args: any, context: any) {
      calls++; context.onMcpAccepted(); return { content: [{ type: "text", text: "{}" }] };
    } };
  const request: any = { version: "operator.backend.v1", session_id: f.binding.session_id, message_id: "earned-admission",
    user_text: f.goal.objective, assignment_id: f.binding.assignment_id, assignment_run_id: f.binding.run_id, assignment_generation: 1 };
  const owner = beginTeammateLoopOwner(runtime, request, { canonicalSupervisionOnly: true });
  try {
    await handleCodexDynamicToolCall(runtime as any, { id: "earned-next", method: "item/tool/call", params: {
      namespace: "revit_operator", turnId: "turn", tool: "revit_call_tool", arguments: { method: "GET", path: "/revit/context" }
    } } as any);
    assert.equal(calls, 1, "the admitted tool must reach the runtime beyond the fixed base");
    const after = f.state();
    assert.equal(Object.keys(after.operations).length, 3);
    assert.deepEqual(after.spec, before.spec); assert.deepEqual(after.provider_calls, before.provider_calls);
    for (const [id, operation] of Object.entries(before.operations)) assert.deepEqual(after.operations[id], operation);
  } finally { endTeammateLoopOwner(owner); }
}));

test("immutable operation ceiling holds at real admission, and proposal stops autonomous continuation", () => fixture(true, async f => {
  const policy = f.state().spec.execution_policy!;
  const base = f.state();
  const journal = new AssignmentJournalV2();
  const spec = { ...base.spec, execution_policy: { ...policy, max_operations: 1 } };
  const event = (body: any) => ({ schema: "revit-operator.assignment-event/v2", event_id: `e${journal.events().length}`, assignment_id: f.binding.assignment_id,
    assignment_version: journal.events().length + 1, binding: f.binding, actor: "test", occurred_at: new Date().toISOString(), ...body } as AssignmentEventV2);
  journal.append(event({ event_type: "assignment_created", spec }));
  const lease = open(f, "read-one"), operation = f.state().operations[lease.operation_id]!;
  journal.append(event({ event_type: "operation_admitted", operation }));
  assert.throws(() => journal.append(event({ event_type: "operation_admitted", operation: { ...operation, operation_id: "over-budget" } })), { code: "operation_budget_exhausted" });
  settle(f, lease);
  const request = { version: "operator.backend.v1", session_id: f.binding.session_id, message_id: "same-message", user_text: f.goal.objective,
    assignment_id: f.binding.assignment_id, assignment_run_id: f.binding.run_id, assignment_generation: 1 } as any;
  const result = await runThinReferenceTurns({ request, binding: f.binding, limits: { max_turns: 8, max_wall_ms: 20 * 60_000 }, signal: new AbortController().signal,
    inspect: () => advanceAssignmentKernelProgressV2({ binding: f.binding }), invoke: async (_request, turn) => {
      assert.equal(turn, 1); manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: proposal });
      return { version: "operator.backend.v1", assistant_message: "Unverified result proposed.", actions: [], assignment_snapshot_v2: f.state(),
        provider_turn_usage: { schema: "revit-operator.provider-turn-usage/v1", session_id: f.binding.session_id, message_id: "same-message", thread_id: "thread", turn_id: "turn", disposition: "completed", raw_response_ids: [] } };
    } });
  assert.equal(result.turns, 1); assert.equal(result.response.assignment_snapshot_v2?.terminal, false);
  assert.equal(result.response.assignment_snapshot_v2?.outcome, "awaiting_user_review");
}));


test("advisory unfinished items survive authenticated HTTP update, an empty checkpoint and resume without changing authority", () => fixture(true, async f => {
  const server = createServer((req, res) => {
    const token = req.headers["x-operator-token"];
    if (token !== "test-only" && token !== "foreign-test") { res.writeHead(401).end(); return; }
    const context = token === "foreign-test" ? { ...local, principal: { sub: "foreign", user_id: "foreign", tenant_id: "other" } as any } : local;
    void runWithRequestContext(context, async () => {
      const handled = await handleAssignmentHttpRoute(req, res, new URL(req.url!, "http://127.0.0.1"), session => {
        if (session === f.binding.session_id) return true;
        res.writeHead(403).end(); return false;
      });
      if (!handled) res.writeHead(404).end();
    });
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as { port: number }).port;
  const post = (body: Record<string, unknown>, token = "test-only") => fetch("http://127.0.0.1:" + port + "/api/assignments/v2/work-plan", {
    method: "POST", headers: { "content-type": "application/json", "x-operator-token": token }, body: JSON.stringify({ ...f.binding, ...body }) });
  const checkpoint = (remaining_work: string[]) => post({ action: "propose_completion", completion_proposal: {
    claimed_completed: ["Saved a useful draft."], remaining_work, uncertainties: [] } });
  const initial = f.state();
  try {
    assert.equal((await post({ action: "status" }, "")).status, 401);
    assert.equal((await post({ action: "status" }, "foreign-test")).status, 409);
    assert.equal((await post({ action: "status", session_id: "other" })).status, 403);
    assert.deepEqual(f.state(), initial);
    assert.equal((await checkpoint(["Inspect the inlet connection.", "Confirm the concealed outlet."])).status, 200);
    const oldEvents = structuredClone(getGoal(f.goal.id)!.assignment_kernel_v2!.events);
    await steerAssignment(checkpointCommand(f, "continue-unfinished-one"));
    const status = await (await post({ action: "status" })).json() as any;
    assert.equal(status.advisory_followups?.items.length, 2, "accepted checkpoint items must survive the real route and durable store");
    const first = status.advisory_followups.items[0];
    const command = { command_id: "resolve-inlet", item_id: first.item_id, expected_version: first.version,
      disposition: "resolved", reason: "Agent inspected and addressed this item; still unverified." };
    for (const body of [{ action: "update_followup", generation: f.binding.generation + 1, followup: command },
      { action: "update_followup", followup: { ...command, expected_version: 1 } },
      { action: "update_followup", followup: { ...command, reason: "" } },
      { action: "update_followup", followup: { ...command, verified: true } },
      { action: "status", followup: command }]) {
      const before = f.state();assert.equal((await post(body)).status, 409);assert.deepEqual(f.state(), before);
    }
    // Rejected command identities stay quarantined: use a fresh command for the accepted update.
    command.command_id = "resolve-inlet-valid";
    assert.equal((await post({ action: "update_followup", followup: command })).status, 200);
    assert.equal((await checkpoint([])).status, 200);
    const handoff = finalCodexAssignmentMessageV2(f.state(), "Everything is done.");
    assert.match(handoff, /1 saved unfinished report remains/);assert.match(handoff, /Confirm the concealed outlet/);
    assert.match(handoff, /Saved unfinished items/);assert.doesNotMatch(handoff, /Inspect the inlet connection|Everything is done/);
    const pending = f.state();assert.equal((await post({ action: "update_followup", followup: command })).status, 200);
    assert.deepEqual(f.state(), pending, "exact retry cannot release the next checkpoint");
    await steerAssignment(checkpointCommand(f, "continue-unfinished-two"));
    assert.match(prepareCodexAssignmentProgressV2(f.binding).prompt, /Confirm the concealed outlet/);
    assert.equal((await (await post({ action: "status", followup_start: 1 })).json() as any).advisory_followups.items.length, 0);
    controlAssignmentExecutionV2({ binding: f.binding, command_id: "pause-unfinished", expected_command_id: null, action: "pause" });
    const paused = f.state();assert.equal((await post({ action: "update_followup", followup: command })).status, 200);
    assert.deepEqual(f.state(), paused);
    const other = paused.advisory_followups!.find(x => x.state === "open")!;
    assert.equal((await post({ action: "update_followup", followup: { ...command, command_id: "cannot-resume", item_id: other.item_id, expected_version: other.version } })).status, 409);
    assert.deepEqual(f.state(), paused);assert.deepEqual(paused.spec, initial.spec);
    assert.deepEqual(paused.operations, initial.operations);assert.deepEqual(paused.criteria, initial.criteria);
    assert.deepEqual(paused.provider_calls, initial.provider_calls);assert.equal(paused.work_plan, undefined);
    assert.deepEqual(getGoal(f.goal.id)!.assignment_kernel_v2!.events.slice(0, oldEvents.length), oldEvents);
    assert.deepEqual(new AssignmentJournalV2(getGoal(f.goal.id)!.assignment_kernel_v2!.events).snapshot(), paused);
  } finally { server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve())); }
}));

test("advisory compound supersession atomically retains replacements before the same-turn checkpoint", () => fixture(true, async f => {
  manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: {
    claimed_completed: ["Useful draft"], remaining_work: ["Close interior ends and confirm exterior devices."], uncertainties: [] } });
  await steerAssignment(checkpointCommand(f, "split-followup"));
  const before = f.state(), parent = before.advisory_followups![0]!;
  const command = { command_id: "split-compound", item_id: parent.item_id, expected_version: parent.version, disposition: "superseded" as const,
    reason: "Interior ends addressed; the remaining clauses are retained below.", replacements: [
      { kind: "remaining_work" as const, text: "Confirm exterior devices." }, { kind: "uncertainties" as const, text: "Exterior device type remains provisional." }] };
  for (const replacements of [[], [{ kind: "remaining_work", text: "x".repeat(1001) }], [{ kind: parent.kind, text: parent.text }]]) {
    assert.throws(() => manageAssignmentWorkPlan({ binding: f.binding, action: "update_followup", followup: { ...command, command_id: "bad-" + replacements.length + "-" + JSON.stringify(replacements).length, replacements } as any }));
    assert.deepEqual(f.state(), before);
  }
  manageAssignmentWorkPlan({ binding: f.binding, action: "update_followup", followup: command });
  const after = f.state();assert.equal(after.assignment_version, before.assignment_version + 1);assert.equal(after.completion_proposal, undefined);
  const children = after.advisory_followups!.filter(item => item.parent_item_id === parent.item_id);
  assert.equal(children.length, 2);assert.ok(children.every(item => !item.verified && item.source_field === "replacements"));
  assert.equal(after.advisory_followups![0]!.state, "superseded");
  manageAssignmentWorkPlan({ binding: f.binding, action: "propose_completion", completion_proposal: { claimed_completed: ["Closed interior ends."], remaining_work: [], uncertainties: [] } });
  const handoff = finalCodexAssignmentMessageV2(f.state(), "");
  assert.match(handoff, /Confirm exterior devices/);assert.match(handoff, /Exterior device type remains provisional/);
  assert.doesNotMatch(handoff, /Close interior ends and confirm/);
  const pending = f.state();manageAssignmentWorkPlan({ binding: f.binding, action: "update_followup", followup: command });assert.deepEqual(f.state(), pending);
  assert.throws(() => manageAssignmentWorkPlan({ binding: f.binding, action: "update_followup", followup: { ...command, command_id: "new-pending", item_id: children[0]!.item_id, expected_version: children[0]!.version, disposition: "resolved", replacements: undefined } }), /advisory_followup_not_active/);
  assert.deepEqual(f.state(), pending);assert.deepEqual(after.spec, before.spec);
}));

test("rejected advisory proposals cannot partially retain unfinished state, and strict histories do not gain it", () => fixture(true, f => {
  const events = getGoal(f.goal.id)!.assignment_kernel_v2!.events;
  const journal = new AssignmentJournalV2(events), before = journal.snapshot();
  const event = { schema: "revit-operator.assignment-event/v2", event_id: "rejected-followups", assignment_id: f.binding.assignment_id,
    assignment_version: before.assignment_version + 1, binding: before.current_binding, actor: "operator-work-plan", occurred_at: new Date().toISOString(),
    event_type: "review_requested", review_id: "bad-review", work_unit_ids: ["unknown"], reason: "Invalid review", completion_proposal: proposal } as AssignmentEventV2;
  assert.throws(() => journal.append(event), { code: "review_work_unit_unknown" });assert.deepEqual(journal.snapshot(), before);
  assert.throws(() => journal.append({ ...event, binding: { ...before.current_binding, document_fingerprint: "other-document" } }));
  assert.deepEqual(journal.snapshot(), before);
  const strictEvents = structuredClone(events).map(e => e.event_type === "assignment_created" ? { ...e, spec: { ...e.spec, execution_policy: undefined } } : e);
  const strict = new AssignmentJournalV2(strictEvents);
  assert.equal(strict.snapshot().advisory_followups, undefined);
  assert.throws(() => strict.append({ ...event, work_unit_ids: [] } as AssignmentEventV2), { code: "advisory_proposal_not_enabled" });
  assert.equal(strict.snapshot().advisory_followups, undefined);
}));

for (const transport of ['backend','computer']) test('same chat next request creates fresh scope through '+transport,()=>fixture(true,f=>{
  manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:{...proposal,remaining_work:[]}});
  const before=structuredClone(f.state());
  const next={...f.binding,assignment_version:before.assignment_version,review_id:before.completion_proposal!.review_id,
    control_command_id:before.execution_control?.command_id??null,document_fingerprint:before.current_binding.document_fingerprint};
  for(const change of [{session_id:'foreign'},{generation:99},{assignment_version:0},{review_id:'other'},{control_command_id:'late'},{document_fingerprint:'other'}]) {
    assert.throws(()=>assertNextChatRequest({...next,...change},getGoal(f.goal.id),f.binding.session_id));
    assert.deepEqual(f.state(),before);
  }
  const source='Rename panel MDP-1 to MDP-1-test in the open model.';
  const current=transport==='computer'?createExternalAssignmentGoal(f.binding.session_id,{next_request_after:next,
    title:source,objective:source,acceptance_criteria:['Verify the panel name'],work_budget:{mode:'sidecar_computer',source:'operator_desktop',
      source_user_request:source,conversation_message_id:'next-message',requested_effect:'apply',document_fingerprint:next.document_fingerprint}})
    :startAutoGoalIfEligible({session_id:f.binding.session_id,message_id:'next-message',user_text:source,tool_result_count:0,
      source:'chat',created_by:'local-host',request_context:{ui:{next_request_after:next},revit:{document:{projectIdentity:{fingerprint:next.document_fingerprint}}}}})!;
  assert.notEqual(current.id,f.goal.id);assert.equal(current.related_session_id,f.binding.session_id);
  assert.equal(current.work_budget!.previous_assignment_id,f.goal.id);
  const run=startExternalAssignmentRun({goal:current,sessionId:f.binding.session_id,actor:'test',requestedRunId:'next-run'});
  const fresh=getAssignmentKernelSnapshotV2(run.assignmentId)!;
  assert.equal(fresh.spec.source_user_request,source);assert.equal(fresh.spec.requested_effect,'apply');
  assert.deepEqual(f.state().spec,before.spec);assert.deepEqual(f.state().operations,before.operations);
  assert.equal(f.state().execution_control?.state,'paused');
  assert.throws(()=>assertNextChatRequest(next,getGoal(current.id),f.binding.session_id));
}));

test('same-chat transition cannot consume an explicit Pause',()=>fixture(true,f=>{
  manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:proposal});
  controlAssignmentExecutionV2({binding:f.binding,command_id:'human-pause',expected_command_id:null,action:'pause'});
  const s=f.state(),next={...f.binding,assignment_version:s.assignment_version,review_id:s.completion_proposal!.review_id,
    control_command_id:'human-pause',document_fingerprint:s.current_binding.document_fingerprint};
  assert.throws(()=>assertNextChatRequest(next,getGoal(f.goal.id),f.binding.session_id),/paused/);
  assert.deepEqual(f.state(),s);
}));

for(const transport of ['backend','computer']) test('a settled runtime failure keeps the next request in the same chat through '+transport,()=>fixture(true,f=>{
  const failed=settleAssignmentKernelExecutionFailureV2({binding:f.state().current_binding,failure_id:'handoff-runtime',error_class:'runtime',phase:'response_handoff'}).snapshot;
  assert.equal(failed.terminal,true);assert.equal(failed.outcome,'failed');
  const before=structuredClone(f.state()),next={...f.binding,assignment_version:failed.assignment_version,review_id:null,
    control_command_id:failed.execution_control?.command_id??null,document_fingerprint:failed.current_binding.document_fingerprint};
  for(const patch of [{assignment_version:0},{review_id:'invented'},{session_id:'foreign'},{run_id:'foreign'}])
    assert.throws(()=>assertNextChatRequest({...next,...patch},getGoal(f.goal.id),f.binding.session_id));
  const source='Rename panel MDP-1 to MDP-1-test in the open model.';
  const current=transport==='computer'?createExternalAssignmentGoal(f.binding.session_id,{next_request_after:next,title:source,objective:source,acceptance_criteria:['Verify the panel name'],
    work_budget:{mode:'sidecar_computer',source:'operator_desktop',source_user_request:source,conversation_message_id:'after-failure',requested_effect:'apply',document_fingerprint:next.document_fingerprint}})
    :startAutoGoalIfEligible({session_id:f.binding.session_id,message_id:'after-failure',user_text:source,tool_result_count:0,source:'chat',created_by:'local-host',
      request_context:{ui:{next_request_after:next},revit:{document:{projectIdentity:{fingerprint:next.document_fingerprint}}}}})!;
  assert.notEqual(current.id,f.goal.id);assert.equal(current.related_session_id,f.binding.session_id);
  assert.equal(current.work_budget!.previous_assignment_id,f.goal.id);assert.deepEqual(f.state(),before);
}));

test('a long requested answer stays in chat, and a note alone is not unfinished work',()=>fixture(true,f=>{
  const answer='| ID | Mark |\n|---|---|\n'+Array.from({length:37},(_,i)=>'| '+i+' | HRU'+i+' |').join('\n');
  const note='The count excludes formatting rows.';
  manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',
    completion_proposal:{claimed_completed:[answer],remaining_work:[],uncertainties:[note]}});
  const message=finalCodexAssignmentMessageV2(f.state(),'fallback');
  assert.ok(message.split('## Details')[0]!.includes(answer));
  assert.ok(message.includes(note));
  assert.doesNotMatch(message,/saved unfinished report|Saved unfinished items/);
  assert.equal(f.state().advisory_followups?.length,1);
}));

test('current missing deliverable is named once without another unfinished report count',()=>fixture(true,f=>{
 const gap='The displayed columns do not contain the requested purchase orders.';
 manageAssignmentWorkPlan({binding:f.binding,action:'propose_completion',completion_proposal:{
  claimed_completed:['37 units'],user_facing_text:'37 units. '+gap,remaining_work:[gap],uncertainties:[]}});
 const answer=finalCodexAssignmentMessageV2(f.state(),'fallback').split('## Details')[0]!;
 assert.equal(answer.split(gap).length,2);
 assert.doesNotMatch(answer,/saved unfinished report/);
 assert.equal(f.state().advisory_followups?.[0]?.state,'open');
}));

test("electrical placement guidance applies only to the advisory modeling task and preserves authority", () => fixture("installation", () => {
  const f = setup("apply", "placement", "Draft the lighting plan and receptacles from the attached print.");
  const policy = structuredClone(f.state().spec.execution_policy);
  for (const concise of [false, true]) {
    const prompt = prepareCodexAssignmentProgressV2(f.binding, concise).prompt;
    assert.match(prompt, /Mounting evidence/);
    assert.match(prompt, /\+54/);
    assert.match(prompt, /casework/);
    assert.match(prompt, /mirror.*pair flanking.*mirror top.*vertical bars.*Preserve existing connections and tags/);
    assert.match(prompt, /roughed into the wall.*Prefer a plausible wall face.*island.*Do not move or rehost/);
    assert.match(prompt, /cutout.*Exclude large voids.*preserve the printed center.*Verify actual Z.*proxy/);
    assert.match(prompt, /propose_completion/);
  }
  assert.deepEqual(f.state().spec.execution_policy, policy);
  assert.equal(Object.keys(f.state().operations).length, 0);
}));

test("placement advice does not expand read, preview or other discipline tasks", async () => {
  const { electricalPlacementGuidance } = await import("../src/brains/electrical_placement_guidance.js");
  for (const effect of ["read", "preview"]) assert.equal(electricalPlacementGuidance(effect, "Place receptacles"), "");
  assert.equal(electricalPlacementGuidance("apply", "Draft the mechanical plan"), "");
  assert.equal(electricalPlacementGuidance("apply", "Rename the electrical schedule"), "");
  assert.doesNotMatch(electricalPlacementGuidance("apply", "Place overhead lights"), /roughed into the wall/);
  assert.match(electricalPlacementGuidance("apply", "Lay out the power plan"), /ceiling underside/);
});

test("panel placement checks the accessible face and preserves existing circuitry", async () => {
  const { electricalPlacementGuidance } = await import("../src/brains/electrical_placement_guidance.js");
  for (const request of ["Draft the power plan", "Rehost panelboards", "Correct electrical panel placement"]) {
    const advice = electricalPlacementGuidance("apply", request);
    assert.match(advice, /both wall faces.*flush front edge.*signed face normal/);
    assert.match(advice, /circuit IDs and numbers.*roll back on any mismatch/);
  }
  for (const request of ["Place curtain panels", "Rename the panelboards", "Place overhead lights"]) {
    assert.doesNotMatch(electricalPlacementGuidance("apply", request), /flush front edge/);
  }
  assert.equal(electricalPlacementGuidance("read", "Rehost panelboards"), "");
});

test("equipment service completion filters linked instances first and preserves existing work", async () => {
  const { electricalPlacementGuidance } = await import("../src/brains/electrical_placement_guidance.js");
  for (const request of [
    "Finish power and data behind the TVs", "Provide a data outlet and a receptacle for each monitor", "Add power & data at workstations",
    "Add a receptacle and network jack per workstation",
    "Place electrical and low-voltage outlets behind fixed equipment",
    "Complete the power and data layout for wall computers"
  ]) {
    const advice = electricalPlacementGuidance("apply", request);
    assert.match(advice, /BoundingBoxIntersectsFilter.*before expanding instances/);
    assert.match(advice, /new Options.*HostFace\.LinkedElementId.*Options\.DetailLevel.*CreateReferenceInLink/);
    assert.match(advice, /Preserve correct devices.*holds on the whole station.*only missing services/);
    assert.match(advice, /typical-room load objects.*never authorizes circuiting/);
    assert.match(advice, /already satisfied.*without model edits.*Stop on success/);
    for (const effect of ["preview", "read"]) assert.equal(electricalPlacementGuidance(effect, request), "");
  }
  const mixed = electricalPlacementGuidance("apply", "Place power and data outlets for equipment and draft lighting and electrical panels");
  assert.match(mixed, /BoundingBoxIntersectsFilter/);
  assert.match(mixed, /flush front edge/);
  assert.match(mixed, /ceiling underside/);
  for (const request of [
    "List power and data outlets", "Add data to the electrical panel schedule",
    "Draft a lighting plan", "Place power receptacles", "Rename the power and data outlets",
    "Move a TV", "Complete the mechanical equipment data table", "Add electrical equipment data to the schedule"
  ]) {
    assert.doesNotMatch(electricalPlacementGuidance("apply", request), /BoundingBoxIntersectsFilter/);
  }
});

test("only an apply turn for hosted placement receives level write guidance", () => fixture(false, () => {
  for (const effect of ["apply", "read"] as const) {
    const objective = "Place the diffuser in the ceiling.";
    const session = "host-level-" + effect;
    const goal = createGoal({ title: "Ceiling", objective, acceptance_criteria: ["Check the device."],
      status: "active", related_session_id: session, created_by: "local-host",
      work_budget: { requested_effect: effect, document_fingerprint: "linked-ceiling" } });
    const binding = createAssignmentKernelForGoalV2({ goal, run_id: session + "-run" });
    const { snapshot, prompt } = prepareCodexAssignmentProgressV2(binding);
    assert.equal(snapshot.spec.requested_effect, effect);
    assert.ok(prompt.includes(objective));
    assert.equal(prompt.includes("INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM"), effect === "apply");
    assert.equal(prompt.includes("Element.LevelId can stay invalid"), effect === "apply");
    assert.equal(Object.keys(snapshot.operations).length, 0);
  }
}));
