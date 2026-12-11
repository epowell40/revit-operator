import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {localApiIntakeAvailable} from '../src/brains/conversation_intake_model.js';
import {getCodexProfilePaths} from '../src/codex/profile_environment.js';
import {assertModelReasoningEffort} from '../src/speed_config.js';
import {exhaustedPlanScouting,advisoryTailAdvice,repeatedDiscoveryReads} from '../src/assignments/advisory_read_pacing.js';
import {assignmentBudgetForPrompt} from '../src/brains/assignment_budget_prompt.js';

test('local key isolation, rotation and account-matched intake',()=> {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'operator-auth-regression-'));
  const env={...process.env};
  try {
    for(const k of Object.keys(process.env))if(/^(OPERATOR_)?OPENAI_/.test(k))delete process.env[k];
    process.env.REVIT_OPERATOR_MODE='local';
    const auth=path.join(root,'service.json'), legacy=path.join(root,'.codex','auth.json');
    fs.mkdirSync(path.dirname(legacy));
    fs.writeFileSync(legacy,'different account');
    process.env.OPERATOR_CODEX_AUTH_FILE=auth;
    for(const key of ['fixture-1','fixture-2']) {
      fs.writeFileSync(auth,JSON.stringify({OPENAI_API_KEY:key}));
      assert.equal(localApiIntakeAvailable(),false);
      process.env.OPENAI_API_KEY=key;
      assert.equal(localApiIntakeAvailable(),true);
      const {codexHome}=getCodexProfilePaths(root,{certified:false} as any);
      assert.equal(JSON.parse(fs.readFileSync(path.join(codexHome,'auth.json'),'utf8')).OPENAI_API_KEY,key);
      assert.equal(fs.readFileSync(legacy,'utf8'),'different account');
    }
    process.env.OPENAI_BASE_URL='https://example.invalid';
    assert.equal(localApiIntakeAvailable(),false);
    delete process.env.OPENAI_BASE_URL;
    process.env.REVIT_OPERATOR_MODE='hosted';
    assert.equal(localApiIntakeAvailable(),false);
    fs.writeFileSync(auth,'invalid');
    assert.throws(()=>getCodexProfilePaths(root,{certified:false} as any),/missing or invalid/);
  } finally {
    for(const key of Object.keys(process.env))if(!(key in env))delete process.env[key];
    Object.assign(process.env,env);
    fs.rmSync(root,{recursive:true,force:true});
  }
});

const binding={assignment_id:'task',generation:1,run_id:'run',session_id:'sid'};
const read=(n:number,page=0)=>({capability_id:'revit_list_schedules',input:{page},target:{},binding,
  purpose:'discovery',requested_effect:'read',persistent_effect:'none',observation_ids:['obs'+n],
  result:{raw_payload_hash:'unchanged',status:'succeeded'},admitted_assignment_version:n*2,
  settled_assignment_version:n*2+1,settlement_state:'settled'});
const task=(...ops:any[]):any=>({current_binding:binding,spec:{execution_policy:{mode:'local_advisory_v1'},requested_effect:'apply'},
  outcome:'active',in_flight_operation_ids:[],unresolved_unknown_operation_ids:[],operations:{...ops}});
test('repeat limit distinguishes identical retained observations from edits, new pages, changed results and verification',()=>{
  const same=task(read(1),read(2),read(3)),next:any=read(4);
  assert.equal(repeatedDiscoveryReads(same,next),3);
  assert.equal(repeatedDiscoveryReads(same,read(4,1) as any),0);
  for (const purpose of ['verification','reconciliation']) assert.equal(repeatedDiscoveryReads(same,{...next,purpose}),0);
  assert.equal(repeatedDiscoveryReads({...same,unresolved_unknown_operation_ids:['unknown']},next),0);
  assert.equal(repeatedDiscoveryReads({...same,spec:{}},next),0);
  for (const change of [{binding:{...binding,generation:2}},{requested_effect:'apply'}, {observation_ids:[]},
    {result:{raw_payload_hash:'changed',status:'succeeded'}},{result:{status:'failed'}}])
    assert.ok(repeatedDiscoveryReads(task(read(1),{...read(2),...change},read(3)),next)<3);
});
test('a long productive batch keeps running, a mixed inspection tail gets a report cue, a new edit resets it',()=>{
  const edit=(i:number)=>({...read(i),requested_effect:'apply',persistent_effect:'applied'});
  const run=Array.from({length:30},(_,i)=>edit(i));
  const checks=Array.from({length:6},(_,i)=>read(i+30,i));
  assert.equal(advisoryTailAdvice(task(...run,...checks.slice(0,5))),undefined);
  assert.match(advisoryTailAdvice(task(...run,...checks))!,/6 operations.*Stop optional checks/);
  assert.equal(advisoryTailAdvice(task(...run,...checks,edit(37))),undefined);
  assert.equal(advisoryTailAdvice(task(...checks)),undefined);
  for(const patch of [{execution_control:{state:'paused'}},{unresolved_unknown_operation_ids:['u']},{pending_input_variable_ids:['q']},{spec:{requested_effect:'apply'}}])
    assert.equal(advisoryTailAdvice({...task(...run,...checks),...patch}),undefined);
});
test('low runway reserves a handoff, Astra rejects none',()=>{
  const status:any={resources:{active_execution_ms:{remaining:40000},operations:{remaining:10}},cost_estimate:{},allocation:{},
    checkpoint_recommended:true,token_runway:{estimated_calls_remaining:2},guidance:'ordinary'};
  assert.match(assignmentBudgetForPrompt(status).guidance,/Stop optional checks/);
  status.token_runway.estimated_calls_remaining=4;
  assert.equal(assignmentBudgetForPrompt(status).guidance,'ordinary');
  assert.throws(()=>assertModelReasoningEffort('gpt-6.3-astra','none'),/requires reasoning/);
  assertModelReasoningEffort('gpt-6.3-astra','medium');
});

test('close out spent plans without cutting off active items, verification, pages or resumed work',()=>{
 const scout:any={...read(30),capability_id:'revit_search_tools'};
 const ops=[{...read(1),requested_effect:'apply',persistent_effect:'applied'},...Array.from({length:12},(_,i)=>read(i+2,i))];
 const s=task(...ops);
 assert.equal(exhaustedPlanScouting(s,scout),false);
 s.work_plan={items:[{item_id:'area'}]};
 assert.equal(exhaustedPlanScouting(s,scout),false);
 s.work_plan_claims=[{item_id:'area'}];
 assert.equal(exhaustedPlanScouting(s,scout),true);
 assert.equal(exhaustedPlanScouting({...s,operations:{...ops.slice(0,-1)}},scout),false);
 assert.equal(exhaustedPlanScouting(s,{...scout,purpose:'verification'}),false);
 assert.equal(exhaustedPlanScouting(s,read(30,9) as any),false);
 assert.equal(exhaustedPlanScouting({...s,execution_control:{state:'running',changed_at:'2026-12-11T00:00:00Z'}},scout),false);
 s.work_plan.items.push({item_id:'final',kind:'inspection'});
 assert.equal(exhaustedPlanScouting(s,scout),false);
});
