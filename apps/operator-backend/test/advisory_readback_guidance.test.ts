import assert from "node:assert/strict";
import test from "node:test";
import { codexAssignmentEvidenceContextV2 } from "../src/brains/codex_assignment_evidence.js";
import {desktopAssignmentFeedbackInputV2} from '../src/desktop_assignment_feedback.js';
import {assignmentBudgetForPrompt} from '../src/brains/assignment_budget_prompt.js';
import {assignmentWorkBudgetStatusV2} from '../src/assignments/assignment_work_allowance_v2.js';
import {DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2} from '../src/assignments/assignment_kernel_v2_progress.js';
const binding = { session_id: "s", assignment_id: "a", run_id: "r", generation: 1, principal_id: "p", document_fingerprint: "d" };
function fixture(): any {
  return { spec: { execution_policy: { mode: "local_advisory_v1" } }, current_binding: binding,
    unresolved_unknown_operation_ids: [], in_flight_operation_ids: [], input_invalidated_operation_ids: [],
    observations: { o: { observation_id: "o", operation_id: "edit", binding, observed_at: "2026-01-01T00:00:00Z", raw_payload_ref: "evidence:retained" } },
    operations: { edit: { operation_id: "edit", binding, requested_effect: "apply", persistent_effect: "applied", settlement_state: "settled",
      verification_operation_ids: [], capability_id: "operator_revit_request", request_identity: { path: "/revit/duplicate-view" }, target: { target_id: "view:23" },
      result: { status: "succeeded", authority: "native-host", native_transaction_state: "committed", affected_target_identities: ["element_id:456"] } } } };
}
test("advisory agent receives exact committed targets and readback guidance without completion authority", () => {
  const s=fixture(),before=JSON.stringify(s),index=JSON.parse(codexAssignmentEvidenceContextV2(s));
  assert.equal(index.schema,"revit-operator.advisory-observation-index/v1");
  assert.deepEqual(index.pending_verification[0].affected_targets,["element_id:456"]);
  assert.match(index.pending_verification[0].guidance,/view-owned-detailing/);
  assert.match(index.usage,/not reapplying/); assert.match(index.usage,/does not certify task completion/);
  assert.equal(index.observations[0].eligible_criterion_ids,undefined);
  assert.equal(JSON.stringify(s),before);
});
test("advisory hints exclude unknown, unsettled, read-only and stale-generation operations",()=>{
  for(const delta of [{persistent_effect:"unknown"},{settlement_state:"open"},{requested_effect:"read"},{binding:{...binding,generation:2}}]){
    const s=fixture();Object.assign(s.operations.edit,delta);
    assert.deepEqual(JSON.parse(codexAssignmentEvidenceContextV2(s)).pending_verification,[]);
  }
});
test("changed intent retains history without prompting restoration of the obsolete edit",()=>{
  const s=fixture();s.input_invalidated_operation_ids=['edit'];const before=JSON.stringify(s);
  const index=JSON.parse(codexAssignmentEvidenceContextV2(s));
  assert.deepEqual(index.pending_verification,[]);assert.equal(index.observations.length,1);
  assert.match(index.usage,/not a request to restore old intent/);assert.equal(JSON.stringify(s),before);
});
test("advisory hints are bounded and require native observation context",()=>{
  const s=fixture();for(let i=0;i<20;i++)s.operations['extra'+i]={...s.operations.edit,operation_id:'extra'+i};
  assert.equal(JSON.parse(codexAssignmentEvidenceContextV2(s)).pending_verification.length,8);
  s.observations={};assert.equal(codexAssignmentEvidenceContextV2(s),'');
});

test('recent route checks stay visible and explain exact per-commit scope without inventing verification',()=>{
 const s=fixture();
 s.provider_calls={};s.spec.created_at='2026-01-01T00:00:00Z';s.spec.requested_effect='apply';
 Object.assign(s.spec.execution_policy,{max_provider_calls:64,max_total_tokens:8000000,max_operations:256,max_wall_clock_ms:1200000});
 for(let i=0;i<12;i++)s.operations['route'+i]={...s.operations.edit,operation_id:'route'+i,settled_assignment_version:i+10,
  request_identity:{path:'/revit/create-mep-route'},target:{target_id:'element_id:'+(100+i)},
  result:{...s.operations.edit.result,affected_target_identities:['element_id:'+(100+i)]}};
 const before=JSON.stringify(s),index=JSON.parse(codexAssignmentEvidenceContextV2(s));
 assert.equal(index.pending_verification[0].operation_id,'route11');
 assert.deepEqual(index.pending_verification_projection,{total_count:13,returned_count:8,complete:false});
 const hint=index.pending_verification[0];assert.deepEqual(hint.next_inspection.body.elementIds,[111]);
 assert.match(hint.guidance,/next_inspection exactly.*Do not merge.*connected equipment/i);
 assert.match(hint.guidance,/separate calls.*one model turn/i);
 assert.equal(hint.check_state,'no_recognized_postcondition');assert.equal(JSON.stringify(s),before);
 const desktop=desktopAssignmentFeedbackInputV2([],s);
 assert.match(JSON.stringify(desktop),/pending_verification_projection/);
});

