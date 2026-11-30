import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
import * as reports from '../work_report.mjs';
import {appendObservationStreakFeedback} from '../observation_streak.mjs';
const observationHarness=()=>({appendObservationStreakFeedback,observationStreak:{},getComputerActions:()=>[],observationFailed:false,steeringInput:null});
const assignment={kernel_version:2,goal_id:'assignment',session_id:'session',run_id:'run',generation:1};
const receipt=(remaining=100606)=>({status:'retained',execution_continuation:{schema:'operator.execution-continuation.v1',
 binding:{assignment_id:'assignment',session_id:'session',run_id:'run',generation:1},state:'ready',checkpoint_recommended:true,
 remaining_resources:{provider_calls:{used:705,limit:720,remaining:15},active_execution_ms:{used:10337914-remaining,limit:10337914,remaining}}
}});
const source=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
const start=source.indexOf('    const retainedContext = await retainComputerProviderContext(response,toolOutputs,nativeRequest);');
const end=source.indexOf('    updateComputerProgress({',start);

test('checked PDF scheduled advice rejects foreign or malformed proof and suppresses real holds',()=>{
 const r=receipt();r.execution_continuation.checked_pdf_progress={schema:'operator.checked-pdf-progress.v1',total:1,truncated:false,
  items:[{source_sha256:'a'.repeat(64),required_items:['checked'],pending_items:['checked'],stage:'readback_unverified',save_operation_id:'save-1',scope_complete:false}]};
 assert.match(reports.retainedCheckedPdfContinuation(assignment,r,{}).content[0].text,/readback_unverified/);
 for(const reason of ['paused','pending_usage','unsettled_model_effect','budget_exhausted','input_or_review_pending']){
  const held=structuredClone(r);Object.assign(held.execution_continuation,{state:'hold',reason,resource_advice_only:true});
  assert.equal(reports.retainedCheckedPdfContinuation(assignment,held,{}),null);
 }
 const foreign=structuredClone(r);foreign.execution_continuation.binding.generation++;
 assert.throws(()=>reports.retainedCheckedPdfContinuation(assignment,foreign,{}),/binding_mismatch/);
 for(const change of [p=>p.items[0].file={key:'old.pdf'},p=>p.items[0].stage='persisted_and_read_back',p=>p.items[0].pending_items=['foreign'],p=>p.total=0,p=>p.items[0].scope_complete=true]){
  const invalid=structuredClone(r);change(invalid.execution_continuation.checked_pdf_progress);
  assert.throws(()=>reports.retainedCheckedPdfContinuation(assignment,invalid,{}),/checked_pdf_progress_invalid/);
 }
});

