import {verifiedChangePresentationV2,remainingWorkPresentationV2} from '../src/assignments/verified_change_presentation_v2.js';
import { compactWorkReviewV2, projectWorkReviewV2 } from '../src/assignments/work_review_handoff.js';
import {renderTerminalResultV2} from '../src/assignments/assignment_kernel_v2_terminal_result.js';
import { retainWorkPlanInspectionV2 } from "../src/assignments/work_plan_inspection.js";
import assert from "node:assert/strict";
import {AssignmentJournalV2,type AssignmentEventV2} from '../src/domain/assignment-kernel/index.js';
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { retainedTagReadFixtureV2 } from './fixtures/tag_property_read_fixture.js';
import { summaryInspectionFixture, familyInspectionFixture } from './fixtures/native_inspection_coverage_fixture.js';
import { completeWorkPlanItemV2 } from '../src/domain/assignment-kernel/work_plan.js';
import { operationTargetSelectorV2 } from "../src/verification/verification_capability_admission_v2.js";
import { revitRouteEffect } from "../src/action_path_mutability.js";
import {example as nativeAccessoryExample} from './native_accessory_preservation.fixtures.js';
import {committedNativeAccessoryReadbackPlanV2} from '../src/verification/native_accessory_evidence_v2.js';
import {segmented} from './native_segmented_preservation_v2.test.js';
import {codexAssignmentEvidenceContextV2} from '../src/brains/codex_assignment_evidence.js';

test('native interactive accessory independent read settles through the existing kernel and survives durable restart',()=>{
 for(const kind of ['duct','pipe'] as const)for(const variant of ['packed_correct','packed_wrong_port','packed_non_native','correct','large_remote_prefix','large_remote_damage','unchanged_remote','missing_remote','extra_remote','forged_changed','omitted_changed','wrong_port','stale','echo','non_native'])workspace(()=>{
  const f=nativeAccessoryExample(kind),{goal,snapshot}=setup('apply','Insert and connect the requested accessory, then save a separate copy as C:/fixture-result.rvt.');
  if(variant.startsWith('large_remote')){
   // Unchanged owners can precede every changed owner in a native system scan.
   // The generic 128-token selector only sees these first 64 remote elements.
   for(const scan of [f.apply.preservationBefore,f.apply.preservationAfter,f.after]){
    const state=scan.nativePlacementState,source=scan.results.find((r:any)=>r.id===50),owner=state.owners.find((r:any)=>r.elementId===50);
    const added=Array.from({length:70},(_,i)=>{
     const id=1000+i,row=structuredClone(source),o=structuredClone(owner);row.id=id;
     for(const p of row.connectors){p.physicalConnectedTo=[];p.connectedTo=[];p.physicalConnectionCount=0;p.isConnected=false;p.isPhysicallyConnected=false;}
     row.openPhysicalConnectorCount=row.connectors.length;o.elementId=id;o.uniqueId=o.state.UniqueId='native-unique-'+id;
     return {row,o};
    });
    scan.results.unshift(...added.map(x=>x.row));state.owners.unshift(...added.map(x=>x.o));state.requestedElementIds=scan.results.map((r:any)=>r.id);
    state.systems[0].network.unshift(...added.map(x=>({elementId:x.row.id,uniqueId:x.o.uniqueId})));
    for(const key of ['requestedCount','scannedElementCount','matchedElementCount'])scan[key]+=added.length;
    scan.totalScannedConnectorCount+=added.length*2;scan.openPhysicalConnectorCount+=added.length*2;
   }
  }
  if(variant==='unchanged_remote'){
   // Real native insertion133 retained the remote network in readback while
   // correctly excluding unchanged owners from its transaction footprint.
   f.affected=f.affected.filter(t=>t!=='element_id:40');
   for(const rows of [f.apply.transaction.modified_element_ids,f.apply.transaction.affected_element_ids,
    f.apply.changeTracking.observedModifiedIds,f.apply.changeTracking.observedAddedIds]){
    const at=rows.indexOf(40);if(at>=0)rows.splice(at,1);
   }
   for(const state of [f.apply.preservationAfter.nativePlacementState,f.after.nativePlacementState]){
    state.requestedChangedIds=state.requestedChangedIds.filter((n:number)=>n!==40);
    state.affected=state.affected.filter((r:any)=>r.elementId!==40);
   }
  }
  manageAssignmentWorkPlan({binding:snapshot.current_binding,action:'declare',declaration:{assumptions:[],items:[
   {item_id:'insert',description:'Insert and connect the requested accessory.',source_basis:'Requested native accessory insertion.'},
   {item_id:'save',description:'Save the result separately.',source_basis:'Requested saved model.'},
   {item_id:'inspect',kind:'inspection',depends_on:['insert','save'],description:'Inspect the affected work.',source_basis:'Requested result review.'}
  ]}});
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'native-insert',provider_turn_id:'place',capability_id:'revit_call_tool',
    classified_effect:'apply',target_tokens:['id:10'],arguments:f.input,opened_at:'2026-10-29T12:00:00Z'});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,f.apply,'applied');
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:'+f.input.path+'/v2',
    affected_target_identities:f.affected,completed_at:'2026-10-29T12:00:01Z'});
  settleAssignmentKernelOperationV2(apply,committed);__testOnlyResetGoalListCache();
  const current=advanceAssignmentKernelProgressV2({binding:apply.binding}).snapshot;
  assert.equal(appliedOperationHasVerifiedPostconditionV2(current,apply.operation_id),false);
  const plan=committedNativeAccessoryReadbackPlanV2(current,current.operations[apply.operation_id]!);assert.ok(plan);
  if(variant==='missing_remote')plan.body.elementIds=plan.body.elementIds.filter((n:number)=>n!==40);
  if(variant==='extra_remote')plan.body.elementIds.push(999);
  if(variant==='forged_changed')plan.body.placementChangedIds=[999];
  if(variant==='omitted_changed')plan.body.placementChangedIds.pop();
  const read=openAssignmentKernelOperationV2({snapshot:current,controller_request_id:'native-insert-read',provider_turn_id:'inspect',capability_id:'revit_call_tool',
    classified_effect:'read',target_tokens:operationTargetSelectorV2({operation:{capability_id:'revit_call_tool',method:plan.method,path:plan.path},value:plan.body}).principal_target_tokens,arguments:plan,opened_at:'2026-10-29T12:00:02Z'});
  assert.equal(read.purpose,['missing_remote','extra_remote','forged_changed','omitted_changed'].includes(variant)?'discovery':'verification');markAssignmentKernelOperationDispatchStartedV2(read);
  if(variant==='wrong_port'||variant==='packed_wrong_port')f.after.results.find((r:any)=>r.id===200).connectors[0].size.diameterFt=1;
  if(variant==='large_remote_damage')f.after.nativePlacementState.owners.find((r:any)=>r.elementId===1000).state.metadata.level=999;
  const readPayload=variant.startsWith('packed_')?segmented({...f.after,padding:'x'.repeat(2_000_001)}):f.after;
  const response=envelope(read.operation_id,read.binding,variant==='echo'?{request:f.after}:readPayload);
  if(variant==='wrong_port')Object.assign(response.structuredContent.observation,{semantic_facts:[
   ...response.structuredContent.observation.semantic_facts,
   {fact_id:'control.native_accessory_branch_comparison',fact_class:'control',value:'{"state":"branch_connected"}'}]});
  Object.assign(response.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/get-connectors/v2',
    completed_at:variant==='stale'?'2026-10-29T11:59:59Z':'2026-10-29T12:00:03Z',...(['non_native','packed_non_native'].includes(variant)?{authority:'dynamic-runtime'}:{})});
  const settled=settleAssignmentKernelOperationV2(read,response).snapshot;
  const expected=variant==='correct'||variant==='unchanged_remote'||variant==='large_remote_prefix'||variant==='packed_correct';
  assert.equal(appliedOperationHasVerifiedPostconditionV2(settled,apply.operation_id),expected,kind+':'+variant);
  const index=JSON.parse(codexAssignmentEvidenceContextV2(settled));
  const pending=index.pending_verification.find((entry:{operation_id:string})=>entry.operation_id===apply.operation_id);
  const verified = index.verified_postconditions.find((entry: {operation_id: string}) => entry.operation_id === apply.operation_id);
  const placementContext = (state:typeof settled, operationId=apply.operation_id) =>
    JSON.parse(codexAssignmentEvidenceContextV2(state,operationId));
  const saveStep = placementContext(settled).requested_copy_step;
  if (expected || variant==='large_remote_damage') {
   assert.equal(saveStep?.subject_operation_id,apply.operation_id);
   assert.equal(saveStep.read_operation_id,read.operation_id);
   assert.deepEqual(saveStep.request,{method:'POST',path:'/revit/save-as',body:{overwrite:false,dryRun:false}});
   assert.equal(saveStep.preservation_state,expected?'checked_in_recorded_scope':'not_established');
   assert.equal(saveStep.authorization_granted,false);
   assert.equal(placementContext(settled,read.operation_id).requested_copy_step,undefined);
   if(variant==='correct')for(const testState of [
    {...settled,spec:{...settled.spec,source_user_request:'Insert and check the accessory. Do not save a copy of the model.'}},
    {...settled,spec:{...settled.spec,source_user_request:'Insert and check the accessory. Save a separate copy as C:/fixture-result.rvt after I approve.'}},
    {...settled,execution_control:{...settled.execution_control,state:'paused'}},
    {...settled,unresolved_unknown_operation_ids:['unknown']},
    {...settled,pending_review_ids:['review']},
    {...settled,pending_input_variable_ids:['request']},
    {...settled,in_flight_operation_ids:['another-native-operation']},
    {...settled,provider_usage_hold:{reason:'pending'}},
    {...settled,input_invalidated_operation_ids:[read.operation_id]},
   ])assert.equal(placementContext(testState as typeof settled).requested_copy_step,undefined);
  }else assert.equal(saveStep,undefined);
  if (expected) {
   assert.equal(verified.check_state, 'verified_current');
   assert.match(verified.guidance, /fitted accessory, split run and reciprocal physical connections/);
   assert.match(verified.guidance, /If the user requested a separate RVT.*authorized Save As/);
   assert.equal(verified.read_operation_id, read.operation_id);
  } else {
   assert.equal(verified, undefined, 'A pending, stale or untrusted read cannot present verified placement guidance.');
  }
  if(variant==='large_remote_damage'){
   assert.equal(pending.latest_check.state,'branch_connected');
   assert.equal(pending.latest_check.preservation_state,'not_established');
   assert.equal(pending.latest_check.accessory_count,1);
   assert.equal(pending.latest_check.outside_branch_modified_count,2);
   assert.equal(pending.latest_check.as_of_read,true);
   assert.match(pending.latest_check.guidance,/separate review copy/);
   for(const mutate of [(s:any)=>s.execution_control={state:'paused'},(s:any)=>s.unresolved_unknown_operation_ids=['unknown'],
    (s:any)=>s.input_invalidated_operation_ids=[read.operation_id],
    (s:any)=>s.operations[apply.operation_id].result.completed_at='2026-10-29T12:00:04Z']){
    const state=structuredClone(settled);mutate(state);
    assert.doesNotMatch(codexAssignmentEvidenceContextV2(state),/branch_connected/);
   }
  }else assert.notEqual(pending?.latest_check?.state,'branch_connected',kind+':'+variant);
  __testOnlyResetGoalListCache();assert.equal(appliedOperationHasVerifiedPostconditionV2(getAssignmentKernelSnapshotV2(goal.id)!,apply.operation_id),expected);
  assert.equal(Object.values(settled.operations).filter(o=>o.requested_effect==='apply').length,1);
  assert.equal(settled.outcome,'active','Insertion proof alone does not complete save, review or delivery.');
  if(variant==='large_remote_damage'){
   const durable=getAssignmentKernelSnapshotV2(goal.id)!;
   assert.match(codexAssignmentEvidenceContextV2(durable),/branch_connected/);
   const save=openAssignmentKernelOperationV2({snapshot:durable,controller_request_id:'separate-review-copy',provider_turn_id:'save',capability_id:'revit_call_tool',
    classified_effect:'apply',target_tokens:['path:c:/fixture-result.rvt'],arguments:{method:'POST',path:'/revit/save-as',body:{filePath:'C:/fixture-result.rvt',overwrite:false,dryRun:false}},
    opened_at:'2026-10-29T12:00:05Z'});
   assert.equal(save.request_identity.path,'/revit/save-as','The existing route can save an authorized copy while content preservation stays open');
   assert.equal(placementContext(getAssignmentKernelSnapshotV2(goal.id)!).requested_copy_step,undefined,
    'An opened save attempt takes precedence over first-save guidance.');
  }
 });
});

test('447 plural schedule parameter read gains only fresh exact native postcondition proof across durable restart',()=>{
 for(const variant of ['correct','wrong_target','wrong_row','wrong_value','duplicate','echo','stale','non_native'])workspace(()=>{
  const f=JSON.parse(fs.readFileSync('test/fixtures/schedule-cell-comments-read447.json','utf8').replace(/^\uFEFF/,'')),{goal,snapshot}=setup('apply');
  manageAssignmentWorkPlan({binding:snapshot.current_binding,action:'declare',declaration:{assumptions:[],items:[
   {item_id:'note',description:'Append the requested instance review note.',source_basis:'Requested parameter edit.'},
   {item_id:'save',description:'Save the separate result.',source_basis:'Requested separate saved artifact.'},
   {item_id:'inspect',kind:'inspection',depends_on:['note','save'],description:'Inspect the result and affected sheet.',source_basis:'Requested result verification.'}
  ]}});
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'comments447',provider_turn_id:'edit',capability_id:'revit_call_tool',
   classified_effect:'apply',target_tokens:['id:1543793'],arguments:f.input,opened_at:'2026-10-24T03:39:18.657Z'});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,{status:'Applied and Verified',sourceElementId:1543791},'applied');
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/update-schedule-cell/v2',affected_target_identities:f.affected,completed_at:'2026-10-24T03:39:18.791Z'});
  settleAssignmentKernelOperationV2(apply,committed);__testOnlyResetGoalListCache();
  const state=advanceAssignmentKernelProgressV2({binding:apply.binding}).snapshot;
  const proved=(s:any)=>appliedOperationHasVerifiedPostconditionV2(s,apply.operation_id);
  assert.equal(proved(state),false,'Apply-local verification does not replace independent readback');
  const read=openAssignmentKernelOperationV2({snapshot:state,controller_request_id:'comments447-read',provider_turn_id:'verify',capability_id:'revit_call_tool',
   classified_effect:'read',target_tokens:['id:1543791'],arguments:f.read_input,opened_at:'2026-10-24T03:39:22.504Z'});
  assert.equal(read.purpose,'verification');markAssignmentKernelOperationDispatchStartedV2(read);
  const payload=f.native_read;
  if(variant==='wrong_target')payload.items[0].id++;
  if(variant==='wrong_row')payload.items[0].parameters.Mark='OTHER';
  if(variant==='wrong_value')payload.items[0].parameterDetails.find((v:any)=>v.name==='Comments').valueString='OTHER';
  if(variant==='duplicate')payload.items.push(structuredClone(payload.items[0]));
  const result=envelope(read.operation_id,read.binding,variant==='echo'?{request:payload}:payload);
  Object.assign(result.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/get-parameters/v2',
   completed_at:variant==='stale'?'2026-10-24T03:39:17.000Z':'2026-10-24T03:39:23.092Z',...(variant==='non_native'?{authority:'dynamic-runtime'}:{})});
  const settled=settleAssignmentKernelOperationV2(read,result).snapshot;
  assert.equal(proved(settled),variant==='correct',variant);__testOnlyResetGoalListCache();assert.equal(proved(getAssignmentKernelSnapshotV2(goal.id)),variant==='correct',variant+' durable');
  assert.equal(Object.values(settled.operations).filter(o=>o.requested_effect==='apply').length,1);
  assert.equal(settled.outcome,'active','A parameter check cannot complete SaveAs, visual review or the whole task');
 });
});

import {familySessionVerificationFixtureV2} from './fixtures/family_session_verification_fixture.js';
import {committedFamilySessionReadbackPlanV2} from '../src/verification/family_session_verification_v2.js';

function familyLifecycleCallThroughProductionGate(snapshot: any, args: any) {
 const owner={}, lease=beginTeammateLoopOwner(owner,{version:OPERATOR_BACKEND_CONTRACT_VERSION,
  session_id:snapshot.current_binding.session_id,message_id:'family-lifecycle-fixture',user_text:'Continue the authorized model work.',
  assignment_id:snapshot.current_binding.assignment_id,assignment_run_id:snapshot.current_binding.run_id,
  assignment_generation:snapshot.current_binding.generation,
  context:{revit:{source:{live:true},document:{projectIdentity:{fingerprint:'document-execution'}}}}},
  {canonicalSupervisionOnly:true});
 try {const gate=guardTeammateMcpCall(owner,{tool:'revit_call_tool',arguments:args},snapshot);
  assert.equal(gate.allowed,true);assert(gate.call);return gate.call;
 } finally {endTeammateLoopOwner(lease);}
}

test('family save and load require exact independent native readbacks across durable restart',()=>{
 for(const kind of ['save','load'] as const)for(const variant of ['correct','mismatch','wrong_session','stale','non_native','echo','missing_resolution','changed_source'] as const)workspace(()=>{
  const f:any=familySessionVerificationFixtureV2(kind),{goal,snapshot}=setup('apply');
  if(variant==='missing_resolution'&&kind==='save')delete f.apply.family_save_receipt.path_resolution;
  const applyCall=familyLifecycleCallThroughProductionGate(snapshot,f.input);
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'family-'+kind,provider_turn_id:'edit',capability_id:'revit_call_tool',
   classified_effect:applyCall.effect,target_tokens:applyCall.principal_target_tokens,arguments:f.input,
   opened_at:'2026-10-20T03:00:00.000Z'});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,f.apply,'applied');
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:'+f.input.path+'/v2',
   affected_target_identities:kind==='save'?['artifact_path:'+f.apply.filePath]:['element_id:100'],completed_at:'2026-10-20T03:00:01.000Z'});
  settleAssignmentKernelOperationV2(apply,committed);__testOnlyResetGoalListCache();
  const state=advanceAssignmentKernelProgressV2({binding:apply.binding}).snapshot;
  const proved=(k:any)=>!deriveProgressGapsV2(k).some((g:any)=>g.gap_id==='verification:'+apply.operation_id);
  assert.equal(proved(state),false,'apply receipt cannot verify itself');
  assert.deepEqual(committedFamilySessionReadbackPlanV2(state,state.operations[apply.operation_id]!),
   variant==='missing_resolution'&&kind==='save'?null:f.read,'automatic recipe uses retained native identity');
  if(variant==='correct')for(const change of [
   (s:any)=>s.execution_control={state:'paused'},(s:any)=>s.unresolved_unknown_operation_ids=['unknown'],
   (s:any)=>s.current_binding={...s.current_binding,session_id:'foreign'},
   (s:any)=>s.operations.later={...s.operations[apply.operation_id],operation_id:'later',result:{...s.operations[apply.operation_id].result,completed_at:'2026-10-20T03:00:01.500Z'}}
  ]){const c=structuredClone(state);change(c);assert.equal(committedFamilySessionReadbackPlanV2(c,c.operations[apply.operation_id]),null,change.toString());}
  if(variant==='changed_source'){
   const o=state.observations[state.operations[apply.operation_id]!.observation_ids[0]!]!;
   const ref=JSON.parse(fs.readFileSync(path.join(process.env.OPERATOR_WORKSPACE_ROOT!,'evidence','refs',o.raw_payload_ref.replace('evidence:','')+'.json'),'utf8'));
   fs.writeFileSync(path.join(process.env.OPERATOR_WORKSPACE_ROOT!,ref.artifact_location),'{}');
  }
  const readCall=familyLifecycleCallThroughProductionGate(state,f.read);
  const read=openAssignmentKernelOperationV2({snapshot:state,controller_request_id:'family-read',provider_turn_id:'verify',capability_id:'revit_call_tool',
   classified_effect:readCall.effect,target_tokens:readCall.principal_target_tokens,
   arguments:f.read,opened_at:'2026-10-20T03:00:02.000Z'});
  assert.equal(read.purpose,'verification');markAssignmentKernelOperationDispatchStartedV2(read);
  if(variant==='mismatch'){if(kind==='save')f.payload.files[0].sha256='d'.repeat(64);else f.payload.result[0].uniqueId='foreign';}
  if(variant==='wrong_session'){if(kind==='save')f.payload.saved_document.family_session_id='b'.repeat(32);else f.apply.family_reload_receipt.session_id='b'.repeat(32);}
  const response=envelope(read.operation_id,read.binding,variant==='echo'?{request:f.payload}:f.payload);
  Object.assign(response.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:'+f.read.path+'/v2',
   completed_at:variant==='stale'?'2026-10-20T02:59:59.000Z':'2026-10-20T03:00:03.000Z',
   ...(variant==='non_native'?{authority:'dynamic-runtime'}:{})});
  const settled=settleAssignmentKernelOperationV2(read,response).snapshot;
  const expected=variant==='correct'||variant==='missing_resolution'&&kind==='load'||variant==='wrong_session'&&kind==='load';
  // Mutating the local fixture after a load cannot replace the retained native apply payload.
  assert.equal(proved(settled),expected,kind+':'+variant);__testOnlyResetGoalListCache();
  assert.equal(proved(getAssignmentKernelSnapshotV2(goal.id)),expected,kind+':'+variant+' durable');
 });
});


test('family label typography requires a separate exact child-document native read across durable restart',()=>{
 for(const variant of ['correct','mismatch','wrong_session','wrong_uid','truncated','stale','non_native','echo'])workspace(()=>{
  const handle='a'.repeat(32),style={font:'Arial',textSizeFeet:2.5/304.8,bold:false,italic:false,underline:false,widthFactor:1};
  const input={method:'POST',path:'/revit/set-family-label-style',body:{familyDocumentId:handle,labelTypeId:788388,
   expectedTypeUniqueId:'current-child-type',expectedStyle:style,style:{underline:true}}};
  const target=`family_label_type:${handle}:788388`,{goal,snapshot}=setup('apply');
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'style-edit',provider_turn_id:'edit',capability_id:'revit_call_tool',
   classified_effect:revitRouteEffect(input.path,input.method,input.body),target_tokens:[target],arguments:input,opened_at:'2026-10-19T22:00:00.000Z'});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,{scope:'family_session',familyDocumentId:handle,labelTypeId:788388,
   familyStyleVerified:true,loadedProjectStyleVerified:false},'applied');
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/set-family-label-style/v2',
   affected_target_identities:['element_id:788388'],completed_at:'2026-10-19T22:00:01.000Z'});
  settleAssignmentKernelOperationV2(apply,committed);__testOnlyResetGoalListCache();
  const state=advanceAssignmentKernelProgressV2({binding:apply.binding}).snapshot;
  assert(!state.operations[apply.operation_id]!.observation_ids.flatMap(id=>state.observations[id]!.facts).some(f=>f.fact_id==='task.result_available'),'detached family editing cannot certify the project task');
  assert(deriveProgressGapsV2(state).some(g=>g.gap_id===`verification:${apply.operation_id}`),'apply-local style flag cannot verify itself');
  const readInput={method:'POST',path:'/revit/inspect-family-label-styles',body:{familyDocumentId:handle,labelTypeId:788388,maxStyles:1}};
  const read=openAssignmentKernelOperationV2({snapshot:state,controller_request_id:'style-read',provider_turn_id:'verify',capability_id:'revit_call_tool',
   classified_effect:revitRouteEffect(readInput.path,readInput.method,readInput.body),target_tokens:[target],arguments:readInput,opened_at:'2026-10-19T22:00:02.000Z'});
  assert.equal(read.purpose,'verification');markAssignmentKernelOperationDispatchStartedV2(read);
  const payload:any={ok:true,observational:true,mutated:false,scope:'family_session',familyDocumentId:handle,
   loadedProjectStyleVerified:false,count:1,totalStyles:1,truncated:false,items:[{labelTypeId:788388,uniqueId:'current-child-type',
    style:{...style,underline:variant!=='mismatch'},labelIds:[788445],labelCount:1,labelsComplete:true}]};
  if(variant==='wrong_session')payload.familyDocumentId='b'.repeat(32);
  if(variant==='wrong_uid')payload.items[0].uniqueId='another-child-type';
  if(variant==='truncated')payload.truncated=true;
  const result=envelope(read.operation_id,read.binding,variant==='echo'?{request:payload}:payload);
  Object.assign(result.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/inspect-family-label-styles/v2',
   completed_at:variant==='stale'?'2026-10-19T21:59:59.000Z':'2026-10-19T22:00:03.000Z',
   ...(variant==='non_native'?{authority:'dynamic-runtime'}:{})});
  const settled=settleAssignmentKernelOperationV2(read,result).snapshot;
  const proved=(s:any)=>!deriveProgressGapsV2(s).some(g=>g.gap_id===`verification:${apply.operation_id}`);
  assert.equal(proved(settled),variant==='correct',variant);
  __testOnlyResetGoalListCache();assert.equal(proved(getAssignmentKernelSnapshotV2(goal.id)),variant==='correct',variant+' durable');
 });
});
test('retained tag edits require separately admitted exact native property checks across durable restart',()=>{
 for(const variant of ['correct','wrong_owner','wrong_tag','echo','stale','non_native','missing_owner','unsupported_leader'])workspace(()=>{
  const f=retainedTagReadFixtureV2();const {goal,snapshot}=setup('apply');
  if(variant==='unsupported_leader')f.apply_input.body.leaderEndXyz=[1,2,3];
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'tag-edit',provider_turn_id:'edit',capability_id:'revit_call_tool',classified_effect:'apply',
   target_tokens:['id:1659176'],arguments:f.apply_input,opened_at:'2026-10-12T11:20:00.000Z'});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,{status:'Repaired',changed:true},'applied');
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/tag-elements/v2',
   affected_target_identities:['element_id:1659176'],completed_at:'2026-10-12T11:20:01.000Z'});
  settleAssignmentKernelOperationV2(apply,committed);__testOnlyResetGoalListCache();
  const state=advanceAssignmentKernelProgressV2({binding:apply.binding}).snapshot;
  assert(deriveProgressGapsV2(state).some(g=>g.gap_id===`verification:${apply.operation_id}`));
  const read=openAssignmentKernelOperationV2({snapshot:state,controller_request_id:'tag-read',provider_turn_id:'verify',capability_id:'revit_call_tool',classified_effect:'read',
   target_tokens:operationTargetSelectorV2({operation:{capability_id:'revit_call_tool',path:f.read_input.path},value:f.read_input.body}).principal_target_tokens,
   arguments:f.read_input,opened_at:'2026-10-12T11:20:02.000Z'});
  assert.equal(read.purpose,'verification');markAssignmentKernelOperationDispatchStartedV2(read);
  if(variant==='wrong_owner')f.native_read.operations.find((r:any)=>r.property==='OwnerViewId').result_preview.id++;
  if(variant==='wrong_tag')f.native_read.operations[0].result_preview.id++;
  if(variant==='missing_owner'){f.native_read.operations.splice(1,1);f.native_read.operation_count--;}
  const result=envelope(read.operation_id,read.binding,variant==='echo'?{request:f.native_read}:f.native_read);
  Object.assign(result.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/native-api-ops/v2',
   completed_at:variant==='stale'?'2026-10-12T11:19:59.000Z':'2026-10-12T11:20:03.000Z',
   ...(variant==='non_native'?{authority:'dynamic-runtime'}:{})});
  const verified=settleAssignmentKernelOperationV2(read,result).snapshot;
  const proved=!deriveProgressGapsV2(verified).some(g=>g.gap_id===`verification:${apply.operation_id}`);
  assert.equal(proved,variant==='correct',variant);
  __testOnlyResetGoalListCache();assert.equal(!deriveProgressGapsV2(getAssignmentKernelSnapshotV2(goal.id)!).some(g=>g.gap_id===`verification:${apply.operation_id}`),proved);
  assert.equal(Object.values(verified.operations).filter(o=>o.requested_effect==='apply').length,1);
 });
});
import { verifiedNativeWorkTargetIdentitiesV2 } from "../src/domain/assignment-kernel/verified_work_targets.js";
import { COMPLETE_NATIVE_CHANGE_INVENTORY_FACT_V2, hasCompleteNativeChangeInventoryV2 } from '../src/verification/native_change_inventory_v2.js';
import { appliedOperationHasVerifiedPostconditionV2 } from '../src/domain/assignment-kernel/outcome.js';

test('retained native change inventory crosses durable settlement only when host diagnostics and digest match',()=>{
  for(const variant of ['complete','missing_tracking','incomplete_set','wrong_digest','foreign_authority','unknown_effect'] as const) workspace(()=>{
    const f=JSON.parse(fs.readFileSync('test/fixtures/work-review-native-footprints-39.json','utf8'));
    const id='opv2_e8f6cb909ad4ca30087cfeaef8ac4aa7aac7ab7d769fb0ab151752eb0f5de28d';
    const retained=f.snapshot.operations[id], payload=f.native_applies[id], {goal,snapshot}=setup('apply');
    const lease=openAssignmentKernelOperationV2({snapshot,controller_request_id:'inventory-replay',provider_turn_id:'inventory',
      capability_id:'revit_call_tool',classified_effect:'apply',target_tokens:['id:1494957'],arguments:retained.input});
    markAssignmentKernelOperationDispatchStartedV2(lease);
    if(variant==='missing_tracking')delete payload.changeTracking;
    if(variant==='incomplete_set')payload.transaction.modified_element_ids.pop();
    const response=envelope(lease.operation_id,lease.binding,payload,'applied');
    Object.assign(response.structuredContent.operation_result_v2,{
      affected_target_identities:retained.result.affected_target_identities,
      result_schema_id:retained.result.result_schema_id,
      request_identity:lease.request_identity,
      native_correlation_id:'native-inventory-replay',
      ...(variant==='foreign_authority'?{authority:'dynamic-runtime'}:{}),
      ...(variant==='wrong_digest'?{raw_payload_hash:'0'.repeat(64)}:{}),
      ...(variant==='unknown_effect'?{status:'timed_out',persistent_effect:'unknown',native_transaction_state:'unknown'}:{})
    });
    // An MCP/provider supplied claim must be stripped even if it says true.
    response.structuredContent.observation.semantic_facts.push({fact_id:COMPLETE_NATIVE_CHANGE_INVENTORY_FACT_V2,fact_class:'control',value:true});
    if(variant==='wrong_digest'){
      assert.throws(()=>settleAssignmentKernelOperationV2(lease,response),{code:'observation_payload_hash_mismatch'});
      const rejected=getAssignmentKernelSnapshotV2(goal.id)!;
      assert.equal(hasCompleteNativeChangeInventoryV2(rejected,rejected.operations[lease.operation_id]!),false);
      assert.equal(appliedOperationHasVerifiedPostconditionV2(rejected,lease.operation_id),false);
      return;
    }
    const after=settleAssignmentKernelOperationV2(lease,response).snapshot;
    const applied=after.operations[lease.operation_id]!;
    assert.equal(applied.persistent_effect,variant==='unknown_effect'?'unknown':'applied','diagnostic gaps never erase a native commit');
    assert.equal(hasCompleteNativeChangeInventoryV2(after,applied),variant==='complete',variant);
    assert.equal(after.observations[applied.observation_ids[0]!]!.facts.some(f=>f.fact_id===COMPLETE_NATIVE_CHANGE_INVENTORY_FACT_V2),variant==='complete');
    __testOnlyResetGoalListCache();
    assert.equal(hasCompleteNativeChangeInventoryV2(getAssignmentKernelSnapshotV2(goal.id)!,getAssignmentKernelSnapshotV2(goal.id)!.operations[lease.operation_id]!),variant==='complete','durable replay');
    assert.equal(appliedOperationHasVerifiedPostconditionV2(after,lease.operation_id),false,'an inventory fact is not a postcondition pass');
  });
});
import { assignmentWorkAllowanceV2 } from "../src/assignments/assignment_work_allowance_v2.js";
import { manageAssignmentWorkPlan } from "../src/assignments/assignment_work_plan.js";
import { requiresDurableWorkPlan } from "../src/assignments/work_plan_intent.js";
import { recoverRetainedAssignmentCompletionsV2 } from "../src/assignments/assignment_kernel_v2_completion_recovery.js";
import { completionOutboxKeyV2, readCompletionOutboxV2, retainCompletionOutboxV2 } from "@revitoperator/assignment-kernel-v2-contracts/completion-outbox";
import type { NativeArtifactReceiptV1 } from "@revitoperator/assignment-kernel-v2-contracts";
import { buildHostProgressEpochV2 as buildProgressEpochV2 } from "../src/assignments/supporting_discovery_progress.js";

test("retained native host rejection crosses real MCP and durable assignment boundaries without success credit", () => {
  for(const pending of [false,true])workspace(()=>{
    const {goal,snapshot}=setup("apply");
    const fixturePath=path.resolve(process.cwd(),"../mcp-server/src/lib/fixtures/parameter-incompatible-host-preview.json");
    const fixture=JSON.parse(fs.readFileSync(fixturePath,"utf8"));
    const lease=openAssignmentKernelOperationV2({snapshot,controller_request_id:`host-reject-${pending}`,provider_turn_id:"host-reject-turn",
      capability_id:"revit_call_tool",classified_effect:"preview",arguments:{method:"POST",path:fixture.path,body:fixture.request}});
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const producer=spawnSync(process.execPath,["--input-type=module","-e",`
      import fs from 'node:fs';
      const input=JSON.parse(fs.readFileSync(0,'utf8'));
      const m=await import(input.module);
      const payload=input.fixture.payload;
      if(input.pending){payload.transaction.status='pending';payload.transaction.committed=null;
        Object.assign(payload.canonical_attempt_settlement,{effect_state:'unknown',effect_authority:'native_host',effect_reason:'native_handler_returned_without_authoritative_settlement'});}
      const result=await m.runWithAssignmentKernelV2({[m.ASSIGNMENT_KERNEL_V2_META_KEY]:input.lease},async()=>{
        const request=await m.beginAssignmentKernelNativeRequestV2('POST',input.fixture.path,input.fixture.request,{classified_effect:'preview'});
        await m.markAssignmentKernelNativeRequestDispatchingV2(request);
        await m.recordAssignmentKernelNativeResultV2('POST',input.fixture.path,payload,request);
        return m.decorateAssignmentKernelMcpResultV2({content:[{type:'text',text:JSON.stringify(payload)}]},'revit_call_tool');
      });
      process.stdout.write(JSON.stringify(result));
    `],{cwd:process.cwd(),input:JSON.stringify({fixture,lease,pending,module:pathToFileURL(path.resolve(process.cwd(),'../mcp-server/dist/lib/assignmentKernelV2.js')).href}),encoding:"utf8",timeout:15000});
    assert.equal(producer.status,0,producer.stderr);
    const receipt=JSON.parse(producer.stdout);
    assert.equal(receipt.structuredContent.operation_result_v2.status,"failed_after_dispatch");
    const settled=settleAssignmentKernelOperationV2(lease,receipt).snapshot;
    const op=settled.operations[lease.operation_id]!;
    assert.equal(op.result!.status,"failed_after_dispatch");
    assert.equal(op.persistent_effect,pending?"unknown":"none");
    assert.equal(op.result!.native_transaction_state,pending?"unknown":"rolled_back");
    assert.equal(op.observation_ids.length,1);
    assert.equal(settled.observations[op.observation_ids[0]!]!.facts.some(f=>
      ["task.result_available","task.preview_valid"].includes(f.fact_id)&&f.value===true),false);
    assert.equal(settled.unresolved_unknown_operation_ids.includes(lease.operation_id),pending);
    assert.equal(settled.terminal,false);
    __testOnlyResetGoalListCache();
    const retained=getAssignmentKernelSnapshotV2(goal.id)!;
    assert.deepEqual(retained.operations[lease.operation_id]!.result,op.result);
    assert.notEqual(retained.outcome,"complete");
  });
});

