import {executionFailureMessage} from '../target_resolution_failure.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {confirmedWriteStatus} from '../write_grant_policy.js';
import {agentModelRequiresReasoning,normalizeAgentModel} from '../public/agent_model_catalog.mjs';
import {tryConversationIntake} from '../conversation_intake.mjs';
import {retainedExecutionReserveContinuation} from '../work_report.mjs';
test('native grant must agree on scope, expiry, uses and readiness',()=>{
 const local={active:true,mode:'once',uses_remaining:1,expires_at_utc:'2030-01-01T00:00:00.000Z',write_ready:true};
 assert.deepEqual(confirmedWriteStatus(local,{...local,expires_at_utc:'2030-01-01T00:00:00.0000000Z'},0),local);
 for(const diff of [{active:false},{mode:'session'},{uses_remaining:0},{expires_at_utc:'2030-01-01T00:00:01Z'},{write_ready:false}])
   assert.equal(confirmedWriteStatus(local,{...local,...diff},0).active,false);
 assert.equal(confirmedWriteStatus(local,null,0).write_ready,false);
 assert.equal(confirmedWriteStatus(local,local,Date.parse(local.expires_at_utc)).active,false);
});
test('Astra is selectable with reasoning',()=>{
 assert.equal(normalizeAgentModel('gpt-6.3-astra','fallback'),'gpt-6.3-astra');
 assert.equal(agentModelRequiresReasoning('gpt-6.3-astra'),true);
});
test('startup errors identify the phase without echoing arbitrary diagnostics',async()=>{
 for(const [phase,message] of [['preparing_isolation',/temporary workspace/],['awaiting_previous_close',/previous Operator worker/]]){
   await assert.rejects(tryConversationIntake({user_text:'Count equipment'},{authorize:async()=>{},readContext:async()=>({}),route:async()=>({routing_status:'unavailable',startup_phase:phase,error:'private'})}),
     e=>e.status===503 && message.test(e.message) && !e.message.includes('private'));
 }
});
test('a bounded reminder reaches the desktop owner before budget exhaustion',()=>{
 const a={kernel_version:2,assignment_id:'a',run_id:'r',session_id:'s',generation:1};
 const c={schema:'operator.execution-continuation.v1',binding:a,state:'hold',reason:'ordinary_task_reporting',resource_advice_only:true,tail_advice:'Stop optional checks',remaining_resources:{operations:{used:12,remaining:88,limit:100}}};
 const tracker={},call=()=>retainedExecutionReserveContinuation(a,{status:'retained',execution_continuation:c},tracker);
 assert.match(call().content[0].text,/Stop optional/);call();assert.equal(call(),null);
 c.reason='paused';assert.equal(call(),null);
});

test('transport loss does not invite a blind retry or assert that an edit failed',()=>{
 const message=executionFailureMessage(new TypeError('fetch failed'),null,null,'fetch failed');
 assert.match(message,/Check Tasks/);
 assert.match(message,/may already/);
 assert.doesNotMatch(message,/Run failed/);
});