test('shrinking token runway refreshes closeout advice in the actual scheduled request',async()=>{
 const tracker={},received=[];
 const stop=source.indexOf('    addComputerEvent(`Follow-up response received:',start);
 assert(stop>start);
 for(const calls of [9,8,7,4,3,2,1]) {
  const r=receipt(900000),remaining=calls*120000;
  Object.assign(r.execution_continuation,{state:'hold',reason:'ordinary_task_reporting',resource_advice_only:true,
   remaining_resources:{provider_calls:{used:70,limit:160,remaining:90},
    total_tokens:{used:8000000-remaining,limit:8000000,remaining},
    operations:{used:32,limit:256,remaining:224},active_execution_ms:{used:1800000,limit:3600000,remaining:1800000}},
   token_runway:{basis:'largest_of_last_eight_completed_calls',sample_count:8,tokens_per_call:120000,
    estimated_calls_remaining:calls,advisory_only:true}});
  const image={type:'computer_call_output',call_id:'screen',output:{type:'computer_screenshot',image_url:'data:image/png;base64,fresh'}};
  const before=structuredClone(r),toolOutputs=[image];let requests=0;
  await runInNewContext('(async()=>{'+source.slice(start,stop)+'})()',{
   ...reports,...observationHarness(),computerState:{sidecarAssignment:assignment},
   response:{id:'response-'+calls},toolOutputs,nativeRequest:{},draftingContinuationProgress:{},
   executionReserveProgress:tracker,outputs:[],retainComputerProviderContext:async()=>r,
   addComputerEvent:()=>{},updateComputerProgress:()=>{},step:70,requestedModel:'test-model',requestedReasoning:'high',
   instructions:'unchanged',tools:[],modelEvidenceScope:null,transientGatewayRetrySafe:false,
   requestResponse:async body=>{requests++;received.push({calls,body});return {id:'next'};}
  });
  assert.equal(requests,1,'feedback must not add a provider request');
  assert.strictEqual(received.at(-1).body.input[0],image,'fresh screenshot stays intact');
  assert.deepEqual(r,before,'advisory cannot change the frozen policy or hold');
 }
 assert.deepEqual(received.filter(x=>x.body.input.length===2).map(x=>x.calls),[9,8,4,2]);
 assert.match(received.find(x=>x.calls===8).body.input[1].content[0].text,/save|handoff/);
});
test('resource-only no-plan advice reaches the actual next-call boundary without changing a hold',async()=>{
 for(const reason of ['no_ready_work','ordinary_task_reporting']){
  const r=receipt(29000);Object.assign(r.execution_continuation,{state:'hold',reason,resource_advice_only:true,next_items:[]});
  const before=structuredClone(r),toolOutputs=[];
  await runInNewContext('(async()=>{'+source.slice(start,end)+'})()',{
   ...reports,...observationHarness(),computerState:{sidecarAssignment:assignment},response:{},toolOutputs,nativeRequest:{},
   draftingContinuationProgress:{},executionReserveProgress:{},outputs:[],
   retainComputerProviderContext:async()=>r,addComputerEvent:()=>{}
  });
  assert.equal(toolOutputs.length,1);assert.match(toolOutputs[0].content[0].text,/save/);assert.deepEqual(r,before);
  const unmarked=structuredClone(r);delete unmarked.execution_continuation.resource_advice_only;
  assert.equal(reports.retainedExecutionReserveContinuation(assignment,unmarked,{}),null);
  for(const blocked of ['paused','pending_usage','unsettled_model_effect','budget_exhausted','input_or_review_pending']){
   const held=structuredClone(r);held.execution_continuation.reason=blocked;
   assert.equal(reports.retainedExecutionReserveContinuation(assignment,held,{}),null);
  }
  const foreign=structuredClone(r);foreign.execution_continuation.binding.run_id='foreign';
  assert.throws(()=>reports.retainedExecutionReserveContinuation(assignment,foreign,{}),/binding_mismatch/);
 }
});
test('no-plan drafting still receives bounded no-progress pacing without changing admission',()=>{
 const r=receipt();Object.assign(r.execution_continuation,{state:'hold',reason:'no_ready_work',resource_advice_only:true,
  construction_progress:{calls_since_construction:8,warn_after:4,stop_after:8,since:'2026-11-22T00:00:00Z'}});
 const before=structuredClone(r),tracker={};const hint=reports.retainedDraftingProgressContinuation(assignment,r,tracker);
 assert.match(hint.content[0].text,/8 model calls/);assert.match(hint.content[0].text,/specific blocked pass/);
 assert.equal(reports.retainedDraftingProgressContinuation(assignment,r,tracker),null);assert.deepEqual(r,before);
 for(const reason of ['paused','pending_usage','unsettled_model_effect','budget_exhausted','ordinary_task_reporting']){
  const held=structuredClone(r);held.execution_continuation.reason=reason;
  assert.equal(reports.retainedDraftingProgressContinuation(assignment,held,{}),null);
 }
});
test('token reserve escalation reaches the next actor call even with many nominal calls and time left',()=>{
 const tracker={},r=receipt(5000000),c=r.execution_continuation;
 c.remaining_resources.total_tokens={used:25791425,limit:28000000,remaining:2208575};
 c.token_runway={basis:'largest_of_last_eight_completed_calls',sample_count:8,tokens_per_call:227767,estimated_calls_remaining:9,advisory_only:true};
 const early=reports.retainedExecutionReserveContinuation(assignment,r,tracker);
 assert.match(early.content[0].text,/9.*calls.*estimate/i);
 assert.equal(reports.retainedExecutionReserveContinuation(assignment,r,tracker),null);
 c.remaining_resources.total_tokens={used:27544466,limit:28000000,remaining:455534};
 c.token_runway.estimated_calls_remaining=2;
 const urgent=reports.retainedExecutionReserveContinuation(assignment,r,tracker);
 assert(urgent,'token reserve needs a second warning');
 assert.match(urgent.content[0].text,/Do not start another area or optional review/);
 assert.match(urgent.content[0].text,/not a guarantee/);
 assert.equal(reports.retainedExecutionReserveContinuation(assignment,r,tracker),null);
});
test('forged, inconsistent and unknown token runway cannot become trusted pacing advice',()=>{
 const r=receipt(),c=r.execution_continuation;
 c.remaining_resources.total_tokens={used:27000000,limit:28000000,remaining:1000000};
 c.token_runway={basis:'largest_of_last_eight_completed_calls',sample_count:8,tokens_per_call:200000,estimated_calls_remaining:5,advisory_only:true};
 for(const edit of [x=>x.basis='guessed',x=>x.sample_count=9,x=>x.estimated_calls_remaining=200,x=>x.advisory_only=false,x=>x.tokens_per_call=0]){
  const x=structuredClone(r);edit(x.execution_continuation.token_runway);
  assert.throws(()=>reports.retainedExecutionReserveContinuation(assignment,x,{}),/reserve_invalid/);
 }
 const unknown=structuredClone(r);unknown.execution_continuation.remaining_resources.total_tokens={used:null,limit:28000000,remaining:null};
 assert.throws(()=>reports.retainedExecutionReserveContinuation(assignment,unknown,{}),/reserve_invalid/);
});
test('actual tool-boundary loop sends the existing reserve to the next provider without another read or call',async()=>{
 const toolOutputs=[],events=[];let retains=0;
 await runInNewContext('(async()=>{'+source.slice(start,end)+'})()',{
  ...reports,...observationHarness(),computerState:{sidecarAssignment:assignment},response:{},toolOutputs,nativeRequest:{},
  draftingContinuationProgress:{},executionReserveProgress:{},outputs:[],
  retainComputerProviderContext:async()=>{retains++;return receipt();},addComputerEvent:v=>events.push(v)
 });
 assert.equal(retains,1);assert.equal(toolOutputs.length,1);
 assert.match(toolOutputs[0].content[0].text,/100606/);
 assert.match(toolOutputs[0].content[0].text,/save/i);
 assert.equal(events.length,1);
});
test('warning is bounded, updates near exhaustion, and is refreshed on recovery without changing resources',()=>{
 const tracker={},r=receipt(),before=structuredClone(r);
 assert(reports.retainedExecutionReserveContinuation(assignment,r,tracker));
 assert.equal(reports.retainedExecutionReserveContinuation(assignment,r,tracker),null);
 assert(reports.retainedExecutionReserveContinuation(assignment,receipt(29000),tracker));
 assert.equal(reports.retainedExecutionReserveContinuation(assignment,receipt(25000),tracker),null);
 assert(reports.retainedExecutionReserveContinuation(assignment,r,{}));
 assert.deepEqual(r,before);
});
test('no warnings invent zero from unknown usage, grant work on a hold, or accept a foreign binding',()=>{
 for(const reason of ['paused','pending_usage','unsettled_model_effect','budget_exhausted']){
  const r=receipt();Object.assign(r.execution_continuation,{state:'hold',reason});
  assert.equal(reports.retainedExecutionReserveContinuation(assignment,r,{}),null);
 }
 const foreign=receipt();foreign.execution_continuation.binding.run_id='foreign';
 assert.throws(()=>reports.retainedExecutionReserveContinuation(assignment,foreign,{}),/binding_mismatch/);
 const malformed=receipt();malformed.execution_continuation.remaining_resources.active_execution_ms.remaining=-1;
 assert.throws(()=>reports.retainedExecutionReserveContinuation(assignment,malformed,{}),/reserve_invalid/);
 const unknown=receipt();unknown.execution_continuation.remaining_resources.active_execution_ms={used:null,remaining:null,limit:10337914};
 assert.match(reports.retainedExecutionReserveContinuation(assignment,unknown,{}).content[0].text,/"active_execution_ms":null/);
 const notNear=receipt();notNear.execution_continuation.checkpoint_recommended=false;
 assert.equal(reports.retainedExecutionReserveContinuation(assignment,notNear,{}),null);
});