test("native supporting views discovery after registry survives journal reload as progress without completing an apply", () => workspace(() => {
  const { goal, snapshot } = setup("apply");
  let state = snapshot;
  for (const route of ["/revit/tool-registry", "/revit/views"]) {
    const before = state;
    const lease = openAssignmentKernelOperationV2({ snapshot: state, controller_request_id: route, provider_turn_id: route,
      capability_id: "revit_call_tool", classified_effect: "read", arguments: { method: "GET", path: route, body: null } });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const receipt = envelope(lease.operation_id, lease.binding, route.endsWith("views") ? { views: [{ id: 9948, name: "L2" }] } : { tools: [] });
    receipt.structuredContent.observation.semantic_facts = [
      { fact_id: "control.result_available", fact_class: "control", value: true },
      { fact_id: "control.domain_succeeded", fact_class: "control", value: true }
    ];
    settleAssignmentKernelOperationV2(lease, receipt);
    __testOnlyResetGoalListCache();
    state = getAssignmentKernelSnapshotV2(goal.id)!;
    const epoch = buildProgressEpochV2({ before, after: state, stated_gap_ids: deriveProgressGapsV2(before).map(gap => gap.gap_id), recorded_at: "2026-08-26T16:01:00.000Z" });
    assert.equal(epoch.genuine_progress, true, route);
    if (route.endsWith("views")) assert.deepEqual(epoch.new_fact_identities, []);
    assert.ok(Object.values(state.observations).every(obs => obs.evidence_class === "control" && obs.eligible_criterion_ids?.length === 0));
    state = advanceAssignmentKernelProgressV2({ binding: lease.binding }).snapshot;
    assert.notEqual(state.outcome, "complete");
  }
  assert.equal(Object.values(state.operations).filter(op => op.requested_effect === "apply").length, 0);
}));

function nativePdfReceipt(phase: "apply" | "preview" = "apply"): NativeArtifactReceiptV1 {
  return { schema: "revit-operator.native-artifact-receipt.v1", method: "POST", path: "/revit/export-pdf", phase,
    status: phase === "apply" ? "complete" : "not_started", expected_output_paths: ["C:/fixture/M000.pdf"], expected_export_calls: 1,
    export_calls: phase === "apply" ? [true] : [],
    outputs: phase === "apply" ? [{ path: "C:/fixture/M000.pdf", size_bytes: 8251486, sha256: "a".repeat(64), fresh_output: true }] : [] };
}

test("native PDF file effect survives restart and requires exact independent file readback", () => {
  for (const route of ["/revit/export-pdf", "/revit/print"] as const)
  for (const variant of ["exact", "wrong_path", "wrong_hash", "wrong_size", "missing", "unreadable", "incomplete", "echo", "duplicate"] as const) workspace(() => {
    const { goal, snapshot } = setup("apply"), receipt = nativePdfReceipt();
    Object.assign(receipt, { path: route, ...(route === "/revit/print" ? { print_settings_restored: true } : {}) });
    const apply = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "pdf-export", provider_turn_id: "export-turn",
      capability_id: "revit_call_tool", classified_effect: "apply",
      arguments: { method: "POST", path: route, body: { viewIds: [1420963], dryRun: false } } });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const commit = envelope(apply.operation_id, apply.binding, { ok: true, status: "Success", artifact_receipt: receipt }, "applied");
    Object.assign(commit.structuredContent.operation_result_v2, { native_transaction_state: "not_applicable", native_artifact_receipt: receipt,
      result_schema_id: `operator-native/POST:${route}/v2`, affected_target_identities: ["artifact_path:C:/fixture/M000.pdf"] });
    settleAssignmentKernelOperationV2(apply, commit);
    __testOnlyResetGoalListCache();
    const persisted = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(persisted.operations[apply.operation_id]!.persistent_effect, "applied");
    assert.equal(persisted.operations[apply.operation_id]!.result!.native_transaction_state, "not_applicable");
    assert.notEqual(persisted.outcome, "complete");
    let ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    assert(Object.values(ready.criteria).every(c => c.status === "pass"));
    for (const [tool, purpose, args] of [
      ["revit_search_tools", "discovery", { query: "verify exported PDF file", max: 5, includeSchemas: true }],
      ["operator_retrieve_evidence", "evidence_read", { evidenceId: "retained-export", fields: ["payload.artifact_receipt"] }]
    ] as const) {
      const helper = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: tool, provider_turn_id: "inspect-turn",
        capability_id: tool, classified_effect: purpose, arguments: args });
      const operation = getAssignmentKernelSnapshotV2(goal.id)!.operations[helper.operation_id]!;
      assert.deepEqual(operation.resolves_gap_ids, [`verification:${apply.operation_id}`]);
      assert.deepEqual(operation.eligible_criterion_ids, []);
      assert.equal(operation.verification_of_operation_id, undefined);
      markAssignmentKernelOperationDispatchStartedV2(helper);
      settleAssignmentKernelOperationV2(helper, envelope(helper.operation_id, helper.binding, { ok: true, files: receipt.outputs }));
      ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
      assert.equal(ready.outcome, "active", "lookup or rereading an export receipt cannot verify its postcondition");
      assert.equal(ready.operations[apply.operation_id]!.verification_operation_ids.length, 0);
      assert.throws(() => openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: tool + "-repeat",
        provider_turn_id: "inspect-turn", capability_id: tool, classified_effect: purpose, arguments: args }), /equivalent/);
    }
    const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: "pdf-inspect", provider_turn_id: "inspect-turn",
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["artifact_path:C:/fixture/M000.pdf"],
      arguments: { method: "POST", path: "/revit/inspect-exported-files", body: { paths: ["C:/fixture/M000.pdf"] } } });
    markAssignmentKernelOperationDispatchStartedV2(read);
    const file = { path: variant === "wrong_path" ? "C:/fixture/other.pdf" : "C:/fixture/M000.pdf",
      size_bytes: variant === "wrong_size" ? 9 : 8251486, sha256: (variant === "wrong_hash" ? "b" : "a").repeat(64),
      exists: variant !== "missing", readable: variant !== "unreadable" };
    const payload: any = { schema: "revit-operator.exported-file-inspection.v1", ok: true, itemsComplete: variant !== "incomplete",
      requestedPaths: ["C:/fixture/M000.pdf"], files: variant === "duplicate" ? [file, file] : [file] };
    const verificationPayload = variant === "echo" ? { request: payload } : payload;
    const settled = settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding, verificationPayload));
    assert.equal(settled.observation!.facts.some(f => f.fact_id === "verification.postcondition_satisfied" && f.value === true), variant === "exact");
    const final = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    assert.equal(final.outcome === "complete", variant === "exact");
    assert.deepEqual(final.unresolved_unknown_operation_ids, []);
    assert.equal(Object.values(final.operations).filter(o => o.requested_effect === "apply").length, 1);
    __testOnlyResetGoalListCache(); assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id), final);
  });
});

test("artifact settlement rejects a missing or contradictory native payload receipt before journaling", () => {
  for (const variant of ["missing", "different_digest", "different_path"] as const) workspace(() => {
    const { goal, snapshot } = setup("apply"), receipt = nativePdfReceipt();
    const operation = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "pdf-mismatch", provider_turn_id: "export-turn",
      capability_id: "revit_call_tool", classified_effect: "apply",
      arguments: { method: "POST", path: "/revit/export-pdf", body: { viewIds: [1420963], dryRun: false } } });
    markAssignmentKernelOperationDispatchStartedV2(operation);
    const rawReceipt = JSON.parse(JSON.stringify(receipt));
    if (variant === "different_digest") rawReceipt.outputs[0]!.sha256 = "b".repeat(64);
    if (variant === "different_path") rawReceipt.expected_output_paths[0] = "C:/fixture/other.pdf";
    const result = envelope(operation.operation_id, operation.binding,
      variant === "missing" ? { ok: true } : { ok: true, artifact_receipt: rawReceipt }, "applied");
    Object.assign(result.structuredContent.operation_result_v2, { native_transaction_state: "not_applicable", native_artifact_receipt: receipt,
      result_schema_id: "operator-native/POST:/revit/export-pdf/v2" });
    assert.throws(() => settleAssignmentKernelOperationV2(operation, result), /artifact_receipt_payload_mismatch/);
    assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.operations[operation.operation_id]!.result, undefined);
    appendCurrentAssignmentKernelEventV2({ goal_id: goal.id, binding: operation.binding,
      event_id: "native-dispatch-for-artifact-replay", actor: "mcp-client", occurred_at: "2026-08-26T16:00:04.000Z",
      body: { event_type: "native_dispatch_recorded", operation_id: operation.operation_id }
    });
    assert.throws(() => appendCurrentAssignmentKernelEventV2({ goal_id: goal.id, binding: operation.binding,
      event_id: "mismatched-artifact-direct-replay", actor: "mcp-client", occurred_at: "2026-08-26T16:00:05.000Z",
      body: { event_type: "operation_result_recorded", result: result.structuredContent.operation_result_v2,
        observation_commit: { schema: "revit-operator.observation-commit-input/v2", result_id: result.structuredContent.operation_result_v2.result_id,
          raw_payload: result.structuredContent.observation.raw_payload, semantic_facts: [] } }
    }), /artifact_receipt_payload_mismatch/);
  });
});

test("native artifact preview is admitted without a fabricated Revit rollback", () => workspace(() => {
  const { snapshot } = setup("preview"), receipt = nativePdfReceipt("preview");
  const operation = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "pdf-preview", provider_turn_id: "preview-turn",
    capability_id: "revit_call_tool", classified_effect: "preview",
    arguments: { method: "POST", path: "/revit/export-pdf", body: { viewIds: [1420963], dryRun: true } } });
  markAssignmentKernelOperationDispatchStartedV2(operation);
  const result = envelope(operation.operation_id, operation.binding, { ok: true, dryRun: true, artifact_receipt: receipt });
  Object.assign(result.structuredContent.operation_result_v2, { native_transaction_state: "not_applicable", native_artifact_receipt: receipt,
    result_schema_id: "operator-native/POST:/revit/export-pdf/v2" });
  result.structuredContent.observation.semantic_facts = [
    { fact_id: "task.result_available", fact_class: "domain", value: true },
    { fact_id: "task.preview_valid", fact_class: "domain", value: true },
    { fact_id: "artifact.planned_output_count", fact_class: "domain", value: 1 }
  ];
  const settled = settleAssignmentKernelOperationV2(operation, result);
  assert.equal(settled.snapshot.operations[operation.operation_id]!.persistent_effect, "none");
  assert.equal(settled.snapshot.operations[operation.operation_id]!.result!.native_transaction_state, "not_applicable");
  assert.equal(advanceAssignmentKernelProgressV2({ binding: operation.binding }).snapshot.outcome, "complete");
}));

import {
  ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA,
  commitAssignmentKernelObservationV2,
  failAssignmentKernelOperationV2,
  leaseFromOperation,
  markAssignmentKernelOperationDispatchStartedV2,
  openAssignmentKernelChildOperationV2,
  openAssignmentKernelOperationV2,
  recoverAssignmentKernelOperationsV2,
  settleAssignmentKernelOperationV2
} from "../src/assignments/assignment_kernel_v2_execution.js";
import { createAssignmentKernelForGoalV2 } from "../src/assignments/assignment_kernel_v2_factory.js";
import { evaluateAssignmentObservationCriteriaV2 } from "../src/assignments/assignment_kernel_v2_lifecycle.js";
import { appendCurrentAssignmentKernelEventV2, getAssignmentKernelSnapshotV2 } from "../src/assignments/assignment_kernel_v2_store.js";
import {
  OPERATION_RESULT_V2_SCHEMA,
  canonicalJsonV2,
  deriveProgressGapsV2,
  type OperationResultV2
} from "../src/domain/assignment-kernel/index.js";
import { createHash } from "node:crypto";
import { storeEvidence } from "../src/evidence/evidence_store.js";

test("C152 exact Unit 404 connector categories appear in partial verified-work report", () => workspace(() => {
  const retained = JSON.parse(fs.readFileSync("test/fixtures/c150-verified-east-route-guard.json", "utf8"));
  const binding = retained.current_binding;
  const stored = storeEvidence({ scope: { session_id: binding.session_id, assignment_id: binding.assignment_id,
      run_id: binding.run_id, generation: binding.generation, attempt_id: retained.read_id },
    source: "assignment_kernel_v2:revit_call_tool", trust_level: "authoritative_native", raw: retained.retained_read_payload });
  const graph: any = { current_binding: binding, operations: retained.operations, observations: retained.observations,
    criteria: {}, spec: { requested_effect: "apply" }, assignment_version: 1,
    terminal: true, outcome: "blocked", terminal_reason: "token_budget_exhausted", work_plan: { items: [
      { item_id: "unit404-west", description: "Continue Unit 404 west Supply Air ductwork", operation_ids: [] }
    ] } };
  graph.observations[graph.operations[retained.read_id].observation_ids[0]].raw_payload_ref = `evidence:${stored.ref.evidence_id}`;
  assert.equal(verifiedChangePresentationV2(graph), "Verified in Revit: 3 duct segments; 2 duct fittings.");
  assert.match(renderTerminalResultV2(graph), /Verified in Revit: 3 duct segments; 2 duct fittings/);
  assert.match(renderTerminalResultV2(graph), /Still unfinished: Continue Unit 404 west Supply Air ductwork/);
  graph.observations[graph.operations[retained.read_id].observation_ids[0]].facts = [];
  assert.equal(verifiedChangePresentationV2(graph), null);
}));

test("C156 exact completed Unit 404 starter reports its one verified duct", () => workspace(() => {
  const retained = JSON.parse(fs.readFileSync("test/fixtures/c156-verified-west-starter.json", "utf8"));
  const binding = retained.current_binding;
  const stored = storeEvidence({ scope: { session_id: binding.session_id, assignment_id: binding.assignment_id,
      run_id: binding.run_id, generation: binding.generation, attempt_id: retained.read_id },
    source: "assignment_kernel_v2:revit_call_tool", trust_level: "authoritative_native", raw: retained.retained_read_payload });
  const graph: any = { current_binding: binding, operations: retained.operations, observations: retained.observations,
    criteria: {}, spec: { requested_effect: "apply" }, assignment_version: 1,
    terminal: true, outcome: "complete", terminal_reason: "criteria_satisfied" };
  graph.observations[graph.operations[retained.read_id].observation_ids[0]].raw_payload_ref = `evidence:${stored.ref.evidence_id}`;
  assert.equal(verifiedChangePresentationV2(graph), "Verified in Revit: 1 duct segment.");
  assert.match(renderTerminalResultV2(graph), /Verified in Revit: 1 duct segment/);
  graph.observations[graph.operations[retained.read_id].observation_ids[0]].facts = [];
  assert.equal(verifiedChangePresentationV2(graph), null);
}));
import { assembleBoundedEvidenceContext } from "../src/evidence/model_context_budget.js";
import { adaptMcpToolCallResultToDynamicResponse } from "../src/brains/codex_dynamic_result_adapter.js";
import { __testOnlyResetGoalListCache, createGoal, getGoal, transitionGoal } from "../src/goals/service.js";
import { ASSIGNMENT_ABSOLUTE_MODEL_CALL_LIMIT } from "../src/assignments/model_call_budget.js";
import { listVerifiedWorkPackets } from "../src/work_packets/store.js";
import { generateVerifiedWorkPacketFromKernelV2 } from "../src/work_packets/assignment_kernel_v2_generator.js";
import { renderVerifiedWorkPacketMarkdown } from "../src/work_packets/renderer.js";
import { settleAssignmentKernelExecutionFailureV2 } from "../src/assignments/assignment_kernel_v2_execution_failure.js";
import {
  assignmentKernelV2ModelReceiptObserver,
  createAssignmentKernelV2ModelReceiptRecorder,
  settleAssignmentKernelProviderBudgetAtQuiescenceV2
} from "../src/assignments/assignment_kernel_v2_provider_budget.js";
import {
  assignmentKernelTerminalSettlementDeferredV2,
  beginAssignmentKernelTerminalBarrierV2,
  endAssignmentKernelTerminalBarrierV2
} from "../src/assignments/assignment_kernel_v2_terminal_barrier.js";
import {
  advanceAssignmentKernelProgressV2,
  DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2,
  recordAssignmentProgressEpochV2
} from "../src/assignments/assignment_kernel_v2_progress.js";
import { prepareCodexAssignmentProgressV2 } from "../src/brains/codex_assignment_progress.js";
test('concise restart context keeps bounded latest source/model locations instead of raw checklist history',()=>workspace(()=>{
  const {snapshot}=setup('apply');const binding=snapshot.current_binding;
  manageAssignmentWorkPlan({binding,action:'declare',declaration:{items:Array.from({length:24},(_,i)=>({item_id:'mark'+i,description:'Pick up drawing mark '+i,source_basis:'Attached drawing set'})),assumptions:[]}});
  for(let i=0;i<16;i++)manageAssignmentWorkPlan({binding,action:'locate',item_id:'mark0',location_hint:{status:'candidate',reason:'Interpretation revision '+i,
    source:{attachment_id:'binder',filename:'drawings.pdf',sha256:'a'.repeat(64),page:4,page_count:26,sheet_label:'E010',region:{min_u:.48,min_v:.6,max_u:.76,max_v:.727}},
    native:{document_fingerprint:binding.document_fingerprint!,view_id:1661139,view_name:'CONCEPTUAL POWER DISTRIBUTION',sheet_number:'E010'}}});
  __testOnlyResetGoalListCache();
  const prompt=prepareCodexAssignmentProgressV2(binding,true).prompt;
  const line=prompt.split('\n').find(s=>s.startsWith('Saved work plan: '));assert(line);
  const projected=JSON.parse(line.slice('Saved work plan: '.length));
  assert.equal(projected.total_count,24);assert(projected.scope.next_start>0);
  assert.equal(projected.scope.items[0].location_hint.reason,'Interpretation revision 15');
  assert.equal(projected.scope.items[0].location_hint.source.sheet_label,'E010');
  assert.equal(projected.scope.items[0].location_hint.native.view_name,'CONCEPTUAL POWER DISTRIBUTION');
  assert.equal(projected.scope.items[0].location_hint.history_count,16);assert.equal(projected.scope.items[0].location_hint.verified,false);
  assert(!line.includes('location_history'));assert(!line.includes('Interpretation revision 0'));assert(Buffer.byteLength(line)<6500);
  assert.equal(prepareCodexAssignmentProgressV2(binding,true).prompt.split('\n').find(s=>s.startsWith('Saved work plan: ')),line,'unchanged location projection stays cache stable');
  const budget=JSON.parse(prompt.split('\n').find(s=>s.startsWith('Host budget status: '))!.slice('Host budget status: '.length));
  assert.equal(budget.cost_estimate.pricing_snapshot,undefined);assert(budget.resources);
}));
import { openDuctPostconditionSatisfiedV2 } from "../src/verification/open_duct_postcondition_v2.js";
import { beginTeammateLoopOwner, endTeammateLoopOwner, guardTeammateMcpCall } from "../src/teammate_loop_runtime.js";
import { OPERATOR_BACKEND_CONTRACT_VERSION } from "../src/contracts.js";
import { controlAssignmentExecutionV2 } from "../src/assignments/assignment_kernel_v2_controls.js";
import { operationTargetIdentityAliasesV2 } from "../src/domain/assignment-kernel/operation_target_identity.js";
import { existingMepConnectionFixture,existingTerminalSurfaceFixture,existingTerminalSurfaceWithPeerFixture } from "./existing_mep_connection.fixtures.js";
import { existingMepConnectionPostconditionSatisfiedV2 } from "../src/verification/existing_mep_connection_readback_v2.js";
import {inlineAccessoryFixture} from './inline_accessory_readback.fixtures.js';
import {committedInlineAccessoryReadbackPlanV2,inlineAccessoryPostconditionSatisfiedV2,inlineAccessoryIncomingPostconditionV2} from '../src/verification/inline_accessory_evidence_v2.js';
import {retainWorkPlanInspectionV2 as retainInlineInspection} from '../src/assignments/work_plan_inspection.js';
import {teeTakeoffFixture} from './tee_takeoff_readback.fixtures.js';
import {committedTeeTakeoffReadbackPlanV2,teeTakeoffPostconditionSatisfiedV2} from '../src/verification/tee_takeoff_evidence_v2.js';

for(const valid of [true,false])test(`tee replacement ${valid?'preserved':'broken connection'} settles and covers deleted logical owners through one independent native read`,()=>workspace(()=>{
  const f=teeTakeoffFixture(),{goal,snapshot}=setup('apply');
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'replace',provider_turn_id:'replace',capability_id:'revit_call_tool',
    classified_effect:'apply',arguments:f.input,opened_at:'2026-09-26T03:00:00.000Z'});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const receipt=envelope(apply.operation_id,apply.binding,f.apply,'applied');
  Object.assign(receipt.structuredContent.operation_result_v2,{affected_target_identities:f.affected,
    result_schema_id:'operator-native/POST:/revit/connect-existing-mep-branch/v2',completed_at:'2026-09-26T03:00:01.000Z'});
  settleAssignmentKernelOperationV2(apply,receipt);prepareCodexAssignmentProgressV2(apply.binding);
  const state=getAssignmentKernelSnapshotV2(goal.id)!,plan=committedTeeTakeoffReadbackPlanV2(state,state.operations[apply.operation_id]!);
  assert.ok(plan);assert.deepEqual(plan.body.elementIds,[10,20,30,50,60]);assert.deepEqual(plan.body.replacementRemovedIds,[40,41]);
  assert.deepEqual(plan.body.preservationScheduleIds,[900]);assert.deepEqual(plan.body.replacementTypeIds,[110,130,140,160]);
  const read=openAssignmentKernelOperationV2({snapshot:state,controller_request_id:'replace-read',provider_turn_id:'read',capability_id:'revit_call_tool',
    classified_effect:'read',target_tokens:plan.body.elementIds.map(id=>`id:${id}`),arguments:plan,opened_at:'2026-09-26T03:00:02.000Z'});
  markAssignmentKernelOperationDispatchStartedV2(read);
  if(!valid)f.scan.results[4].connectors[0].physicalConnectedTo=[];
  const response=envelope(read.operation_id,read.binding,f.scan);
  Object.assign(response.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/get-connectors/v2',completed_at:'2026-09-26T03:00:03.000Z'});
  const settled=settleAssignmentKernelOperationV2(read,response);
  assert.equal(settled.observation?.facts.some(f=>f.fact_id==='verification.postcondition_satisfied'&&f.value===true),valid);
  assert.equal(deriveProgressGapsV2(settled.snapshot).some(g=>g.gap_id===`verification:${apply.operation_id}`),!valid);
  if(valid){assert.equal(teeTakeoffPostconditionSatisfiedV2(settled.snapshot,settled.snapshot.operations[apply.operation_id]!,settled.snapshot.operations[read.operation_id]!.result!,f.scan),true);
    assert.deepEqual(retainInlineInspection(settled.snapshot,[read.operation_id]).target_ids,[...f.affected].sort());}
  else assert.throws(()=>retainInlineInspection(settled.snapshot,[read.operation_id]),/incomplete_native_read/);
}));

for(const valid of [true,false])test(`inline insertion ${valid?'valid':'broken connection'} settles through one independent combined native read`,()=>workspace(()=>{
  const f=inlineAccessoryFixture(),{goal,snapshot}=setup('apply');
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'inline',provider_turn_id:'inline',capability_id:'revit_call_tool',
    classified_effect:'apply',arguments:f.input,opened_at:'2026-09-26T03:00:00.000Z'});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const receipt=envelope(apply.operation_id,apply.binding,f.apply,'applied');
  Object.assign(receipt.structuredContent.operation_result_v2,{affected_target_identities:f.affected,
    result_schema_id:'operator-native/POST:/revit/connect-existing-mep-branch/v2',completed_at:'2026-09-26T03:00:01.000Z'});
  settleAssignmentKernelOperationV2(apply,receipt);prepareCodexAssignmentProgressV2(apply.binding);
  const state=getAssignmentKernelSnapshotV2(goal.id)!,plan=committedInlineAccessoryReadbackPlanV2(state,state.operations[apply.operation_id]!);
  assert.ok(plan);assert.deepEqual(plan.body.elementIds,[10,20,30,40,50]);assert.deepEqual(plan.body.preservationScheduleIds,[60]);
  const read=openAssignmentKernelOperationV2({snapshot:state,controller_request_id:'inline-read',provider_turn_id:'read',
    capability_id:'revit_call_tool',classified_effect:'read',target_tokens:plan.body.elementIds.map(id=>`id:${id}`),
    arguments:plan,opened_at:'2026-09-26T03:00:02.000Z'});
  markAssignmentKernelOperationDispatchStartedV2(read);
  if(!valid)f.scan.results[2].connectors[0].physicalConnectedTo=[];
  const response=envelope(read.operation_id,read.binding,f.scan);
  Object.assign(response.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/get-connectors/v2',
    completed_at:'2026-09-26T03:00:03.000Z'});
  const incoming=getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(inlineAccessoryIncomingPostconditionV2(incoming,incoming.operations[apply.operation_id]!,response.structuredContent.operation_result_v2,f.scan),valid,
    JSON.stringify({read:incoming.operations[read.operation_id],apply:incoming.operations[apply.operation_id],control:incoming.execution_control}));
  const settled=settleAssignmentKernelOperationV2(read,response);
  assert.equal(settled.observation?.facts.some(f=>f.fact_id==='verification.postcondition_satisfied'&&f.value===true),valid);
  assert.equal(deriveProgressGapsV2(settled.snapshot).some(g=>g.gap_id===`verification:${apply.operation_id}`),!valid);
  if(valid){
    assert.equal(inlineAccessoryPostconditionSatisfiedV2(settled.snapshot,settled.snapshot.operations[apply.operation_id]!,settled.snapshot.operations[read.operation_id]!.result!,f.scan),true);
    assert.deepEqual(retainInlineInspection(settled.snapshot,[read.operation_id]).target_ids,[...f.affected].sort());
  }else assert.throws(()=>retainInlineInspection(settled.snapshot,[read.operation_id]),/incomplete_native_read/);
}));

for (const mode of ["takeoff_fitting", "air_terminal_on_duct"] as const) {
  for (const valid of [true, false]) test(`existing branch ${mode} ${valid ? "valid" : "missing edge"} requires independent physical edges at controller settlement`, () => workspace(() => {
    const f = existingMepConnectionFixture(mode), { goal, snapshot } = setup("apply");
    const apply = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "attach", provider_turn_id: "attach",
      capability_id: "revit_call_tool", classified_effect: "apply", arguments: f.input,
      opened_at: "2026-09-26T03:00:00.000Z" });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const receipt = envelope(apply.operation_id, apply.binding, f.apply, "applied");
    Object.assign(receipt.structuredContent.operation_result_v2, { affected_target_identities: f.affected,
      result_schema_id: "operator-native/POST:/revit/connect-existing-mep-branch/v2", completed_at: "2026-09-26T03:00:01.000Z" });
    settleAssignmentKernelOperationV2(apply, receipt);
    prepareCodexAssignmentProgressV2(apply.binding);
    const ids = f.scan.results.map(r => r.id);
    const read = openAssignmentKernelOperationV2({ snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
      controller_request_id: "attachment-read", provider_turn_id: "read", capability_id: "revit_call_tool", classified_effect: "read",
      target_tokens: ids.map(id => `id:${id}`), arguments: { method: "POST", path: "/revit/get-connectors", body: {
        elementIds: ids, includeAllRefs: true, includeCoordinateSystem: true, onlyOpenPhysicalConnectors: false
      } }, opened_at: "2026-09-26T03:00:02.000Z" });
    markAssignmentKernelOperationDispatchStartedV2(read);
    if (!valid) f.scan.results[1].connectors[0].physicalConnectedTo = [];
    const result = envelope(read.operation_id, read.binding, f.scan);
    Object.assign(result.structuredContent.operation_result_v2, { result_schema_id: "operator-native/POST:/revit/get-connectors/v2",
      completed_at: "2026-09-26T03:00:03.000Z" });
    const settled = settleAssignmentKernelOperationV2(read, result);
    assert.equal(settled.observation?.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied" && fact.value === true), valid);
    assert.equal(deriveProgressGapsV2(settled.snapshot).some(gap => gap.gap_id === `verification:${apply.operation_id}`), !valid);
    if (valid) {
      const verifies = (s: any) => existingMepConnectionPostconditionSatisfiedV2(s, s.operations[apply.operation_id], s.operations[read.operation_id].result, f.scan);
      assert.equal(verifies(settled.snapshot), true);
      const changes: Record<string, (s: any, a: any, r: any) => void> = {
        staleRead: (_, __, r) => { r.opened_at = "2026-09-26T03:00:00.500Z"; },
        foreignBinding: (_, __, r) => { r.binding.generation++; },
        unknownWrite: (s, a) => { a.persistent_effect = "unknown"; s.unresolved_unknown_operation_ids = [a.operation_id]; },
        missingNativeCommit: (_, a) => { a.result.native_transaction_state = "unknown"; },
        previewOnly: (_, a) => { a.requested_effect = "preview"; a.persistent_effect = "none"; },
        corruptApplyEvidence: (_, a) => { a.result.raw_payload_hash = "0".repeat(64); },
        corruptReadEvidence: (_, __, r) => { r.result.raw_payload_hash = "0".repeat(64); },
        wrongReadSelector: (_, __, r) => { r.input.body.elementIds = [10]; },
        supportingRead: (_, __, r) => { r.purpose = "discovery"; r.fulfillment_role = "supporting_control"; },
        anotherCommittedEditDuringRead: (s, a) => { s.operations.later = { ...structuredClone(a), operation_id: "later",
          result: { ...a.result, completed_at: "2026-09-26T03:00:02.500Z" } }; },
        inFlightWrite: (s, a) => { s.operations.later = { ...structuredClone(a), operation_id: "later",
          settlement_state: "open", persistent_effect: "none", result: undefined }; }
      };
      for (const [name, change] of Object.entries(changes)) {
        const s = structuredClone(settled.snapshot); change(s, s.operations[apply.operation_id], s.operations[read.operation_id]);
        assert.equal(verifies(s), false, name);
      }
    }
  }));
}

