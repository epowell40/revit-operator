import test,{mock} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {AssignmentJournalV2,reduceAssignmentEventsV2} from '../src/domain/assignment-kernel/index.js';
import {storeEvidence,readAuthoritativeEvidence} from '../src/evidence/evidence_store.js';
import {sweepImageEvidence,maintainImageEvidenceAsync,SCREENSHOT_HISTORY} from '../src/evidence/image_retention.js';
const binding={assignment_id:'trace-task',run_id:'run',generation:1,session_id:'session',principal_id:'local',document_fingerprint:'document'};
const at='2026-01-01T00:00:00.000Z';
function journal(mode:string){
 const j=new AssignmentJournalV2();
 const append=(body:any)=>j.append({schema:'revit-operator.assignment-event/v2',event_id:'e'+(j.events().length+1),assignment_id:binding.assignment_id,assignment_version:j.events().length+1,binding,occurred_at:at,actor:body.event_type==='execution_control_requested'?'authenticated-user':'test',...body});
 append({event_type:'assignment_created',spec:{schema:'revit-operator.assignment-spec/v2',binding,source_user_request:'Review a synthetic file.',requested_effect:'read',semantic_evidence_contract:'revit-operator.semantic-evidence-contract/v2',criteria:[{criterion_id:'c',requirement:'Read the file.',required:true,semantic_fact_requirements:['result.total'],accepted_evaluator_authority_ids:['host'],accepted_observation_authority_ids:['host'],evidence_policy:{schema:'revit-operator.criterion-evidence-policy/v2',allowed_evidence_classes:['task_result','verification'],allowed_fulfillment_roles:['delegated_task_execution','verification'],allowed_fact_classes:['domain','verification'],allowed_capability_ids:[],allowed_result_schema_ids:['inventory-result/v1'],required_fact_ids:['result.total'],require_native_dispatch:true,require_current_generation:true}}],input_variables:[],work_units:[{work_unit_id:'w',requested_effect:'read',execution_class:'independent',dependency_ids:[],criterion_ids:['c'],input_variable_ids:[],independently_useful:true,safe_to_retain:true,rollback_scope:'none'}],authorization_policy_id:'policy',created_at:at}});
 if(mode==='terminal'){append({event_type:'progress_blocked',code:'test_block',gap_ids:['missing-c']});append({event_type:'assignment_terminal',outcome:'blocked',reason:'Test fixture ended.'});return j.events();}
 if(mode==='missing_usage'||mode==='inflight'){
  append({event_type:'provider_call_state_recorded',call_id:'call',state:'admitted',provider:'test',model:'test',reasoning_effort:null,gap_ids:['missing-c'],criterion_ids:['c'],expected_information:['Observe the file.']});
  if(mode==='missing_usage'){append({event_type:'provider_call_state_recorded',call_id:'call',state:'dispatched'});append({event_type:'provider_call_state_recorded',call_id:'call',state:'completed',success:false});}
 }
 if(mode==='review')append({event_type:'review_requested',review_id:'review',work_unit_ids:['w'],reason:'Review output.'});
 else if(mode!=='active')append({event_type:'execution_control_requested',command_id:'pause',action:'pause',expected_command_id:null});
 return j.events();
}
function fixture(mode='paused'){
 const events=journal(mode);
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'screenshot-history-')),prior=process.env.OPERATOR_WORKSPACE_ROOT;process.env.OPERATOR_WORKSPACE_ROOT=root;
 const disk=fs.statfsSync(root),spy=mock.method(fs,'statfsSync',()=>({...disk,bavail:Math.ceil(4*1024**3/disk.bsize)}));
 const goal=path.join(root,'artifacts/goals',binding.assignment_id,'goal.json');fs.mkdirSync(path.dirname(goal),{recursive:true});
 fs.writeFileSync(goal,JSON.stringify({assignment_kernel_v2:{events}}));
 const rows=Array.from({length:8},(_,i)=>storeEvidence({scope:binding,source:'operator_desktop.screenshot',media_type:'image/png',raw:Buffer.from('synthetic-pixels-'+i),trust_level:'untrusted_caller',verification_relevance:'supporting'}));
 const evidence=path.join(root,'evidence'),now=Date.now()+2*SCREENSHOT_HISTORY.idleGraceMs;
 return{root,goal,rows,evidence,now,events,close(){spy.mock.restore();if(prior===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;else process.env.OPERATOR_WORKSPACE_ROOT=prior;fs.rmSync(root,{recursive:true,force:true});}};
}
test('real paused and review journals prune idle navigation history to two without settling or modifying the task',()=>{
 for(const mode of ['paused','review']){const f=fixture(mode);try{
  const before=fs.readFileSync(f.goal),s=reduceAssignmentEventsV2(f.events);assert.equal(s.terminal,false);assert.equal(s.quiescent,true);
  const plan=sweepImageEvidence(f.root,f.evidence,{now:f.now,dryRun:true});assert.equal(plan.removedObjects,6);assert.equal(plan.dryRun,true);assert(!fs.existsSync(path.join(f.evidence,'image-retention.jsonl')));for(const row of f.rows)assert(fs.existsSync(path.join(f.root,row.ref.artifact_location)));
  const r=sweepImageEvidence(f.root,f.evidence,{now:f.now});assert.equal(r.removedObjects,6);assert.equal(r.objects,2);assert.deepEqual(fs.readFileSync(f.goal),before);
  assert.equal(sweepImageEvidence(f.root,f.evidence,{now:f.now}).removedObjects,0);
  const deleted=f.rows.find(r=>!fs.existsSync(path.join(f.root,r.ref.artifact_location)))!;
  assert.throws(()=>readAuthoritativeEvidence(deleted.ref,binding),/unavailable or expired/);
  assert.match(fs.readFileSync(path.join(f.evidence,'image-retention.jsonl'),'utf8'),/idle_screenshot_history/);
 }finally{f.close();}}
});
test('active, newly paused, missing and corrupt journals retain all pixels',()=>{
 for(const mode of ['active','recent','missing','corrupt']){const f=fixture(mode==='active'?'active':'paused');try{
  if(mode==='missing')fs.unlinkSync(f.goal);if(mode==='corrupt')fs.writeFileSync(f.goal,'broken');
  assert.equal(sweepImageEvidence(f.root,f.evidence,{now:mode==='recent'?Date.now():f.now}).removedObjects,0);
 }finally{f.close();}}
});
test('review-tail images also expire after seven idle days instead of accumulating forever',()=>{
 const f=fixture('review');try{assert.equal(sweepImageEvidence(f.root,f.evidence,{now:f.now}).objects,2);assert.equal(sweepImageEvidence(f.root,f.evidence,{now:f.now+SCREENSHOT_HISTORY.maxAgeMs}).objects,0);assert.equal(reduceAssignmentEventsV2(f.events).outcome,'awaiting_user_review');}finally{f.close();}
});
test('terminal age expiry also protects canonical citations and non-screenshot artifact images',()=>{
 const f=fixture('terminal');try{const first=f.rows[0]!.ref,second=f.rows[1]!.ref,g=JSON.parse(fs.readFileSync(f.goal,'utf8'));g.evidence_log=[first.evidence_id];fs.writeFileSync(f.goal,JSON.stringify(g));fs.writeFileSync(path.join(f.evidence,'refs',second.evidence_id+'.json'),JSON.stringify({...second,source:'saved-user-output'}));
  sweepImageEvidence(f.root,f.evidence,{now:f.now+SCREENSHOT_HISTORY.maxAgeMs});for(const r of [first,second])assert(fs.existsSync(path.join(f.root,r.artifact_location)));
 }finally{f.close();}
});
test('admitted provider work and completed responses lacking usage retain all pixels',()=>{
 for(const mode of ['inflight','missing_usage']){const f=fixture(mode);try{const state=reduceAssignmentEventsV2(f.events);assert.equal(Object.keys(state.provider_calls).length,1);assert.equal(sweepImageEvidence(f.root,f.evidence,{now:f.now}).removedObjects,0);}finally{f.close();}}
});
test('pins, source images, verification relevance, relationships, canonical references and shared active ownership remain protected',()=>{
 for(const mode of ['pin','source','required','relationship','canonical','shared']){const f=fixture();try{
  const first=f.rows[0]!.ref,file=path.join(f.evidence,'refs',first.evidence_id+'.json');
  if(mode==='pin')fs.writeFileSync(path.join(f.evidence,'retention-pins.json'),JSON.stringify({content_hashes:[first.content_hash]}));
  if(mode==='source')fs.writeFileSync(file,JSON.stringify({...first,source:'operator_desktop.user_reference_image'}));
  if(mode==='required')fs.writeFileSync(file,JSON.stringify({...first,verification_relevance:'required'}));
  if(mode==='relationship')fs.writeFileSync(file,JSON.stringify({...first,relationships:[{evidence_id:'proof',relation:'capture_for'}]}));
  if(mode==='canonical'){const g=JSON.parse(fs.readFileSync(f.goal,'utf8'));g.evidence_log=[first.evidence_id];fs.writeFileSync(f.goal,JSON.stringify(g));}
  if(mode==='shared')storeEvidence({scope:{session_id:'other',assignment_id:'active'},source:'operator_desktop.screenshot',media_type:'image/png',raw:Buffer.from('synthetic-pixels-0'),trust_level:'untrusted_caller',verification_relevance:'supporting'});
  sweepImageEvidence(f.root,f.evidence,{now:f.now});assert(fs.existsSync(path.join(f.root,first.artifact_location)),mode);
 }finally{f.close();}}
});
test('a resumed journal between planning and deletion prevents trace expiry',t=>{
 const f=fixture();try{const read=fs.readFileSync;let reads=0;
  t.mock.method(fs,'readFileSync',((p:any,...args:any[])=>{if(String(p)===f.goal&&++reads===2)fs.writeFileSync(f.goal,JSON.stringify({assignment_kernel_v2:{events:journal('active')}}));return (read as any)(p,...args);}) as any);
  assert.equal(sweepImageEvidence(f.root,f.evidence,{now:f.now}).removedObjects,0);
 }finally{t.mock.restoreAll();f.close();}
});

test('async replay planning cannot authorize expiry after the task resumes',async t=>{
 const f=fixture();try{
  // Make the synthetic captures old enough for ordinary host maintenance.
  for(const row of f.rows){const file=path.join(f.evidence,'refs',row.ref.evidence_id+'.json');fs.writeFileSync(file,JSON.stringify({...row.ref,created_at_utc:at}));}
  const read=fs.readFileSync;let reads=0;
  t.mock.method(fs,'readFileSync',((p:any,...args:any[])=>{if(String(p)===f.goal&&++reads===2)fs.writeFileSync(f.goal,JSON.stringify({assignment_kernel_v2:{events:journal('active')}}));return (read as any)(p,...args);}) as any);
  const result=await maintainImageEvidenceAsync(f.root,f.evidence);assert.equal(result.cleanup.removedObjects,0);assert(reads>=2);
  for(const row of f.rows)assert(fs.existsSync(path.join(f.root,row.ref.artifact_location)));
 }finally{t.mock.restoreAll();f.close();}
});
