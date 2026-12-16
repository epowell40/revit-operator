import assert from 'node:assert/strict';import test from 'node:test';
import {pathToFileURL} from 'node:url';import path from 'node:path';
import {projectAssignmentDispatchControlV1} from '@revitoperator/assignment-kernel-v2-contracts';
process.env.OPERATOR_DESKTOP_NO_LISTEN='1';
process.env.OPERATOR_TOKEN||='single-executor-synthetic-token';
const desktop=await import(new URL('../server.js',import.meta.url).href);
const prompt='Inspect the current sheet and retain the native observations.';
const noInputScope={assertControl:async()=>{},authorizeInput:async()=>{throw Error('OS input forbidden in native-loop fixture');},captureScoped:async()=>{throw Error('OS capture forbidden in native-loop fixture');}};
const catalog={schema:'operator.desktop-native-tools.v1',guidance:'You are the sole execution agent.',
 tools:[{type:'function',name:'native__revit_ping',description:'Read',parameters:{type:'object'},strict:false}]};

for(const [executionMode,requested_effect] of [[undefined],[undefined,'read'],['single_actor_review_v1'],['single_actor_review_v1','read']])test('ordinary desktop loop dispatches native work and mode-specific review '+(executionMode??'legacy')+' '+(requested_effect??'original'),async()=>{
 const routes=[];let providers=0,delegates=0;
 const assignment=await desktop.beginSidecarComputerAssignment(prompt,[],{
  ensureComputerBackendSession:async()=>'session',readBackendJson:async(route,opts)=>{
   assert.equal(route,'/api/agent-goal');const body=JSON.parse(opts.body);
   return {goal:{id:'assignment',work_budget:{requested_effect:'read'}},assignment_run:{assignment_id:'assignment',run_id:body.assignment_run_id,generation:1,kernel_version:2}};
  }});
 const result=await desktop.executeComputerLoopForTest(prompt,{
  ...(executionMode?{inputScopeAdapter:noInputScope}:{}),
  readBackendComputerConfig:async()=>({available:true,model:executionMode?'gpt-6.1-terra':'gpt-6.2-sol',reasoning_effort:'medium',desktop_native_tools:true}),
  buildHybridBackendContext:async()=>({revit:{schema:'revit-operator.context.v1',observed_at_utc:new Date().toISOString(),source:{live:true},process_id:123,version:'2024',courier_executor_id:'current',document:{title:'Current model',path:'C:/workspace/current.rvt',projectIdentity:{fingerprint:'current-project'},activeView:{id:45,name:'M103',type:'DrawingSheet'},selection:[]}}}),captureScreenshot:async()=>'AAAA',
  tryFastConfirmedScheduleOpen:async()=>null,tryFastEnlargedPlanPlacementFromPrompt:async()=>null,tryFastSheetNameUpdate:async()=>null,
  tryFastSheetParameterUpdateFromPrompt:async()=>null,tryFastPanelParameterUpdateFromPrompt:async()=>null,
  retainAndProjectFunctionOutput:async(_call,output)=>({model_output:output.native_model_output,evidence_ref:null}),
  executeFunctionToolCallSafely:async()=>{delegates++;throw Error('No helper/other executor should run');},
  readBackendJson:async(route,opts)=>{
   routes.push(route);
   if(opts.method==='GET'){
    assert.equal(route,'/api/assignments/v2/assignment');
    const binding={assignment_id:assignment.goal_id,session_id:assignment.session_id,run_id:assignment.run_id,generation:assignment.generation,principal_id:'principal',document_fingerprint:'project'};
    return {assignment_dispatch_control_v1:projectAssignmentDispatchControlV1({schema:'revit-operator.assignment-kernel-publication/v2',assignment_id:binding.assignment_id,assignment_version:1,
     snapshot:{schema:'revit-operator.assignment-snapshot/v2',assignment_version:1,current_binding:binding,
      outcome:'active',terminal:false,quiescent:true,provider_budget_exhausted:false,completion_proposal:null,provider_call_ids:[],provider_calls:{},
      pending_review_ids:[],pending_input_variable_ids:[],unresolved_unknown_operation_ids:[],in_flight_operation_ids:[],in_flight_provider_call_ids:[]},
     provider_ledger:{schema:'revit-operator.assignment-provider-ledger/v2',assignment_id:binding.assignment_id,run_id:binding.run_id,generation:binding.generation,call_ids:[],in_flight_call_ids:[],calls:{}}})};
   }
   const body=JSON.parse(opts.body);assert.equal(body.assignment_id,assignment.goal_id);
   if(route.endsWith('/catalog'))return {...catalog,execution_mode:executionMode,requested_effect};
   if(route==='/desktop/computer/result'){
    assert.equal(body.message_id,'actual-message');
    assert.equal(body.continuation_outputs.length,1,'retain executed output only, not the unexecuted later call');
    assert.equal(body.continuation_outputs[0].call_id,'native-call');
    return {status:'retained'};
   }
   assert.equal(route,'/api/assignments/v2/desktop-native/call');assert.equal(body.message_id,'actual-message');
   assert.equal(body.response_id,'actual-response');assert.equal(body.call_id,'native-call');
   return {schema:'operator.desktop-native-result.v1',result:{success:true,contentItems:[{type:'inputText',text:'Retained native observation.'}]},stop_reason:'canonical-stop'};
  },
  requestComputerResponse:async(body)=>{
   providers++;assert(!body.tools.some(t=>t.name==='delegate_revit_task'));assert(body.tools.some(t=>t.name==='native__revit_ping'));
   assert(body.tools.some(t=>t.name==='review_current_work'));assert.match(body.instructions,/sole execution agent/);
   assert.doesNotMatch(body.instructions,/delegate_revit_task|queue_revit_batch_job|inspect_revit_context|helper performs|helper findings|scoped handoff/);
   if(executionMode==='single_actor_review_v1'||requested_effect==='read'){
    assert.doesNotMatch(body.instructions,/final native inspection checklist item pending|For the final review, pass complete_inspection_item_id/);
    if(!requested_effect)assert.match(body.instructions,/work-plan item IDs are not native inspection IDs/);
    assert.equal(body.tools.find(t=>t.name==='review_current_work').parameters.properties.complete_inspection_item_id,undefined);
   }else assert.match(body.instructions,/final native inspection checklist item pending/);
   assert.match(body.instructions,/Permission denials.*across UI, shell and native tools/);
   if(requested_effect==='read'){
    assert.match(body.instructions,/This is an inspection/);
    assert.doesNotMatch(body.instructions,/printer-driver|Save As|align-viewports|workshared SaveAs|family variation|load it and assign/i);
    for(const term of ['review_current_work','request_task_input','report_work_for_review','untrusted','Do not purchase','Pause','unknown effect','Never manipulate the Operator Desktop','scope restrictions','Do not print','current native evidence'])
      assert.ok(body.instructions.toLowerCase().includes(term.toLowerCase()),term);
    assert.ok(body.instructions.length<desktop.SAFETY_INSTRUCTIONS.length);
    assert.doesNotMatch(body.instructions,/drafted.*backchecked|visually guided repairs|After checking and saving actionable repairs/);
   }else assert.match(body.instructions,/drafted.*backchecked/);
   assert.match(body.instructions,/when a visible question affects the next edit or at final review/);
   assert.doesNotMatch(body.instructions,/use review_current_work after a useful bounded change/);
   if(!requested_effect)assert.match(body.instructions,/unfinished parent.*open/);
   assert.match(body.tools.find(t=>t.name==='review_current_work').description,/fresh scoped review.*prior.*open/);
   const initialContext=body.input.flatMap(m=>m.content??[]).find(c=>c.type==='input_text'&&c.text?.includes('operator.execution-orientation.v1'));
   assert(initialContext,'already-observed native orientation is delivered without another model tool turn');
   const packet=JSON.parse(initialContext.text);assert.equal(packet.document.title,'Current model');assert.equal(packet.active_view.id,45);assert.equal(packet.verification_authority,false);
   return {id:'actual-response',desktop_message_id:'actual-message',output_text:'',output:[
    {type:'function_call',name:'native__revit_ping',call_id:'native-call',arguments:'{}'},
    {type:'function_call',name:'native__revit_ping',call_id:'must-not-dispatch-after-stop',arguments:'{}'}]};
  }
 });
 assert.equal(providers,1);assert.equal(delegates,0);assert.deepEqual(routes,[...(!executionMode?['/api/assignments/v2/assignment']:[]),'/api/assignments/v2/desktop-native/catalog','/api/assignments/v2/desktop-native/call','/desktop/computer/result']);
 assert.match(result,/Checking the canonical task result/);assert.doesNotMatch(result,/complete|success/i);
});