function workspace(fn: () => void): void {
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "revitoperator-kernel-v2-execution-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  __testOnlyResetGoalListCache();
  try { fn(); }
  finally {
    __testOnlyResetGoalListCache();
    if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
}

function setup(effect: "read" | "preview" | "apply" = "read", objectiveOverride?: string) {
  const read = effect === "read";
  const preview = effect === "preview";
  const goal = createGoal({
    title: read ? "Inventory elements" : preview ? "Preview selected element update" : "Update selected element",
    objective: objectiveOverride ?? (read ? "Return the requested inventory."
      : preview ? "Preview the selected element update without applying it."
        : "Update the selected element."),
    acceptance_criteria: ["The requested result is authoritatively established."],
    status: "active",
    related_session_id: "session-execution",
    created_by: "principal-execution",
    work_budget: { requested_effect: effect, document_fingerprint: "document-execution" }
  });
  createAssignmentKernelForGoalV2({ goal, run_id: "run-execution" });
  return { goal, snapshot: getAssignmentKernelSnapshotV2(goal.id)! };
}

test('a repeated native inspection is refreshed only after a later committed edit to its declared target',()=>workspace(()=>{
 const {goal,snapshot}=setup('apply');
 const binding=snapshot.current_binding;
 manageAssignmentWorkPlan({binding,action:'declare',declaration:{assumptions:[],items:[
  {item_id:'edit',description:'Update the selected tag.',source_basis:'Selected equipment tag.'},
  {item_id:'inspect',kind:'inspection',depends_on:['edit'],description:'Inspect the changed tag.',source_basis:'Requested result check.'}
 ]}});
 const state=()=>getAssignmentKernelSnapshotV2(goal.id)!;
 const input={method:'POST',path:'/revit/get-element-summary',body:{elementIds:[7],includeTagReferences:true}};
 const read=(id:string)=>openAssignmentKernelOperationV2({snapshot:state(),controller_request_id:id,provider_turn_id:id,
  capability_id:'revit_call_tool',classified_effect:'read',target_tokens:['id:7'],arguments:input});
 const settleRead=(lease:any,typeId:number)=>{markAssignmentKernelOperationDispatchStartedV2(lease);
  const e=envelope(lease.operation_id,lease.binding,{result:[{id:7,found:true,className:'IndependentTag',typeId}]});
  e.structuredContent.operation_result_v2.result_schema_id='operator-native/POST:/revit/get-element-summary/v2';
  settleAssignmentKernelOperationV2(lease,e);
 };
 const prior=read('before');settleRead(prior,11);
 assert.throws(()=>read('blind-before'),/equivalent/);
 const edit=openAssignmentKernelOperationV2({snapshot:state(),controller_request_id:'type-change',provider_turn_id:'edit',
  capability_id:'revit_call_tool',classified_effect:'apply',target_tokens:['id:7'],arguments:{method:'POST',path:'/revit/change-element-type',body:{elementIds:[7],newTypeId:22,dryRun:false}},opened_at:'2026-10-20T00:00:00.000Z'});
 markAssignmentKernelOperationDispatchStartedV2(edit);
 const applied=envelope(edit.operation_id,edit.binding,{status:'Applied',changedCount:1},'applied');
 Object.assign(applied.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/change-element-type/v2',affected_target_identities:['element_id:7'],completed_at:'2026-10-20T00:00:01.000Z'});
 settleAssignmentKernelOperationV2(edit,applied);__testOnlyResetGoalListCache();
 const verification=openAssignmentKernelOperationV2({snapshot:state(),controller_request_id:'type-read',provider_turn_id:'verify',
  capability_id:'revit_call_tool',classified_effect:'read',target_tokens:['id:7'],arguments:{method:'POST',path:'/revit/get-parameters',body:{elementIds:[7],names:['Type'],limit:100}},opened_at:'2026-10-20T00:00:02.000Z'});
 markAssignmentKernelOperationDispatchStartedV2(verification);
 const checked=envelope(verification.operation_id,verification.binding,{items:[{id:7,uniqueId:'tag-seven',found:true,parameters:{Type:'22'},parameterDetails:[{parameterId:-1002050,storageType:'ElementId',name:'Type',value:'22'}]}]});
 Object.assign(checked.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/get-parameters/v2',completed_at:'2026-10-20T00:00:03.000Z'});
 settleAssignmentKernelOperationV2(verification,checked);__testOnlyResetGoalListCache();
 assert.equal(appliedOperationHasVerifiedPostconditionV2(state(),edit.operation_id),true,'The repeated read is post-edit inspection, not a substitute for automatic verification.');
 const journal=new AssignmentJournalV2(getGoal(goal.id)!.assignment_kernel_v2!.events),current=journal.snapshot();
 const {result:ignoredResult,admitted_assignment_version:ignoredAdmitted,settled_assignment_version:ignoredSettled,...base}=current.operations[prior.operation_id]!;
 const forged:AssignmentEventV2={schema:'revit-operator.assignment-event/v2',event_id:'forged-refresh',assignment_id:goal.id,assignment_version:current.assignment_version+1,
  binding:current.current_binding,actor:'test',occurred_at:new Date().toISOString(),event_type:'operation_admitted',operation:{...base,operation_id:'forged-refresh',
   dispatch_state:'not_dispatched',settlement_state:'open',persistent_effect:'none',observation_ids:[],verification_operation_ids:[],
   retry_of_operation_id:prior.operation_id,retry_basis:'committed_target_read',retry_after_operation_id:prior.operation_id}};
 assert.throws(()=>journal.append(forged),{code:'operation_committed_read_refresh_invalid'},'Reducer independently rejects a caller-supplied false change basis.');
 const refreshed=read('after');
 const admitted=state().operations[refreshed.operation_id]!;
 assert.equal(admitted.retry_basis,'committed_target_read');assert.equal(admitted.retry_of_operation_id,prior.operation_id);
 assert.equal(admitted.retry_after_operation_id,edit.operation_id);assert.equal(admitted.requested_effect,'read');
 settleRead(refreshed,22);__testOnlyResetGoalListCache();
 assert.throws(()=>read('blind-after'),/equivalent/);
 assert.equal(Object.values(state().operations).filter(o=>o.requested_effect==='apply').length,1,'Refresh never replays an edit.');
 assert.equal(state().outcome,'active','A refreshed supporting read does not complete the task.');
}));

function hash(value: unknown): string {
  return createHash("sha256").update(canonicalJsonV2(value), "utf8").digest("hex");
}

function envelope(operationId: string, binding: any, payload: unknown, effect: "none" | "applied" = "none") {
  const admitted = getAssignmentKernelSnapshotV2(binding.assignment_id)?.operations[operationId];
  const semanticFacts = admitted?.fulfillment_role === "supporting_control" || admitted?.fulfillment_role === "prerequisite"
    ? [{ fact_id: "control.result_available", fact_class: "control", value: true }]
    : admitted?.fulfillment_role === "verification"
      ? [{ fact_id: "verification.result_available", fact_class: "verification", value: true }]
      : [
          { fact_id: "task.result_available", fact_class: "domain", value: true },
          { fact_id: "inventory.complete", fact_class: "domain", value: true },
          { fact_id: "inventory.total", fact_class: "domain", value: 2 }
        ];
  const result: OperationResultV2 = {
    schema: OPERATION_RESULT_V2_SCHEMA,
    result_id: `result-${operationId}`,
    operation_id: operationId,
    binding,
    status: "succeeded",
    dispatch_state: "dispatched",
    persistent_effect: effect,
    native_transaction_state: effect === "applied" ? "committed" : "not_applicable",
    authority: "native-host",
    result_schema_id: "operator-capability/inventory.read/v2",
    observation_required: true,
    raw_payload_hash: hash(payload),
    receipt_id: `receipt-${operationId}`,
    native_correlation_id: `native-${operationId}`,
    request_identity: getAssignmentKernelSnapshotV2(binding.assignment_id)?.operations[operationId]?.request_identity,
    completed_at: "2026-08-26T16:00:05.000Z"
  };
  return {
    content: [{ type: "text", text: "bounded model projection" }],
    structuredContent: {
      schema: ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA,
      operation_result_v2: result,
      observation: {
        raw_payload: payload,
        semantic_facts: semanticFacts,
        verification_relevance: ["task_result"]
      }
    }
  };
}

function assertSupportingRead(lease: ReturnType<typeof openAssignmentKernelOperationV2>): void {
  const operation = getAssignmentKernelSnapshotV2(lease.assignment_id)!.operations[lease.operation_id]!;
  assert.equal(lease.purpose, "discovery");
  assert.equal(lease.fulfillment_role, "supporting_control");
  assert.deepEqual(lease.eligible_criterion_ids, []);
  assert.equal(operation.verification_of_operation_id, undefined);
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const settled = settleAssignmentKernelOperationV2(lease, envelope(lease.operation_id, lease.binding, { ok: true }));
  assert.equal(settled.observation!.evidence_class, "control");
  assert.deepEqual(settled.observation!.eligible_criterion_ids, []);
  assert(!settled.observation!.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"));
  assert.equal(settled.snapshot.outcome, "active");
}

test('retained sheet move verifies through durable native settlement and rewards actual placements once',()=>{
 for(const variant of ['correct','wrong_schedule','request_echo','stale_read'])workspace(()=>{
  const f=JSON.parse(fs.readFileSync('test/fixtures/sheet-move-readback-05.json','utf8'));
  const {goal,snapshot}=setup('apply');
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'sheet-move',provider_turn_id:'edit',
   capability_id:'revit_call_tool',classified_effect:'apply',arguments:f.input,opened_at:'2026-10-12T03:41:36.082Z'});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,f.native_apply,'applied');
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/move-elements/v2',
   completed_at:'2026-10-12T03:41:41.183Z',affected_target_identities:f.native_apply.transaction.affected_element_ids.map((id:number)=>`element_id:${id}`)});
  settleAssignmentKernelOperationV2(apply,committed);__testOnlyResetGoalListCache();
  const state=advanceAssignmentKernelProgressV2({binding:apply.binding}).snapshot;
  const read=openAssignmentKernelOperationV2({snapshot:state,controller_request_id:'sheet-read',provider_turn_id:'verify',
   capability_id:'revit_call_tool',classified_effect:'read',target_tokens:['id:1391394'],
   arguments:{method:'POST',path:'/revit/sheets',body:{action:'detail',sheetId:1391394,includeViewportGeometry:true,includeSchedules:true}},
   opened_at:'2026-10-12T03:41:48Z'});
  markAssignmentKernelOperationDispatchStartedV2(read);
  if(variant==='wrong_schedule')f.actual_sheet.placedSchedules[0].point.v+=.1;
  const receipt=envelope(read.operation_id,read.binding,variant==='request_echo'?{request:f.actual_sheet}:f.actual_sheet);
  Object.assign(receipt.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/sheets/v2',
   completed_at:variant==='stale_read'?'2026-10-12T03:41:40Z':'2026-10-12T03:41:49.400Z'});
  const after=settleAssignmentKernelOperationV2(read,receipt).snapshot;
  const proof=Object.values(after.observations).some(o=>o.operation_id===read.operation_id&&o.facts.some(f=>f.fact_id==='verification.postcondition_satisfied'&&f.value===true));
  assert.equal(proof,variant==='correct',variant);
  assert.deepEqual(verifiedNativeWorkTargetIdentitiesV2(after,apply.operation_id),variant==='correct'?
   f.input.body.ids.map((id:number)=>`element_id:${id}`).sort():[],variant);
  if(variant==='correct'){
   const policy:any=structuredClone(after);policy.spec.created_at='2026-10-12T03:39:22Z';
   policy.spec.execution_policy={mode:'local_advisory_v1',max_provider_calls:64,progress_allowance:{max_provider_calls:256}};
   assert.equal(assignmentWorkAllowanceV2(policy).verified_changes,1);
   assert.equal(assignmentWorkAllowanceV2(policy).provider_calls,72);
   assert.equal(assignmentWorkAllowanceV2(JSON.parse(JSON.stringify(policy))).provider_calls,72);
  }
  assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.operations[apply.operation_id]!.persistent_effect,'applied');
 });
});

for (const item of JSON.parse(fs.readFileSync("test/fixtures/supporting-read-admission.json", "utf8")).cases) {
  test(`retained supporting read ${item.case_id} crosses classifier and native admission without proof credit`, () => workspace(() => {
    const { goal, snapshot } = setup("apply");
    const apply = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "pending-parameter", provider_turn_id: "edit",
      capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1542959"],
      arguments: { method: "POST", path: "/revit/set-parameter", body: {
        changes: [{ elementId: 1542959, parameterName: "Mark", value: "UNIT" }], apply: true } } });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const committed = envelope(apply.operation_id, apply.binding, { elementId: 1542959, changed: true }, "applied");
    committed.structuredContent.operation_result_v2.affected_target_identities = ["element_id:1542959"];
    settleAssignmentKernelOperationV2(apply, committed);
    const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    const owner = {};
    const ownerLease = beginTeammateLoopOwner(owner, { version: OPERATOR_BACKEND_CONTRACT_VERSION,
      session_id: ready.current_binding.session_id, message_id: item.case_id, user_text: "Continue the authorized model work.",
      assignment_id: goal.id, assignment_run_id: ready.current_binding.run_id, assignment_generation: ready.current_binding.generation,
      context: { revit: { source: { live: true }, document: { projectIdentity: { fingerprint: "document-execution" } } } }
    }, { canonicalSupervisionOnly: true });
    try {
      const gate = guardTeammateMcpCall(owner, { tool: item.tool, arguments: item.arguments }, ready);
      assert.equal(gate.allowed, true, item.case_id);
      assert.equal(gate.call!.effect, "read", item.case_id);
      const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: item.case_id, provider_turn_id: "inspect",
        capability_id: item.tool, classified_effect: gate.call!.effect, target_tokens: gate.call!.principal_target_tokens,
        arguments: item.arguments });
      // The native child also remains supporting; topology cannot turn an
      // aggregate model inspection into verification of one pending edit.
      markAssignmentKernelOperationDispatchStartedV2(read);
      const nativePath = item.arguments.path ?? (item.tool === "revit_capture_view" ? "/revit/export-image" : "/revit/get-element-summary");
      const nativeBody = item.arguments.body ?? (item.tool === "revit_get_element_summary"
        ? { elementIds: item.arguments.ids } : item.arguments);
      const child = openAssignmentKernelChildOperationV2({ binding: read.binding, parent_operation_id: read.operation_id,
        child_ordinal: 0, operation_role: "child", classified_effect: "read", capability_id: `native:POST:${nativePath}`,
        method: "POST", path: nativePath, arguments: nativeBody });
      assert.equal(child.purpose, "discovery");
      assert.deepEqual(child.eligible_criterion_ids, []);
      markAssignmentKernelOperationDispatchStartedV2(child);
      settleAssignmentKernelOperationV2(child, envelope(child.operation_id, child.binding, { ok: true, items: [] }));
      assertSupportingRead(read);
      const after = getAssignmentKernelSnapshotV2(goal.id)!;
      assert.deepEqual(after.operations[apply.operation_id]!.verification_operation_ids, []);
      assert(deriveProgressGapsV2(after).some(gap => gap.gap_id === `verification:${apply.operation_id}`));
      if (item.case_id === "retained-read-1") {
        const next = { snapshot: after, controller_request_id: "after-control", provider_turn_id: "inspect",
          capability_id: item.tool, classified_effect: "read", arguments: item.arguments };
        assert.throws(() => openAssignmentKernelOperationV2({ ...next, snapshot: { ...after,
          current_binding: { ...after.current_binding, document_fingerprint: "other-document" } } }), /binding_stale_or_mismatched/);
        controlAssignmentExecutionV2({ binding: after.current_binding, command_id: "pause-supporting-read", expected_command_id: null, action: "pause" });
        assert.throws(() => openAssignmentKernelOperationV2(next), /execution_paused/);
      }
    } finally { endTeammateLoopOwner(ownerLease); }
  }));
}

test("read ownership selects an older compatible pending apply rather than a newer incompatible one", () => workspace(() => {
  const { goal, snapshot } = setup("apply", "Place and label all devices in both rooms.");
  manageAssignmentWorkPlan({ binding: snapshot.current_binding, action: "declare", declaration: { assumptions: [], items: [
    { item_id: "placement", description: "Place devices", source_basis: "Requested layout" },
    { item_id: "mark", description: "Label devices", source_basis: "Requested labels" }
  ] } });
  let ready = getAssignmentKernelSnapshotV2(goal.id)!;
  const applies: string[] = [];
  for (const [ordinal, route] of ["/revit/create-family-instance", "/revit/set-parameter"].entries()) {
    const apply = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: route, provider_turn_id: "edit",
      capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:42"],
      arguments: { method: "POST", path: route, body: route.endsWith("set-parameter")
        ? { changes: [{ elementId: 42, parameterName: "Mark", value: "UNIT" }], apply: true }
        : { typeId: 12, points: [{ x: 1, y: 2, z: 3 }], dryRun: false } }, opened_at: `2026-08-26T16:00:0${ordinal}.000Z` });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const commit = envelope(apply.operation_id, apply.binding, { elementId: 42 }, "applied");
    commit.structuredContent.operation_result_v2.completed_at = `2026-08-26T16:00:0${ordinal + 2}.000Z`;
    commit.structuredContent.operation_result_v2.affected_target_identities = ["id:42"];
    settleAssignmentKernelOperationV2(apply, commit);
    ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    applies.push(apply.operation_id);
  }
  const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: "inspect-placement", provider_turn_id: "inspect",
    capability_id: "revit_get_element_summary", classified_effect: "read", target_tokens: ["id:42"], arguments: { ids: [42] } });
  assert.equal(read.purpose, "verification");
  assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.operations[read.operation_id]!.verification_of_operation_id, applies[0]);
  markAssignmentKernelOperationDispatchStartedV2(read);
  const settled = settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding, { items: [{ id: 42 }] }));
  assert.equal(settled.snapshot.outcome, "active", "admission alone does not prove placement or the later parameter edit");
  assert(!settled.observation!.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied" && fact.value === true));
  assert.deepEqual(settled.snapshot.operations[applies[1]!]!.verification_operation_ids, []);
}));

test("reviewed viewIds identity aliases retain exact numeric view ownership", () => {
  assert(operationTargetIdentityAliasesV2("viewids:42").includes("id:42"));
  assert(operationTargetIdentityAliasesV2("element_id:42").includes("id:42"));
  assert(!operationTargetIdentityAliasesV2("viewids:43").includes("id:42"));
  for (const malformed of ["viewids:", "viewids:42x", "viewids:42,43", "viewids:42\n43", "unreviewedids:42"])
    assert(!operationTargetIdentityAliasesV2(malformed).some(alias => alias.startsWith("id:")), malformed);
});

test("multi-room scope survives reload and one verified branch cannot complete or stand in for the second branch", () => workspace(() => {
  const { goal, snapshot } = setup("apply", "Reconstruct all ductwork in both units from the drawing.");
  assert.equal(snapshot.spec.work_plan_required, true);
  assert.throws(() => openAssignmentKernelOperationV2({ snapshot, controller_request_id: "too-early", provider_turn_id: "plan",
    capability_id: "element.update", classified_effect: "apply", target_tokens: ["id:42"], arguments: { value: "new" } }), /declare_work_plan/);
  appendCurrentAssignmentKernelEventV2({ goal_id: goal.id, binding: snapshot.current_binding, event_id: "scope-two-branches", actor: "operator-work-plan",
    occurred_at: "2026-08-26T15:59:00.000Z", body: { event_type: "work_plan_declared", declaration: {
      items: [{ item_id: "branch_a", description: "First room branch", source_basis: "Drawing, first room" },
        { item_id: "branch_b", description: "Second room branch", source_basis: "Drawing, second room" }], assumptions: ["Unshown elevation follows nearby compatible work."] } } });
  let firstOperation = "";
  for (const [index, itemId] of ["branch_a", "branch_b"].entries()) {
    __testOnlyResetGoalListCache();
    const before = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(before.outcome, "active");
    const apply = openAssignmentKernelOperationV2({ snapshot: before, controller_request_id: `branch-${index}`, provider_turn_id: "apply",
      capability_id: "element.update", classified_effect: "apply", target_tokens: [`id:${42 + index}`], arguments: { value: "new" }, opened_at: "2026-08-26T16:00:00.000Z" });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    settleAssignmentKernelOperationV2(apply, envelope(apply.operation_id, apply.binding, { updated: true }, "applied"));
    const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    assert.throws(() => manageAssignmentWorkPlan({ binding: apply.binding, action: "complete", item_id: itemId, operation_ids: [apply.operation_id] }), /unverified/);
    const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: `read-${index}`, provider_turn_id: "verify",
      capability_id: "element.read", classified_effect: "read", target_tokens: [`id:${42 + index}`], arguments: { target_id: String(42 + index) } });
    markAssignmentKernelOperationDispatchStartedV2(read);
    settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding, { elementId: 42 + index, value: "new" }));
    assert.equal(advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot.outcome, "active", "verified edit still owes declared scope closure");
    if (index === 0) {
      const partial = getAssignmentKernelSnapshotV2(goal.id)!;
      assert.throws(() => evaluateAssignmentObservationCriteriaV2({ binding: apply.binding, claims: [{
        criterion_id: partial.spec.criteria[0]!.criterion_id,
        observation_ids: partial.operations[apply.operation_id]!.observation_ids
      }] }), /criterion_work_plan_pending/, "a direct criterion claim cannot close remaining drafting work");
    }
    if (index === 1) assert.throws(() => manageAssignmentWorkPlan({ binding: apply.binding, action: "complete", item_id: itemId, operation_ids: [firstOperation] }), /unverified/);
    const completed = manageAssignmentWorkPlan({ binding: apply.binding, action: "complete", item_id: itemId, operation_ids: [apply.operation_id] });
    assert.equal(completed.outcome, index === 0 ? "active" : "complete");
    assert.equal(completed.review_handoff.counts.checked, index + 1);
    assert.equal(completed.review_handoff.counts.not_completed, 1 - index);
    __testOnlyResetGoalListCache();
    const review = compactWorkReviewV2(getAssignmentKernelSnapshotV2(goal.id)!);
    assert.deepEqual(review, completed.review_handoff, 'the displayed review is identical after durable reload');
    const changedBinding = structuredClone(getAssignmentKernelSnapshotV2(goal.id)!);
    changedBinding.current_binding = { ...changedBinding.current_binding, generation: changedBinding.current_binding.generation + 1 };
    assert.equal(projectWorkReviewV2(changedBinding).counts.checked, 0, 'old generation edits are not current completion');
    const invalidated = structuredClone(getAssignmentKernelSnapshotV2(goal.id)!);
    invalidated.input_invalidated_operation_ids = [apply.operation_id];
    assert.equal(projectWorkReviewV2(invalidated).counts.checked, index, 'an answer invalidating an edit requires rechecking');
    const superseded = structuredClone(getAssignmentKernelSnapshotV2(goal.id)!);
    superseded.operations = { ...superseded.operations, later: { ...superseded.operations[apply.operation_id]!, operation_id: 'later',
      result: { ...superseded.operations[apply.operation_id]!.result!, completed_at: '2099-01-01T00:00:00Z' } } };
    assert.equal(projectWorkReviewV2(superseded).counts.checked, index, 'a later edit to the same target requires another readback');
    firstOperation = apply.operation_id;
  }
  __testOnlyResetGoalListCache();
  const final = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(final.terminal, true);
  assert.equal(final.work_plan!.items.length, 2);
  assert.equal(Object.values(final.operations).filter(op => op.requested_effect === "apply").length, 2);
}));

test("C43 inspection checklist closes from fresh native coverage after both edits and survives replay", () => workspace(() => {
  const { goal, snapshot } = setup("apply", "Reconstruct all ductwork in both units from the drawing.");
  assert.equal(snapshot.spec.work_plan_required, true);
  assert.throws(() => openAssignmentKernelOperationV2({ snapshot, controller_request_id: "too-early", provider_turn_id: "plan",
    capability_id: "element.update", classified_effect: "apply", target_tokens: ["id:42"], arguments: { value: "new" } }), /declare_work_plan/);
  appendCurrentAssignmentKernelEventV2({ goal_id: goal.id, binding: snapshot.current_binding, event_id: "scope-two-branches", actor: "operator-work-plan",
    occurred_at: "2026-08-26T15:59:00.000Z", body: { event_type: "work_plan_declared", declaration: {
      items: [{ item_id: "branch_a", description: "First room branch", source_basis: "Drawing, first room" },
        { item_id: "branch_b", description: "Second room branch", source_basis: "Drawing, second room" },
        { item_id: "connectivity_qc", kind: "inspection", depends_on: ["branch_a", "branch_b"], description: "Inspect both completed branches", source_basis: "Record drawing connectivity review" }], assumptions: ["Unshown elevation follows nearby compatible work."] } } });
  let firstOperation = "";
  for (const [index, itemId] of ["branch_a", "branch_b"].entries()) {
    __testOnlyResetGoalListCache();
    const before = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(before.outcome, "active");
    const apply = openAssignmentKernelOperationV2({ snapshot: before, controller_request_id: `branch-${index}`, provider_turn_id: "apply",
      capability_id: "element.update", classified_effect: "apply", target_tokens: [`id:${42 + index}`], arguments: { value: "new" }, opened_at: "2026-08-26T16:00:00.000Z" });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const nativeEdit = envelope(apply.operation_id, apply.binding, { updated: true }, "applied");
    nativeEdit.structuredContent.operation_result_v2.affected_target_identities=[`element_id:${42+index}`];
    settleAssignmentKernelOperationV2(apply, nativeEdit);
    const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    assert.throws(() => manageAssignmentWorkPlan({ binding: apply.binding, action: "complete", item_id: itemId, operation_ids: [apply.operation_id] }), /unverified/);
    const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: `read-${index}`, provider_turn_id: "verify",
      capability_id: "element.read", classified_effect: "read", target_tokens: [`id:${42 + index}`], arguments: { target_id: String(42 + index) } });
    markAssignmentKernelOperationDispatchStartedV2(read);
    settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding, { elementId: 42 + index, value: "new" }));
    assert.equal(advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot.outcome, "active", "verified edit still owes declared scope closure");
    if (index === 1) assert.throws(() => manageAssignmentWorkPlan({ binding: apply.binding, action: "complete", item_id: itemId, operation_ids: [firstOperation] }), /unverified/);
    const completed = manageAssignmentWorkPlan({ binding: apply.binding, action: "complete", item_id: itemId, operation_ids: [apply.operation_id] });
    assert.equal(completed.outcome, "active", "inspection is still owed");
    firstOperation = apply.operation_id;
  }
  const ready=getAssignmentKernelSnapshotV2(goal.id)!;
  const inspect=openAssignmentKernelOperationV2({snapshot:ready,controller_request_id:"inspection",provider_turn_id:"inspection",
    capability_id:"revit_call_tool",classified_effect:"read",target_tokens:["id:42","id:43"],
    arguments:{method:"POST",path:"/revit/get-connectors",body:{elementIds:[42,43],includeAllRefs:true}},opened_at:new Date().toISOString()});
  markAssignmentKernelOperationDispatchStartedV2(inspect);
  const payload={status:"Ok",requestedCount:2,scannedElementCount:2,matchedElementCount:2,failedElementCount:0,connectorScanTruncatedElementCount:0,
    results:[42,43].map(id=>({id,ok:true,connectorScanTruncated:false,connectorCount:0,returnedConnectorCount:0,connectors:[]}))};
  const nativeRead=envelope(inspect.operation_id,inspect.binding,payload);
  nativeRead.structuredContent.operation_result_v2.result_schema_id="operator-native/POST:/revit/get-connectors/v2";
  nativeRead.structuredContent.operation_result_v2.completed_at=new Date().toISOString();
  settleAssignmentKernelOperationV2(inspect,nativeRead);
  const beforeInspection=getAssignmentKernelSnapshotV2(goal.id)!;
  for(const mutate of [(state:any)=>state.operations[inspect.operation_id].result.authority="model",
    (state:any)=>state.operations[inspect.operation_id].result.status="failed_after_dispatch",
    (state:any)=>state.operations[inspect.operation_id].binding.generation++,
    (state:any)=>state.observations[state.operations[inspect.operation_id].observation_ids[0]].raw_payload_hash="corrupt"]){
    const state=structuredClone(beforeInspection);mutate(state);
    assert.throws(()=>retainWorkPlanInspectionV2(state,[inspect.operation_id]),/work_plan_inspection/);
  }
  const inspected=manageAssignmentWorkPlan({binding:inspect.binding,action:"complete",item_id:"connectivity_qc",operation_ids:[inspect.operation_id]});
  assert.equal(inspected.outcome,"complete");
  __testOnlyResetGoalListCache();
  const final = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(final.terminal, true);
  assert.equal(final.work_plan!.items.length, 3);
  assert.equal(Object.values(final.operations).filter(op => op.requested_effect === "apply").length, 2);
}));

test("ordinary element and loaded-family inspections close a declared plan through retained native evidence", () => {
  for (const fixture of [summaryInspectionFixture(), familyInspectionFixture()]) workspace(() => {
    const { goal, snapshot } = setup("apply");
    const binding = snapshot.current_binding;
    manageAssignmentWorkPlan({ binding, action: "declare", declaration: { assumptions: [], items: [
      { item_id: "edit", description: "Update the selected equipment tag.", source_basis: "User selected tag." },
      { item_id: "inspect", kind: "inspection", depends_on: ["edit"], description: "Inspect the changed tag.", source_basis: "User requested result check." }
    ] } });
    const state = () => getAssignmentKernelSnapshotV2(goal.id)!;
    const apply = openAssignmentKernelOperationV2({ snapshot: state(), controller_request_id: "ordinary-edit", provider_turn_id: "edit",
      capability_id: "element.update", classified_effect: "apply", target_tokens: ["id:42"], arguments: { value: "new" } });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const edited = envelope(apply.operation_id, binding, { updated: true }, "applied");
    edited.structuredContent.operation_result_v2.affected_target_identities = ["element_id:42"];
    settleAssignmentKernelOperationV2(apply, edited);
    advanceAssignmentKernelProgressV2({ binding });
    const verify = openAssignmentKernelOperationV2({ snapshot: state(), controller_request_id: "ordinary-verify", provider_turn_id: "verify",
      capability_id: "element.read", classified_effect: "read", target_tokens: ["id:42"], arguments: { target_id: "42" } });
    markAssignmentKernelOperationDispatchStartedV2(verify);
    settleAssignmentKernelOperationV2(verify, envelope(verify.operation_id, binding, { elementId: 42, value: "new" }));
    advanceAssignmentKernelProgressV2({ binding });
    manageAssignmentWorkPlan({ binding, action: "complete", item_id: "edit", operation_ids: [apply.operation_id] });
    const read = openAssignmentKernelOperationV2({ snapshot: state(), controller_request_id: "ordinary-inspection", provider_turn_id: "inspection",
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:42"], arguments: fixture.input });
    markAssignmentKernelOperationDispatchStartedV2(read);
    const observed = envelope(read.operation_id, binding, fixture.payload);
    observed.structuredContent.operation_result_v2.result_schema_id = `operator-native/POST:${fixture.input.path}/v2`;
    settleAssignmentKernelOperationV2(read, observed);
    const retained = retainWorkPlanInspectionV2(state(), [read.operation_id]);
    assert.deepEqual(retained.target_ids, ["element_id:42"], "child label/type IDs never become project target coverage");
    for (const stale of ["before-declaration", "later-edit"] as const) {
      const changed: any = structuredClone(state());
      if (stale === "before-declaration") changed.operations[read.operation_id].opened_at = changed.work_plan.items[1].declared_at;
      else changed.operations.later = { ...changed.operations[apply.operation_id], operation_id: "later",
        result: { ...changed.operations[apply.operation_id].result, completed_at: new Date(Date.parse(changed.operations[read.operation_id].opened_at) + 1).toISOString() } };
      assert.throws(() => completeWorkPlanItemV2(changed, "inspect", [read.operation_id], new Date().toISOString(), retained), { code: "work_plan_inspection_unverified" });
    }
    assert.throws(() => completeWorkPlanItemV2(state(), "inspect", [read.operation_id], new Date().toISOString(),
      { ...retained, target_ids: ["element_id:201"] }), { code: "work_plan_inspection_unverified" }, "child labels cannot stand in for the project tag");
    const closed = manageAssignmentWorkPlan({ binding, action: "complete", item_id: "inspect", operation_ids: [read.operation_id] });
    assert.equal(closed.outcome, "complete");
    __testOnlyResetGoalListCache();
    assert.equal(state().terminal, true, "the persisted journal agrees after restart");
    assert.equal(Object.values(state().operations).filter(o => o.requested_effect === "apply").length, 1);
    for (const mutate of [
      (s: any) => s.operations[read.operation_id].result.authority = "model",
      (s: any) => s.operations[read.operation_id].result.status = "failed_after_dispatch",
      (s: any) => s.operations[read.operation_id].binding.generation++,
      (s: any) => s.operations[read.operation_id].result.binding.session_id = "foreign",
      (s: any) => s.operations[read.operation_id].result.result_schema_id = "operator-native/POST:/revit/other/v2",
      (s: any) => s.operations[read.operation_id].input.body = { elementIds: [43], elementId: 43 },
      (s: any) => s.operations[read.operation_id].persistent_effect = "unknown",
      (s: any) => s.operations[read.operation_id].observation_ids = [],
      (s: any) => s.observations[retained.observation_ids[0]].binding.document_fingerprint = "other-document",
      (s: any) => s.observations[retained.observation_ids[0]].raw_payload_hash = "wrong"
    ]) {
      const changed = structuredClone(state()); mutate(changed);
      assert.throws(() => retainWorkPlanInspectionV2(changed, [read.operation_id]), /work_plan_inspection/);
    }
  });
});

test("scope planning applies to broad work without adding a planning round trip to a single edit", () => {
  for (const prompt of ["Redraw all ductwork in the entire work area.", "Place supply devices in every room.", "Reconstruct both units.", "Adjust the equipment tags on E101 so all the new equipment tags are underlined. Check the result. Do not save the model.", "Update every circuit wire size.", "Change the service parameter on all pumps.", "Resize each diffuser."])
    assert.equal(requiresDurableWorkPlan(prompt), true, prompt);
  for (const prompt of ["Move this duct two feet.", "Create one HRU in room 403.", "Can you see all the rooms?", "Underline this one equipment tag.", "Read every circuit wire size."])
    assert.equal(requiresDurableWorkPlan(prompt), false, prompt);
});

test("declared scope cannot be replaced, completed without evidence, or mutated through a stale binding", () => workspace(() => {
  const { goal, snapshot } = setup("apply", "Reconstruct all ductwork in both units from the drawing.");
  const binding = snapshot.current_binding;
  const declaration = { items: ["supply", "exhaust"].map(item_id => ({ item_id, description: item_id + " system", source_basis: "Record drawing" })), assumptions: ["Elevation is inferred"] };
  manageAssignmentWorkPlan({ binding, action: "declare", declaration });
  __testOnlyResetGoalListCache();
  assert.throws(() => manageAssignmentWorkPlan({ binding, action: "declare", declaration }), /work_plan_item_invalid/);
  const beforeRefusedCompletion = getAssignmentKernelSnapshotV2(goal.id);
  for (const operation_ids of [undefined, []]) {
    assert.throws(() => manageAssignmentWorkPlan({ binding, action: "complete", item_id: "supply", operation_ids }), /work_plan_completion_references_required/);
    __testOnlyResetGoalListCache();
    assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id), beforeRefusedCompletion,
      "strict completion without evidence must leave the durable assignment unchanged");
  }
  assert.throws(() => manageAssignmentWorkPlan({ binding: { ...binding, generation: binding.generation + 1 }, action: "declare", declaration }), /stale/);
  assert.throws(() => manageAssignmentWorkPlan({ binding, action: "status", start: -1 }), /page_invalid/);
  assert.throws(() => manageAssignmentWorkPlan({ binding, action: "declare", declaration: { ...declaration, items: [{ item_id: "oversize", description: "測".repeat(267), source_basis: "Drawing" }] } }), /work_plan_item_invalid/);
  assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id)!.work_plan!.items.map(item => item.item_id), ["supply", "exhaust"]);
}));

test("whole-area documentation reaches the provider adapter with input schema but cannot complete model work", () => workspace(() => {
  const { snapshot } = setup("apply");
  const raw = JSON.parse(fs.readFileSync("test/fixtures/c42-route-tool-doc.json", "utf8"));
  const original = JSON.parse(raw.content[0].text);
  const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "docs-replay", provider_turn_id: "docs",
    capability_id: "revit_tool_doc", classified_effect: "discovery", arguments: { method: original.method, path: original.path } });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const hostResult = envelope(lease.operation_id, lease.binding, raw);
  hostResult.structuredContent.operation_result_v2.authority = "operator-mcp-transport";
  hostResult.structuredContent.observation.semantic_facts = [{ fact_id: "control.result_available", fact_class: "control", value: true }];
  const settled = settleAssignmentKernelOperationV2(lease, hostResult);
  const bounded = assembleBoundedEvidenceContext({ projections: [...settled.evidence_projections], ...lease.binding });
  const response = adaptMcpToolCallResultToDynamicResponse(raw, { tool: "revit_tool_doc", projections: bounded.projections, omitted: bounded.omitted });
  const presented = JSON.parse((response.contentItems[0] as { text: string }).text);
  const docs = presented.evidence_projections[0].tool_documentation;
  assert.deepEqual(docs.tools[0].request_schema, original.request_schema);
  assert.equal(docs.completion_eligible, false);
  assert.equal(settled.snapshot.terminal, false);
  assert.deepEqual(settled.snapshot.criteria, {});
}));

test("whole-area family placement needs independent native metadata and absolute position before its operation verifies", () => {
  for (const variant of ["correct", "actual_wrong_elevation", "wrong_level", "request_echo", "foreign_id", "missing_metadata"]) workspace(() => {
    const retained = JSON.parse(fs.readFileSync("test/fixtures/c42-family-placement-readback.json", "utf8"));
    const { goal, snapshot } = setup("apply");
    const apply = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "family", provider_turn_id: "create",
      capability_id: "revit_call_tool", classified_effect: "apply", arguments: { method: "POST", path: "/revit/create-family-instance",
        body: { familyName: "HeatRecoveryUnit", symbolName: "Heat Recovery Unit (HRU)", levelName: "L4", x: -37.78, y: -5.05, z: 42.32152230971508, rotationDegrees: 0, dryRun: false } }, opened_at: "2026-09-16T12:07:19.944Z" });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const result = envelope(apply.operation_id, apply.binding, retained.native_apply, "applied");
    Object.assign(result.structuredContent.operation_result_v2, {
      result_schema_id: "operator-native/POST:/revit/create-family-instance/v2", completed_at: "2026-09-16T12:07:21.865Z",
      affected_target_identities: retained.native_apply.transaction.affected_element_ids.map((id: number) => `element_id:${id}`).sort() });
    settleAssignmentKernelOperationV2(apply, result);
    __testOnlyResetGoalListCache();
    const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: "family-summary", provider_turn_id: "verify",
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1542933"],
      arguments: { method: "POST", path: "/revit/get-element-summary", body: { elementIds: [1542933] } }, opened_at: "2026-09-16T12:07:26.000Z" });
    markAssignmentKernelOperationDispatchStartedV2(read);
    const rows = structuredClone(retained.actual_summary);
    if (variant !== "missing_metadata") Object.assign(rows[0], { familyName: "HeatRecoveryUnit", typeName: "Heat Recovery Unit (HRU)", levelName: "L4" });
    Object.assign(rows[0].location, { z: variant === "actual_wrong_elevation" ? 74.48818897638554 : 42.32152230971508, rotationRadians: 0 });
    if (variant === "wrong_level") rows[0].levelName = "L5";
    if (variant === "foreign_id") rows[0].id = 1542934;
    const verified = envelope(read.operation_id, read.binding, variant === "request_echo" ? { request: { result: rows } } : { result: rows });
    Object.assign(verified.structuredContent.operation_result_v2, { result_schema_id: "operator-native/POST:/revit/get-element-summary/v2", completed_at: "2026-09-16T12:07:28.000Z" });
    const after = settleAssignmentKernelOperationV2(read, verified).snapshot;
    const proof = Object.values(after.observations).some(obs => obs.operation_id === read.operation_id
      && obs.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied" && fact.value === true));
    assert.equal(proof, variant === "correct", variant);
    assert.equal(Object.values(after.operations).filter(op => op.requested_effect === "apply").length, 1);
    assert(getAssignmentKernelSnapshotV2(goal.id));
  });
});

