import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {projectExecutionContinuation} from '../../operator-backend/dist/src/assignments/execution_continuation.js';
import {appendObservationStreakFeedback} from '../observation_streak.mjs';

const now='2026-11-28T00:01:00Z';
const binding={assignment_id:'ordinary-assignment',session_id:'ordinary-session',run_id:'ordinary-run',generation:1};
function snapshot(){
 return {current_binding:{...binding,principal_id:'local:shared-token',document_fingerprint:'fixture'},
  spec:{created_at:'2026-11-28T00:00:00Z',requested_effect:'apply',binding:{...binding},
   execution_policy:{mode:'local_advisory_v1',selected_by:'trusted_local_host',session_id:binding.session_id,
    document_fingerprint:'fixture',max_turns:8,max_provider_calls:160,max_operations:256,max_total_tokens:8000000,max_wall_clock_ms:3600000}},
  terminal:false,outcome:'active',quiescent:true,provider_calls:{},operations:{},
  in_flight_provider_call_ids:[],in_flight_operation_ids:[],unresolved_unknown_operation_ids:[],
  pending_input_variable_ids:[],pending_review_ids:[]};
}
function turn(n,continuation=projectExecutionContinuation(snapshot(),now)){
 return {assignment:{...binding,goal_id:binding.assignment_id,kernel_version:2},
  retained:{status:'retained',execution_continuation:continuation},
  response:{id:`r${n}`,output:[{type:'computer_call',call_id:`c${n}`,actions:[{type:'screenshot'}]}]},
  toolOutputs:[{type:'computer_call_output',call_id:`c${n}`,output:{type:'computer_screenshot',image_url:`data:image/png;base64,fresh${n}`}}],
  getActions:c=>c.actions??(c.action?[c.action]:[])};
}
test('real ordinary projector supplies informational hold; third screenshot adds one hint without changing it',()=>{
 const s=snapshot(),before=structuredClone(s),c=projectExecutionContinuation(s,now),tracker={};
 assert.equal(c.state,'hold');assert.equal(c.reason,'ordinary_task_reporting');assert.equal(c.resource_advice_only,true);
 const frozen=structuredClone(c);
 assert.equal(appendObservationStreakFeedback(tracker,turn(1,c)),false);
 assert.equal(appendObservationStreakFeedback(tracker,turn(2,c)),false);
 const third=turn(3,c),image=third.toolOutputs[0];
 assert.equal(appendObservationStreakFeedback(tracker,third),true);
 assert.strictEqual(third.toolOutputs[0],image);assert.equal(third.toolOutputs.length,2);
 assert.match(third.toolOutputs[1].content[0].text,/last three completed tool turns/);
 assert.equal(appendObservationStreakFeedback(tracker,turn(4,c)),false);
 assert.deepEqual(c,frozen);assert.deepEqual(s,before);
});
test('actual projector hard holds reset and suppress ordinary screenshot feedback',()=>{
 const cases=[
  ['paused',s=>s.execution_control={state:'paused'}],
  ['pending_usage',s=>s.provider_usage_hold=true],
  ['pending_usage',s=>s.in_flight_provider_call_ids=['provider']],
  ['unsettled_model_effect',s=>s.quiescent=false],
  ['unsettled_model_effect',s=>s.in_flight_operation_ids=['operation']],
  ['unsettled_model_effect',s=>s.unresolved_unknown_operation_ids=['unknown']],
  ['input_or_review_pending',s=>s.pending_input_variable_ids=['question']],
  ['input_or_review_pending',s=>s.pending_review_ids=['review']],
  ['input_or_review_pending',s=>s.completion_proposal={}],
  ['blocked_progress',s=>s.progress_blocker={code:'blocked_progress'}],
  ['complete',s=>{s.terminal=true;s.outcome='complete'}],
  ['budget_exhausted',s=>s.provider_budget_exhausted=true],
  ['budget_exhausted',s=>{s.spec.execution_policy.max_provider_calls=1;s.provider_calls.one={model:'gpt-6.1-sol',admitted_at:'2026-11-28T00:00:01Z',completed_at:'2026-11-28T00:00:02Z',usage:{input_tokens:1,output_tokens:1,total_tokens:2,cached_input_tokens:0,cache_write_input_tokens:0}}}],
  ['budget_exhausted',s=>s.operations.invalid={opened_at:'unknown'}]
 ];
 for(const [reason,edit] of cases){
  const s=snapshot();edit(s);const c=projectExecutionContinuation(s,now);assert.equal(c.state,'hold');assert.equal(c.reason,reason);
  const tracker={};appendObservationStreakFeedback(tracker,turn(1));appendObservationStreakFeedback(tracker,turn(2));
  const held=turn(3,c),before=structuredClone(held.toolOutputs);assert.equal(appendObservationStreakFeedback(tracker,held),false,reason);assert.deepEqual(held.toolOutputs,before);
  assert.equal(appendObservationStreakFeedback(tracker,turn(4)),false);assert.equal(tracker.count,1);
 }
});
test('ordinary exception requires exact informational reason, four-field binding and valid positive resource meters',()=>{
 for(const edit of [c=>delete c.resource_advice_only,c=>c.reason='no_ready_work',c=>c.binding.run_id='other',
  c=>delete c.remaining_resources.operations,c=>c.remaining_resources.provider_calls.remaining=0,
  c=>c.remaining_resources.total_tokens.remaining=null,c=>c.remaining_resources.active_execution_ms.used=-1,
  c=>c.remaining_resources.operations.remaining=c.remaining_resources.operations.limit+1]){
  const tracker={},c=projectExecutionContinuation(snapshot(),now);edit(c);
  for(let n=1;n<=4;n++)assert.equal(appendObservationStreakFeedback(tracker,turn(n,c)),false);
 }
});
test('actual Sidecar hook accepts ordinary informational projection without another request or control change',()=>{
 const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');const start=source.indexOf('    appendObservationStreakFeedback(observationStreak, {');
 const end=source.indexOf('\n    });',start)+'\n    });'.length;assert(start>0&&end>start);
 const tracker={};
 for(let n=1;n<=3;n++){
  const t=turn(n),before=structuredClone(t.retained),control={sidecarAssignment:t.assignment,stopRequested:false};
  runInNewContext(source.slice(start,end),{appendObservationStreakFeedback,observationStreak:tracker,
   computerState:control,retainedContext:t.retained,response:t.response,toolOutputs:t.toolOutputs,
   getComputerActions:t.getActions,observationFailed:false,steeringInput:null});
  assert.equal(t.toolOutputs.length,n===3?2:1);assert.deepEqual(t.retained,before);assert.equal(control.stopRequested,false);
 }
});
