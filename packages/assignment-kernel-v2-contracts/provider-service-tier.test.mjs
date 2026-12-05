import assert from 'node:assert/strict';
import test from 'node:test';
import {isProviderServiceTierV1,parseAssignmentKernelPublicationV2} from './index.js';

test('service tier permits bounded provider tags only',()=>{
 for(const value of ['auto','default','flex','scale','priority','fast','ultrafast'])assert.equal(isProviderServiceTierV1(value),true);
 for(const value of [undefined,null,{},1,'','default\ncredential','DEFAULT','unknown'])assert.equal(isProviderServiceTierV1(value),false);
});

test('published upstream receipt validates optional tier without inventing legacy metadata',()=>{
 const binding={assignment_id:'assignment',session_id:'session',run_id:'run',generation:1,principal_id:'test-principal'};
 const call={schema:'revit-operator.provider-call/v2',call_id:'call',binding,state:'completed',provider:'openai',model:'gpt-6.2-sol',reasoning_effort:'medium',gap_ids:[],criterion_ids:[],expected_information:[],admitted_at:'2026-11-29T17:00:00Z',completed_at:'2026-11-29T17:00:01Z',success:true,
 upstream_receipt:{call_id:'resp_call',route:'desktop_computer',model:'gpt-6.2-sol',requested_model:'gpt-6.2-sol',started_at_utc:'2026-11-29T17:00:00Z',duration_ms:1000}};
 const publication={schema:'revit-operator.assignment-kernel-publication/v2',assignment_id:'assignment',assignment_version:1,snapshot:{schema:'revit-operator.assignment-snapshot/v2',assignment_version:1,current_binding:binding,provider_call_ids:['call'],in_flight_provider_call_ids:[],provider_calls:{call}},provider_ledger:{schema:'revit-operator.assignment-provider-ledger/v2',assignment_id:'assignment',run_id:'run',generation:1,call_ids:['call'],in_flight_call_ids:[],calls:{call}}};
 assert.equal(parseAssignmentKernelPublicationV2(publication).provider_ledger.calls.call.upstream_receipt.service_tier,undefined);
 call.upstream_receipt.service_tier='default';
 assert.equal(parseAssignmentKernelPublicationV2(publication).provider_ledger.calls.call.upstream_receipt.service_tier,'default');
 for(const invalid of [null,'default\nsecret',{},'unknown']){
  call.upstream_receipt.service_tier=invalid;
  assert.throws(()=>parseAssignmentKernelPublicationV2(publication));
 }
});