test("whole-area HRU ids readback remains bound after durable create settlement and restart", () => {
  for (const typed of [true, false]) workspace(() => {
    const { goal, snapshot } = setup("apply");
    const apply = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "hruc42", provider_turn_id: "create-turn",
      capability_id: "revit_call_tool", classified_effect: "apply", arguments: { method: "POST", path: "/revit/create-family-instance",
        body: { familyName: "HeatRecoveryUnit", symbolName: "Heat Recovery Unit (HRU)", levelName: "L4", x: -37.78, y: -5.05, z: 42.32152230971508, dryRun: false } } });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const result = envelope(apply.operation_id, apply.binding, { status: "Placed", id: 1542933, count: 1 }, "applied");
    Object.assign(result.structuredContent.operation_result_v2, {
      result_schema_id: "operator-native/POST:/revit/create-family-instance/v2",
      affected_target_identities: ["element_id:101014", "element_id:1321945", "element_id:1542933", "element_id:378358", "element_id:669230"] });
    settleAssignmentKernelOperationV2(apply, result);
    __testOnlyResetGoalListCache();
    const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    const operation = typed ? { capability_id: "revit_get_element_summary" }
      : { capability_id: "revit_call_tool", method: "POST", path: "/revit/get-element-summary" };
    const args = { ids: [1542933], viewId: 1363433 };
    const targets = operationTargetSelectorV2({ operation, value: args });
    const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: "summaryc42", provider_turn_id: "read-turn",
      capability_id: operation.capability_id, classified_effect: "read", target_tokens: targets.principal_target_tokens,
      arguments: typed ? args : { method: "POST", path: operation.path, body: args } });
    const persisted = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(persisted.operations[read.operation_id]!.verification_of_operation_id, apply.operation_id);
    assert.equal(persisted.operations[read.operation_id]!.target.target_id, "id:1542933");
    assert.notEqual(persisted.outcome, "complete", "admitting a read is not a verified result");
  });
});

for (const [route,fixtureName] of [["/revit/mep-route-workflow","c35-open-duct-readback"], ["/revit/create-duct","c35-open-duct-readback"], ["/revit/mep-route-workflow","c37-connected-duct-readback"], ["/revit/mep-route-workflow","c41-connected-duct-alias-readback"], ["/revit/mep-route-workflow","c44-polyline-readback"], ["/revit/mep-route-workflow","c44-level-name-polyline-readback"]]) test(route + " " + fixtureName + " needs fresh parameter and connector readback before canonical completion", () => workspace(() => {
  const f=JSON.parse(fs.readFileSync(`test/fixtures/${fixtureName}.json`,"utf8"));
  const targetId=Number(f.affected[0].split(":")[1]);
  const targetIds:number[]=f.affected.map((id:string)=>Number(id.split(":")[1]));
  if(route==="/revit/create-duct"){const b=f.input.body; f.input={method:"POST",path:route,body:{startPoint:b.points[0],endPoint:b.points[1],levelId:b.levelId,ductTypeId:b.ductTypeId,ductShape:b.ductShape,ductSize:b.ductSize,systemType:b.systemType,dryRun:false}};}
  const {goal,snapshot}=setup("apply");
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:"c35-route",provider_turn_id:"route-turn",
    capability_id:"revit_call_tool",classified_effect:"apply",arguments:f.input,opened_at:"2026-09-15T20:00:00.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const applied=envelope(apply.operation_id,apply.binding,f.apply ?? {status:"AppliedVisualVerificationReady",createdElementIds:[targetId]},"applied");
  Object.assign(applied.structuredContent.operation_result_v2,{result_schema_id:`operator-native/POST:${route}/v2`,affected_target_identities:f.affected,completed_at:"2026-09-15T20:00:01.000Z"});
  settleAssignmentKernelOperationV2(apply,applied);
  prepareCodexAssignmentProgressV2(apply.binding);
  const read=(name:string,path:string,payload:unknown,time:string) => {
    const lease=openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,controller_request_id:name,
      provider_turn_id:"verify-turn",capability_id:"revit_call_tool",classified_effect:"read",
      target_tokens:targetIds.map(id=>`id:${id}`),
      arguments:{method:"POST",path,body:{elementIds:targetIds,includeAllRefs:true}},opened_at:time});
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const result=envelope(lease.operation_id,lease.binding,payload);
    Object.assign(result.structuredContent.operation_result_v2,{result_schema_id:`operator-native/POST:${path}/v2`,completed_at:time});
    return settleAssignmentKernelOperationV2(lease,result).snapshot;
  };
  if(targetIds.length>1)assertSupportingRead(openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,controller_request_id:"foreign-batch-owner",provider_turn_id:"verify-turn",capability_id:"revit_call_tool",classified_effect:"read",target_tokens:[...targetIds.map(id=>"id:"+id),"id:999999"],arguments:{method:"POST",path:"/revit/get-connectors",body:{elementIds:[...targetIds,999999]}}}));
  const parameters=read("parameters","/revit/get-parameters",f.parameters,"2026-09-15T20:00:02.000Z");
  assert.equal(parameters.terminal,false);
  assert(deriveProgressGapsV2(parameters).some(g=>g.gap_id===`verification:${apply.operation_id}`));
  const guidance=prepareCodexAssignmentProgressV2(parameters.current_binding).prompt;
  assert.match(guidance,/get-connectors/);
  const verified=read("connectors","/revit/get-connectors",f.connectors,"2026-09-15T20:00:03.000Z");
  assert(!deriveProgressGapsV2(verified).some(g=>g.gap_id===`verification:${apply.operation_id}`));
  if(fixtureName==='c44-level-name-polyline-readback'){
   assert.equal(verifiedChangePresentationV2(verified),'Verified in Revit: 6 duct segments; 5 duct fittings.');
   const partial=structuredClone(verified);partial.terminal=true;partial.outcome='blocked';partial.terminal_reason='no_progress_budget_exhausted';
   partial.work_plan={schema:'revit-operator.assignment-work-plan/v2',assumptions:[],items:[{item_id:'unit407',description:'Unit 407 ductwork and ceiling devices',source_basis:'Attached plan',declared_at:'2026-09-15T19:00:00Z',operation_ids:[]}]};
   assert.match(renderTerminalResultV2(partial),/Verified in Revit: 6 duct segments; 5 duct fittings/);
   assert.match(renderTerminalResultV2(partial),/Still unfinished: Unit 407 ductwork and ceiling devices/);
   for(const change of [
    (x:any)=>x.operations[apply.operation_id].persistent_effect='unknown',
    (x:any)=>x.operations[apply.operation_id].result.binding.assignment_id='foreign',
    (x:any)=>x.input_invalidated_operation_ids=[apply.operation_id],
    (x:any)=>{for(const op of Object.values(x.operations) as any[])if(op.purpose==='verification')op.result.raw_payload_hash='0'.repeat(64);},
    (x:any)=>{for(const op of Object.values(x.operations) as any[])if(op.purpose==='verification')op.result.completed_at='2020-01-01T00:00:00Z';},
    (x:any)=>{for(const o of Object.values(x.observations) as any[])o.authority='dynamic-runtime';}
   ]){const changed=structuredClone(verified);change(changed);assert.equal(verifiedChangePresentationV2(changed),null);}
   assert.equal(remainingWorkPresentationV2(verified),null);
  }

  assert(Object.values(verified.observations).some(o=>o.facts.some(fact=>fact.fact_id==="verification.postcondition_satisfied"&&fact.value===true)));
  assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id),verified);
  const subject=verified.operations[apply.operation_id]!;
  const finalRead=Object.values(verified.operations).find(op=>op.purpose==="verification"&&op.request_identity?.path==="/revit/get-connectors")!.result!;
  assert.equal(openDuctPostconditionSatisfiedV2(verified,subject,finalRead,f.connectors),true);
  for(const [name,change] of [
    ["foreign read",(s:any,a:any,r:any)=>r.binding={...r.binding,assignment_id:"other"}],
    ["unknown edit",(s:any,a:any)=>a.persistent_effect="unknown"],
    ["model read",(s:any,a:any,r:any)=>r.authority="dynamic-runtime"],
    ["wrong payload hash",(s:any,a:any,r:any)=>r.raw_payload_hash="0".repeat(64)],
    ["read before edit",(s:any,a:any,r:any)=>r.completed_at="2020-01-01T00:00:00Z"],
    ["corrupt retained hash",(s:any)=>{const op=Object.values(s.operations).find((op:any)=>op.request_identity?.path==="/revit/get-parameters") as any; s.observations[op.observation_ids[0]].raw_payload_hash="0".repeat(64);}],
    ["intervening edit",(s:any,a:any)=>s.operations.other={...a,operation_id:"other"}]
  ] as Array<[string,(s:any,a:any,r:any)=>void]>) {
    const s=structuredClone(verified), a=s.operations[apply.operation_id]!, r=structuredClone(finalRead);
    change(s,a,r);assert.equal(openDuctPostconditionSatisfiedV2(s,a,r,f.connectors),false,name);
  }
}));

test("only a retained origin-link plan explains the failed preview without changing its authority", () => workspace(() => {
  const { goal, snapshot } = setup("apply");
  const sourcePath = "C:/Example/HostShell.rvt";
  const args = { method: "POST", path: "/revit/link-revit", body: { sourcePath, dryRun: true } };
  const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "origin-plan", provider_turn_id: "turn-plan",
    capability_id: "revit_call_tool", classified_effect: "preview", arguments: args });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const payload = { status: "Dry Run", dryRun: true,
    plan: { sourcePath, sourceFullPath: "C:\\Example\\HostShell.rvt", dryRun: true, placement: "origin", offset: { x: 0, y: 0, z: 0 }, pin: false },
    transaction: { status: "not_started", committed: false, modified_element_ids: [], affected_element_ids: [], added_element_ids: [], deleted_element_ids: [] } };
  const raw = envelope(lease.operation_id, lease.binding, payload);
  Object.assign(raw.structuredContent.operation_result_v2, { status: "failed_after_dispatch", native_transaction_state: "not_started",
    error_code: "native_preview_execution_unproven", result_schema_id: "operator-native/POST:/revit/link-revit/v2", affected_target_identities: [] });
  raw.structuredContent.observation.semantic_facts = [];
  const settled = settleAssignmentKernelOperationV2(lease, raw);
  const op = settled.snapshot.operations[lease.operation_id]!;
  const present = (operation = op, result = raw) => adaptMcpToolCallResultToDynamicResponse(result, {
    tool: "revit_call_tool", canonicalStatus: operation.result!.status, canonicalOperation: operation
  });
  const response = present();
  assert.equal(response.success, false);
  assert.deepEqual(response.contentItems[0], { type: "inputText", text: raw.content[0]!.text });
  assert.match(JSON.stringify(response.contentItems[1] ?? ""), /link_plan_only/);
  assert.doesNotMatch(JSON.stringify(response.contentItems[1]), /HostShell/);
  for (const change of [
    (o: any) => { o.requested_effect = "apply"; },
    (o: any) => { o.result.persistent_effect = "unknown"; },
    (o: any) => { o.result.native_transaction_state = "rolled_back"; },
    (o: any) => { o.result.error_code = "native_operation_failed"; },
    (o: any) => { o.result.affected_target_identities = ["element_id:99"]; },
    (o: any) => { o.input.body.sourcePath = "C:/Example/Other.rvt"; },
    (o: any) => { o.input.body.action = "unload"; },
    (o: any) => { o.input.path = "/revit/create-view"; },
    (o: any) => { o.result.raw_payload_hash = "0".repeat(64); },
    (o: any) => { o.observation_ids = []; }
  ]) {
    const changed = structuredClone(op);
    change(changed);
    assert.equal(present(changed).contentItems.length, 1);
  }
  for (const changed of [{ ...payload, success: false }, { ...payload, plan: {} },
    { ...payload, transaction: { ...payload.transaction, added_element_ids: [4] } }]) {
    const modified = structuredClone(raw), operation = structuredClone(op);
    modified.structuredContent.observation.raw_payload = changed;
    operation.result!.raw_payload_hash = hash(changed);
    assert.equal(present(operation, modified).contentItems.length, 1);
  }
  __testOnlyResetGoalListCache();
  const retained = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(retained.operations[lease.operation_id]!.result!.status, "failed_after_dispatch");
  assert.equal(retained.operations[lease.operation_id]!.persistent_effect, "none");
  assert.notEqual(retained.outcome, "complete");
  assert.doesNotThrow(() => openAssignmentKernelOperationV2({ snapshot: retained, controller_request_id: "link-edit", provider_turn_id: "next-turn",
    capability_id: "revit_call_tool", classified_effect: "apply", arguments: { ...args, body: { ...args.body, dryRun: false } } }));
}));

test("plan-only preview settles without invented rollback and permits the authorized apply", () => workspace(() => {
  const { goal, snapshot } = setup("apply");
  const args = { method: "POST", path: "/revit/create-view", body: { action: "create_floor_plan", name: "M-LEVEL 2 COORDINATION", levelName: "L2", dryRun: true } };
  const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "plan-only", provider_turn_id: "turn-plan",
    capability_id: "revit_call_tool", classified_effect: "preview", arguments: args });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const result = envelope(lease.operation_id, lease.binding, { status: "Dry Run", previewExecuted: false, plan: { name: args.body.name } });
  Object.assign(result.structuredContent.operation_result_v2, { status: "failed_after_dispatch", error_code: "native_preview_execution_unproven",
    result_schema_id: "operator-native/POST:/revit/create-view/v2" });
  result.structuredContent.observation.semantic_facts = [];
  settleAssignmentKernelOperationV2(lease, result);
  __testOnlyResetGoalListCache();
  const retained = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(retained.operations[lease.operation_id]!.result!.native_transaction_state, "not_applicable");
  assert.equal(retained.operations[lease.operation_id]!.persistent_effect, "none");
  assert.notEqual(retained.outcome, "complete");
  assert.doesNotThrow(() => openAssignmentKernelOperationV2({ snapshot: retained, controller_request_id: "real-edit", provider_turn_id: "turn-edit",
    capability_id: "revit_call_tool", classified_effect: "apply", arguments: { ...args, body: { ...args.body, dryRun: false } } }));
}));

test("a successful dry run cannot finish a conditional create assignment", () => workspace(() => {
  const { goal, snapshot } = setup("apply", "Stage a dry run; if the source-bound duct is safe, create it and verify both connectors.");
  assert.equal(snapshot.spec.requested_effect, "apply");
  const args = { method: "POST", path: "/revit/create-duct", body: { dryRun: true } };
  const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "duct-preview", provider_turn_id: "turn-preview",
    capability_id: "revit_call_tool", classified_effect: "preview", arguments: args });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const result = envelope(lease.operation_id, lease.binding, { status: "Dry Run", rolledBack: true, openConnectorCount: 2 });
  result.structuredContent.operation_result_v2.native_transaction_state = "rolled_back";
  result.structuredContent.observation.semantic_facts = [{ fact_id: "control.result_available", fact_class: "control", value: true }];
  settleAssignmentKernelOperationV2(lease, result);
  __testOnlyResetGoalListCache();
  const retained = advanceAssignmentKernelProgressV2({ binding: lease.binding }).snapshot;
  assert.equal(retained.operations[lease.operation_id]!.persistent_effect, "none");
  assert.notEqual(retained.outcome, "complete");
  assert.equal(retained.criteria[snapshot.spec.criteria[0]!.criterion_id]?.status, undefined);
  assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.spec.requested_effect, "apply");
}));

test("V2 operation identity survives admission, MCP acceptance, native result, evidence, and restart", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "jsonrpc-17",
    provider_turn_id: "turn-17",
    capability_id: "inventory.read",
    classified_effect: "read",
    target_tokens: ["document-execution"],
    arguments: { category: "Air Terminals", assignmentId: "model-owned-spoof" },
    opened_at: "2026-08-26T16:00:00.000Z"
  });
  assert.ok(getAssignmentKernelSnapshotV2(goal.id)!.in_flight_operation_ids.includes(lease.operation_id));
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const payload = { totalCount: 2, items: [{ familyName: "A", typeName: "B" }, { family_name: "A", type_name: "B" }] };
  const settled = settleAssignmentKernelOperationV2(lease, envelope(lease.operation_id, lease.binding, payload));
  assert.equal(settled.snapshot.operations[lease.operation_id]!.settlement_state, "settled");
  assert.equal(settled.snapshot.operations[lease.operation_id]!.dispatch_authority, "native");
  assert.equal(settled.snapshot.operations[lease.operation_id]!.persistent_effect, "none");
  assert.equal(settled.snapshot.observations[settled.observation!.observation_id]!.operation_id, lease.operation_id);
  assert.equal(settled.evidence_refs[0]!.attempt_id, lease.operation_id);
  assert.equal(settled.snapshot.quiescent, true);
  assert.equal(getGoal(goal.id)!.assignment_control_plane!.events.length, 0);
  __testOnlyResetGoalListCache();
  assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id), settled.snapshot);
}));

test("native dispatch settlement preserves the causal pre-call start time", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "candidate54-dispatch-clock",
    provider_turn_id: "candidate54-provider-turn",
    capability_id: "inventory.read",
    classified_effect: "read",
    arguments: {}
  });
  const dispatchStartedAt = "2026-09-02T14:00:00.000Z";
  appendCurrentAssignmentKernelEventV2({
    goal_id: goal.id,
    binding: lease.binding,
    event_id: `operation-dispatch-started:${lease.operation_id}`,
    actor: "mcp-client",
    occurred_at: dispatchStartedAt,
    body: { event_type: "operation_dispatch_started", operation_id: lease.operation_id }
  });
  const resultEnvelope = envelope(lease.operation_id, lease.binding, { total: 1 });
  resultEnvelope.structuredContent.operation_result_v2.completed_at = "2026-09-02T14:00:01.000Z";
  const settled = settleAssignmentKernelOperationV2(lease, resultEnvelope);
  const operation = settled.snapshot.operations[lease.operation_id]!;
  assert.equal(operation.dispatched_at, dispatchStartedAt);
  assert.ok(Date.parse(operation.dispatched_at!) <= Date.parse(operation.result!.completed_at));
}));

test("duplicate native delivery is idempotent and does not create a second operation or observation", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: 3, provider_turn_id: "turn-3", capability_id: "inventory.read",
    classified_effect: "read", arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const result = envelope(lease.operation_id, lease.binding, { total: 1 });
  const first = settleAssignmentKernelOperationV2(lease, result);
  const second = settleAssignmentKernelOperationV2(lease, result);
  assert.deepEqual(second.snapshot, first.snapshot);
  assert.equal(Object.keys(second.snapshot.operations).length, 1);
  assert.equal(Object.keys(second.snapshot.observations).length, 1);
  assert.deepEqual(second.evidence_refs, first.evidence_refs);
  assert.deepEqual(second.evidence_projections, first.evidence_projections);
}));

test("settled native delivery after reload reaches the bounded model adapter without replaying work", () => {
  for (const large of [false, true]) workspace(() => {
    const { snapshot } = setup();
    const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "duplicate-budget", provider_turn_id: "turn-budget",
      capability_id: "inventory.read", classified_effect: "read", arguments: {} });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const payload = large ? { items: Array.from({length: 1000}, (_, id) => ({id, name: `Room ${id}`, description: "x".repeat(120)})) }
      : { sheetNumber: "M206", export: { path: "artifacts/captures/titleblock.png" } };
    const raw = envelope(lease.operation_id, lease.binding, payload);
    raw.content[0]!.text = JSON.stringify(payload);
    const first = settleAssignmentKernelOperationV2(lease, raw);
    __testOnlyResetGoalListCache();
    const second = settleAssignmentKernelOperationV2(lease, raw, {storeEvidence() { throw Error("Settled delivery must never store or dispatch again"); }});
    assert.deepEqual(second.snapshot, first.snapshot);
    assert.deepEqual(second.evidence_refs, first.evidence_refs);
    const bounded = assembleBoundedEvidenceContext({ projections: [...second.evidence_projections], ...lease.binding });
    const response = adaptMcpToolCallResultToDynamicResponse(raw, {tool: "inventory.read", projections: bounded.projections, omitted: bounded.omitted});
    const text = (response.contentItems[0] as {text: string}).text;
    const presented = JSON.parse(text);
    assert.equal(presented.schema, "revit-operator.model-evidence-envelope.v1");
    assert.equal(presented.evidence_projections[0].content_hash, first.evidence_refs[0]!.content_hash);
    if (large) {
      assert.ok(Buffer.byteLength(text) < 10000);
      assert.equal(presented.evidence_projections[0].inline_payload, undefined);
    } else assert.deepEqual(presented.evidence_projections[0].inline_payload, payload);
  });
});

test("settled native delivery rejects missing, corrupt and wrong-scope evidence without changing native truth", () => {
  for (const variant of ["missing", "hash", "replaced_payload", "session", "attempt", "generation", "source", "trust"]) workspace(() => {
    const { goal, snapshot } = setup();
    const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: `bad-${variant}`, provider_turn_id: "turn-bad",
      capability_id: "inventory.read", classified_effect: "read", arguments: {} });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const raw = envelope(lease.operation_id, lease.binding, {total: 2});
    const first = settleAssignmentKernelOperationV2(lease, raw);
    const ref = first.evidence_refs[0]!;
    const refFile = path.join(process.env.OPERATOR_WORKSPACE_ROOT!, "evidence", "refs", `${ref.evidence_id}.json`);
    if (variant === "missing") fs.unlinkSync(refFile);
    else if (variant === "hash") fs.appendFileSync(path.join(process.env.OPERATOR_WORKSPACE_ROOT!, ref.artifact_location), "corruption");
    else if (variant === "replaced_payload") {
      const replacement = JSON.stringify({total: 99});
      fs.writeFileSync(path.join(process.env.OPERATOR_WORKSPACE_ROOT!, ref.artifact_location), replacement);
      fs.writeFileSync(refFile, JSON.stringify({...ref, byte_count: Buffer.byteLength(replacement),
        content_hash: `sha256:${createHash("sha256").update(replacement).digest("hex")}`}));
    }
    else fs.writeFileSync(refFile, JSON.stringify({...ref, ...(variant === "session" ? {session_id: "foreign"}
      : variant === "attempt" ? {attempt_id: "foreign"} : variant === "source" ? {source: "foreign"}
        : variant === "trust" ? {trust_level: "untrusted_caller"} : {generation: ref.generation! + 1})}));
    __testOnlyResetGoalListCache();
    assert.throws(() => settleAssignmentKernelOperationV2(lease, raw), /Evidence.*(?:not found|hash|scope|generation|provenance)/i);
    assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id), first.snapshot);
  });
});

test("Candidate 50 non-native capability result commits durable control evidence without advancing the task criterion", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "candidate50-tool-search",
    provider_turn_id: "candidate50-provider-turn",
    capability_id: "revit_search_tools",
    classified_effect: "discovery",
    arguments: { query: "find and replace one text note" }
  });
  assert.equal(lease.fulfillment_role, "supporting_control");
  assert.deepEqual(lease.eligible_criterion_ids, []);
  const rawPayload = {
    content: [{
      type: "text",
      text: JSON.stringify({
        status: "available",
        matches: [
          { method: "GET", path: "/revit/find-text-notes" },
          { method: "POST", path: "/revit/replace-text-note" }
        ]
      })
    }]
  };
  const result: OperationResultV2 = {
    schema: OPERATION_RESULT_V2_SCHEMA,
    result_id: `result-${lease.operation_id}`,
    operation_id: lease.operation_id,
    binding: lease.binding,
    status: "succeeded",
    dispatch_state: "dispatched",
    persistent_effect: "none",
    native_transaction_state: "not_applicable",
    authority: "operator-mcp-transport",
    result_schema_id: "operator-capability/revit_search_tools/v2",
    observation_required: true,
    raw_payload_hash: hash(rawPayload),
    request_identity: lease.request_identity,
    completed_at: "2026-09-02T07:30:00.000Z"
  };
  const settled = settleAssignmentKernelOperationV2(lease, {
    content: rawPayload.content,
    structuredContent: {
      schema: ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA,
      operation_result_v2: result,
      observation: {
        raw_payload: rawPayload,
        semantic_facts: [
          { fact_id: "control.result_available", fact_class: "control", value: true },
          {
            fact_id: "control.capability_available",
            fact_class: "control",
            value: true,
            cardinality: "many",
            identity_dimensions: ["capability_id", "method", "path"],
            dimensions: { capability_id: "revit_search_tools", method: "GET", path: "/revit/find-text-notes" }
          },
          {
            fact_id: "control.capability_available",
            fact_class: "control",
            value: true,
            cardinality: "many",
            identity_dimensions: ["capability_id", "method", "path"],
            dimensions: { capability_id: "revit_search_tools", method: "POST", path: "/revit/replace-text-note" }
          }
        ],
        verification_relevance: ["control"],
        evidence_class: "control"
      }
    }
  });

  assert.equal(settled.snapshot.operations[lease.operation_id]!.dispatch_authority, "mcp");
  assert.equal(settled.snapshot.operations[lease.operation_id]!.settlement_state, "settled");
  assert.equal(settled.observation?.authority, "operator-mcp-transport");
  assert.equal(settled.observation?.evidence_class, "control");
  assert.deepEqual(settled.observation?.eligible_criterion_ids, []);
  assert.equal(settled.snapshot.criteria[settled.snapshot.spec.criteria[0]!.criterion_id], undefined);
  assert.equal(settled.snapshot.observations[settled.observation!.observation_id]!.facts.some(
    fact => fact.fact_class === "domain"), false);
  __testOnlyResetGoalListCache();
  assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id), settled.snapshot,
    "restart must recover the same controller knowledge without rerunning Revit");
}));

test("Candidate 55 effect causality admits preview support reads without task eligibility and reserves fulfillment for preview", () => workspace(() => {
  const { goal, snapshot } = setup("preview");
  const criterionId = snapshot.spec.criteria[0]!.criterion_id;
  const prepared = prepareCodexAssignmentProgressV2(snapshot.current_binding);
  assert.match(prepared.prompt, /Requested Assignment effect: preview/);
  assert.match(prepared.prompt, /Only an explicitly eligible preview task operation may fulfill a task criterion/);
  assert.match(prepared.prompt, /Supporting control, discovery, and evidence-read operations[\s\S]*cannot replace task fulfillment/);
  const read = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "candidate55-find-note",
    provider_turn_id: "candidate55-provider-find-note",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    arguments: { method: "POST", path: "/revit/find-text-notes", body: { max: 1 } }
  });

  assert.equal(read.requested_effect, "read");
  assert.equal(read.purpose, "discovery");
  assert.equal(read.fulfillment_role, "supporting_control");
  assert.deepEqual(read.eligible_criterion_ids, []);
  assert.equal(read.delegation_authority_id, undefined);

  markAssignmentKernelOperationDispatchStartedV2(read);
  const readPayload = {
    ok: true,
    itemsComplete: false,
    elementIds: [1421361],
    textSamples: ["Existing note"],
    items: [{ elementId: 1421361, text: "Existing note" }]
  };
  const readEnvelope = envelope(read.operation_id, read.binding, readPayload) as any;
  readEnvelope.structuredContent.operation_result_v2.result_schema_id = "operator-native/POST:/revit/find-text-notes/v2";
  readEnvelope.structuredContent.observation.verification_relevance = ["control"];
  readEnvelope.structuredContent.observation.evidence_class = "control";
  const afterRead = settleAssignmentKernelOperationV2(read, readEnvelope).snapshot;
  assert.equal(afterRead.criteria[criterionId], undefined,
    "a successful support read must not evaluate or satisfy the preview criterion");
  assert.equal(afterRead.observations[afterRead.operations[read.operation_id]!.observation_ids[0]!]!.evidence_class, "control");

  const previewLease = openAssignmentKernelOperationV2({
    snapshot: afterRead,
    controller_request_id: "candidate55-preview-note",
    provider_turn_id: "candidate55-provider-preview-note",
    capability_id: "revit_call_tool",
    classified_effect: "preview",
    arguments: {
      method: "POST",
      path: "/revit/replace-text-note",
      body: { elementId: 1421361, newText: "Replacement", expectedOldText: "Existing note", dryRun: true, apply: false }
    }
  });
  assert.equal(previewLease.requested_effect, "preview");
  assert.equal(previewLease.purpose, "work");
  assert.equal(previewLease.fulfillment_role, "delegated_task_execution");
  assert.deepEqual(previewLease.eligible_criterion_ids, [criterionId]);
  assert.equal(previewLease.delegation_authority_id, `delegation:${previewLease.operation_id}`);
}));

test("Candidate 3 repaired sequence resolves only the schema gap before one corrected quantify task result", () => workspace(() => {
  const { goal, snapshot } = setup();
  const invalid = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "invalid-quantify",
    provider_turn_id: "turn-invalid",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    arguments: { method: "POST", path: "/revit/quantify", body: { categories: "OST_DuctTerminal" } }
  });
  const failedResult: OperationResultV2 = {
    schema: OPERATION_RESULT_V2_SCHEMA,
    result_id: `result-${invalid.operation_id}`,
    operation_id: invalid.operation_id,
    binding: invalid.binding,
    status: "failed_before_dispatch",
    dispatch_state: "not_dispatched",
    persistent_effect: "none",
    native_transaction_state: "not_applicable",
    authority: "operator-mcp-transport",
    result_schema_id: "operation-transport-failure/v2",
    observation_required: false,
    completed_at: "2026-08-26T16:00:01.000Z",
    error_code: "mcp_request_validation_failed",
    request_identity: invalid.request_identity,
    input_schema_gap: {
      schema: "revit-operator.operation-input-schema-gap/v2",
      gap_id: `input-schema:${invalid.operation_id}`,
      operation_id: invalid.operation_id,
      capability_id: invalid.capability_id,
      input_schema_id: "operator-native/POST:/revit/quantify/input/v1",
      input_schema_digest: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      method: "POST",
      path: "/revit/quantify",
      request_signature: invalid.request_identity.request_signature,
      dispatch: false,
      effect: "none",
      issues: [{
        field_path: "body.categories",
        expected_type: "array",
        actual_type: "string",
        safe_correction_eligibility: "provider_corrected_arguments_required",
        correction_action: "provider_resubmit",
        expected_constraint: { kind: "json_type", type: "array" }
      }]
    }
  };
  settleAssignmentKernelOperationV2(invalid, {
    content: [],
    structuredContent: { schema: ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA, operation_result_v2: failedResult }
  });
  __testOnlyResetGoalListCache();
  const afterInvalid = getAssignmentKernelSnapshotV2(goal.id)!;
  const inputGapId = `input-schema:${invalid.operation_id}`;
  assert.equal(afterInvalid.operations[invalid.operation_id]!.dispatch_state, "not_dispatched");
  assert.equal(afterInvalid.operations[invalid.operation_id]!.persistent_effect, "none");
  assert.equal(afterInvalid.operations[invalid.operation_id]!.observation_ids.length, 0);
  assert.deepEqual(afterInvalid.operations[invalid.operation_id]!.result?.input_schema_gap?.issues[0]?.expected_constraint,
    { kind: "json_type", type: "array" }, "the actionable schema constraint must survive restart replay");
  assert.ok(deriveProgressGapsV2(afterInvalid).some(gap => gap.gap_id === inputGapId
    && gap.kind === "operation_input_schema_invalid"));

  for (const [capabilityId, args] of [
    ["operator_discover_capabilities", { need: "inventory" }],
    ["revit_search_tools", { query: "inventory" }],
    ["operator_record_execution_strategy", { strategy: "inspect schema" }]
  ] as const) {
    assert.throws(() => openAssignmentKernelOperationV2({
      snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
      controller_request_id: `unrelated-control-${capabilityId}`,
      provider_turn_id: `turn-unrelated-control-${capabilityId}`,
      capability_id: capabilityId,
      classified_effect: "discovery",
      arguments: args
    }), /input_schema_gap_requires_corrected_operation_or_exact_schema_docs/,
    `Candidate 28 replay: ${capabilityId} must not claim or consume an exact route input-schema correction gap`);
  }
  assert.ok(deriveProgressGapsV2(getAssignmentKernelSnapshotV2(goal.id)!).some(gap => gap.gap_id === inputGapId),
    "rejected generic discovery must leave the exact input-schema gap intact");

  const docs = openAssignmentKernelOperationV2({
    snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
    controller_request_id: "tool-doc",
    provider_turn_id: "turn-doc",
    capability_id: "revit_tool_doc",
    classified_effect: "discovery",
    arguments: { method: "POST", path: "/revit/quantify" }
  });
  assert.equal(docs.fulfillment_role, "supporting_control");
  assert.deepEqual(docs.eligible_criterion_ids, []);
  assert.ok(getAssignmentKernelSnapshotV2(goal.id)!.operations[docs.operation_id]!.resolves_gap_ids.includes(inputGapId));
  markAssignmentKernelOperationDispatchStartedV2(docs);
  settleAssignmentKernelOperationV2(docs, envelope(docs.operation_id, docs.binding, { schema_available: true }));
  const afterDocs = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(deriveProgressGapsV2(afterDocs).some(gap => gap.gap_id === inputGapId), false);
  assert.equal(afterDocs.criteria[afterDocs.spec.criteria[0]!.criterion_id], undefined,
    "tool documentation must not evaluate or pass the inventory criterion");
  const docsObservation = afterDocs.observations[afterDocs.operations[docs.operation_id]!.observation_ids[0]!]!;
  assert.equal(docsObservation.evidence_class, "control");
  assert.deepEqual(docsObservation.eligible_criterion_ids, []);

  const corrected = openAssignmentKernelOperationV2({
    snapshot: afterDocs,
    controller_request_id: "corrected-quantify",
    provider_turn_id: "turn-corrected",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    arguments: { method: "POST", path: "/revit/quantify", body: { categories: ["OST_DuctTerminal"] } }
  });
  const correctedOperation = getAssignmentKernelSnapshotV2(goal.id)!.operations[corrected.operation_id]!;
  assert.equal(correctedOperation.retry_of_operation_id, invalid.operation_id);
  assert.equal(correctedOperation.retry_basis, "corrected_input");
  assert.equal(corrected.fulfillment_role, "delegated_task_execution");
  markAssignmentKernelOperationDispatchStartedV2(corrected);
  const settled = settleAssignmentKernelOperationV2(corrected,
    envelope(corrected.operation_id, corrected.binding, { total: 2, groups: [{ family: "A", type: "B", count: 2 }] }));
  assert.equal(settled.observation?.evidence_class, "task_result");
  const decision = advanceAssignmentKernelProgressV2({ binding: corrected.binding });
  assert.equal(decision.decision.decision, "terminal",
    "the deterministic controller must evaluate the new task evidence before deriving completion");
  assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.criteria[afterDocs.spec.criteria[0]!.criterion_id]?.status, "pass");
}));

