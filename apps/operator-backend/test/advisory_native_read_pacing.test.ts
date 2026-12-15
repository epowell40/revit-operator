import assert from 'node:assert/strict';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {advisoryTailAdvice,repeatedDiscoveryReads,exhaustedPlanScouting} from '../src/assignments/advisory_read_pacing.js';
import {operationPurpose} from '../src/assignments/assignment_operation_purpose.js';
import {assignmentBudgetForPrompt} from '../src/brains/assignment_budget_prompt.js';
import {assignmentWorkBudgetStatusV2} from '../src/assignments/assignment_work_allowance_v2.js';
import {DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2 as budget} from '../src/domain/assignment-kernel/progress/contracts.js';

const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
const at=(i:number)=>new Date(1700000000000+1000*i).toISOString();
const binding={assignment_id:'a',run_id:'r',generation:1,session_id:'s',principal_id:'u',document_fingerprint:'d'};
function run(sequence:string){
  const s:any={current_binding:binding,spec:{requested_effect:'read',created_at:at(0),
    execution_policy:{...budget,mode:'single_actor_review_v1'}},outcome:'active',provider_calls:{},operations:{},
    observations:{},in_flight_operation_ids:[],unresolved_unknown_operation_ids:[]};
  for(const [i,key] of Array.from(sequence).entries()){
    const id='o'+i,obs='obs'+i,request_identity={request_signature:hash('request'+key)},raw_payload_hash=hash('answer'+key);
    s.operations[id]={operation_id:id,requested_effect:'read',capability_id:'revit_call_tool',binding,
      input:{page:key},purpose:operationPurpose('read',s),target:{target_id:key},request_identity,observation_ids:[obs],
      persistent_effect:'none',settlement_state:'settled',admitted_assignment_version:2*i+1,settled_assignment_version:2*i+2,
      opened_at:at(2*i+1),settled_at:at(2*i+2),result:{authority:'native-host',binding,dispatch_state:'dispatched',
        persistent_effect:'none',status:'succeeded',request_identity,raw_payload_hash}};
    s.observations[obs]={operation_id:id,binding,authority:'native-host',raw_payload_hash};
  }
  return s;
}
test('recognize short exact cycles in primary reads without refusing a call or changing the allowance',()=>{
  for(const seq of ['AAA','ABABAB','ABCABCABC','ABCDABCDABCD']){
    const s=run(seq),unchanged=structuredClone(s),op=s.operations.o0;
    assert.equal(op.purpose,'work');
    assert.equal(repeatedDiscoveryReads(s,op),0);assert.equal(exhaustedPlanScouting(s,op),false);
    assert.match(advisoryTailAdvice(s)!,/identical results three times/);
    const status=assignmentWorkBudgetStatusV2(s,budget,at(40));
    assert.match(assignmentBudgetForPrompt(status).tail_advice!,/Preserve required checks/);
    assert.equal(status.resources.operations.used,seq.length);
    assert.equal(status.resources.operations.limit,budget.max_operations);
    assert.deepEqual(s,unchanged);
  }
});
test('distinct pages, changed evidence, verification, retries, recovery and stale receipts break the cycle',()=>{
  for(const seq of ['AA','ABAB','ABCDEFG','AABA','ABCABCABD','AAAAB']) assert.equal(advisoryTailAdvice(run(seq)),undefined);
  const other={...binding,generation:2};
  const updates=[{binding:other},{target:{target_id:'B'}},{request_identity:{request_signature:hash('page2')}},
    {verification_of_operation_id:'prior'},{purpose:'verification'},{purpose:'reconciliation'},{retry_of_operation_id:'prior'},
    {requested_effect:'apply'},{persistent_effect:'applied'},{settlement_state:'open'},{observation_ids:[]},
    {parent_operation_id:'wrapper'},{result:{status:'failed'}}];
  for(const patch of updates){const s=run('AAA');Object.assign(s.operations.o1,patch);assert.equal(advisoryTailAdvice(s),undefined);}
  for(const patch of [{authority:'caller'},{raw_payload_hash:hash('changed')},{binding:other},{operation_id:'o0'}]){
    const s=run('AAA');Object.assign(s.observations.obs1,patch);assert.equal(advisoryTailAdvice(s),undefined);
  }
  const s=run('AAA');s.operations.o1.result.raw_payload_hash=s.observations.obs1.raw_payload_hash=hash('changed');
  assert.equal(advisoryTailAdvice(s),undefined);
});
test('respect controls and generation boundaries, keep existing post-edit advice intact',()=>{
  for(const patch of [{terminal:true},{execution_control:{state:'paused'}},{pending_review_ids:['review']},
    {provider_usage_hold:{}},{provider_budget_exhausted:true},{completion_proposal:{}},{progress_blocker:{}},
    {pending_input_variable_ids:['q']},{input_invalidated_operation_ids:['o1']},{in_flight_operation_ids:['open']},
    {unresolved_unknown_operation_ids:['unknown']},{execution_control:{state:'running',changed_at:at(3)}},
    {user_followup_allocation:{allocated_at:at(3)}},{spec:{requested_effect:'read'}}])
    assert.equal(advisoryTailAdvice({...run('AAA'),...patch}),undefined);
  const s=run('AAAAAAA');s.spec.requested_effect='apply';s.spec.execution_policy.mode='local_advisory_v1';
  for(const op of Object.values(s.operations) as any[])op.purpose='discovery';
  assert.match(advisoryTailAdvice(s)!,/three times/);
  Object.assign(s.operations.o0,{persistent_effect:'applied',requested_effect:'apply'});
  assert.match(advisoryTailAdvice(s)!,/6 operations.*Stop optional checks/);
});