test('large native transaction inventories stay retrievable without being repeated in every worker and desktop context',()=>{
 const s=fixture();s.provider_calls={};s.spec.created_at='2026-01-01T00:00:00Z';s.spec.requested_effect='apply';
 Object.assign(s.spec.execution_policy,{max_provider_calls:64,max_total_tokens:8000000,max_operations:256,max_wall_clock_ms:1200000});
 Object.assign(s.operations.edit,{opened_at:'2026-01-01T00:00:00Z',settled_at:'2026-01-01T00:00:01Z'});
 s.operations.edit.result.affected_target_identities=Array.from({length:4096},(_,i)=>`element_id:${100000+i}`);
 Object.assign(s.observations.o,{authority:'native-host',raw_payload_hash:'a'.repeat(64)});
 s.operations.edit.result.raw_payload_hash='a'.repeat(64);
 const before=JSON.stringify(s),index=JSON.parse(codexAssignmentEvidenceContextV2(s)),hint=index.pending_verification[0];
 assert.deepEqual(hint.affected_targets,s.operations.edit.result.affected_target_identities.slice(0,16));
 assert.equal(hint.target_id,'view:23');assert.deepEqual(hint.affected_targets_projection,
  {total_count:4096,returned_count:16,complete:false,evidence_id:'retained',usage:'Index sample only when incomplete. Retrieve the retained native result for the full affected inventory; never infer unlisted targets or repeat the edit.'});
 assert(Buffer.byteLength(JSON.stringify(index))<6000);
 const outer=desktopAssignmentFeedbackInputV2([],s),wire=JSON.stringify(outer);
 assert(Buffer.byteLength(wire)<9000);assert.match(wire,/retained/);assert.doesNotMatch(wire,/element_id:104095/);
 assert.equal(s.operations.edit.result.affected_target_identities.length,4096);assert.equal(JSON.stringify(s),before);
 s.observations.o.authority='untrusted-caller';
 const stale=JSON.parse(codexAssignmentEvidenceContextV2(s));
 assert.equal(stale.pending_verification?.[0]?.affected_targets_projection.evidence_id,null);
});
test("schedule guidance separates definition, complete contents and placement evidence",()=>{
  const s=fixture();s.operations.edit.request_identity.path="/revit/create-schedule";
  const hint=JSON.parse(codexAssignmentEvidenceContextV2(s)).pending_verification[0];
  assert.match(hint.guidance,/scheduleId/);assert.match(hint.guidance,/ordered field names and hidden flags/);
  assert.match(hint.guidance,/truncated row sample cannot establish all contents/);
  assert.match(hint.guidance,/does not prove sheet placement/);
  assert.equal(hint.next_inspection,null);
});

function pacingFixture(count:number,limit=350000) {
  const s=fixture();
  Object.assign(s,{outcome:'active',provider_calls:{},pending_input_variable_ids:[],pending_review_ids:[],in_flight_provider_call_ids:[]});
  Object.assign(s.spec,{source_user_request:'Adjust these views and inspect them.',created_at:'2026-01-01T00:00:00Z',requested_effect:'apply'});
  Object.assign(s.spec.execution_policy,{max_provider_calls:12,max_operations:256,max_total_tokens:limit,max_wall_clock_ms:620000});
  Object.assign(s.operations.edit,{opened_at:'2026-01-01T00:00:00Z',settled_at:'2026-01-01T00:00:01Z'});
  const input=[30919,36483,42571,47189,54109,56897,62149,76982], output=[290,460,426,731,1455,1336,489,191];
  const cached=[0,24877,30441,36529,41147,48067,50855,56107];
  for(let i=0;i<count;i++){
    s.provider_calls['r'+i]={binding,controller_turn_id:'same',state:'completed',success:true,provider:'test',model:'model',
      admitted_at:'2026-01-01T00:00:00Z',completed_at:'2026-01-01T00:00:0'+(i+1)+'Z',
      usage:{input_tokens:input[i],output_tokens:output[i],cached_input_tokens:cached[i],total_tokens:input[i]!+output[i]!}};
  }
  return s;
}
function feedback(s:any){
  const before=JSON.stringify(s);
  const status=assignmentWorkBudgetStatusV2(s,DEFAULT_ASSIGNMENT_PROGRESS_BUDGET_V2,'2026-01-01T00:00:10Z');
  const full=JSON.stringify(status),expected=assignmentBudgetForPrompt(status);
  const result=JSON.parse(codexAssignmentEvidenceContextV2(s,'edit',status)),budget=result.host_budget;
  assert.equal(JSON.stringify(s),before);
  assert.equal(JSON.stringify(status),full);
  const ordinary=JSON.parse(codexAssignmentEvidenceContextV2(s,'edit'));
  assert.deepEqual({...result,host_budget:undefined},{...ordinary,host_budget:undefined});
  assert.deepEqual({...budget,guidance:expected.guidance},JSON.parse(JSON.stringify(expected)));
  return {budget,expected};
}