test("large settled inventory reloads and rehydrates exact retained evidence without a duplicate commit payload or journal write", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "large-retained", provider_turn_id: "turn-large",
    capability_id: "inventory.read", classified_effect: "read", arguments: {} });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const payload = { total: 509, rows: "retained inventory with original values".repeat(20_000) };
  const first = settleAssignmentKernelOperationV2(lease, envelope(lease.operation_id, lease.binding, payload));
  const journalBefore = getGoal(goal.id)!.assignment_kernel_v2;
  __testOnlyResetGoalListCache();
  const reloaded = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(reloaded.operations[lease.operation_id]!.observation_commit, undefined);
  const again = commitAssignmentKernelObservationV2(lease, { storeEvidence() { throw new Error("must_not_store_again"); } });
  assert.deepEqual(again.observation, first.observation);
  assert.deepEqual(again.evidence_refs, first.evidence_refs);
  assert.deepEqual(again.evidence_projections, first.evidence_projections);
  assert.deepEqual(getGoal(goal.id)!.assignment_kernel_v2, journalBefore);
  assert.equal(again.result.raw_payload_hash, hash(payload));
}));

test("Observation persistence retries only the durable commit and never repeats native work", async () => {
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "revitoperator-kernel-v2-observation-retry-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  __testOnlyResetGoalListCache();
  try {
    const { goal, snapshot } = setup();
    const lease = openAssignmentKernelOperationV2({
      snapshot, controller_request_id: "commit-retry", provider_turn_id: "turn-commit-retry",
      capability_id: "inventory.read", classified_effect: "read", arguments: {}
    });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    let persistenceAttempts = 0;
    assert.throws(() => settleAssignmentKernelOperationV2(
      lease,
      envelope(lease.operation_id, lease.binding, { total: 1 }),
      { storeEvidence() { persistenceAttempts += 1; throw new Error("simulated_evidence_store_unavailable"); } }
    ), /simulated_evidence_store_unavailable/);
    const pending = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(pending.operations[lease.operation_id]!.settlement_state, "retaining_observation");
    assert.equal(pending.operations[lease.operation_id]!.observation_commit_attempts, 1);
    assert.equal(pending.operations[lease.operation_id]!.result?.result_id, `result-${lease.operation_id}`);
    assert.deepEqual(pending.operations[lease.operation_id]!.observation_commit?.raw_payload, { total: 1 });
    assert.equal(advanceAssignmentKernelProgressV2({ binding: lease.binding }).decision.decision, "await_operation");

    let nativeCalls = 0;
    const recovered = await recoverAssignmentKernelOperationsV2({
      snapshot: pending,
      transport: "courier",
      runtime: { async callTool() { nativeCalls += 1; throw new Error("native_must_not_be_called"); } },
      observation_commit_runtime: { storeEvidence }
    });
    assert.equal(nativeCalls, 0);
    assert.equal(persistenceAttempts, 1);
    assert.equal(recovered.operations[lease.operation_id]!.settlement_state, "settled");
    assert.equal(recovered.operations[lease.operation_id]!.observation_ids.length, 1);
    assert.equal(recovered.operations[lease.operation_id]!.observation_commit, undefined);
    assert.equal(commitAssignmentKernelObservationV2(lease).evidence_refs.length, 1);
    assert.equal(Object.keys(recovered.operations).length, 1);
  } finally {
    __testOnlyResetGoalListCache();
    if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("bounded Observation commit failure terminalizes specifically without provider or native retry", async () => {
  const previousRoot = process.env.OPERATOR_WORKSPACE_ROOT;
  const previousLimit = process.env.OPERATOR_OBSERVATION_COMMIT_MAX_ATTEMPTS;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "revitoperator-kernel-v2-observation-failed-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  process.env.OPERATOR_OBSERVATION_COMMIT_MAX_ATTEMPTS = "3";
  __testOnlyResetGoalListCache();
  try {
    const { goal, snapshot } = setup();
    const lease = openAssignmentKernelOperationV2({
      snapshot, controller_request_id: "commit-failed", provider_turn_id: "turn-commit-failed",
      capability_id: "inventory.read", classified_effect: "read", arguments: {}
    });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const unavailable = { storeEvidence(): never { throw new Error("simulated_evidence_store_unavailable"); } };
    assert.throws(() => settleAssignmentKernelOperationV2(
      lease, envelope(lease.operation_id, lease.binding, { total: 1 }), unavailable
    ), /simulated_evidence_store_unavailable/);
    let nativeCalls = 0;
    for (let attempt = 2; attempt <= 3; attempt += 1) {
      await recoverAssignmentKernelOperationsV2({
        snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
        transport: "courier",
        runtime: { async callTool() { nativeCalls += 1; throw new Error("native_must_not_be_called"); } },
        observation_commit_runtime: unavailable
      });
    }
    const failed = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(nativeCalls, 0);
    assert.equal(failed.operations[lease.operation_id]!.settlement_state, "observation_commit_failed");
    assert.equal(failed.operations[lease.operation_id]!.observation_commit_attempts, 3);
    assert.equal(failed.operations[lease.operation_id]!.result?.status, "succeeded");
    assert.equal(failed.progress_blocker?.code, "observation_commit_failed");
    assert.equal(failed.outcome, "blocked");
    assert.equal(failed.terminal, true);
  } finally {
    __testOnlyResetGoalListCache();
    if (previousRoot === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = previousRoot;
    if (previousLimit === undefined) delete process.env.OPERATOR_OBSERVATION_COMMIT_MAX_ATTEMPTS;
    else process.env.OPERATOR_OBSERVATION_COMMIT_MAX_ATTEMPTS = previousLimit;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("restart fails a legacy pending Observation commit specifically instead of replaying Revit", async () => {
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "revitoperator-kernel-v2-legacy-observation-pending-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  __testOnlyResetGoalListCache();
  try {
    const { goal, snapshot } = setup();
    const lease = openAssignmentKernelOperationV2({
      snapshot, controller_request_id: "legacy-pending", provider_turn_id: "turn-legacy-pending",
      capability_id: "inventory.read", classified_effect: "read", arguments: {}
    });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const raw = envelope(lease.operation_id, lease.binding, { total: 1 });
    const result = raw.structuredContent.operation_result_v2;
    appendCurrentAssignmentKernelEventV2({
      goal_id: goal.id,
      binding: lease.binding,
      event_id: `native-dispatch:${lease.operation_id}`,
      actor: "native-host",
      body: { event_type: "native_dispatch_recorded", operation_id: lease.operation_id }
    });
    appendCurrentAssignmentKernelEventV2({
      goal_id: goal.id,
      binding: lease.binding,
      event_id: `operation-result:${result.result_id}`,
      actor: "native-host",
      body: { event_type: "operation_result_recorded", result }
    });
    let nativeCalls = 0;
    const recovered = await recoverAssignmentKernelOperationsV2({
      snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
      transport: "courier",
      runtime: { async callTool() { nativeCalls += 1; throw new Error("native_must_not_be_called"); } }
    });
    assert.equal(nativeCalls, 0);
    assert.equal(recovered.operations[lease.operation_id]!.result?.status, "succeeded");
    assert.equal(recovered.operations[lease.operation_id]!.settlement_state, "observation_commit_failed");
    assert.equal(recovered.operations[lease.operation_id]!.observation_retention_error, "observation_commit_payload_missing");
    assert.equal(recovered.outcome, "blocked");
    assert.equal(recovered.terminal, true);
  } finally {
    __testOnlyResetGoalListCache();
    if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("same result identity with a changed payload fails as an integrity conflict", () => workspace(() => {
  const { snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "conflict", provider_turn_id: "turn-conflict",
    capability_id: "inventory.read", classified_effect: "read", arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const first = envelope(lease.operation_id, lease.binding, { total: 1 });
  settleAssignmentKernelOperationV2(lease, first);
  const conflict = envelope(lease.operation_id, lease.binding, { total: 2 });
  (conflict.structuredContent.operation_result_v2 as OperationResultV2).raw_payload_hash = hash({ total: 2 });
  assert.throws(() => settleAssignmentKernelOperationV2(lease, conflict), /conflict|immutable|event/i);
}));

test("MCP acceptance without a native read result settles no effect honestly", () => workspace(() => {
  const { snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: 4, provider_turn_id: "turn-4", capability_id: "inventory.read",
    classified_effect: "read", arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const failed = failAssignmentKernelOperationV2(lease, new Error("transport_response_lost"), "dispatching");
  assert.equal(failed.operations[lease.operation_id]!.persistent_effect, "none");
  assert.equal(failed.operations[lease.operation_id]!.settlement_state, "settled");
  assert.equal(failed.quiescent, true);
}));

test("timed-out branch preview remains unknown after reload and blocks another mutation", () => workspace(() => {
  const { goal, snapshot } = setup("apply");
  const preview = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "preview-timeout",
    provider_turn_id: "preview-turn", capability_id: "revit_call_tool", classified_effect: "preview",
    arguments: { method: "POST", path: "/revit/connect-existing-mep-branch", body: {
      mainElementId: 1542960, branchElementId: 1543055, connectionMode: "air_terminal_on_duct", dryRun: true } } });
  markAssignmentKernelOperationDispatchStartedV2(preview);
  const receipt = envelope(preview.operation_id, preview.binding, {});
  Object.assign(receipt.structuredContent.operation_result_v2, {
    status: "failed_after_dispatch", persistent_effect: "unknown", native_transaction_state: "unknown",
    result_schema_id: "operator-native/POST:/revit/connect-existing-mep-branch/v2", observation_required: false,
    raw_payload_hash: undefined, error_code: "native_operation_failed"
  });
  delete (receipt.structuredContent as any).observation;
  settleAssignmentKernelOperationV2(preview, receipt);
  __testOnlyResetGoalListCache();
  const retained = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.deepEqual(retained.unresolved_unknown_operation_ids, [preview.operation_id]);
  assert.equal(retained.operations[preview.operation_id]!.result!.native_transaction_state, "unknown");
  assert.throws(() => openAssignmentKernelOperationV2({ snapshot: retained, controller_request_id: "next-edit",
    provider_turn_id: "next-turn", capability_id: "element.update", classified_effect: "apply", arguments: { value: "new" }
  }), /unknown|operation/i);
  const read = openAssignmentKernelOperationV2({ snapshot: retained, controller_request_id: "reconcile-preview",
    provider_turn_id: "read-turn", capability_id: "element.read", classified_effect: "read", arguments: { target_id: 1543055 } });
  assert.equal(read.purpose, "reconciliation");
}));

test("MCP acceptance without an apply settlement remains unknown and cannot be replayed", () => workspace(() => {
  const { snapshot } = setup("apply");
  const lease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: 5, provider_turn_id: "turn-5", capability_id: "element.update",
    classified_effect: "apply", arguments: { value: "new" }
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const failed = failAssignmentKernelOperationV2(lease, new Error("transport_response_lost"), "dispatching");
  assert.equal(failed.operations[lease.operation_id]!.persistent_effect, "unknown");
  assert.deepEqual(failed.unresolved_unknown_operation_ids, [lease.operation_id]);
  assert.equal(failed.quiescent, true);
  assert.throws(() => openAssignmentKernelOperationV2({
    snapshot: failed, controller_request_id: 6, provider_turn_id: "turn-6", capability_id: "element.update",
    classified_effect: "apply", arguments: { value: "new" }
  }), /unknown|operation/i);
  const reconciliation = openAssignmentKernelOperationV2({
    snapshot: failed, controller_request_id: 7, provider_turn_id: "turn-7", capability_id: "element.read",
    classified_effect: "read", arguments: { target_id: "selected" }
  });
  assert.equal(reconciliation.purpose, "reconciliation");
  assert.equal(getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!
    .operations[reconciliation.operation_id]!.reconciliation_of_operation_id, lease.operation_id);
}));

test("operation identity is derived from trusted controller identity, never a typed alias/native route pairing", () => workspace(() => {
  const { snapshot } = setup();
  const left = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "same-request", provider_turn_id: "same-turn", capability_id: "inventory.read",
    classified_effect: "read", arguments: { path: "/mcp/fake" }
  });
  assert.equal(left.operation_id.includes("revit"), false);
  assert.equal(left.operation_id.includes("mcp"), false);
  assert.equal(getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!.operations[left.operation_id]!.capability_id, "inventory.read");
}));

test("Candidate 22 support reads cannot inherit inventory fulfillment while the exact quantify route can", () => workspace(() => {
  const { snapshot } = setup();
  const schedule = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "candidate22-schedule", provider_turn_id: "candidate22-turn-schedule",
    capability_id: "revit_list_schedules", classified_effect: "read",
    arguments: { action: "list", query: "air terminal" }
  });
  assert.equal(schedule.fulfillment_role, "supporting_control");
  assert.deepEqual(schedule.eligible_criterion_ids, []);
  const findElements = openAssignmentKernelOperationV2({
    snapshot: getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!,
    controller_request_id: "candidate22-find-elements", provider_turn_id: "candidate22-turn-find-elements",
    capability_id: "revit_call_tool", classified_effect: "read",
    arguments: { method: "POST", path: "/revit/find-elements", body: { category: "Air Terminals" } }
  });
  assert.equal(findElements.fulfillment_role, "supporting_control");
  assert.deepEqual(findElements.eligible_criterion_ids, []);
  const quantify = openAssignmentKernelOperationV2({
    snapshot: getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!,
    controller_request_id: "candidate22-quantify", provider_turn_id: "candidate22-turn-quantify",
    capability_id: "revit_call_tool", classified_effect: "read",
    arguments: { method: "POST", path: "/revit/quantify", body: { categories: ["OST_DuctTerminal"] } }
  });
  assert.equal(quantify.fulfillment_role, "delegated_task_execution");
  assert.deepEqual(quantify.eligible_criterion_ids, snapshot.spec.criteria.map(criterion => criterion.criterion_id));
}));

test("operation admission rejects an identical retry of structured schema-invalid input", () => workspace(() => {
  const { goal, snapshot } = setup();
  const invalidArguments = {
    method: "POST",
    path: "/revit/quantify",
    body: { intent: "Count every air terminal" }
  };
  const first = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "schema-invalid-first",
    provider_turn_id: "schema-invalid-turn",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    arguments: invalidArguments
  });
  const rejectedResult: OperationResultV2 = {
    schema: OPERATION_RESULT_V2_SCHEMA,
    result_id: `result-${first.operation_id}`,
    operation_id: first.operation_id,
    binding: first.binding,
    status: "failed_before_dispatch",
    dispatch_state: "not_dispatched",
    persistent_effect: "none",
    native_transaction_state: "not_applicable",
    authority: "operator-mcp-transport",
    result_schema_id: "operator-capability/revit_call_tool/v2",
    observation_required: false,
    request_identity: first.request_identity,
    error_code: "mcp_tool_failed",
    input_schema_gap: {
      schema: "revit-operator.operation-input-schema-gap/v2",
      gap_id: `input-schema:${first.operation_id}`,
      operation_id: first.operation_id,
      capability_id: "revit_call_tool",
      input_schema_id: "operator-native/POST:/revit/quantify/input/v1",
      input_schema_digest: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      method: "POST",
      path: "/revit/quantify",
      request_signature: first.request_identity.request_signature,
      dispatch: false,
      effect: "none",
      issues: [{
        field_path: "body.intent",
        expected_type: "enum",
        actual_type: "string",
        safe_correction_eligibility: "provider_corrected_arguments_required",
        correction_action: "provider_resubmit",
        expected_constraint: { kind: "enum", allowed_values: ["count", "list", "count_and_list"] }
      }]
    },
    completed_at: "2026-08-28T21:27:05.927Z"
  };
  settleAssignmentKernelOperationV2(first, {
    content: [],
    structuredContent: { schema: ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA, operation_result_v2: rejectedResult }
  });
  const rejectedSnapshot = getAssignmentKernelSnapshotV2(goal.id)!;

  assert.throws(() => openAssignmentKernelOperationV2({
    snapshot: rejectedSnapshot,
    controller_request_id: "schema-invalid-identical-retry",
    provider_turn_id: "schema-invalid-turn",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    arguments: invalidArguments
  }), /identical_input_schema_retry/);
  assert.equal(Object.keys(getAssignmentKernelSnapshotV2(goal.id)!.operations).length, 1);
}));

test("Candidate 1 registry prerequisite settles only its child before the quantify parent", () => workspace(() => {
  const { goal, snapshot } = setup();
  const parent = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "candidate-1-parent",
    provider_turn_id: "candidate-1-turn",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    arguments: { method: "POST", path: "/revit/quantify", body: { category: "Air Terminals" } },
    opened_at: "2026-08-27T12:30:00.000Z"
  });
  markAssignmentKernelOperationDispatchStartedV2(parent);
  const child = openAssignmentKernelChildOperationV2({
    binding: parent.binding,
    parent_operation_id: parent.operation_id,
    child_ordinal: 0,
    operation_role: "prerequisite",
    capability_id: "native:GET:/revit/tool-registry",
    classified_effect: "read",
    method: "GET",
    path: "/revit/tool-registry",
    arguments: { method: "GET", path: "/revit/tool-registry", body: null },
    opened_at: "2026-08-27T12:30:00.100Z"
  });
  assert.notEqual(child.operation_id, parent.operation_id);
  assert.equal(child.parent_operation_id, parent.operation_id);
  assert.equal(child.root_operation_id, parent.operation_id);
  assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id)!.operations[child.operation_id]!.advances_criterion_ids, []);
  const nestedWait = advanceAssignmentKernelProgressV2({ binding: parent.binding });
  assert.equal(nestedWait.decision.decision, "await_operation");
  assert.deepEqual(new Set((nestedWait.decision as any).operation_ids), new Set([parent.operation_id, child.operation_id]));
  markAssignmentKernelOperationDispatchStartedV2(child);
  const childSettled = settleAssignmentKernelOperationV2(
    child,
    envelope(child.operation_id, child.binding, { tools: [{ method: "POST", path: "/revit/quantify" }] })
  ).snapshot;
  assert.equal(childSettled.operations[child.operation_id]!.settlement_state, "settled");
  assert.equal(childSettled.operations[parent.operation_id]!.settlement_state, "awaiting_result");
  assert.equal(childSettled.operations[parent.operation_id]!.result, undefined);
  assert.equal(childSettled.terminal, false);
  assert.deepEqual(childSettled.blocking_child_operation_ids, []);
  const parentWait = advanceAssignmentKernelProgressV2({ binding: parent.binding });
  assert.equal(parentWait.decision.decision, "await_operation");
  assert.deepEqual((parentWait.decision as any).operation_ids, [parent.operation_id]);

  const parentLease = leaseFromOperation(childSettled.operations[parent.operation_id]!);
  const completed = settleAssignmentKernelOperationV2(
    parentLease,
    envelope(parent.operation_id, parent.binding, { total: 509 })
  ).snapshot;
  assert.equal(completed.operations[parent.operation_id]!.settlement_state, "settled");
  assert.equal(completed.operations[parent.operation_id]!.result?.receipt_id, `receipt-${parent.operation_id}`);
  assert.equal(completed.operations[child.operation_id]!.result?.receipt_id, `receipt-${child.operation_id}`);
  assert.notEqual(
    completed.operations[parent.operation_id]!.result?.native_correlation_id,
    completed.operations[child.operation_id]!.result?.native_correlation_id
  );
  const progressed = advanceAssignmentKernelProgressV2({ binding: parent.binding });
  assert.equal(progressed.snapshot.terminal, true);
  assert.equal(progressed.snapshot.outcome, "complete");
  const evaluation = progressed.snapshot.criteria[progressed.snapshot.spec.criteria[0]!.criterion_id]!;
  assert.equal(evaluation.status, "pass");
  assert.ok(evaluation.supporting_facts.every((fact) => fact.observation_id
    === completed.operations[parent.operation_id]!.observation_ids[0]));
  assert.ok(!evaluation.supporting_facts.some((fact) => fact.observation_id
    === completed.operations[child.operation_id]!.observation_ids[0]));
}));

test("captured V2 operation binding settles after the legacy Goal envelope is paused", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "paused-result", provider_turn_id: "paused-turn",
    capability_id: "inventory.read", classified_effect: "read", arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  transitionGoal(goal.id, "paused", "Waiting for a separate user decision.");
  const settled = settleAssignmentKernelOperationV2(lease, envelope(lease.operation_id, lease.binding, { total: 1 }));
  assert.equal(settled.snapshot.operations[lease.operation_id]!.settlement_state, "settled");
  assert.equal(settled.snapshot.quiescent, true);
  assert.equal(settled.snapshot.current_binding.assignment_id, goal.id);
}));

test("unknown native effect allows supporting discovery and typed readback without clearing or consuming reconciliation", () => {
  for (const effect of ["preview", "apply"] as const) workspace(() => {
    const { goal, snapshot } = setup("apply");
    const mutation = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "uncertain-rotation",
      provider_turn_id: "mutation-turn", capability_id: "revit_call_tool", classified_effect: effect,
      arguments: { method: "POST", path: "/revit/rotate-elements", body: { ids: [42], angleDegrees: 180, dryRun: effect === "preview" } } });
    markAssignmentKernelOperationDispatchStartedV2(mutation);
    const uncertain = envelope(mutation.operation_id, mutation.binding, { status: effect === "preview" ? "Dry Run" : "Success", rolledBack: effect === "preview" });
    Object.assign(uncertain.structuredContent.operation_result_v2, { status: "failed_after_dispatch", persistent_effect: "unknown",
      native_transaction_state: "unknown", error_code: "native_preview_execution_unproven" });
    settleAssignmentKernelOperationV2(mutation, uncertain);
    for (const [capability, classified, expectedPurpose] of [
      ["revit_tool_doc", "discovery", "discovery"],
      ["operator_retrieve_evidence", "evidence_read", "evidence_read"],
      ["revit_activate_view", "navigation", "discovery"]
    ] as const) {
      const docs = openAssignmentKernelOperationV2({ snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
        controller_request_id: capability, provider_turn_id: "inspect-turn", capability_id: capability,
        classified_effect: classified, arguments: { method: "POST", path: "/revit/mep-route-workflow" } });
      assert.equal(docs.purpose, expectedPurpose);
      assert.equal(docs.fulfillment_role, "supporting_control");
      markAssignmentKernelOperationDispatchStartedV2(docs);
      if (capability === "revit_tool_doc") {
        // A cache miss performs this child request; a cache hit settles the root only.
        for (const role of ["prerequisite", "child"] as const) {
          const child = openAssignmentKernelChildOperationV2({ binding: docs.binding, parent_operation_id: docs.operation_id,
            child_ordinal: role === "child" ? 1 : 0, operation_role: role, classified_effect: "read",
            capability_id: "native:POST:/revit/tool-doc", method: "POST", path: "/revit/tool-doc",
            arguments: { method: "POST", path: "/revit/tool-doc", body: { path: "/revit/mep-route-workflow", method: "POST" } } });
          assert.equal(child.purpose, "discovery");
          assert.deepEqual(child.eligible_criterion_ids, []);
          markAssignmentKernelOperationDispatchStartedV2(child);
          settleAssignmentKernelOperationV2(child, envelope(child.operation_id, child.binding, { method: "POST", path: "/revit/mep-route-workflow" }));
        }
        for (const unsafeEffect of ["preview", "apply"] as const) {
          assert.throws(() => openAssignmentKernelChildOperationV2({ binding: docs.binding, parent_operation_id: docs.operation_id,
            child_ordinal: 3, operation_role: "child", classified_effect: unsafeEffect,
            capability_id: "native:POST:/revit/rotate-elements", method: "POST", path: "/revit/rotate-elements",
            arguments: { ids: [42], dryRun: unsafeEffect === "preview" } }), /unknown_effect_requires_reconciliation/);
        }
      }
      settleAssignmentKernelOperationV2(docs, envelope(docs.operation_id, docs.binding, { available: true }));
    }
    const inspected = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(Object.values(inspected.operations).filter(op => op.purpose === "reconciliation").length, 0,
      "documentation, evidence retrieval, and navigation do not spend target reconciliation attempts");
    const read = openAssignmentKernelOperationV2({ snapshot: inspected, controller_request_id: "fresh-read",
      provider_turn_id: "inspect-turn", capability_id: "revit_get_parameters", classified_effect: "read", arguments: { elementId: 42 } });
    assert.equal(read.purpose, "reconciliation");
    markAssignmentKernelOperationDispatchStartedV2(read);
    const readChild = openAssignmentKernelChildOperationV2({ binding: read.binding, parent_operation_id: read.operation_id,
      child_ordinal: 0, operation_role: "child", classified_effect: "read", capability_id: "native:POST:/revit/get-parameters",
      method: "POST", path: "/revit/get-parameters", arguments: { elementId: 42 } });
    markAssignmentKernelOperationDispatchStartedV2(readChild);
    settleAssignmentKernelOperationV2(readChild, envelope(readChild.operation_id, readChild.binding, { elementId: 42, parameters: [] }));
    const readResult = envelope(read.operation_id, read.binding, { elementId: 42, parameters: [] });
    readResult.structuredContent.observation.semantic_facts = [{ fact_id: "control.result_available", fact_class: "control", value: true }];
    settleAssignmentKernelOperationV2(read, readResult);
    const final = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.deepEqual(final.unresolved_unknown_operation_ids, [mutation.operation_id]);
    assert.equal(final.operations[mutation.operation_id]!.persistent_effect, "unknown");
    assert.equal(Object.values(final.criteria).some(criterion => criterion.status === "pass"), false);
    for (const unsafeEffect of ["preview", "apply"] as const) assert.throws(() => openAssignmentKernelOperationV2({ snapshot: final,
      controller_request_id: `retry-${unsafeEffect}`, provider_turn_id: "inspect-turn", capability_id: "revit_call_tool",
      classified_effect: unsafeEffect, arguments: { method: "POST", path: "/revit/rotate-elements", body: { ids: [42], dryRun: unsafeEffect === "preview" } }
    }), /unknown_effect_requires_reconciliation/);
  });
});

test("typed parameter child evidence survives its abstract parent and requires exact native readback", () => workspace(() => {
  const { snapshot } = setup("apply");
  const changes = [{ elementId: 1380354, parameterName: "Comments", value: "UI CHECK", expectedOldValue: "" }];
  const parent = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "typed-comments", provider_turn_id: "typed-turn",
    capability_id: "revit_set_parameters", classified_effect: "apply", arguments: { apply: true, changes },
    target_tokens: ["elementid:1380354", "id:1380354"] });
  markAssignmentKernelOperationDispatchStartedV2(parent);
  const child = openAssignmentKernelChildOperationV2({ binding: parent.binding, parent_operation_id: parent.operation_id,
    child_ordinal: 0, operation_role: "child", capability_id: "native:POST:/revit/set-parameter", classified_effect: "apply",
    method: "POST", path: "/revit/set-parameter", arguments: { method: "POST", path: "/revit/set-parameter", body: { apply: true, changes } },
    fulfillment_role: "delegated_task_execution", delegation_authority_id: parent.delegation_authority_id,
    eligible_criterion_ids: parent.eligible_criterion_ids });
  markAssignmentKernelOperationDispatchStartedV2(child);
  const childResult = envelope(child.operation_id, child.binding, { changedElementIds: [1380354], changedCount: 1 }, "applied");
  childResult.structuredContent.operation_result_v2.result_schema_id = "operator-native/POST:/revit/set-parameter/v2";
  const applied = settleAssignmentKernelOperationV2(child, childResult);
  assert.equal(applied.observation!.evidence_class, "task_result");
  const parentResult = envelope(parent.operation_id, parent.binding, null);
  const transportResult = { ...parentResult.structuredContent.operation_result_v2,
    status: "completed_without_native_dispatch", dispatch_state: "not_dispatched", authority: "operator-mcp-transport",
    observation_required: false, raw_payload_hash: undefined, receipt_id: undefined, native_correlation_id: undefined };
  settleAssignmentKernelOperationV2(parent, { content: [], structuredContent: {
    schema: ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA, operation_result_v2: transportResult
  } });
  const pending = advanceAssignmentKernelProgressV2({ binding: parent.binding }).snapshot;
  assert.equal(pending.criteria[pending.spec.criteria[0]!.criterion_id]!.status, "pass");
  assert.equal(pending.terminal, false, "a task-result observation cannot waive post-apply readback");
  assert.equal(pending.operations[parent.operation_id]!.observation_ids.length, 0);
  assert.equal(Object.values(pending.operations).filter(op => op.persistent_effect === "applied").length, 1);
  const verify = openAssignmentKernelOperationV2({ snapshot: pending, controller_request_id: "typed-readback", provider_turn_id: "typed-turn",
    capability_id: "revit_get_parameters", classified_effect: "read", arguments: { elementIds: [1380354], names: ["Comments"] },
    target_tokens: ["elementid:1380354", "id:1380354"] });
  const readback = { items: [{ id: 1380354, parameterDetails: [{ name: "Comments", value: "UI CHECK", valueString: "UI CHECK" }] }] };
  markAssignmentKernelOperationDispatchStartedV2(verify);
  const freshRead = envelope(verify.operation_id, verify.binding, readback);
  freshRead.structuredContent.operation_result_v2.completed_at = new Date(Date.parse(verify.opened_at)+1).toISOString();
  settleAssignmentKernelOperationV2(verify, freshRead);
  const complete = advanceAssignmentKernelProgressV2({ binding: parent.binding }).snapshot;
  assert.equal(complete.outcome, "complete");
  assert.equal(complete.operations[verify.operation_id]!.verification_of_operation_id, child.operation_id);
  assert.deepEqual(complete.operations[child.operation_id]!.verification_operation_ids, [verify.operation_id]);
  const replayed = getAssignmentKernelSnapshotV2(parent.binding.assignment_id)!;
  assert.equal(replayed.outcome, "complete");
  assert.equal(Object.values(replayed.operations).filter(op => op.persistent_effect === "applied").length, 1);
}));

for (const variant of ["fresh", "stale", "wrong_value"] as const) test(`sheet label lookup cannot invent exact element proof from ambiguous matches: ${variant}`, () => workspace(() => {
  const { snapshot } = setup("apply");
  const apply = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "sheet-param-edit", provider_turn_id: "edit",
    capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1380354"],
    arguments: { method: "POST", path: "/revit/set-parameter", body: { apply: true,
      changes: [{ elementId: 1380354, parameterName: "Comments", value: "UI CHECK" }] } }, opened_at: "2026-10-12T11:20:00.000Z" });
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed = envelope(apply.operation_id, apply.binding, { changedElementIds: [1380354] }, "applied");
  Object.assign(committed.structuredContent.operation_result_v2, { completed_at: "2026-10-12T11:20:01.000Z",
    affected_target_identities: ["element_id:1380354"] });
  settleAssignmentKernelOperationV2(apply, committed);
  const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
  const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: "sheet-param-read", provider_turn_id: "verify",
    capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1380354"],
    arguments: { method: "POST", path: "/revit/verify-parameter-on-sheet", body: { sheetViewId: 42, parameterName: "Comments", includeCapture: false } },
    opened_at: "2026-10-12T11:20:02.000Z" });
  markAssignmentKernelOperationDispatchStartedV2(read);
  // Match the native handler: it reports source labels and sheet identity,
  // but not the identity of each element supplying a candidate value.
  const result = envelope(read.operation_id, read.binding, { sheetNumber: "M000", sheetViewId: 42,
    parameterName: "Comments", matches: [{ source: "titleblock_instance", parameterName: "Comments",
      value: variant === "wrong_value" ? "WRONG" : "UI CHECK" }], capture: null, ok: true });
  result.structuredContent.operation_result_v2.completed_at = variant === "stale" ? "2026-10-12T11:19:59.000Z" : "2026-10-12T11:20:03.000Z";
  const after = settleAssignmentKernelOperationV2(read, result).snapshot;
  const verified = Object.values(after.observations).some(o => o.operation_id === read.operation_id
    && o.facts.some(f => f.fact_id === "verification.postcondition_satisfied" && f.value === true));
  assert.equal(verified, false, "a supported lookup route does not waive exact native element identity");
  assert.equal(after.operations[apply.operation_id]!.persistent_effect, "applied");
}));

test("a verification parent's native child preserves the exact applied-operation subject", () => workspace(() => {
  const { snapshot } = setup("apply");
  const applyLease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "candidate-70-apply",
    provider_turn_id: "candidate-70-apply-turn",
    capability_id: "revit_replace_text_note",
    classified_effect: "apply",
    target_tokens: ["elementid:1478627", "id:1478627"],
    arguments: { elementId: 1478627, newText: "Candidate 70 verified text" }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(
    applyLease,
    envelope(applyLease.operation_id, applyLease.binding, { elementId: 1478627, updated: true }, "applied")
  ).snapshot;
  const awaitingVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
  const verificationParent = openAssignmentKernelOperationV2({
    snapshot: awaitingVerification,
    controller_request_id: "candidate-70-verification",
    provider_turn_id: "candidate-70-verification-turn",
    capability_id: "revit_find_text_notes",
    classified_effect: "read",
    target_tokens: ["elementid:1478627", "id:1478627"],
    arguments: { elementId: 1478627 }
  });
  assert.equal(verificationParent.purpose, "verification");
  const parentOperation = getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!
    .operations[verificationParent.operation_id]!;
  assert.equal(parentOperation.verification_of_operation_id, applyLease.operation_id);

  const nativeChild = openAssignmentKernelChildOperationV2({
    binding: verificationParent.binding,
    parent_operation_id: verificationParent.operation_id,
    child_ordinal: 0,
    operation_role: "child",
    capability_id: "native:POST:/revit/find-text-notes",
    classified_effect: "read",
    method: "POST",
    path: "/revit/find-text-notes",
    arguments: { method: "POST", path: "/revit/find-text-notes", body: { elementId: 1478627 } },
    fulfillment_role: "verification",
    delegation_authority_id: verificationParent.delegation_authority_id,
    eligible_criterion_ids: verificationParent.eligible_criterion_ids
  });
  const childOperation = getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!
    .operations[nativeChild.operation_id]!;
  assert.equal(childOperation.parent_operation_id, verificationParent.operation_id);
  assert.equal(childOperation.fulfillment_role, "verification");
  assert.equal(childOperation.verification_of_operation_id, applyLease.operation_id);
  assert.deepEqual(childOperation.target, parentOperation.target);
}));

