import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
import {visualReviewOwner} from '../visual_work_review.mjs';
import {canonicalReviewTaskContext} from '../review_task_context.mjs';
import {createHash} from 'node:crypto';
import {reviewExecutedCode} from '../native_code_review.mjs';
const source=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
const begin=source.indexOf('async function reviewCurrentRevitWork('),end=source.indexOf('function formatRevitContextMessage(',begin);

test('recovered review uses canonical objective rather than the transient resume message',async()=>{
 const binding={assignment_id:'task',session_id:'session',run_id:'run',generation:1,principal_id:null,document_fingerprint:null};
 const local={...binding,goal_id:'task',kernel_version:2},snapshot={schema:'revit-operator.assignment-snapshot/v2',assignment_version:12,current_binding:binding,spec:{source_user_request:'Read the current project title and report it.'},input_values:{},clarifications:{}};
 let canonicalReads=0;
 const invoke=runInNewContext(source.slice(begin,end)+';reviewCurrentRevitWork',{
  JSON,Buffer,Date,Error,AbortSignal,performance,visualReviewOwner,
  computerState:{messages:[{role:'user',text:'Continue the existing task using its saved answers and evidence.'}],sidecarAssignment:local},
  canonicalReviewTaskContext,
  nativeDocumentCheckpointRequestMatchesV2:()=>false,
  attachSidecarAssignmentKernelPublication:async(_read,_input,owner)=>{assert.equal(owner.assignment_id,'task');canonicalReads++;return{assignment_snapshot_v2:snapshot};},
  buildNativeCodeReviewPacket:async(_ids,h)=>({owner:await h.readCanonicalOwner()}),
  reviewExecutedCode:async(_args,h)=>{const text=h.userRequest();await h.codeReviewPacket(['ev1_'+'A'.repeat(32)]);assert.equal(h.userRequest(),text,'Objective stable across packet admission');return{state:'matched',deliveredRequest:text};},
  addComputerEvent(){}
 });
 const result=await invoke({review_mode:'code_execution',code_evidence_ids:['ev1_'+'A'.repeat(32)]},{owner:()=>local,assertControl:async()=>{},readContext:async()=>null,settings:()=>({model:'test',reasoning_effort:'medium'}),evidenceScope:()=>binding,readBackend:async()=>{throw Error('unexpected transport');}});
 assert.equal(result.deliveredRequest,snapshot.spec.source_user_request);
 assert.equal(canonicalReads,1,'Reuse one validated task publication for objective and code owner');
});

const binding={assignment_id:'task',session_id:'session',run_id:'run',generation:1,principal_id:'local',document_fingerprint:'a'.repeat(64)};
function task(){return{schema:'revit-operator.assignment-snapshot/v2',assignment_version:12,current_binding:{...binding},spec:{source_user_request:'Adjust the requested equipment label.'},input_values:{height:'Keep the existing height.',draft:'unresolved'},clarifications:{height:{variable_id:'height',question:'Height?',resolved_at:'2026-11-21T10:00:00Z'},pending:{variable_id:'draft',question:'Pending?'},missing:{variable_id:'absent',resolved_at:'2026-11-21T10:00:00Z'}}};}
test('code-only review delivers the complete canonical brief and digest through the real reviewer',async()=>{
 const evidence='ev1_'+'A'.repeat(32),snapshot=task(),local={...binding,kernel_version:2};
 const objective='Read only. '+ 'A'.repeat(13560)+' Preserve the final instruction. 🚦';
 snapshot.spec.source_user_request=objective;snapshot.clarifications={};
 const messages=[{role:'user',text:'Continue the saved task.'}];
 let publications=0,requests=0;
 const invoke=runInNewContext(source.slice(begin,end)+';reviewCurrentRevitWork',{
  JSON,Buffer,Date,Error,AbortSignal,performance,visualReviewOwner,canonicalReviewTaskContext,reviewExecutedCode,
  computerState:{messages,sidecarAssignment:local},nativeDocumentCheckpointRequestMatchesV2:()=>false,
  attachSidecarAssignmentKernelPublication:async()=>{publications++;return{assignment_snapshot_v2:snapshot};},
  buildNativeCodeReviewPacket:async(ids,h)=>({owner:await h.readCanonicalOwner(),executions:[{call_id:'read',evidence_id:ids[0]}]}),
  addComputerEvent(){}
 });
 const args={review_mode:'code_execution',code_evidence_ids:[evidence]};
 const options={owner:()=>local,assertControl:async()=>{},readContext:async()=>null,
  settings:()=>({model:'test',reasoning_effort:'medium'}),evidenceScope:()=>binding,
  readBackend:async()=>{throw Error('unexpected transport');},requestResponse:async body=>{
   requests++;assert.equal(body.context_role,'independent_review');assert.deepEqual(body.tools,[]);
   assert.equal(JSON.parse(body.input[0].content[0].text).user_request,objective);
   return {status:'completed',output:[],output_text:JSON.stringify({code_review:{status:'matched',observed:'Inspected the requested data.',correction:''}})};
  }};
 const r=await invoke(args,options);
 assert.equal(r.state,'matched',r.reason);assert.equal(publications,1);assert.equal(requests,1);
 assert.equal(r.authority,'supporting_code_assessment');assert.equal(r.native_postcondition_verified,false);assert.equal(r.whole_task_verified,false);
 assert.equal(r.reviewed_calls[0].evidence_id,evidence);
 assert.deepEqual(r.raw_review_evidence.request_context,{sha256:createHash('sha256').update(objective).digest('hex'),characters:objective.length,basis:'host_review_request_context'});
 await assert.rejects(invoke({code_evidence_ids:[evidence]},options),/review_task_context_objective_unavailable/);
 assert.equal(requests,1);
});