test("the owner stops a repeated schedule format failure without a third provider turn",async()=>{
 const task="Return one JSON object. Use this structure. "+JSON.stringify({items:[{key:"room"}],pending:[]});
 let turns=0, proposals=0;
 await desktop.beginSidecarComputerAssignment(task,[],{
  ensureComputerBackendSession:async()=>"format-session",readBackendJson:async(_route,opts)=>{
   const body=JSON.parse(opts.body);
   return {goal:{id:"format",work_budget:{requested_effect:"read"}},
    assignment_run:{assignment_id:"format",run_id:body.assignment_run_id,generation:1,kernel_version:2}};
  }});
 await assert.rejects(desktop.executeComputerLoopForTest(task,{
  inputScopeAdapter:noInputScope,
  readBackendComputerConfig:async()=>({available:true,model:"gpt-6.3-astra",reasoning_effort:"medium",desktop_native_tools:true}),
  buildHybridBackendContext:async()=>({revit:{courier_executor_id:"current"}}),captureScreenshot:async()=>"AAAA",
  tryFastConfirmedScheduleOpen:async()=>null,tryFastEnlargedPlanPlacementFromPrompt:async()=>null,tryFastSheetNameUpdate:async()=>null,
  tryFastSheetParameterUpdateFromPrompt:async()=>null,tryFastPanelParameterUpdateFromPrompt:async()=>null,
  retainAndProjectFunctionOutput:async(_call,output)=>({model_output:{type:output.type,call_id:output.call_id,output:output.output},evidence_ref:null}),
  executeFunctionToolCallSafely:async call=>{
   assert.equal(call.name,"report_work_for_review");
   proposals++;
   return {type:"function_call_output",call_id:call.call_id,schedule_correction_required:true,
    output:JSON.stringify({ok:false,error:"work_report_incomplete_schedule",recoverable:true})};
  },
  readBackendJson:async route=>{
   if(route.endsWith("/catalog"))return {...catalog,execution_mode:"single_actor_review_v1",requested_effect:"read"};
   assert(!route.endsWith("/desktop-native/call"));
   return {ok:true,status:"retained"};
  },
  requestComputerResponse:async()=>{
    assert(++turns<=2);
    return {id:"format-response-"+turns,desktop_message_id:"format-message-"+turns,output_text:"",
      output:[{type:"function_call",name:"report_work_for_review",call_id:"report-"+turns,arguments:"{}"}]};
  }
 }),/schedule was still incomplete after one correction/);
 assert.equal(turns,2);
 assert.equal(proposals,2);
});