test("exact documentation and example children stay supporting discovery after a committed parameter edit", () => {
  for (const path of ["/revit/tool-doc", "/revit/tool-examples"]) workspace(() => {
    const { snapshot } = setup("apply");
    const applyLease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "comments-apply", provider_turn_id: "comments-turn",
      capability_id: "revit_set_parameters", classified_effect: "apply", target_tokens: ["elementid:1380354", "id:1380354"],
      arguments: { changes: [{ elementId: 1380354, parameterName: "Comments", value: "UI CHECK" }] } });
    markAssignmentKernelOperationDispatchStartedV2(applyLease);
    const applied = settleAssignmentKernelOperationV2(applyLease,
      envelope(applyLease.operation_id, applyLease.binding, { elementId: 1380354, updated: true }, "applied")).snapshot;
    const progressed = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
    const invalid = openAssignmentKernelOperationV2({ snapshot: progressed, controller_request_id: "comments-invalid-read",
      provider_turn_id: "comments-invalid-turn", capability_id: "revit_call_tool", classified_effect: "read",
      target_tokens: ["elementid:1380354", "id:1380354"],
      arguments: { method: "POST", path: "/revit/get-parameters", body: { elementIds: [1380354], parameterNames: ["Comments"] } } });
    settleAssignmentKernelOperationV2(invalid, { content: [], structuredContent: {
      schema: ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA, operation_result_v2: {
        schema: OPERATION_RESULT_V2_SCHEMA, result_id: `result-${invalid.operation_id}`, operation_id: invalid.operation_id,
        binding: invalid.binding, status: "failed_before_dispatch", dispatch_state: "not_dispatched", persistent_effect: "none",
        native_transaction_state: "not_applicable", authority: "operator-mcp-transport", result_schema_id: "operation-transport-failure/v2",
        observation_required: false, completed_at: "2026-09-05T20:48:20.000Z", error_code: "mcp_request_validation_failed",
        request_identity: invalid.request_identity, input_schema_gap: {
          schema: "revit-operator.operation-input-schema-gap/v2", gap_id: `input-schema:${invalid.operation_id}`,
          operation_id: invalid.operation_id, capability_id: invalid.capability_id,
          input_schema_id: "operator-native/POST:/revit/get-parameters/input/v1", input_schema_digest: "a".repeat(64),
          method: "POST", path: "/revit/get-parameters", request_signature: invalid.request_identity.request_signature,
          dispatch: false, effect: "none", issues: [{ field_path: "body.elementId", expected_type: "number", actual_type: "undefined",
            safe_correction_eligibility: "provider_corrected_arguments_required", correction_action: "provider_resubmit",
            expected_constraint: { kind: "json_type", type: "number" } }]
        }
      }
    } });
    const docParent = openAssignmentKernelOperationV2({ snapshot: progressed, controller_request_id: "comments-doc", provider_turn_id: "comments-doc-turn",
      capability_id: path.endsWith("tool-doc") ? "revit_tool_doc" : "revit_tool_examples", classified_effect: "discovery",
      arguments: { method: "POST", path: "/revit/get-parameters" } });
    const docChild = openAssignmentKernelChildOperationV2({ binding: docParent.binding, parent_operation_id: docParent.operation_id,
      child_ordinal: 0, operation_role: "child", classified_effect: "read", method: "POST", path,
      capability_id: `native:POST:${path}`, arguments: { method: "POST", path, body: { method: "POST", path: "/revit/get-parameters" } },
      fulfillment_role: "supporting_control", eligible_criterion_ids: [] });
    const state = getAssignmentKernelSnapshotV2(snapshot.current_binding.assignment_id)!;
    const child = state.operations[docChild.operation_id]!;
    assert.equal(child.purpose, "discovery");
    assert.equal(child.verification_of_operation_id, undefined);
    assert.deepEqual(child.eligible_criterion_ids, []);
    assert.equal(state.operations[applyLease.operation_id]!.verification_operation_ids.length, 0,
      "documentation must never masquerade as a successful postcondition readback");
  });
});

test("read after committed apply is canonically a verification operation", () => workspace(() => {
  const { snapshot } = setup("apply");
  const applyLease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "apply-request", provider_turn_id: "apply-turn",
    capability_id: "element.update", classified_effect: "apply", target_tokens: ["elementid:1478627", "id:1478627"], arguments: { value: "new" }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(
    applyLease,
    envelope(applyLease.operation_id, applyLease.binding, { updated: true }, "applied")
  ).snapshot;
  const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
  assert.equal(readyForVerification.criteria[readyForVerification.spec.criteria[0]!.criterion_id]?.status, "pass");
  assert.equal(readyForVerification.outcome, "active",
    "a passing task-result criterion must not terminalize an apply before postcondition verification");
  assert.ok(deriveProgressGapsV2(readyForVerification).some((gap) =>
    gap.kind === "verification_required" && gap.gap_id === `verification:${applyLease.operation_id}`));
  assert.equal(readyForVerification.work_unit_states["work-verification"], "pending");
  const verificationLease = openAssignmentKernelOperationV2({
    snapshot: readyForVerification, controller_request_id: "verify-request", provider_turn_id: "verify-turn",
    capability_id: "element.read", classified_effect: "read", target_tokens: ["elementid:1478627", "id:1478627"], arguments: { target_id: "1478627" }
  });
  assert.equal(verificationLease.purpose, "verification");
  assert.equal(verificationLease.requested_effect, "read");
  assert.equal(getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!
    .operations[verificationLease.operation_id]!.work_unit_id, "work-verification");
  assert.equal(getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!
    .operations[verificationLease.operation_id]!.verification_of_operation_id, applyLease.operation_id);
  assert.equal(getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!
    .operations[applyLease.operation_id]!.target.target_id, "id:1478627");
  markAssignmentKernelOperationDispatchStartedV2(verificationLease);
  const verificationPayload = { elementId: 1478627, value: "new" };
  assert.throws(() => settleAssignmentKernelOperationV2(
    verificationLease,
    envelope(verificationLease.operation_id, verificationLease.binding, verificationPayload),
    undefined,
    {
      schema: "revit-operator.teammate-verification-assertion/v2",
      operation_id: verificationLease.operation_id,
      action_id: "mcp:verification-readback",
      mode: "target_bound_readback",
      evidence_sha256: `sha256:${"a".repeat(64)}`
    }
  ), /assignment_kernel_v2_trusted_verification_evidence_mismatch/,
  "a controller assertion must not mint proof for different Observation bytes");
  const contradictoryPayload = { elementId: 1478627, value: "old" };
  assert.throws(() => settleAssignmentKernelOperationV2(
    verificationLease,
    envelope(verificationLease.operation_id, verificationLease.binding, contradictoryPayload),
    undefined,
    {
      schema: "revit-operator.teammate-verification-assertion/v2",
      operation_id: verificationLease.operation_id,
      action_id: "mcp:verification-readback",
      mode: "target_bound_readback",
      evidence_sha256: `sha256:${hash(contradictoryPayload)}`
    }
  ), /assignment_kernel_v2_trusted_verification_postcondition_not_satisfied/,
  "a verifier assertion may cite exact bytes but cannot override contradictory postcondition semantics");
  const verified = settleAssignmentKernelOperationV2(
    verificationLease,
    envelope(verificationLease.operation_id, verificationLease.binding, verificationPayload),
    undefined,
    {
      schema: "revit-operator.teammate-verification-assertion/v2",
      operation_id: verificationLease.operation_id,
      action_id: "mcp:verification-readback",
      mode: "target_bound_readback",
      evidence_sha256: `sha256:${hash(verificationPayload)}`
    }
  );
  assert.ok(verified.observation?.facts.some((fact) => fact.fact_id === "verification.postcondition_satisfied"
    && fact.fact_class === "verification" && fact.value === true));
  assert.equal(verified.snapshot.outcome, "complete");
  assert.equal(verified.snapshot.work_unit_states["work-verification"], "complete");
  const terminal = advanceAssignmentKernelProgressV2({ binding: verified.snapshot.current_binding }).snapshot;
  assert.equal(terminal.terminal, true);
  const goal = getGoal(snapshot.spec.binding.assignment_id)!;
  const packet = generateVerifiedWorkPacketFromKernelV2(goal, terminal, null);
  assert.equal(packet.trust_presentation.overall, "independently_verified");
  assert.equal(packet.actions.find(action => action.attempt_id === applyLease.operation_id)?.verification.state, "passed");
  assert.equal(packet.actions.find(action => action.attempt_id === verificationLease.operation_id)?.verification.state, "passed");

  // A read succeeded and retained bytes in these neighboring cases, but it did
  // not establish proof for this applied operation.
  for (const missingProof of ["no_postcondition_fact", "wrong_applied_operation", "missing_forward_link", "unsettled_read",
    "input_invalidated", "later_overlapping_write", "native_hash_mismatch", "rebound_document", "missing_apply_time"] as const) {
    const altered = structuredClone(terminal);
    const read = altered.operations[verificationLease.operation_id]!;
    if (missingProof === "no_postcondition_fact") {
      for (const id of read.observation_ids) altered.observations[id]!.facts = altered.observations[id]!.facts
        .filter(fact => fact.fact_id !== "verification.postcondition_satisfied");
    } else if (missingProof === "wrong_applied_operation") read.verification_of_operation_id = "different-apply";
    else if (missingProof === "missing_forward_link") altered.operations[applyLease.operation_id]!.verification_operation_ids = [];
    else if (missingProof === "unsettled_read") read.settlement_state = "awaiting_result";
    else if (missingProof === "input_invalidated") altered.input_invalidated_operation_ids = [applyLease.operation_id];
    else if (missingProof === "native_hash_mismatch") altered.observations[read.observation_ids[0]!]!.raw_payload_hash = "sha256:other-native-bytes";
    else if (missingProof === "rebound_document") altered.current_binding = { ...altered.current_binding, document_fingerprint: "other-document" };
    else if (missingProof === "missing_apply_time") altered.operations[applyLease.operation_id]!.result!.completed_at = "";
    else {
      const prior = altered.operations[applyLease.operation_id]!;
      Object.assign(altered.operations, { later: { ...structuredClone(prior), operation_id: "later", verification_operation_ids: [],
        result: { ...prior.result!, completed_at: new Date(Date.parse(read.result!.completed_at) + 1000).toISOString() } } });
    }
    const incomplete = generateVerifiedWorkPacketFromKernelV2(goal, altered, null);
    assert.equal(incomplete.trust_presentation.overall, "uncertain_or_missing", missingProof);
    assert.equal(incomplete.status, "complete_with_issues", missingProof);
    assert.notEqual(incomplete.actions.find(action => action.attempt_id === applyLease.operation_id)?.verification.state, "passed", missingProof);
    assert.notEqual(incomplete.actions.find(action => action.attempt_id === verificationLease.operation_id)?.verification.state, "passed", missingProof);
    assert.ok(incomplete.issues.some(issue => issue.affected_attempt_ids.includes(applyLease.operation_id)), missingProof);
  }
}));

test("blocked after applied edit and failed readback keeps packet trust uncertain despite a passing criterion", () => workspace(() => {
  const { goal, snapshot } = setup("apply");
  const apply = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "packet-apply", provider_turn_id: "packet-apply-turn",
    capability_id: "element.update", classified_effect: "apply", target_tokens: ["id:1478627"], arguments: { value: "new" }
  });
  markAssignmentKernelOperationDispatchStartedV2(apply);
  settleAssignmentKernelOperationV2(apply, envelope(apply.operation_id, apply.binding, { updated: true }, "applied"));
  const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
  assert.equal(ready.criteria[ready.spec.criteria[0]!.criterion_id]?.status, "pass");
  const read = openAssignmentKernelOperationV2({
    snapshot: ready, controller_request_id: "packet-readback", provider_turn_id: "packet-readback-turn",
    capability_id: "element.read", classified_effect: "read", target_tokens: ["id:1478627"], arguments: { target_id: "1478627" }
  });
  markAssignmentKernelOperationDispatchStartedV2(read);
  failAssignmentKernelOperationV2(read, new Error("native_host_busy_before_readback"), "dispatching");
  const blocked = settleAssignmentKernelExecutionFailureV2({
    binding: apply.binding, failure_id: "packet-readback-interrupted", error_class: "transport", phase: "provider_turn"
  }).snapshot;
  assert.equal(blocked.terminal, true);
  assert.equal(blocked.outcome, "blocked");
  const packet = generateVerifiedWorkPacketFromKernelV2(getGoal(goal.id)!, blocked, null);
  assert.equal(packet.status, "blocked_truthfully");
  assert.equal(packet.acceptance_criteria[0]!.status, "pass", "retain the canonical fact evaluation without promoting task completion");
  assert.equal(packet.trust_presentation.overall, "uncertain_or_missing");
  const appliedRow = packet.actions.find(action => action.attempt_id === apply.operation_id)!;
  assert.equal(appliedRow.effect.state, "applied");
  assert.equal(appliedRow.verification.state, "inconclusive");
  assert.equal(packet.actions.find(action => action.attempt_id === read.operation_id)?.verification.state, "inconclusive");
  assert.ok(packet.issues.some(issue => issue.kind === "verification_uncertainty" && issue.affected_attempt_ids.includes(apply.operation_id)));
  const markdown = renderVerifiedWorkPacketMarkdown(packet);
  assert.match(markdown, /\*\*Blocked Truthfully\*\*/);
  assert.match(markdown, /Acceptance evidence: \[uncertain \/ missing\]/);
  assert.match(markdown, /Other changes not assessed\. No collateral checks were recorded\./);
  assert.doesNotMatch(markdown, /\*\*Requested result verified\*\*/);
  assert.match(markdown, /This change was applied, but no successful linked readback proves its postcondition/);
}));

test("authoritative affected identity from a targetless create binds its verification read", () => workspace(() => {
  const { snapshot } = setup("apply");
  const applyLease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "create-with-native-target",
    provider_turn_id: "create-turn",
    capability_id: "revit_call_tool",
    classified_effect: "apply",
    arguments: {
      method: "POST",
      path: "/revit/create-text-note",
      body: { text: "Created by bounded verification test", apply: true }
    }
  });
  assert.equal(getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!
    .operations[applyLease.operation_id]!.target.target_id, undefined);
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const appliedEnvelope = envelope(
    applyLease.operation_id,
    applyLease.binding,
    { createdElementId: 4242, text: "Created by bounded verification test" },
    "applied"
  );
  (appliedEnvelope.structuredContent.operation_result_v2 as any).affected_target_identities = ["element_id:4242"];
  const applied = settleAssignmentKernelOperationV2(applyLease, appliedEnvelope).snapshot;
  assert.deepEqual(applied.operations[applyLease.operation_id]!.result?.affected_target_identities, ["element_id:4242"]);
  const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;

  assertSupportingRead(openAssignmentKernelOperationV2({
    snapshot: readyForVerification,
    controller_request_id: "wrong-created-target-read",
    provider_turn_id: "verification-turn",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    target_tokens: ["id:9999"],
    arguments: { method: "POST", path: "/revit/find-text-notes", body: { elementIds: [9999] } }
  }));

  const verificationLease = openAssignmentKernelOperationV2({
    snapshot: readyForVerification,
    controller_request_id: "created-target-read",
    provider_turn_id: "verification-turn",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    target_tokens: ["elementid:4242", "id:4242"],
    arguments: { method: "POST", path: "/revit/find-text-notes", body: { elementIds: [4242] } }
  });
  assert.equal(getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!
    .operations[verificationLease.operation_id]!.verification_of_operation_id, applyLease.operation_id);
}));

test("duplicated view creation receipts bind the new view even when the request names the source plan", () => {
  for (const [carriesCreatedIdentity, observedId] of [[false, 1542917], [null, 1542917], [true, 9999], [true, 1542917]] as const) workspace(() => {
    const { snapshot } = setup("apply");
    const copy = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "duplicate-L4", provider_turn_id: "copy-turn",
      capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1363433", "viewid:1363433"],
      arguments: { method: "POST", path: "/revit/duplicate-view", body: { viewId: 1363433, newName: "M-COORDINATION COPY", withDetailing: true } } });
    markAssignmentKernelOperationDispatchStartedV2(copy);
    const native = envelope(copy.operation_id, copy.binding, { success: true, viewId: 1542917, sourceViewId: 1363433,
      name: "M-COORDINATION COPY", withDetailing: true }, "applied");
    if (carriesCreatedIdentity !== null) native.structuredContent.operation_result_v2.affected_target_identities = carriesCreatedIdentity ? ["element_id:1542917", "element_id:1542918"] : [];
    else delete native.structuredContent.operation_result_v2.affected_target_identities;
    settleAssignmentKernelOperationV2(copy, native);
    const ready = advanceAssignmentKernelProgressV2({ binding: copy.binding }).snapshot;
    const openRead = (id: number, foreign?: number) => {
      const operation = { capability_id: "revit_call_tool", method: "POST", path: "/revit/view-owned-detailing" };
      const body = { viewIds: [1363433, id, ...(foreign ? [foreign] : [])] };
      return openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: `verify-${id}-${foreign ?? "exact"}`, provider_turn_id: "verify-copy",
        capability_id: "revit_call_tool", classified_effect: "read",
        target_tokens: operationTargetSelectorV2({ operation, value: body }).principal_target_tokens,
        arguments: { ...operation, body } });
    };
    assertSupportingRead(openRead(9999));
    assertSupportingRead(openRead(1363433));
    assertSupportingRead(openRead(1542917, 9999));
    if (!carriesCreatedIdentity) {
      // Exact retained UI failure: commit is known, but new-view reads cannot bind.
      assertSupportingRead(openRead(1542917));
      return;
    }
    const read = openRead(1542917);
    assert.equal(read.purpose, "verification", JSON.stringify({ input: ready.operations[copy.operation_id]!.input,
      affected: ready.operations[copy.operation_id]!.result?.affected_target_identities,
      read: getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!.operations[read.operation_id] }));
    markAssignmentKernelOperationDispatchStartedV2(read);
    const owned = (id: number, elementId: number) => ({ view: { id, name: id === 1363433 ? "L4" : "M-COORDINATION COPY", viewType: "FloorPlan" },
      totalOwnedCount: 1, returnedCount: 1, annotationCount: 1, truncated: false, unreadableCount: 0,
      unclassifiedCount: 0, incompleteTextCount: 0, incompleteSignatureCount: 0, itemsComplete: true,
      items: [{ elementId, ownerViewId: id, isAnnotation: true, semanticSignature: `sha256:${"a".repeat(64)}`, semanticSignatureComplete: true }] });
    const verified = settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding,
      { schema: "revit-operator.view-owned-detailing/v1", scope: "exact_owner_view", requestedViewIds: [1363433, observedId], viewsComplete: true,
        views: [owned(1363433, 11), owned(observedId, 22)] })).snapshot;
    assert.equal(verified.operations[read.operation_id]!.verification_of_operation_id, copy.operation_id);
    assert.equal(Object.values(verified.observations).filter(item => item.operation_id === read.operation_id)
      .some(item => item.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied" && fact.value === true)), observedId === 1542917);
    assert.equal(Object.values(verified.operations).filter(op => op.requested_effect === "apply").length, 1);
    if (observedId === 1542917) {
      assert.deepEqual(retainWorkPlanInspectionV2(verified, [read.operation_id]).target_ids, ["element_id:1542917"],
        "the complete native copied-view inventory must count as fresh inspection coverage of the created view");
      const untrusted = structuredClone(verified);
      (untrusted.operations[read.operation_id]!.result as any).authority = "model";
      assert.throws(() => retainWorkPlanInspectionV2(untrusted, [read.operation_id]), /work_plan_inspection/);
      const wrongTarget = structuredClone(verified);
      (wrongTarget.operations[read.operation_id]!.target as any).target_id = "id:1542918";
      assert.throws(() => retainWorkPlanInspectionV2(wrongTarget, [read.operation_id]), /work_plan_inspection/);
    } else {
      assert.throws(() => retainWorkPlanInspectionV2(verified, [read.operation_id]), /work_plan_inspection/,
        "a wrong created-view identity cannot close copied-view inspection");
    }
  });
});

test("C60 copied-view inspection closes a declared plan only from the paired native detailing read", () => workspace(() => {
  const { goal, snapshot } = setup("apply", "Make a coordination copy of this plan, including its annotations. Call it M-COORDINATION COPY.");
  manageAssignmentWorkPlan({ binding: snapshot.current_binding, action: "declare", declaration: { items: [
    { item_id: "copy", kind: "edit", description: "Copy L4 with detailing", source_basis: "Active Revit plan and requested name" },
    { item_id: "inspect", kind: "inspection", depends_on: ["copy"], description: "Inspect copied detailing", source_basis: "Fresh owner-view inventory" }
  ], assumptions: [] } });
  const planned = getAssignmentKernelSnapshotV2(goal.id)!;
  const copy = openAssignmentKernelOperationV2({ snapshot: planned, controller_request_id: "copy", provider_turn_id: "copy",
    capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1363433"],
    arguments: { method: "POST", path: "/revit/duplicate-view", body: { viewId: 1363433, newName: "M-COORDINATION COPY", withDetailing: true } } });
  markAssignmentKernelOperationDispatchStartedV2(copy);
  const commit = envelope(copy.operation_id, copy.binding, { success: true, viewId: 1542917, sourceViewId: 1363433,
    name: "M-COORDINATION COPY", withDetailing: true }, "applied");
  commit.structuredContent.operation_result_v2.affected_target_identities = ["element_id:1542917"];
  settleAssignmentKernelOperationV2(copy, commit);
  const afterApply = advanceAssignmentKernelProgressV2({ binding: copy.binding }).snapshot;
  const read = openAssignmentKernelOperationV2({ snapshot: afterApply, controller_request_id: "inspect", provider_turn_id: "inspect",
    capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1363433", "id:1542917"],
    arguments: { method: "POST", path: "/revit/view-owned-detailing", body: { viewIds: [1363433, 1542917] } },
    opened_at: new Date(Date.now() + 1000).toISOString() });
  markAssignmentKernelOperationDispatchStartedV2(read);
  const owned = (id: number, elementId: number) => ({ view: { id, name: id === 1363433 ? "L4" : "M-COORDINATION COPY", viewType: "FloorPlan" },
    totalOwnedCount: 1, returnedCount: 1, annotationCount: 1, truncated: false, unreadableCount: 0,
    unclassifiedCount: 0, incompleteTextCount: 0, incompleteSignatureCount: 0, itemsComplete: true,
    items: [{ elementId, ownerViewId: id, isAnnotation: true, semanticSignature: `sha256:${"a".repeat(64)}`, semanticSignatureComplete: true }] });
  settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding,
    { schema: "revit-operator.view-owned-detailing/v1", scope: "exact_owner_view", requestedViewIds: [1363433, 1542917], viewsComplete: true,
      views: [owned(1363433, 11), owned(1542917, 22)] }));
  const beforeClosure = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(beforeClosure.outcome, "active");
  assert.ok(manageAssignmentWorkPlan({ binding: copy.binding, action: "status" }).available_inspection_operations.items
    .some((item: any) => item.operation_id === read.operation_id));
  manageAssignmentWorkPlan({ binding: copy.binding, action: "complete", item_id: "copy", operation_ids: [copy.operation_id] });
  const completed = manageAssignmentWorkPlan({ binding: copy.binding, action: "complete", item_id: "inspect", operation_ids: [read.operation_id] });
  assert.equal(completed.outcome, "complete");
  assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.terminal, true);
}));

test("sheet and view creation bind verification to native-created identities without replaying creation", () => {
  for (const route of ["/revit/duplicate-sheet", "/revit/create-sheet", "/revit/create-view", "/revit/create-drafting-view"]) workspace(() => {
    const isSheet = route.endsWith("sheet");
    const { snapshot } = setup("apply");
    const create = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "sheet-view-create", provider_turn_id: "creation-turn",
      capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1420963"],
      arguments: { method: "POST", path: route, body: route === "/revit/duplicate-sheet"
        ? { sourceSheetId: 1420963, option: "views_and_detailing", newNumber: "TEMP-M000", newName: "Cover Sheet - Working Copy" }
        : route === "/revit/create-sheet" ? { name: "Cover Sheet - Working Copy", number: "TEMP-M000" }
          : route === "/revit/create-drafting-view" ? { name: "Working Draft", allowExisting: false }
            : { action: "create_floor_plan", name: "Working Draft", levelName: "L2", discipline: "Mechanical" } } });
    markAssignmentKernelOperationDispatchStartedV2(create);
    const native = envelope(create.operation_id, create.binding, { ok: true, applied: true, verified: true,
      ...(isSheet ? { sheet: { id: 1542977, number: "TEMP-M000", name: "COVER SHEET - WORKING COPY" } }
        : { viewId: 1542977, name: "Working Draft", created: true }) }, "applied");
    native.structuredContent.operation_result_v2.affected_target_identities = ["element_id:1542977", "element_id:1542978"];
    settleAssignmentKernelOperationV2(create, native);
    const ready = advanceAssignmentKernelProgressV2({ binding: create.binding }).snapshot;
    const readNew = (id: number) => openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: `verify-created-${id}`, provider_turn_id: "verify-created",
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: [`id:${id}`],
      arguments: route === "/revit/create-view"
        ? { method: "POST", path: "/revit/visibility", body: { action: "get", viewId: id } }
        : { method: "POST", path: "/revit/get-parameters", body: { elementIds: [id], names: isSheet ? ["Sheet Number", "Sheet Name"] : ["View Name"] } } });
    assertSupportingRead(readNew(9999));
    const read = readNew(1542977);
    const stored = getAssignmentKernelSnapshotV2(create.binding.assignment_id)!;
    assert.equal(stored.operations[read.operation_id]!.verification_of_operation_id, create.operation_id);
    assert.equal(Object.values(stored.operations).filter(op => op.requested_effect === "apply").length, 1);
    markAssignmentKernelOperationDispatchStartedV2(read);
    const verified = settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding,
      route === "/revit/create-view"
        ? { status: "Ok", action: "get", dryRun: false, view: { id: 1542977, name: "Working Draft",
            viewType: "FloorPlan", isTemplate: false, levelId: 9946, levelName: "L2", discipline: "Mechanical" } }
        : { items: [{ id: 1542977, parameters: isSheet
        ? { "Sheet Number": "TEMP-M000", "Sheet Name": "COVER SHEET - WORKING COPY" }
        : { "View Name": "Working Draft" } }] })).snapshot;
    assert.ok(Object.values(verified.observations).filter(item => item.operation_id === read.operation_id)
      .some(item => item.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied" && fact.value === true)), route);
    assert.equal(Object.values(verified.operations).filter(op => op.requested_effect === "apply").length, 1);
  });
});

test("exact batch view rename survives restart and settles only from the renamed target readback", () => {
  for (const variant of ["exact", "wrong_id", "old_name", "echo"] as const) workspace(() => {
    const { goal, snapshot } = setup("apply");
    const name = "TEST LEVEL 2 HVAC COORDINATION";
    const apply = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "rename-view", provider_turn_id: "rename",
      capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:9948"],
      arguments: { method: "POST", path: "/revit/create-view", body: { action: "rename_batch", viewIds: [9948],
        findText: "L2", replaceText: name, exact: true, max: 1, dryRun: false } } });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const commit = envelope(apply.operation_id, apply.binding, { changed: [{ id: 9948, oldName: "L2", newName: name }] }, "applied");
    commit.structuredContent.operation_result_v2.affected_target_identities = ["id:9948"];
    settleAssignmentKernelOperationV2(apply, commit);
    __testOnlyResetGoalListCache();
    assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.operations[apply.operation_id]!.persistent_effect, "applied");
    const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: "read-renamed-view", provider_turn_id: "verify",
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:9948"],
      arguments: { method: "POST", path: "/revit/views", body: { action: "list", viewIds: [9948], includeTemplates: false, offset: 0, limit: 1 } } });
    markAssignmentKernelOperationDispatchStartedV2(read);
    const views = [{ id: variant === "wrong_id" ? 9949 : 9948, name: variant === "old_name" ? "L2" : name }];
    settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding,
      variant === "echo" ? { request: { views } } : { views }));
    const final = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    assert.equal(final.outcome === "complete", variant === "exact");
    assert.equal(Object.values(final.operations).filter(op => op.requested_effect === "apply").length, 1);
    assert.equal(final.operations[apply.operation_id]!.persistent_effect, "applied");
  });
});

test("drafting scale verification preserves the committed edit and requires complete target-bound summary", () => {
  const replay = JSON.parse(fs.readFileSync(path.resolve("test/fixtures/drafting-view-summary-readback.json"), "utf8"));
  for (const variant of ["retained", "repaired", "wrong_scale", "wrong_id"]) workspace(() => {
    const { snapshot } = setup("apply");
    const create = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "drafting-create", provider_turn_id: "create",
      capability_id: "revit_call_tool", classified_effect: "apply", arguments: replay.apply });
    markAssignmentKernelOperationDispatchStartedV2(create);
    const receipt = envelope(create.operation_id, create.binding,
      { created: true, viewId: 1542917, name: "OPERATOR HANDOFF CHECK", scale: 100, viewType: "DraftingView" }, "applied");
    receipt.structuredContent.operation_result_v2.affected_target_identities = ["element_id:1542917"];
    settleAssignmentKernelOperationV2(create, receipt);
    const ready = advanceAssignmentKernelProgressV2({ binding: create.binding }).snapshot;
    const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: "drafting-summary", provider_turn_id: "read",
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1542917"],
      arguments: { method: "POST", path: "/revit/get-element-summary", body: { elementIds: [1542917] } } });
    markAssignmentKernelOperationDispatchStartedV2(read);
    const payload = structuredClone(variant === "retained" ? replay.retained_read : replay.repaired_read);
    if (variant === "wrong_scale") payload.result[0].viewScale = 50;
    if (variant === "wrong_id") payload.result[0].id = 9999;
    const settled = settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding, payload)).snapshot;
    assert.equal(settled.operations[create.operation_id]!.result?.persistent_effect, "applied");
    assert.equal(Object.values(settled.operations).filter(op => op.requested_effect === "apply").length, 1);
    assert.equal(Object.values(settled.observations).filter(observation => observation.operation_id === read.operation_id)
      .some(observation => observation.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied" && fact.value === true)), variant === "repaired");
  });
});

test("operation admission cannot overtake retained evidence awaiting criterion evaluation", () => workspace(() => {
  const { goal, snapshot } = setup();
  const first = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "candidate49-first-quantify",
    provider_turn_id: "candidate49-provider-turn",
    capability_id: "inventory.read",
    classified_effect: "read",
    arguments: { categories: ["OST_DuctTerminal"], group_by: ["family", "type"] }
  });
  markAssignmentKernelOperationDispatchStartedV2(first);
  settleAssignmentKernelOperationV2(first, envelope(
    first.operation_id,
    first.binding,
    { total: 509, groups: [{ family: "A", type: "B", count: 509 }] }
  ));
  const retained = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(retained.criteria[retained.spec.criteria[0]!.criterion_id], undefined,
    "this regression deliberately captures the commit boundary before deterministic evaluation");
  assert.throws(() => openAssignmentKernelOperationV2({
    snapshot: retained,
    controller_request_id: "candidate49-redundant-quantify",
    provider_turn_id: "candidate49-provider-turn",
    capability_id: "inventory.read",
    classified_effect: "read",
    arguments: { categories: ["OST_DuctTerminal"], group_by: ["family", "type"], include_parameters: true }
  }), /criterion_evaluation_pending/,
  "an adapter may not bypass the deterministic evaluate-before-act decision");
  assert.equal(Object.keys(getAssignmentKernelSnapshotV2(goal.id)!.operations).length, 1);

  const progressed = advanceAssignmentKernelProgressV2({ binding: first.binding }).snapshot;
  assert.equal(progressed.criteria[progressed.spec.criteria[0]!.criterion_id]?.status, "pass");
  assert.equal(progressed.outcome, "complete");
}));

test("verification recovery re-derives the exact postcondition from durable apply input and readback", async () => {
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "revitoperator-kernel-v2-verification-recovery-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  __testOnlyResetGoalListCache();
  try {
    const { goal, snapshot } = setup("apply");
    const applyLease = openAssignmentKernelOperationV2({
      snapshot, controller_request_id: "apply-before-restart", provider_turn_id: "apply-turn",
      capability_id: "revit_call_tool", classified_effect: "apply",
      target_tokens: ["id:1478627"],
      arguments: { method: "POST", path: "/revit/replace-text-note", body: { elementId: 1478627, newText: "new durable value" } }
    });
    markAssignmentKernelOperationDispatchStartedV2(applyLease);
    const applied = settleAssignmentKernelOperationV2(
      applyLease,
      envelope(applyLease.operation_id, applyLease.binding, { elementId: 1478627, changed: true }, "applied")
    ).snapshot;
    const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
    assert.equal(readyForVerification.outcome, "active");
    const verificationLease = openAssignmentKernelOperationV2({
      snapshot: readyForVerification, controller_request_id: "verification-before-restart", provider_turn_id: "verification-turn",
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1478627"],
      arguments: { method: "GET", path: "/revit/find-text-notes", body: { elementIds: [1478627] } }
    });
    markAssignmentKernelOperationDispatchStartedV2(verificationLease);

    __testOnlyResetGoalListCache();
    let calls = 0;
    const recovered = await recoverAssignmentKernelOperationsV2({
      snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
      transport: "courier",
      runtime: {
        async callTool() {
          calls += 1;
          return envelope(verificationLease.operation_id, verificationLease.binding,
            { items: [{ elementId: 1478627, text: "new durable value" }] });
        }
      }
    });

    assert.equal(calls, 1);
    assert.equal(recovered.operations[verificationLease.operation_id]!.verification_of_operation_id, applyLease.operation_id);
    const observationId = recovered.operations[verificationLease.operation_id]!.observation_ids[0]!;
    assert.ok(recovered.observations[observationId]!.facts.some(fact =>
      fact.fact_id === "verification.postcondition_satisfied" && fact.fact_class === "verification" && fact.value === true));
  } finally {
    __testOnlyResetGoalListCache();
    if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Candidate 59 Revit TextNote readback normalizes native paragraph delimiters without weakening value verification", () => workspace(() => {
  const { snapshot } = setup("apply");
  const replacement = "ISSUE 04 - COORDINATION SET - 2026-08-09\nVERIFY AGAINST CURRENT SHEET INDEX";
  const applyLease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "candidate59-text-apply", provider_turn_id: "candidate59-apply-turn",
    capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1478627"],
    arguments: {
      method: "POST", path: "/revit/replace-text-note",
      body: { elementId: 1478627, newText: replacement, expectedOldText: "Chase for Electrical Conduit\r", apply: true }
    }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(
    applyLease,
    envelope(applyLease.operation_id, applyLease.binding, {
      status: "Applied", elementId: 1478627, before: "Chase for Electrical Conduit\r", after: replacement, changed: true
    }, "applied")
  ).snapshot;
  const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
  const verificationLease = openAssignmentKernelOperationV2({
    snapshot: readyForVerification,
    controller_request_id: "candidate59-text-readback",
    provider_turn_id: "candidate59-verification-turn",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    target_tokens: ["id:1478627"],
    arguments: { method: "POST", path: "/revit/find-text-notes", body: { elementId: 1478627, max: 1 } }
  });
  markAssignmentKernelOperationDispatchStartedV2(verificationLease);
  const verified = settleAssignmentKernelOperationV2(
    verificationLease,
    envelope(verificationLease.operation_id, verificationLease.binding, {
      ok: true,
      requestedElementIds: [1478627],
      exactElementFilterApplied: true,
      itemsComplete: true,
      items: [{ elementId: 1478627, text: replacement.replace(/\n/g, "\r") + "\r" }]
    })
  );
  assert.ok(verified.observation?.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"
    && fact.fact_class === "verification" && fact.value === true));
  assert.equal(verified.snapshot.outcome, "complete");
}));