test('extended review retains the original compact format and checks all boundaries',()=>{
 const s=task();s.clarifications={};
 for(const size of [12000,12001,16000,24000,24001]){
  const brief=s.spec.source_user_request='x'.repeat(size);
  for(const mode of [undefined,'combined','code_execution']){
   const read=()=>canonicalReviewTaskContext(s,binding,mode);
   if(size<=(mode==='code_execution'?24000:12000))assert.equal(read(),brief);
   else assert.throws(read,/objective_unavailable/);
  }
 }
 s.spec.source_user_request='x'.repeat(13500);s.clarifications=task().clarifications;
 assert.throws(()=>canonicalReviewTaskContext(s,{...binding,generation:2},'code_execution'),/owner_mismatch/);
 assert.match(canonicalReviewTaskContext(s,binding,'code_execution'),/Keep the existing height/);
 s.spec.source_user_request='x'.repeat(24000);
 assert.throws(()=>canonicalReviewTaskContext(s,binding,'code_execution'),/budget_exceeded/);
});

test('review context retains the objective and only actual resolved inputs without modifying history',()=>{
 const s=task(),before=JSON.stringify(s),text=canonicalReviewTaskContext(s,binding);
 assert(text.startsWith(s.spec.source_user_request));assert.match(text,/Keep the existing height\./);assert(!text.includes('unresolved'));assert(!text.includes('Pending?'));
 assert.equal(JSON.stringify(s),before);assert.match(text,/not independent authorization/);
});
test('foreign, missing and malformed canonical context never falls back to a resume message',()=>{
 for(const k of ['assignment_id','session_id','run_id','generation','principal_id','document_fingerprint']){const s=task();s.current_binding[k]=k==='generation'?2:'foreign';assert.throws(()=>canonicalReviewTaskContext(s,binding),/owner_mismatch/,k);}
 for(const patch of [{schema:'wrong'},{assignment_version:0},{spec:{source_user_request:''}},{spec:{source_user_request:'x'.repeat(12001)}},{input_values:null},{clarifications:null}])assert.throws(()=>canonicalReviewTaskContext({...task(),...patch},binding));
});
test('oversized input values are explicitly omitted, recent resolved direction is preserved, and output remains bounded',()=>{
 const s=task();s.input_values={};s.clarifications={};
 for(let i=0;i<40;i++){s.input_values['v'+i]='value'+i+' '+'x'.repeat(800);s.clarifications['c'+i]={variable_id:'v'+i,question:'Question '+i,resolved_at:new Date(Date.UTC(2026,10,21,10,0,i)).toISOString()};}
 s.input_values.huge='z'.repeat(20000);s.clarifications.huge={variable_id:'huge',question:'Large',resolved_at:'2026-11-21T11:00:00Z'};
 const text=canonicalReviewTaskContext(s,binding);assert(text.length<=12000);assert.match(text,/value39/);assert(!text.includes('z'.repeat(100)));assert.match(text,/omitted/);assert.match(text,/Do not infer their contents/);
 assert.equal(canonicalReviewTaskContext(s,binding,'code_execution'),text);
});