test('one owner response executes independent native calls serially and stops the remaining batch on canonical control',async()=>{
 let providers=0,active=0;const dispatched=[];
 await desktop.beginSidecarComputerAssignment(prompt,[],{
  ensureComputerBackendSession:async()=>'batch-session',readBackendJson:async(_route,opts)=>{
   const body=JSON.parse(opts.body);return {goal:{id:'batch-assignment',work_budget:{requested_effect:'read'}},
    assignment_run:{assignment_id:'batch-assignment',run_id:body.assignment_run_id,generation:1,kernel_version:2}};
  }});
 const result=await desktop.executeComputerLoopForTest(prompt,{
  inputScopeAdapter:noInputScope,
  readBackendComputerConfig:async()=>({available:true,model:'gpt-6.1-terra',reasoning_effort:'medium',desktop_native_tools:true}),
  buildHybridBackendContext:async()=>({revit:{courier_executor_id:'current'}}),captureScreenshot:async()=>'AAAA',
  tryFastConfirmedScheduleOpen:async()=>null,tryFastEnlargedPlanPlacementFromPrompt:async()=>null,tryFastSheetNameUpdate:async()=>null,
  tryFastSheetParameterUpdateFromPrompt:async()=>null,tryFastPanelParameterUpdateFromPrompt:async()=>null,
  retainAndProjectFunctionOutput:async(_call,output)=>({model_output:output.native_model_output,evidence_ref:null}),
  executeFunctionToolCallSafely:async()=>{throw Error('No second executor');},
  readBackendJson:async(route,opts)=>{
   if(route.endsWith('/catalog'))return catalog;
   if(route==='/desktop/computer/result'){
    const checkpoint=JSON.parse(opts.body);assert.equal(checkpoint.continuation_outputs.length,2);
    assert.deepEqual(checkpoint.continuation_outputs.map(v=>v.call_id),['first','second']);return {status:'retained'};
   }
   assert.equal(route,'/api/assignments/v2/desktop-native/call');assert.equal(active,0,'native calls never overlap');active++;
   const body=JSON.parse(opts.body);dispatched.push(body.call_id);assert.equal(body.response_id,'batch-response');
   await new Promise(resolve=>setTimeout(resolve,1));active--;
   return {schema:'operator.desktop-native-result.v1',result:{success:true,contentItems:[{type:'inputText',text:'Retained observation.'}]},
    stop_reason:body.call_id==='second'?'canonical-stop':null};
  },
  requestComputerResponse:async()=>{
   providers++;assert.equal(providers,1,'no handoff or bookkeeping provider round');
   return {id:'batch-response',desktop_message_id:'batch-message',output_text:'',output:['first','second','must-not-run'].map(call_id=>
    ({type:'function_call',name:'native__revit_ping',call_id,arguments:'{}'}))};
  }
 });
 assert.deepEqual(dispatched,['first','second']);assert.equal(providers,1);assert.equal(active,0);
 assert.match(result,/Checking the canonical task result/);
});