test("Candidate 66 admits an incompatible summary as supporting without verifying the required TextNote value", () => workspace(() => {
  const { snapshot } = setup("apply");
  const replacement = "ISSUE 04 - COORDINATION SET - 2026-08-09\nVERIFY AGAINST CURRENT SHEET INDEX";
  const applyLease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "candidate66-text-apply",
    provider_turn_id: "candidate66-apply-turn",
    capability_id: "revit_call_tool",
    classified_effect: "apply",
    target_tokens: ["elementid:1478627", "id:1478627"],
    arguments: {
      method: "POST",
      path: "/revit/replace-text-note",
      body: { elementId: 1478627, newText: replacement, apply: true }
    }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(
    applyLease,
    envelope(applyLease.operation_id, applyLease.binding, {
      status: "Applied", elementId: 1478627, before: "Chase for Electrical Conduit\r", after: replacement, changed: true
    }, "applied")
  ).snapshot;
  const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;

  assertSupportingRead(openAssignmentKernelOperationV2({
    snapshot: readyForVerification,
    controller_request_id: "candidate66-incapable-summary-readback",
    provider_turn_id: "candidate66-verification-turn",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    target_tokens: ["elementid:1478627", "id:1478627"],
    arguments: {
      method: "POST",
      path: "/revit/get-element-summary",
      body: { elementIds: [1478627] }
    }
  }));
  const retained = getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!;
  assert.equal(Object.values(retained.operations).filter(operation => operation.fulfillment_role === "verification").length, 0,
    "an incapable read must not acquire verification ownership");
  const gap = deriveProgressGapsV2(retained).find(candidate => candidate.gap_id === `verification:${applyLease.operation_id}`);
  assert.ok(gap);
  const providerProgress = prepareCodexAssignmentProgressV2(retained.current_binding);
  assert.match(providerProgress.prompt, /Required semantic outputs: text_note\.value/);
  assert.match(providerProgress.prompt, /\/revit\/find-text-notes/);
}));

test("a successful verification read with the wrong value cannot mint a postcondition fact", () => workspace(() => {
  const { snapshot } = setup("apply");
  const applyLease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "wrong-value-apply", provider_turn_id: "wrong-value-apply-turn",
    capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1478627"],
    arguments: { method: "POST", path: "/revit/replace-text-note", body: { elementId: 1478627, newText: "expected" } }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(
    applyLease, envelope(applyLease.operation_id, applyLease.binding, { elementId: 1478627, changed: true }, "applied")
  ).snapshot;
  const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
  assert.equal(readyForVerification.outcome, "active");
  const verificationLease = openAssignmentKernelOperationV2({
    snapshot: readyForVerification, controller_request_id: "wrong-value-read", provider_turn_id: "wrong-value-read-turn",
    capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1478627"],
    arguments: { method: "GET", path: "/revit/find-text-notes", body: { elementIds: [1478627] } }
  });
  markAssignmentKernelOperationDispatchStartedV2(verificationLease);
  const settled = settleAssignmentKernelOperationV2(
    verificationLease,
    envelope(verificationLease.operation_id, verificationLease.binding, { items: [{ elementId: 1478627, text: "wrong" }] })
  );
  assert.ok(!settled.observation?.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"));
}));

test("a reviewed verification payload with the right value from the wrong target cannot mint a postcondition fact", () => workspace(() => {
  const { snapshot } = setup("apply");
  const applyLease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "wrong-target-apply", provider_turn_id: "wrong-target-apply-turn",
    capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1478627"],
    arguments: { method: "POST", path: "/revit/replace-text-note", body: { elementId: 1478627, newText: "expected" } }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(
    applyLease, envelope(applyLease.operation_id, applyLease.binding, { elementId: 1478627, changed: true }, "applied")
  ).snapshot;
  const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
  const verificationLease = openAssignmentKernelOperationV2({
    snapshot: readyForVerification, controller_request_id: "wrong-target-read", provider_turn_id: "wrong-target-read-turn",
    capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1478627"],
    arguments: { method: "POST", path: "/revit/find-text-notes", body: { elementId: 1478627, max: 1 } }
  });
  markAssignmentKernelOperationDispatchStartedV2(verificationLease);
  const settled = settleAssignmentKernelOperationV2(
    verificationLease,
    envelope(verificationLease.operation_id, verificationLease.binding, {
      ok: true,
      request: { elementId: 1478627 },
      items: [{ elementId: 9999, ownerViewId: 1363433, text: "expected" }]
    })
  );
  assert.ok(!settled.observation?.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"));
  assert.equal(settled.snapshot.outcome, "active");
  assert.ok(deriveProgressGapsV2(settled.snapshot).some(gap => gap.gap_id === `verification:${applyLease.operation_id}`));
}));

test("parameter verification requires the requested property on the exact native target", () => workspace(() => {
  const { snapshot } = setup("apply");
  const applyLease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "parameter-apply",
    provider_turn_id: "parameter-apply-turn",
    capability_id: "revit_call_tool",
    classified_effect: "apply",
    target_tokens: ["elementids:42", "id:42"],
    arguments: {
      method: "POST",
      path: "/revit/set-parameters",
      body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true }
    }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(
    applyLease,
    envelope(applyLease.operation_id, applyLease.binding, { elementId: 42, changed: true }, "applied")
  ).snapshot;
  const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;

  const wrongPropertyRead = openAssignmentKernelOperationV2({
    snapshot: readyForVerification,
    controller_request_id: "parameter-wrong-property-read",
    provider_turn_id: "parameter-verification-turn-1",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    target_tokens: ["elementids:42", "id:42"],
    arguments: {
      method: "POST",
      path: "/revit/get-parameters",
      body: { elementIds: [42], parameterNames: ["Manufacturer", "Comments"] }
    }
  });
  markAssignmentKernelOperationDispatchStartedV2(wrongPropertyRead);
  const notVerified = settleAssignmentKernelOperationV2(
    wrongPropertyRead,
    envelope(wrongPropertyRead.operation_id, wrongPropertyRead.binding, {
      items: [{ id: 42, parameters: { Manufacturer: "JOSAM", Comments: "WATTS" } }]
    })
  );
  assert.ok(!notVerified.observation?.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"));
  assert.equal(notVerified.snapshot.outcome, "active");

  const correctRead = openAssignmentKernelOperationV2({
    snapshot: notVerified.snapshot,
    controller_request_id: "parameter-correct-property-read",
    provider_turn_id: "parameter-verification-turn-2",
    capability_id: "revit_call_tool",
    classified_effect: "read",
    target_tokens: ["elementids:42", "id:42"],
    arguments: {
      method: "POST",
      path: "/revit/get-parameters",
      body: { elementIds: [42], parameterNames: ["Manufacturer"] }
    }
  });
  markAssignmentKernelOperationDispatchStartedV2(correctRead);
  const verified = settleAssignmentKernelOperationV2(
    correctRead,
    envelope(correctRead.operation_id, correctRead.binding, {
      items: [{ id: 42, parameters: { Manufacturer: "WATTS" } }]
    })
  );
  assert.ok(verified.observation?.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"));
  assert.equal(verified.snapshot.outcome, "complete");
}));

test("unit-formatted native parameter readback settles only the exact applied target", () => workspace(() => {
  const { snapshot } = setup("apply");
  const applyLease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "unit-parameter-apply", provider_turn_id: "unit-parameter-apply-turn",
    capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["elementids:42", "id:42"],
    arguments: { method: "POST", path: "/revit/set-parameter", body: { changes: [
      { elementId: 42, parameterName: "Supply Air Pressure Drop", value: "0.10 in-wg" }
    ], apply: true } }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(applyLease,
    envelope(applyLease.operation_id, applyLease.binding, { elementId: 42, changed: true }, "applied")
  ).snapshot;
  const ready = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
  const read = (state: typeof ready, id: number, turn: string) => {
    const lease = openAssignmentKernelOperationV2({
      snapshot: state, controller_request_id: `unit-parameter-${turn}`, provider_turn_id: turn,
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: [`id:${id}`],
      arguments: { method: "POST", path: "/revit/get-parameters", body: {
        elementIds: [id], names: ["Supply Air Pressure Drop"] } }
    });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const freshRead = envelope(lease.operation_id, lease.binding, {
      items: [{ id, parameters: { "Supply Air Pressure Drop": "7.5846432" },
        parameterDetails: [{ name: "Supply Air Pressure Drop", value: "7.5846432",
          valueString: "0.10 in-wg", storageType: "Double" }] }]
    });
    freshRead.structuredContent.operation_result_v2.completed_at = new Date(Date.parse(lease.opened_at)+1).toISOString();
    return settleAssignmentKernelOperationV2(lease, freshRead);
  };
  const unrelated = read(ready, 43, "unit-parameter-wrong-turn");
  assert.equal(unrelated.observation!.evidence_class, "control");
  assert.equal(unrelated.snapshot.outcome, "active");
  assert.deepEqual(unrelated.snapshot.operations[applyLease.operation_id]!.verification_operation_ids, []);
  const verified = read(ready, 42, "unit-parameter-right-turn");
  assert.ok(verified.observation?.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"));
  assert.equal(verified.snapshot.outcome, "complete");
}));

test("request echoes and metadata cannot impersonate an authoritative postcondition readback", () => workspace(() => {
  const { snapshot } = setup("apply");
  const applyLease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "echo-apply", provider_turn_id: "echo-apply-turn",
    capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1478627"],
    arguments: { method: "POST", path: "/revit/replace-text-note", body: { elementId: 1478627, newText: "expected" } }
  });
  markAssignmentKernelOperationDispatchStartedV2(applyLease);
  const applied = settleAssignmentKernelOperationV2(
    applyLease, envelope(applyLease.operation_id, applyLease.binding, { elementId: 1478627, changed: true }, "applied")
  ).snapshot;
  const readyForVerification = advanceAssignmentKernelProgressV2({ binding: applied.current_binding }).snapshot;
  assert.equal(readyForVerification.outcome, "active");
  const verificationLease = openAssignmentKernelOperationV2({
    snapshot: readyForVerification, controller_request_id: "echo-read", provider_turn_id: "echo-read-turn",
    capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1478627"],
    arguments: { method: "GET", path: "/revit/find-text-notes", body: { elementIds: [1478627] } }
  });
  markAssignmentKernelOperationDispatchStartedV2(verificationLease);
  const settled = settleAssignmentKernelOperationV2(
    verificationLease,
    envelope(verificationLease.operation_id, verificationLease.binding, {
      items: [{ elementId: 1478627, text: "wrong" }],
      metadata: { request: { body: { newText: "expected" } } }
    })
  );
  assert.ok(!settled.observation?.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"));
}));

test("restart resumes the same durable courier operation without opening or replaying a second operation", async () => {
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "revitoperator-kernel-v2-recovery-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  __testOnlyResetGoalListCache();
  try {
    const { goal, snapshot } = setup();
    const lease = openAssignmentKernelOperationV2({
      snapshot, controller_request_id: "lost-response", provider_turn_id: "turn-before-restart",
      capability_id: "inventory.read", classified_effect: "read", arguments: { category: "Air Terminals" }
    });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    __testOnlyResetGoalListCache();
    let calls = 0;
    const recovered = await recoverAssignmentKernelOperationsV2({
      snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
      transport: "courier",
      runtime: {
        async callTool(tool, args, binding) {
          calls += 1;
          assert.equal(tool, "inventory.read");
          assert.deepEqual(args, { category: "Air Terminals" });
          assert.equal(binding.assignmentKernelV2.operation_id, lease.operation_id);
          return envelope(lease.operation_id, lease.binding, { total: 1 });
        }
      }
    });
    assert.equal(calls, 1);
    assert.equal(Object.keys(recovered.operations).length, 1);
    assert.equal(recovered.operations[lease.operation_id]!.settlement_state, "settled");
    assert.equal(Object.values(recovered.observations)[0]!.operation_id, lease.operation_id);
  } finally {
    __testOnlyResetGoalListCache();
    if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("restart never replays a possibly dispatched direct apply and preserves unknown effect", async () => {
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "revitoperator-kernel-v2-direct-recovery-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  __testOnlyResetGoalListCache();
  try {
    const { goal, snapshot } = setup("apply");
    const lease = openAssignmentKernelOperationV2({
      snapshot, controller_request_id: "direct-lost", provider_turn_id: "direct-turn",
      capability_id: "element.update", classified_effect: "apply", arguments: { value: "new" }
    });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    let calls = 0;
    const recovered = await recoverAssignmentKernelOperationsV2({
      snapshot: getAssignmentKernelSnapshotV2(goal.id)!,
      transport: "direct",
      runtime: { async callTool() { calls += 1; throw new Error("must not run"); } }
    });
    assert.equal(calls, 0);
    assert.equal(recovered.operations[lease.operation_id]!.settlement_state, "settled");
    assert.equal(recovered.operations[lease.operation_id]!.persistent_effect, "unknown");
    assert.deepEqual(recovered.unresolved_unknown_operation_ids, [lease.operation_id]);
  } finally {
    __testOnlyResetGoalListCache();
    if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("V2 provider budget is durable resource truth and cannot terminalize an in-flight operation", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot, controller_request_id: "budget-call", provider_turn_id: "budget-turn",
    capability_id: "inventory.read", classified_effect: "read", arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  let interruptions = 0;
  const observe = assignmentKernelV2ModelReceiptObserver(lease.binding, () => { interruptions += 1; });
  for (let index = 0; index < ASSIGNMENT_ABSOLUTE_MODEL_CALL_LIMIT; index += 1) {
    observe({
      schema: "revit-operator.model-call-receipt.v1", call_id: `provider-${index}`, provider: "openai",
      route: "codex_agent", requested_model: "gpt-test", model: "gpt-test", reasoning_effort: "medium",
      started_at_utc: "2026-08-26T16:00:00.000Z", duration_ms: null, success: true,
      response_status: "completed", error_code: null,
      tokens: { input_tokens: null, cached_input_tokens: null, output_tokens: null, reasoning_output_tokens: null, total_tokens: null }
    });
  }
  const exhausted = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(exhausted.provider_call_ids.length, ASSIGNMENT_ABSOLUTE_MODEL_CALL_LIMIT);
  assert.equal(exhausted.provider_budget_exhausted, false,
    "reaching the cap stops new reasoning but must not pre-judge an admitted operation still in flight");
  assert.equal(exhausted.quiescent, false);
  assert.equal(exhausted.terminal, false);
  assert.equal(interruptions, 0,
    "the receipt observer must not interrupt before the current response's emitted items have drained");
  assert.equal(settleAssignmentKernelProviderBudgetAtQuiescenceV2(lease.binding)?.terminal, false);

  failAssignmentKernelOperationV2(lease, new Error("provider interrupted at hard cap"), "dispatching");
  const terminal = settleAssignmentKernelProviderBudgetAtQuiescenceV2(lease.binding)!;
  assert.equal(terminal.quiescent, true);
  assert.equal(terminal.outcome, "failed");
  assert.equal(terminal.provider_budget_exhausted, true);
  assert.equal(terminal.terminal, true);
  assert.equal(terminal.terminal_reason, "absolute_model_call_limit_reached");
}));

test("provider cap cannot invalidate a successful final admitted operation", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "budget-final-success",
    provider_turn_id: "budget-final-turn",
    capability_id: "inventory.read",
    classified_effect: "read",
    arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const observe = assignmentKernelV2ModelReceiptObserver(lease.binding, () => {});
  for (let index = 0; index < ASSIGNMENT_ABSOLUTE_MODEL_CALL_LIMIT; index += 1) {
    observe({
      schema: "revit-operator.model-call-receipt.v1",
      call_id: `provider-final-success-${index}`,
      provider: "openai",
      route: "codex_agent",
      requested_model: "gpt-test",
      model: "gpt-test",
      reasoning_effort: "medium",
      started_at_utc: "2026-08-26T16:00:00.000Z",
      duration_ms: null,
      success: true,
      response_status: "completed",
      error_code: null,
      tokens: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0, total_tokens: 2 }
    });
  }
  assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.provider_budget_exhausted, false);
  settleAssignmentKernelOperationV2(lease, envelope(
    lease.operation_id,
    lease.binding,
    { result: "authoritative" }
  ));
  const terminal = settleAssignmentKernelProviderBudgetAtQuiescenceV2(lease.binding)!;
  assert.equal(terminal.terminal, true);
  assert.equal(terminal.outcome, "complete");
  assert.equal(terminal.provider_budget_exhausted, false);
  assert.equal(terminal.provider_call_ids.length, ASSIGNMENT_ABSOLUTE_MODEL_CALL_LIMIT);
}));

test("Candidate 67 final permitted provider response can dispatch its returned operation before budget settlement", () => workspace(() => {
  const { goal, snapshot } = setup();
  let stops = 0;
  const recorder = createAssignmentKernelV2ModelReceiptRecorder({
    binding: snapshot.current_binding,
    admission_snapshot: snapshot,
    onStop: () => { stops += 1; }
  });
  for (let index = 0; index < DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2.max_reasoning_turns; index += 1) {
    recorder.observe({
      schema: "revit-operator.model-call-receipt.v1",
      call_id: `candidate67-provider-${index}`,
      provider: "openai",
      route: "codex_agent",
      requested_model: "gpt-test",
      model: "gpt-test",
      reasoning_effort: "medium",
      started_at_utc: "2026-09-03T21:11:23.378Z",
      duration_ms: null,
      success: true,
      response_status: "completed",
      error_code: null,
      tokens: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0, total_tokens: 2 },
      turn_id: "candidate67-provider-turn"
    });
  }

  const responseComplete = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(responseComplete.provider_call_ids.length, DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2.max_reasoning_turns);
  assert.equal(responseComplete.terminal, false, "the receipt precedes processing of the operation item returned by that response");
  assert.equal(responseComplete.progress_blocker, undefined);
  assert.equal(stops, 0, "the final permitted response must drain its already-produced output before the turn is stopped");

  const lease = openAssignmentKernelOperationV2({
    snapshot: responseComplete,
    controller_request_id: "candidate67-final-response-operation",
    provider_turn_id: "candidate67-provider-turn",
    capability_id: "inventory.read",
    classified_effect: "read",
    arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const settled = settleAssignmentKernelOperationV2(lease, envelope(
    lease.operation_id,
    lease.binding,
    { result: "authoritative-from-final-permitted-response" }
  ));
  recordAssignmentProgressEpochV2({
    before: responseComplete,
    after: settled.snapshot,
    stated_gap_ids: deriveProgressGapsV2(responseComplete).map((gap) => gap.gap_id),
    admitted_operation_ids: [lease.operation_id]
  });
  const terminal = advanceAssignmentKernelProgressV2({ binding: lease.binding }).snapshot;
  assert.equal(terminal.terminal, true);
  assert.equal(terminal.outcome, "complete");
  assert.equal(terminal.provider_call_ids.length, DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2.max_reasoning_turns);
}));

test("late provider receipt evaluates an already-retained Observation instead of admitting another reasoning turn", () => workspace(() => {
  const { goal, snapshot } = setup();
  const lease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "late-provider-receipt",
    provider_turn_id: "turn-late-receipt",
    capability_id: "inventory.read",
    classified_effect: "read",
    arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const settled = settleAssignmentKernelOperationV2(lease, envelope(
    lease.operation_id,
    lease.binding,
    { result: "authoritative" }
  ));
  const epoch = recordAssignmentProgressEpochV2({
    before: snapshot,
    after: settled.snapshot,
    stated_gap_ids: deriveProgressGapsV2(snapshot).map(gap => gap.gap_id),
    admitted_operation_ids: [lease.operation_id]
  });
  assert.equal(epoch.terminal, false);
  assert.equal(Object.keys(epoch.criteria).length, 0);

  let stops = 0;
  assignmentKernelV2ModelReceiptObserver(lease.binding, () => { stops += 1; })({
    schema: "revit-operator.model-call-receipt.v1",
    call_id: "provider-late-receipt",
    provider: "openai",
    route: "codex_agent",
    requested_model: "gpt-test",
    model: "gpt-test",
    reasoning_effort: "medium",
    started_at_utc: "2026-08-26T16:00:00.000Z",
    duration_ms: null,
    success: true,
    response_status: "completed",
    error_code: null,
    tokens: {
      input_tokens: 100,
      cached_input_tokens: 0,
      output_tokens: 20,
      reasoning_output_tokens: 5,
      total_tokens: 120
    },
    turn_id: "turn-late-receipt"
  });
  const terminal = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(terminal.terminal, true);
  assert.equal(terminal.outcome, "complete");
  assert.equal(stops, 1);
  const provider = terminal.provider_calls["provider-late-receipt"]!;
  assert.equal(provider.controller_turn_id, "turn-late-receipt");
  assert.equal(provider.dispatched_at, provider.admitted_at);
  assert.equal(provider.response_started_at, provider.admitted_at);
  assert.equal(provider.usage?.total_tokens, 120);
}));

test("Candidate 46 provider receipt cannot be overtaken by terminal settlement", () => workspace(() => {
  const { goal, snapshot } = setup();
  const barrier = beginAssignmentKernelTerminalBarrierV2({
    binding: snapshot.current_binding,
    barrier_id: "candidate46-provider-turn"
  });
  try {
    const recorder = createAssignmentKernelV2ModelReceiptRecorder({
      binding: snapshot.current_binding,
      admission_snapshot: snapshot,
      onStop: () => {}
    });
    for (let index = 1; index <= 4; index += 1) {
      recorder.observe({
        schema: "revit-operator.model-call-receipt.v1",
        call_id: `candidate46-prior-${index}`,
        provider: "openai",
        route: "codex_agent",
        requested_model: "gpt-test",
        model: "gpt-test",
        reasoning_effort: "medium",
        started_at_utc: "2026-09-02T00:46:17.390Z",
        duration_ms: null,
        success: true,
        response_status: "completed",
        error_code: null,
        tokens: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 2, reasoning_output_tokens: 1, total_tokens: 12 },
        turn_id: "candidate46-turn"
      });
    }

    const beforeOperation = getAssignmentKernelSnapshotV2(goal.id)!;
    const lease = openAssignmentKernelOperationV2({
      snapshot: beforeOperation,
      controller_request_id: "candidate46-quantify",
      provider_turn_id: "candidate46-turn",
      capability_id: "inventory.read",
      classified_effect: "read",
      arguments: {}
    });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const settled = settleAssignmentKernelOperationV2(lease, envelope(
      lease.operation_id,
      lease.binding,
      { result: "authoritative" }
    ));
    const epoch = recordAssignmentProgressEpochV2({
      before: beforeOperation,
      after: settled.snapshot,
      stated_gap_ids: deriveProgressGapsV2(beforeOperation).map(gap => gap.gap_id),
      admitted_operation_ids: [lease.operation_id]
    });
    const candidate = advanceAssignmentKernelProgressV2({ binding: epoch.current_binding });
    assert.equal(candidate.snapshot.outcome, "complete");
    assert.equal(candidate.snapshot.terminal, false,
      "terminal commit must wait for receipts from the active provider turn");

    const currentReceipt = {
      schema: "revit-operator.model-call-receipt.v1" as const,
      call_id: "candidate46-current-response",
      provider: "openai" as const,
      route: "codex_agent" as const,
      requested_model: "gpt-test",
      model: "gpt-test",
      reasoning_effort: "medium" as const,
      started_at_utc: "2026-09-02T00:46:17.390Z",
      duration_ms: null,
      success: true,
      response_status: "completed",
      error_code: null,
      tokens: { input_tokens: 33_175, cached_input_tokens: 20_000, cache_write_input_tokens: 5_000, output_tokens: 92, reasoning_output_tokens: 10, total_tokens: 33_267 },
      turn_id: "candidate46-turn"
    };
    // Simulate a delayed raw-response notification: the end-of-turn ledger is
    // the independent second sink and must recover the receipt exactly once.
    const originalRename = fs.renameSync;
    let transientRenameAttempts = 0;
    try {
      fs.renameSync = ((source: fs.PathLike, destination: fs.PathLike) => {
        if (String(destination).endsWith("goal.json") && transientRenameAttempts++ === 0) {
          const error = new Error("transient goal destination sharing violation") as NodeJS.ErrnoException;
          error.code = "EPERM";
          throw error;
        }
        return originalRename(source, destination);
      }) as typeof fs.renameSync;
      recorder.reconcile([currentReceipt]);
      assert.ok(transientRenameAttempts >= 2);
    } finally {
      fs.renameSync = originalRename;
    }
    const retained = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(retained.provider_call_ids.length, 5);
    assert.ok(retained.provider_calls[currentReceipt.call_id]);
    assert.equal(retained.provider_calls[currentReceipt.call_id]!.usage!.cached_input_tokens, 20_000);
    assert.equal(retained.provider_calls[currentReceipt.call_id]!.usage!.cache_write_input_tokens, 5_000);
    recorder.reconcile([currentReceipt]);
    assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.provider_call_ids.length, 5);
    assert.throws(() => recorder.reconcile([{ ...currentReceipt, tokens: { ...currentReceipt.tokens, cache_write_input_tokens: 5_001 } }]), /provider_receipt_conflict/);
    assert.equal(retained.terminal, false);
    assert.throws(() => openAssignmentKernelOperationV2({
      snapshot: retained,
      controller_request_id: "candidate46-obsolete-follow-up",
      provider_turn_id: "candidate46-turn",
      capability_id: "inventory.read",
      classified_effect: "read",
      arguments: {}
    }), /operation_admission_after_terminal_outcome/,
    "a receipt-complete but barrier-delayed terminal outcome cannot admit more work");
    assert.throws(() => recorder.reconcile([{
      ...currentReceipt,
      tokens: { ...currentReceipt.tokens, total_tokens: currentReceipt.tokens.total_tokens + 1 }
    }]), /provider_receipt_conflict/,
    "a duplicate response identity with different usage must fail closed");
  } finally {
    endAssignmentKernelTerminalBarrierV2(barrier);
  }
  const terminal = advanceAssignmentKernelProgressV2({ binding: snapshot.current_binding }).snapshot;
  assert.equal(terminal.terminal, true);
  assert.equal(terminal.outcome, "complete");
  assert.equal(terminal.provider_call_ids.length, 5);
  const packet = listVerifiedWorkPackets(goal.id).at(-1);
  assert.equal(packet?.performance.model_calls, 5,
    "terminal artifacts must be generated from the receipt-complete snapshot");
}));

test("terminal barriers are exclusive per request and all independent provider turns must release", () => workspace(() => {
  const { snapshot } = setup();
  const first = beginAssignmentKernelTerminalBarrierV2({
    binding: snapshot.current_binding,
    barrier_id: "concurrent-provider-request-1"
  });
  assert.throws(() => beginAssignmentKernelTerminalBarrierV2({
    binding: snapshot.current_binding,
    barrier_id: "concurrent-provider-request-1"
  }), /terminal_barrier_already_active/,
  "a duplicate live request must fail closed instead of sharing a releasable lease");
  const second = beginAssignmentKernelTerminalBarrierV2({
    binding: snapshot.current_binding,
    barrier_id: "concurrent-provider-request-2"
  });
  assert.equal(assignmentKernelTerminalSettlementDeferredV2(snapshot.current_binding), true);
  endAssignmentKernelTerminalBarrierV2(first);
  assert.equal(assignmentKernelTerminalSettlementDeferredV2(snapshot.current_binding), true,
    "one completed provider turn cannot release another provider turn's barrier");
  endAssignmentKernelTerminalBarrierV2(second);
  assert.equal(assignmentKernelTerminalSettlementDeferredV2(snapshot.current_binding), false);
}));

test("process loss at the provider terminal barrier recovers without replaying completed work", () => workspace(() => {
  const { goal, snapshot } = setup();
  const barrier = beginAssignmentKernelTerminalBarrierV2({
    binding: snapshot.current_binding,
    barrier_id: "provider-request-before-restart"
  });
  const recorder = createAssignmentKernelV2ModelReceiptRecorder({
    binding: snapshot.current_binding,
    admission_snapshot: snapshot,
    onStop: () => {}
  });
  const lease = openAssignmentKernelOperationV2({
    snapshot,
    controller_request_id: "restart-final-operation",
    provider_turn_id: "restart-provider-turn",
    capability_id: "inventory.read",
    classified_effect: "read",
    arguments: {}
  });
  markAssignmentKernelOperationDispatchStartedV2(lease);
  const settled = settleAssignmentKernelOperationV2(lease, envelope(
    lease.operation_id,
    lease.binding,
    { result: "authoritative-before-restart" }
  ));
  recordAssignmentProgressEpochV2({
    before: snapshot,
    after: settled.snapshot,
    stated_gap_ids: deriveProgressGapsV2(snapshot).map(gap => gap.gap_id),
    admitted_operation_ids: [lease.operation_id]
  });
  recorder.reconcile([{
    schema: "revit-operator.model-call-receipt.v1",
    call_id: "restart-final-receipt",
    provider: "openai",
    route: "codex_agent",
    requested_model: "gpt-test",
    model: "gpt-test",
    reasoning_effort: "medium",
    started_at_utc: "2026-09-02T00:46:17.390Z",
    duration_ms: null,
    success: true,
    response_status: "completed",
    error_code: null,
    tokens: { input_tokens: 40, cached_input_tokens: 0, output_tokens: 8, reasoning_output_tokens: 2, total_tokens: 48 },
    turn_id: "restart-provider-turn"
  }]);
  const beforeLoss = advanceAssignmentKernelProgressV2({ binding: snapshot.current_binding }).snapshot;
  assert.equal(beforeLoss.outcome, "complete");
  assert.equal(beforeLoss.terminal, false);
  assert.equal(Object.keys(beforeLoss.operations).length, 1);
  assert.equal(beforeLoss.provider_call_ids.length, 1);

  // A process loss drops only the in-memory lease. Canonical result,
  // Observation, criterion, and receipt events are reloaded from disk.
  endAssignmentKernelTerminalBarrierV2(barrier);
  __testOnlyResetGoalListCache();
  const recovered = advanceAssignmentKernelProgressV2({ binding: snapshot.current_binding }).snapshot;
  assert.equal(recovered.terminal, true);
  assert.equal(recovered.outcome, "complete");
  assert.equal(Object.keys(recovered.operations).length, 1);
  assert.equal(recovered.operations[lease.operation_id]!.result?.result_id, `result-${lease.operation_id}`);
  assert.equal(Object.keys(recovered.observations).length, 1);
  assert.equal(recovered.provider_call_ids.length, 1);
  assert.equal(listVerifiedWorkPackets(goal.id).at(-1)?.performance.model_calls, 1);
}));

test("provider receipt without a tool result is durable but waits for the quiescent turn checkpoint", () => workspace(() => {
  const { goal, snapshot } = setup();
  let stops = 0;
  assignmentKernelV2ModelReceiptObserver(snapshot.current_binding, () => { stops += 1; })({
    schema: "revit-operator.model-call-receipt.v1",
    call_id: "provider-no-tool",
    provider: "openai",
    route: "codex_agent",
    requested_model: "gpt-test",
    model: "gpt-test",
    reasoning_effort: "medium",
    started_at_utc: "2026-08-26T16:00:00.000Z",
    duration_ms: null,
    success: true,
    response_status: "completed",
    error_code: null,
    tokens: { input_tokens: 20, cached_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 1, total_tokens: 25 },
    turn_id: "turn-no-tool"
  });
  const retained = getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(retained.terminal, false);
  assert.equal(retained.progress_epochs.length, 0);
  assert.equal(stops, 0);
  const checkpoint = recordAssignmentProgressEpochV2({
    before: snapshot,
    after: retained,
    stated_gap_ids: deriveProgressGapsV2(snapshot).map(gap => gap.gap_id),
    admitted_reasoning_call_ids: ["provider-no-tool"]
  });
  const continued = advanceAssignmentKernelProgressV2({ binding: checkpoint.current_binding });
  assert.equal(continued.decision.decision, "admit_reasoning_turn");
  assert.equal(continued.snapshot.progress_epochs[0]!.genuine_progress, false);
}));

test("producer process loss after durable apply completion recovers without native replay, even after deadline", async () => {
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-completion-crash-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  __testOnlyResetGoalListCache();
  try {
    const { snapshot } = setup("apply");
    const lease = openAssignmentKernelOperationV2({ snapshot,
      controller_request_id: "crash-apply", provider_turn_id: "crash-turn",
      capability_id: "element.update", classified_effect: "apply", target_tokens: ["id:1478627"],
      arguments: { value: "new" }, opened_at: "2026-08-26T16:00:00.000Z" });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const key = completionOutboxKeyV2(root);
    const completion = envelope(lease.operation_id, lease.binding, { updated: true }, "applied");
    const producer = spawnSync(process.execPath, ["--input-type=module", "-e", `
      import fs from 'node:fs';
      import path from 'node:path';
      import { retainCompletionOutboxV2 } from '@revitoperator/assignment-kernel-v2-contracts/completion-outbox';
      const input = JSON.parse(fs.readFileSync(0, 'utf8'));
      fs.appendFileSync(path.join(input.root, 'native-mutations.log'), 'committed once\\n');
      retainCompletionOutboxV2(input.root, input.key, input.lease, input.completion);
      process.kill(process.pid, 'SIGKILL');
    `], { cwd: process.cwd(), input: JSON.stringify({ root, key, lease, completion }), encoding: "utf8", timeout: 15_000 });
    assert.ok(producer.signal || producer.status !== 0, "producer must die before delivering a result");
    assert.equal(fs.readFileSync(path.join(root, "native-mutations.log"), "utf8"), "committed once\n");
    __testOnlyResetGoalListCache();
    const before = getAssignmentKernelSnapshotV2(lease.assignment_id)!;
    assert.equal(before.operations[lease.operation_id]!.result, undefined);
    let dispatches = 0;
    const runtime = { recoverCompletion: (value: typeof lease) => readCompletionOutboxV2(root, key, value),
      callTool: async () => { dispatches++; throw new Error("must not dispatch during recovery"); } };
    const recovered = await recoverAssignmentKernelOperationsV2({ snapshot: before, runtime,
      transport: "direct", now: new Date("2026-08-27T16:00:00Z") });
    assert.equal(recovered.operations[lease.operation_id]!.persistent_effect, "applied");
    assert.equal(recovered.operations[lease.operation_id]!.settlement_state, "settled");
    assert.equal(recovered.operations[lease.operation_id]!.observation_ids.length, 1);
    assert.equal(recovered.operations[lease.operation_id]!.observation_commit, undefined);
    assert.ok(commitAssignmentKernelObservationV2(lease).evidence_refs.length === 1);
    assert.deepEqual(await recoverAssignmentKernelOperationsV2({ snapshot: recovered, runtime }), recovered);
    assert.deepEqual(settleAssignmentKernelOperationV2(lease, completion).snapshot, recovered,
      "a late original delivery must be idempotent after completion recovery");
    assert.equal(dispatches, 0);
    const ready = advanceAssignmentKernelProgressV2({ binding: lease.binding }).snapshot;
    assert.equal(ready.outcome, "active", "recovered apply still requires fresh verification");
    const read = openAssignmentKernelOperationV2({ snapshot: ready,
      controller_request_id: "crash-readback", provider_turn_id: "readback-turn",
      capability_id: "element.read", classified_effect: "read", target_tokens: ["id:1478627"], arguments: { target_id: "1478627" } });
    markAssignmentKernelOperationDispatchStartedV2(read);
    settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding, { elementId: 1478627, value: "new" }));
    const terminal = advanceAssignmentKernelProgressV2({ binding: lease.binding }).snapshot;
    assert.equal(terminal.outcome, "complete");
    assert.equal(terminal.terminal, true);
    assert.equal(Object.values(terminal.operations).filter(operation => operation.requested_effect === "apply").length, 1);
    assert.equal(fs.readFileSync(path.join(root, "native-mutations.log"), "utf8"), "committed once\n");
  } finally {
    __testOnlyResetGoalListCache();
    if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT; else process.env.OPERATOR_WORKSPACE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("retained child completion recovers before its parent; absent child evidence leaves both pending", () => workspace(() => {
  const { snapshot } = setup();
  const parent = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "recovery-parent", provider_turn_id: "turn",
    capability_id: "revit_call_tool", classified_effect: "read", arguments: { method: "POST", path: "/revit/quantify", body: {} } });
  markAssignmentKernelOperationDispatchStartedV2(parent);
  const child = openAssignmentKernelChildOperationV2({ binding: parent.binding, parent_operation_id: parent.operation_id,
    child_ordinal: 0, operation_role: "prerequisite", capability_id: "native:GET:/revit/tool-registry",
    classified_effect: "read", method: "GET", path: "/revit/tool-registry",
    arguments: { method: "GET", path: "/revit/tool-registry", body: null } });
  markAssignmentKernelOperationDispatchStartedV2(child);
  const root = process.env.OPERATOR_WORKSPACE_ROOT!;
  const key = completionOutboxKeyV2(root);
  retainCompletionOutboxV2(root, key, parent, envelope(parent.operation_id, parent.binding, { total: 2 }));
  const waiting = recoverRetainedAssignmentCompletionsV2(parent.binding);
  assert.deepEqual(waiting.recovered_operation_ids, []);
  assert.equal(waiting.unresolved_operation_ids.length, 2);
  retainCompletionOutboxV2(root, key, child, envelope(child.operation_id, child.binding, { tools: [] }));
  const recovered = recoverRetainedAssignmentCompletionsV2(parent.binding);
  assert.deepEqual(recovered.recovered_operation_ids, [child.operation_id, parent.operation_id]);
  assert.deepEqual(recovered.unresolved_operation_ids, []);
  assert.equal(recovered.snapshot.quiescent, true);
  const repeated = recoverRetainedAssignmentCompletionsV2(parent.binding);
  assert.deepEqual(repeated.recovered_operation_ids, []);
  assert.deepEqual(repeated.snapshot, recovered.snapshot);
}));

test("invalid retained completion never authorizes recovery or a fallback mutation", async () => {
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-completion-invalid-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  __testOnlyResetGoalListCache();
  try {
    const { snapshot } = setup("apply");
    const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "invalid-completion", provider_turn_id: "turn",
      capability_id: "element.update", classified_effect: "apply", arguments: { value: "new" } });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const key = completionOutboxKeyV2(root);
    const completion = envelope(lease.operation_id, lease.binding, { updated: true }, "applied");
    retainCompletionOutboxV2(root, key, lease, completion);
    assert.equal(readCompletionOutboxV2(root, key, { ...lease, binding: { ...lease.binding, generation: 2 } }), null);
    assert.equal(readCompletionOutboxV2(root, key, { ...lease, request_identity: { ...lease.request_identity, request_signature: "different" } }), null);
    const outbox = path.join(root, "runtime", "assignment-completions-v2");
    const file = path.join(outbox, fs.readdirSync(outbox).find(name => name.endsWith(".json"))!);
    const original = fs.readFileSync(file, "utf8");
    const tampered = JSON.parse(original);
    tampered.payload.envelope.structuredContent.observation.raw_payload.updated = false;
    fs.writeFileSync(file, JSON.stringify(tampered));
    let dispatches = 0;
    await assert.rejects(recoverAssignmentKernelOperationsV2({ snapshot: getAssignmentKernelSnapshotV2(lease.assignment_id)!, transport: "courier",
      runtime: { recoverCompletion: value => readCompletionOutboxV2(root, key, value),
        callTool: async () => { dispatches++; return completion; } } }), /signature_invalid/);
    assert.equal(dispatches, 0);
    assert.equal(getAssignmentKernelSnapshotV2(lease.assignment_id)!.operations[lease.operation_id]!.result, undefined);
    fs.writeFileSync(file, original);
    retainCompletionOutboxV2(root, key, lease, completion);
    const conflict = structuredClone(completion);
    conflict.structuredContent.operation_result_v2.completed_at = "2026-08-26T16:00:06.000Z";
    assert.throws(() => retainCompletionOutboxV2(root, key, lease, conflict), /result_conflict/);
    assert.equal(fs.readFileSync(file, "utf8"), original);
  } finally {
    __testOnlyResetGoalListCache();
    if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT; else process.env.OPERATOR_WORKSPACE_ROOT = previous;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("visibility rejection persists confirmed rollback without completing work; unknown still blocks replay", () => {
  for (const effect of ["none", "unknown"] as const) workspace(() => {
    const { goal, snapshot } = setup("apply");
    const argumentsForVisibility = { method: "POST", path: "/revit/visibility",
      body: { action: "hide_category", viewId: 1363433, categoryName: "Rooms", categoryNames: ["Rooms", "Room Tags"] } };
    const lease = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "visibility-rejected", provider_turn_id: "visibility-turn",
      capability_id: "revit_call_tool", classified_effect: "apply", arguments: argumentsForVisibility });
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const payload = { status: "Failed", success: false, error: "Category 'Rooms' cannot be hidden in view 'L4'.",
      transaction: { status: effect === "none" ? "rolled_back" : "pending", committed: effect === "none" ? false : null,
        modified_element_ids: [], affected_element_ids: [], added_element_ids: [], deleted_element_ids: [] } };
    const native = envelope(lease.operation_id, lease.binding, payload);
    Object.assign(native.structuredContent.operation_result_v2, { status: "failed_after_dispatch", persistent_effect: effect,
      native_transaction_state: effect === "none" ? "rolled_back" : "unknown", affected_target_identities: [], error_code: "native_domain_failure" });
    native.structuredContent.observation.semantic_facts = [];
    const settled = settleAssignmentKernelOperationV2(lease, native).snapshot;
    assert.equal(settled.operations[lease.operation_id]!.persistent_effect, effect);
    assert.deepEqual(settled.unresolved_unknown_operation_ids, effect === "unknown" ? [lease.operation_id] : []);
    assert.notEqual(settled.outcome, "complete");
    __testOnlyResetGoalListCache();
    assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id), settled, "transaction truth survives restart");
    if (effect === "unknown") assert.throws(() => openAssignmentKernelOperationV2({ snapshot: settled,
      controller_request_id: "visibility-retry", provider_turn_id: "retry-turn", capability_id: "revit_call_tool",
      classified_effect: "apply", arguments: argumentsForVisibility }), /unknown|operation/i);
  });
});
test("visibility scale commit survives restart and completes only from exact independent native readback", () => {
  for (const variant of ["exact", "wrong_view", "wrong_scale", "echo", "failed"] as const) workspace(() => {
    const { goal, snapshot } = setup("apply");
    const args = { method: "POST", path: "/revit/visibility", body: { action: "set_scale", viewId: 1363433, scale: 96 } };
    const apply = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "visibility-scale", provider_turn_id: "apply-turn",
      capability_id: "revit_call_tool", classified_effect: "apply", target_tokens: ["id:1363433"], arguments: args });
    markAssignmentKernelOperationDispatchStartedV2(apply);
    const commit = envelope(apply.operation_id, apply.binding, { status: "Success", action: "set_scale", dryRun: false,
      view: { id: 1363433, scale: 96 }, transaction: { status: "committed", committed: true, modified_element_ids: [1363433], affected_element_ids: [1363433] } }, "applied");
    commit.structuredContent.operation_result_v2.affected_target_identities = ["id:1363433"];
    settleAssignmentKernelOperationV2(apply, commit);
    __testOnlyResetGoalListCache();
    const restarted = getAssignmentKernelSnapshotV2(goal.id)!;
    assert.equal(restarted.operations[apply.operation_id]!.persistent_effect, "applied");
    assert.notEqual(restarted.outcome, "complete");
    const ready = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    const read = openAssignmentKernelOperationV2({ snapshot: ready, controller_request_id: "visibility-read", provider_turn_id: "read-turn",
      capability_id: "revit_call_tool", classified_effect: "read", target_tokens: ["id:1363433"],
      arguments: { method: "POST", path: "/revit/visibility", body: { action: "get", viewId: 1363433 } } });
    markAssignmentKernelOperationDispatchStartedV2(read);
    const expected = { id: 1363433, scale: 96 };
    const payload = { status: variant === "failed" ? "Failed" : "Ok", action: "get", dryRun: false,
      view: variant === "echo" ? undefined : { ...expected, id: variant === "wrong_view" ? 99 : expected.id,
        scale: variant === "wrong_scale" ? 48 : 96, scopeBox: { id: 1363433 } }, request: { view: expected } };
    const retained = JSON.parse(fs.readFileSync(path.resolve("test/fixtures/visibility-scale-native-readback.json"), "utf8"));
    const settled = settleAssignmentKernelOperationV2(read, envelope(read.operation_id, read.binding, variant === "exact" ? retained.read : payload));
    assert.equal(settled.observation!.facts.some(fact => fact.fact_id === "verification.postcondition_satisfied"), variant === "exact");
    const final = advanceAssignmentKernelProgressV2({ binding: apply.binding }).snapshot;
    assert.equal(final.outcome === "complete", variant === "exact");
    assert.deepEqual(final.unresolved_unknown_operation_ids, []);
    assert.equal(Object.values(final.operations).filter(op => op.requested_effect === "apply").length, 1);
    __testOnlyResetGoalListCache();
    assert.deepEqual(getAssignmentKernelSnapshotV2(goal.id), final);
  });
});