test('growing inputs cue batching early without changing the host runway, evidence, accounting or later guidance',()=>{
  const notices=[],flat=[],remaining=[];
  for(let count=1;count<=8;count++){
    const {budget,expected}=feedback(pacingFixture(count));
    remaining.push(budget.resources.total_tokens.remaining);
    flat.push(budget.token_runway.estimated_calls_remaining);
    if(budget.guidance!==expected.guidance){
      notices.push(count);
      assert.ok(budget.guidance.startsWith(expected.guidance));
      assert.match(budget.guidance,/Group independent reads.*dependent steps sequential.*required checks.*requested save.*handoff.*inspect fresh pixels/);
    }
    if(count===4)assert.match(budget.guidance,/Reserve a focused readback/);
    if(count===5)assert.match(budget.guidance,/Stop optional checks/);
    if(count===6)assert.match(budget.guidance,/handoff now/);
  }
  assert.deepEqual(notices,[2,3]);
  assert.deepEqual(flat,[10,7,5,3,2,1,0,0]);
  assert.deepEqual(remaining,[318791,281848,238851,190931,135367,77134,14496,0]);
});
test('no growth cue on ample resources, flat or shrinking input, incomparable receipts or control holds',()=>{
  const cases=[
    (s:any)=>{s.spec.execution_policy.max_total_tokens=8000000;},
    (s:any)=>{delete s.spec.execution_policy;},
    (s:any)=>{s.provider_calls.r1.controller_turn_id=undefined;},
    (s:any)=>{s.operations.edit.opened_at=undefined;},
    (s:any)=>{s.provider_calls.r2.usage.input_tokens=s.provider_calls.r1.usage.input_tokens;},
    (s:any)=>{s.provider_calls.r1.usage.input_tokens=30000;},
    (s:any)=>{s.provider_calls.r2.usage.input_tokens=null;},
    (s:any)=>{s.provider_calls.r2.usage=undefined;},
    (s:any)=>{s.provider_calls.r2.binding={...binding,generation:2};},
    (s:any)=>{s.provider_calls.r2.success=false;},
    (s:any)=>{s.provider_calls.r1.completed_at=s.provider_calls.r0.completed_at;},
    (s:any)=>{s.provider_calls.r1.completed_at='2027-01-01T00:00:01Z';},
    (s:any)=>{s.provider_calls.r1.controller_turn_id='other';},
    (s:any)=>{s.provider_calls.r1.model='other';},
    (s:any)=>{s.provider_calls.r1.provider='other';},
    (s:any)=>{s.provider_calls.r1.state='dispatched';},
    (s:any)=>{s.execution_control={state:'paused'};},
    (s:any)=>{s.provider_usage_hold={};},
    (s:any)=>{s.pending_input_variable_ids=['input'];},
    (s:any)=>{s.pending_review_ids=['review'];},
    (s:any)=>{s.unresolved_unknown_operation_ids=['prior'];},
    (s:any)=>{s.in_flight_operation_ids=['prior'];},
    (s:any)=>{s.in_flight_provider_call_ids=['prior'];},
    (s:any)=>{s.outcome='blocked';}
  ];
  for(const alter of cases){
    const s=pacingFixture(3);alter(s);
    const {budget,expected}=feedback(s);
    assert.equal(budget.guidance,expected.guidance,String(alter));
  }
});
test('the early cue holds off if a sixth growing response can still fit',()=>{
  const growth=36483-30919;
  const limit=68152+6*36943+21*growth;
  const fits=feedback(pacingFixture(2,limit)),tight=feedback(pacingFixture(2,limit-1));
  assert.equal(fits.budget.guidance,fits.expected.guidance);
  assert.match(tight.budget.guidance,/Group independent reads/);
  assert.equal(fits.budget.token_runway.estimated_calls_remaining,tight.budget.token_runway.estimated_calls_remaining);
});