test("C43/C85 retained multi-edit scope passes 32 calls regardless of initial classifier; explicit and absolute limits still stop",()=>{
 for(const objective of ["Reconstruct all ductwork in both units from the drawing.","Create one HRU in room 403."])
 for(const explicit of [false,true]) workspace(()=>{
  const {goal,snapshot}=setup("apply",objective);
  assert.equal(snapshot.spec.work_plan_required === true,objective.startsWith("Reconstruct"));
  manageAssignmentWorkPlan({binding:snapshot.current_binding,action:"declare",declaration:{items:["a","b"].map(item_id=>({item_id,description:"Branch "+item_id,source_basis:"Record plan"})),assumptions:[]}});
  const observe=assignmentKernelV2ModelReceiptObserver(snapshot.current_binding,()=>{});
  for(let i=0;i<32;i++)observe({schema:"revit-operator.model-call-receipt.v1",call_id:"area-call-"+i,provider:"openai",route:"codex_agent",requested_model:"gpt-test",model:"gpt-test",reasoning_effort:"medium",started_at_utc:new Date().toISOString(),duration_ms:null,success:true,response_status:"completed",error_code:null,tokens:{input_tokens:100000,cached_input_tokens:90000,output_tokens:100,reasoning_output_tokens:0,total_tokens:100100}});
  __testOnlyResetGoalListCache();
  const result=advanceAssignmentKernelProgressV2({binding:snapshot.current_binding,...(explicit?{budget:{max_provider_calls:32,max_reasoning_turns:32,max_operations:128,max_equivalent_operations:1,max_no_progress_epochs:2,max_reconciliation_attempts:2,max_wall_clock_ms:1800000,max_total_tokens:4000000}}:{})});
  assert.equal(result.snapshot.terminal,explicit);
  if(!explicit){
    assert.equal(result.decision.decision,"admit_reasoning_turn");assert.equal(settleAssignmentKernelProviderBudgetAtQuiescenceV2(snapshot.current_binding)!.terminal,false);
    for(let i=32;i<64;i++)observe({schema:"revit-operator.model-call-receipt.v1",call_id:"area-call-"+i,provider:"openai",route:"codex_agent",requested_model:"gpt-test",model:"gpt-test",reasoning_effort:"medium",started_at_utc:new Date().toISOString(),duration_ms:null,success:true,response_status:"completed",error_code:null,tokens:{input_tokens:100000,cached_input_tokens:90000,output_tokens:100,reasoning_output_tokens:0,total_tokens:100100}});
    const stopped=settleAssignmentKernelProviderBudgetAtQuiescenceV2(snapshot.current_binding)!;assert.equal(stopped.terminal,true);assert.equal(stopped.provider_budget_exhausted,true);
  }
 });
});

import { pendingDuctVerificationRequestV2, DUCT_VERIFICATION_PARAMETERS_SCHEMA } from "../src/verification/combined_duct_verification_v2.js";
import { payloadDigestV2 } from "@revitoperator/payload-digest-v2";
import { expandExactRegisteredStageToolArguments } from "../src/existing_conditions/registered_stage_handoff_http.js";

test("C112 corrected registered stage is a distinct V2 operation after a rolled-back retry", () => workspace(() => {
  const { snapshot } = setup("apply");
  const binding = { session_id: "c112", assignment_id: snapshot.current_binding.assignment_id,
    run_id: snapshot.current_binding.run_id, generation: snapshot.current_binding.generation };
  const compact = { method: "POST", path: "/revit/existing-conditions-mep-draft-workflow",
    body: { registered_stage_key: "operation:registered-route:return8west", stage_phase: "dry_run", dryRun: true } };
  const workflow = (systemType: string, digest: string) => ({
    inputFingerprintSha256: digest.repeat(64), provisionalObservationIds: ["m104-return"],
    operations: [{ action_key: "registered-route:return8west", observation_ids: ["m104-return"],
      path: "/revit/create-mep-route", depends_on: [], expected_created_min: 1,
      expected_created_max: 3, apply_body: { kind: "duct", systemType,
        points: [{ x: 1, y: 2, z: 3 }, { x: 9, y: 2, z: 3 }] } }],
    dryRun: true, verify: true, maximumCreatedElements: 3,
    authorizationBasis: "explicit_unscored_user_direction", benchmarkCredit: false
  } as any);
  const exact = (candidate: ReturnType<typeof workflow>) => expandExactRegisteredStageToolArguments(
    compact, binding, (() => ({ execution_boundary: "staged_execution", workflow: candidate })) as any);
  const first = openAssignmentKernelOperationV2({ snapshot, controller_request_id: "c112-first",
    provider_turn_id: "c112-first", capability_id: "revit_call_tool", classified_effect: "preview",
    arguments: exact(workflow("ReturnAir", "f")) });
  const afterRollback = failAssignmentKernelOperationV2(first, new Error("native_rolled_back"), "not_dispatched");
  const second = openAssignmentKernelOperationV2({ snapshot: afterRollback, controller_request_id: "c112-corrected",
    provider_turn_id: "c112-corrected", capability_id: "revit_call_tool", classified_effect: "preview",
    arguments: exact(workflow("Return Air", "b")) });
  assert.notEqual(first.request_identity.request_signature, second.request_identity.request_signature);
  assert.equal((getAssignmentKernelSnapshotV2(snapshot.spec.binding.assignment_id)!.operations[second.operation_id]!
    .input as any).body.operations[0].apply_body.systemType, "Return Air");
}));

test("C107 committed registered duct stage accepts exact physical postcondition from its native combined read", () => workspace(() => {
  const f=JSON.parse(fs.readFileSync("test/fixtures/c107-registered-stage-route-verification.json","utf8"));
  const ids:number[]=f.apply.createdElementIds;
  const {goal,snapshot}=setup("apply");
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:"c107-registered-stage",provider_turn_id:"apply",
    capability_id:"revit_call_tool",classified_effect:"apply",arguments:f.input,opened_at:"2026-09-25T10:55:22.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,f.apply,"applied");
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/existing-conditions-mep-draft-workflow/v2",
    affected_target_identities:ids.map(id=>`element_id:${id}`),completed_at:"2026-09-25T10:55:23.000Z"});
  settleAssignmentKernelOperationV2(apply,committed);
  prepareCodexAssignmentProgressV2(apply.binding);
  const request=pendingDuctVerificationRequestV2(getAssignmentKernelSnapshotV2(goal.id)!.operations[apply.operation_id]!)!;
  assert.deepEqual(request.body.elementIds,ids);
  const read=openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,controller_request_id:"c107-combined-read",provider_turn_id:"verify",
    capability_id:"revit_call_tool",classified_effect:"read",target_tokens:ids.map(id=>`id:${id}`),
    arguments:request,opened_at:"2026-09-25T10:57:40.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(read);
  const receipt=envelope(read.operation_id,read.binding,f.connectors);
  Object.assign(receipt.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/get-connectors/v2",
    completed_at:"2026-09-25T10:57:42.000Z"});
  const settled=settleAssignmentKernelOperationV2(read,receipt);
  assert.ok(settled.observation?.facts.some(fact=>fact.fact_id==="verification.postcondition_satisfied"&&fact.value===true));
  assert.ok(!deriveProgressGapsV2(settled.snapshot).some(gap=>gap.gap_id===`verification:${apply.operation_id}`));
}));

test("C86 committed create-mep-route gains a verified postcondition only from its complete native graph", () => workspace(() => {
  const f=JSON.parse(fs.readFileSync("test/fixtures/c86-create-mep-route-verification.json","utf8"));
  const ids:number[]=f.connectors.results.map((row:any)=>row.id);
  const {goal,snapshot}=setup("apply");
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:"c86-native-route",provider_turn_id:"apply",
    capability_id:"revit_call_tool",classified_effect:"apply",arguments:f.input,opened_at:"2026-09-25T02:12:27.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,f.apply,"applied");
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/create-mep-route/v2",
    affected_target_identities:ids.map(id=>`element_id:${id}`),completed_at:"2026-09-25T02:12:28.000Z"});
  settleAssignmentKernelOperationV2(apply,committed);
  prepareCodexAssignmentProgressV2(apply.binding);
  const request=pendingDuctVerificationRequestV2(getAssignmentKernelSnapshotV2(goal.id)!.operations[apply.operation_id]!)!;
  assert.deepEqual(request.body.elementIds,ids);
  const read=openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,controller_request_id:"c86-combined-read",provider_turn_id:"verify",
    capability_id:"revit_call_tool",classified_effect:"read",target_tokens:ids.map(id=>`id:${id}`),
    arguments:request,opened_at:"2026-09-25T02:12:29.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(read);
  const receipt=envelope(read.operation_id,read.binding,f.connectors);
  Object.assign(receipt.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/get-connectors/v2",
    completed_at:"2026-09-25T02:12:30.000Z"});
  const settled=settleAssignmentKernelOperationV2(read,receipt);
  assert.ok(settled.observation?.facts.some(fact=>fact.fact_id==="verification.postcondition_satisfied"&&fact.value===true));
  assert.ok(!deriveProgressGapsV2(settled.snapshot).some(gap=>gap.gap_id===`verification:${apply.operation_id}`));
}));

test("C84 committed orthogonal route gains a verified postcondition from its exact combined native read", () => workspace(() => {
  const f=JSON.parse(fs.readFileSync("test/fixtures/c84-orthogonal-route-verification.json","utf8"));
  const ids:number[]=f.connectors.results.map((row:any)=>row.id);
  const {goal,snapshot}=setup("apply");
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:"c84-orthogonal-route",provider_turn_id:"apply",
    capability_id:"revit_call_tool",classified_effect:"apply",arguments:f.input,opened_at:"2026-09-25T01:22:53.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,f.apply,"applied");
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/mep-route-workflow/v2",
    affected_target_identities:ids.map(id=>`element_id:${id}`),completed_at:"2026-09-25T01:22:54.000Z"});
  settleAssignmentKernelOperationV2(apply,committed);
  prepareCodexAssignmentProgressV2(apply.binding);
  const request=pendingDuctVerificationRequestV2(getAssignmentKernelSnapshotV2(goal.id)!.operations[apply.operation_id]!)!;
  const read=openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,controller_request_id:"c84-combined-read",provider_turn_id:"verify",
    capability_id:"revit_call_tool",classified_effect:"read",target_tokens:ids.map(id=>`id:${id}`),
    arguments:request,opened_at:"2026-09-25T01:22:55.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(read);
  const receipt=envelope(read.operation_id,read.binding,f.connectors);
  Object.assign(receipt.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/get-connectors/v2",
    completed_at:"2026-09-25T01:22:56.000Z"});
  const settled=settleAssignmentKernelOperationV2(read,receipt);
  assert.ok(settled.observation?.facts.some(fact=>fact.fact_id==="verification.postcondition_satisfied"&&fact.value===true));
  assert.ok(!deriveProgressGapsV2(settled.snapshot).some(gap=>gap.gap_id===`verification:${apply.operation_id}`));
}));

test("C93 committed route with omitted optional endpoint flag settles from exact combined native read", () => workspace(() => {
  const f=JSON.parse(fs.readFileSync("test/fixtures/c93-workflow-omitted-endpoint-flag.json","utf8"));
  const ids:number[]=f.connectors.results.map((row:any)=>row.id);
  const {goal,snapshot}=setup("apply");
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:"c93-supply-route",provider_turn_id:"apply",
    capability_id:"revit_call_tool",classified_effect:"apply",arguments:f.input,opened_at:"2026-09-25T04:44:59.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,f.apply,"applied");
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/mep-route-workflow/v2",
    affected_target_identities:ids.map(id=>`element_id:${id}`),completed_at:"2026-09-25T04:45:01.000Z"});
  settleAssignmentKernelOperationV2(apply,committed);
  prepareCodexAssignmentProgressV2(apply.binding);
  const request=pendingDuctVerificationRequestV2(getAssignmentKernelSnapshotV2(goal.id)!.operations[apply.operation_id]!)!;
  assert.deepEqual(request.body.elementIds,ids);
  const read=openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,controller_request_id:"c93-combined-read",provider_turn_id:"verify",
    capability_id:"revit_call_tool",classified_effect:"read",target_tokens:ids.map(id=>`id:${id}`),
    arguments:request,opened_at:"2026-09-25T04:45:02.000Z"});
  markAssignmentKernelOperationDispatchStartedV2(read);
  const receipt=envelope(read.operation_id,read.binding,f.connectors);
  Object.assign(receipt.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/get-connectors/v2",
    completed_at:"2026-09-25T04:45:03.000Z"});
  const settled=settleAssignmentKernelOperationV2(read,receipt);
  assert.ok(settled.observation?.facts.some(fact=>fact.fact_id==="verification.postcondition_satisfied"&&fact.value===true));
  assert.ok(!deriveProgressGapsV2(settled.snapshot).some(gap=>gap.gap_id===`verification:${apply.operation_id}`));
}));

test("C48 failed parameter ordering remains unverified; a fresh combined native inspection verifies the same branch", () => workspace(() => {
  const f=JSON.parse(fs.readFileSync("test/fixtures/c48-polyline-verification-readback.json","utf8"));
  const targetIds:number[]=f.connectors.results.map((row:any)=>row.id), affected=targetIds.map(id=>"element_id:"+id);
  const {goal,snapshot}=setup("apply");
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:"c48-retained-route",provider_turn_id:"apply-turn",
    capability_id:"revit_call_tool",classified_effect:"apply",arguments:f.input,opened_at:"2026-09-17T00:00:00Z"});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  const committed=envelope(apply.operation_id,apply.binding,f.apply,"applied");
  Object.assign(committed.structuredContent.operation_result_v2,{result_schema_id:"operator-native/POST:/revit/mep-route-workflow/v2",
    affected_target_identities:affected,completed_at:"2026-09-17T00:00:01Z"});
  settleAssignmentKernelOperationV2(apply,committed);prepareCodexAssignmentProgressV2(apply.binding);
  const inspect=(name:string,path:string,payload:unknown,second:number,extra={})=>{
    const time=`2026-09-17T00:00:0${second}Z`;
    const lease=openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,controller_request_id:name,provider_turn_id:"verification-turn",
      capability_id:"revit_call_tool",classified_effect:"read",target_tokens:targetIds.map(id=>"id:"+id),
      arguments:{method:"POST",path,body:{elementIds:targetIds,includeAllRefs:true,...extra}},opened_at:time});
    markAssignmentKernelOperationDispatchStartedV2(lease);
    const receipt=envelope(lease.operation_id,lease.binding,payload);
    Object.assign(receipt.structuredContent.operation_result_v2,{result_schema_id:`operator-native/POST:${path}/v2`,completed_at:time});
    return settleAssignmentKernelOperationV2(lease,receipt).snapshot;
  };
  inspect("wrong-parameters","/revit/get-parameters",f.wrongParameters,2,{names:["Level","System Type","Diameter"]});
  const graph=inspect("old-connectors","/revit/get-connectors",f.connectors,3);
  assert(deriveProgressGapsV2(graph).some(g=>g.gap_id===`verification:${apply.operation_id}`));
  const corrected=inspect("corrected-parameters","/revit/get-parameters",f.parameters,4,{names:["System Classification","Reference Level","Width","Height","Diameter"]});
  assert(deriveProgressGapsV2(corrected).some(g=>g.gap_id===`verification:${apply.operation_id}`));
  const oldRead=Object.values(corrected.operations).find(op=>op.request_identity?.path==="/revit/get-connectors")!.result!;
  assert.equal(openDuctPostconditionSatisfiedV2(corrected,corrected.operations[apply.operation_id]!,oldRead,f.connectors),false,"do not retroactively qualify the historical read order");
  const request=pendingDuctVerificationRequestV2(corrected.operations[apply.operation_id]!)!;
  assert.deepEqual(request.body.elementIds,targetIds);
  const combined={...f.connectors,verificationParameters:{...f.parameters,schema:DUCT_VERIFICATION_PARAMETERS_SCHEMA,
    fields:["System Classification","Reference Level","Width","Height","Diameter"]}};
  const verified=inspect("combined-inspection",request.path,combined,5,request.body);
  assert(!deriveProgressGapsV2(verified).some(g=>g.gap_id===`verification:${apply.operation_id}`));
  const read=Object.values(verified.operations).find(op=>(op.input as any)?.body?.includeVerificationParameters===true)!.result!;
  for(const [label,change] of [
    ["wrong diameter",(p:any)=>{p.verificationParameters.items.find((x:any)=>x.parameters?.Diameter).parameters.Diameter="100";}],
    ["wrong level",(p:any)=>{p.verificationParameters.items.find((x:any)=>x.parameters?.["Reference Level"])!.parameters["Reference Level"]="1";}],
    ["missing fitting",(p:any)=>p.results.pop()],
    ["truncated graph",(p:any)=>p.connectorScanTruncatedElementCount=1],
    ["wrong field version",(p:any)=>p.verificationParameters.schema="future"]
  ] as Array<[string,(p:any)=>void]>){
    const changed=structuredClone(combined);change(changed);
    const receipt={...read,raw_payload_hash:payloadDigestV2(changed).digest};
    assert.equal(openDuctPostconditionSatisfiedV2(verified,verified.operations[apply.operation_id]!,receipt,changed),false,label);
  }
  const corrupt={...read,raw_payload_hash:"0".repeat(64)};
  assert.equal(openDuctPostconditionSatisfiedV2(verified,verified.operations[apply.operation_id]!,corrupt,combined),false);
}));

import { revitRouteEffect as sourceInspectionEffect } from '../src/action_path_mutability.js';
test('original XLSX read crosses no-write operation admission without permitting import or lookalikes',()=>{
 for(const serialized of [false,true]) workspace(()=>{
  const objective='Check the ventilation table in the attached workbook and tell me whether it is ready to add to this project. Leave the model unchanged.';
  const {goal,snapshot}=setup('read',objective);
  const body={sourcePath:'artifacts/uploads/ventilation.xlsx',section:'worksheets',expectedSourceSha256:'a'.repeat(64)};
  const args={method:'POST',path:'/revit/inspect-excel-source',body:serialized?JSON.stringify(body):body};
  const effect=sourceInspectionEffect(args.path,args.method,args.body);
  assert.equal(effect,'read');
  const lease=openAssignmentKernelOperationV2({snapshot,controller_request_id:'source',provider_turn_id:'read-source',
   capability_id:'revit_call_tool',classified_effect:effect,arguments:args});
  assert.equal(getAssignmentKernelSnapshotV2(goal.id)!.operations[lease.operation_id].requested_effect,'read');
  for(const route of ['/revit/inspect-excel-source-apply','/revit/import-excel-table','/revit/set-parameter']){
   const blockedEffect=sourceInspectionEffect(route,'POST',body);assert.equal(blockedEffect,'apply');
   assert.throws(()=>openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,
    controller_request_id:route,provider_turn_id:'read-source',capability_id:'revit_call_tool',classified_effect:blockedEffect,
    arguments:{method:'POST',path:route,body}}),/assignment_kernel_v2_user_no_model_write_limit/);
  }
  assert.equal(Object.keys(getAssignmentKernelSnapshotV2(goal.id)!.operations).length,1);
 });
});

for(const variant of ['connected','broken','incomplete-footprint','connected-peer-context'] as const)test(`direct terminal surface with collateral ${variant} uses native controller readback without inflating work credit`,()=>workspace(()=>{
 const f=variant==='connected-peer-context'?existingTerminalSurfaceWithPeerFixture():existingTerminalSurfaceFixture(),{goal,snapshot}=setup('apply');f.affected.push('element_id:99');
 Object.assign(f.apply,{transaction:{status:'committed',committed:true,added_element_ids:[],deleted_element_ids:[],modified_element_ids:[10,20,99],affected_element_ids:[10,20,99]},
  changeTracking:{documentChangedObserved:true,exhaustiveChangeInventory:variant!=='incomplete-footprint',eventCount:1,matchingEventCount:1,distinctWrapperMatchCount:1,captureFailureCount:0}});
 const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'surface-apply',provider_turn_id:'apply',capability_id:'revit_call_tool',classified_effect:'apply',arguments:f.input,opened_at:'2026-09-26T03:00:00.000Z'});
 markAssignmentKernelOperationDispatchStartedV2(apply);const receipt=envelope(apply.operation_id,apply.binding,f.apply,'applied');
 Object.assign(receipt.structuredContent.operation_result_v2,{affected_target_identities:f.affected,result_schema_id:'operator-native/POST:/revit/connect-existing-mep-branch/v2',completed_at:'2026-09-26T03:00:01.000Z'});
 settleAssignmentKernelOperationV2(apply,receipt);prepareCodexAssignmentProgressV2(apply.binding);
 const read=openAssignmentKernelOperationV2({snapshot:getAssignmentKernelSnapshotV2(goal.id)!,controller_request_id:'surface-read',provider_turn_id:'read',capability_id:'revit_call_tool',classified_effect:'read',target_tokens:f.scan.results.map(r=>`id:${r.id}`),arguments:{method:'POST',path:'/revit/get-connectors',body:{elementIds:f.scan.results.map(r=>r.id),includeAllRefs:true}},opened_at:'2026-09-26T03:00:02.000Z'});
 markAssignmentKernelOperationDispatchStartedV2(read);if(variant==='broken')f.scan.results[1].connectors[0].physicalConnectedTo=[];
 const response=envelope(read.operation_id,read.binding,f.scan);Object.assign(response.structuredContent.operation_result_v2,{result_schema_id:'operator-native/POST:/revit/get-connectors/v2',completed_at:'2026-09-26T03:00:03.000Z'});
 const settled=settleAssignmentKernelOperationV2(read,response),valid=variant==='connected'||variant==='connected-peer-context';
 assert.equal(settled.observation?.facts.some(f=>f.fact_id==='verification.postcondition_satisfied'&&f.value===true),valid);
 assert.equal(deriveProgressGapsV2(settled.snapshot).some(g=>g.gap_id===`verification:${apply.operation_id}`),!valid);
 assert.deepEqual(settled.snapshot.operations[apply.operation_id]!.result!.affected_target_identities,f.affected);
 if(valid){assert.equal(settled.snapshot.operations[read.operation_id]!.verification_of_operation_id,apply.operation_id);
  if(variant==='connected-peer-context')assert.deepEqual(settled.snapshot.operations[read.operation_id]!.input,{method:'POST',path:'/revit/get-connectors',body:{elementIds:[10,20,30],includeAllRefs:true}});
  assert(!Object.values(settled.snapshot.operations[read.operation_id]!.target.semantic_scope??{}).includes('id:30'),'Related peer is retained input, not a principal verification target');
  assert.deepEqual(settled.observation!.facts.filter(f=>f.fact_id==='verification.deliverable_target_identities').map(f=>f.value),[['element_id:20']]);}
}));

test('native lifecycle effect survives replay without inventing transaction or task completion', () => {
 for(const variant of ['valid','wrong_action','wrong_raw','unreturned']) workspace(() => {
  const {goal,snapshot}=setup('apply'),route='/revit/sync';
  const receipt:any={schema:'revit-operator.native-lifecycle.v1',path:route,action:'reload_latest',document_session_id:'1'.repeat(32),
   native_call_attempted:true,native_call_returned:true,transaction_ownership:'revit_api',status:'returned'};
  const apply=openAssignmentKernelOperationV2({snapshot,controller_request_id:'lifecycle',provider_turn_id:'lifecycle-turn',
   capability_id:'revit_call_tool',classified_effect:'apply',arguments:{method:'POST',path:route,body:{action:'reload_latest'}}});
  markAssignmentKernelOperationDispatchStartedV2(apply);
  if(variant==='wrong_action')receipt.action='sync';
  if(variant==='unreturned')receipt.native_call_returned=false;
  const raw=structuredClone(receipt);if(variant==='wrong_raw')raw.document_session_id='2'.repeat(32);
  const commit=envelope(apply.operation_id,apply.binding,{status:'Success',lifecycle_receipt:raw},'applied');
  Object.assign(commit.structuredContent.operation_result_v2,{native_transaction_state:'not_applicable',native_lifecycle_receipt:receipt,
    result_schema_id:'operator-native/POST:'+route+'/v2',affected_target_identities:[]});
  if(variant!=='valid'){assert.throws(()=>settleAssignmentKernelOperationV2(apply,commit),/lifecycle/);return;}
  settleAssignmentKernelOperationV2(apply,commit);__testOnlyResetGoalListCache();
  const state=getAssignmentKernelSnapshotV2(goal.id)!;
  assert.equal(state.operations[apply.operation_id]!.persistent_effect,'applied');
  assert.equal(state.operations[apply.operation_id]!.result!.native_transaction_state,'not_applicable');
  assert.notEqual(state.outcome,'complete');
 });
});
