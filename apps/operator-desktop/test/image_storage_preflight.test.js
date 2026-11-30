import test,{after} from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
const priorEnv={OPERATOR_WORKSPACE_ROOT:process.env.OPERATOR_WORKSPACE_ROOT,OPERATOR_TOKEN:process.env.OPERATOR_TOKEN,OPERATOR_DESKTOP_NO_LISTEN:process.env.OPERATOR_DESKTOP_NO_LISTEN};
const fixtureRoot=fs.mkdtempSync(path.join(os.tmpdir(),'operator-image-preflight-'));
process.env.OPERATOR_WORKSPACE_ROOT=fixtureRoot;
process.env.OPERATOR_TOKEN='synthetic-image-capacity-test-token';
process.env.OPERATOR_DESKTOP_NO_LISTEN='1';
after(()=>{for(const [key,value]of Object.entries(priorEnv)){if(value===undefined)delete process.env[key];else process.env[key]=value;}fs.rmSync(fixtureRoot,{recursive:true,force:true});});
const desktop=await import('../server.js');
const capacity=()=>({ok:true,capacity:{schema:'operator.image-evidence-capacity.v1',observed_at_utc:new Date().toISOString(),remaining_objects:100,remaining_bytes:128*1024**2,minimum_start_objects:32,minimum_start_bytes:32*1024**2,free_bytes:4*1024**3,min_free_bytes:1024**3,reservation:false,ready_for_task:true}});
test('fresh authenticated backend capacity is required, and no request can raise its policy',async()=>{
 let calls=0;const result=await desktop.prepareComputerImageStorage(async(route,options)=>{calls++;assert.equal(route,'/evidence/image-maintenance');assert.deepEqual(options,{method:'POST'});return capacity();});
 assert.equal(calls,1);assert.equal(result.reservation,false);
 for(const patch of [{ready_for_task:false},{remaining_objects:0},{remaining_bytes:0},{free_bytes:0},{remaining_objects:NaN},{reservation:true},{observed_at_utc:'2020-01-01T00:00:00Z'}]){
  await assert.rejects(desktop.prepareComputerImageStorage(async()=>{const r=capacity();Object.assign(r.capacity,patch);return r;}),/image_storage_(start_headroom|capacity_unavailable)/);
 }
 await assert.rejects(desktop.prepareComputerImageStorage(async()=>({ok:true})),/capacity_unavailable/);
});
test('actual ordinary execution loop refuses full retention before launch, capture, action or paid request',async()=>{
 let checked=0,captured=0,paid=0,launched=0,actions=0;
 await desktop.beginSidecarComputerAssignment('Prepare a document package using graphical applications.',[],{
  ensureComputerBackendSession:async()=>'capacity-session',readBackendJson:async(route,opts)=>{
   assert.equal(route,'/api/agent-goal');const body=JSON.parse(opts.body);
   return {goal:{id:'capacity-assignment',work_budget:{requested_effect:'read'}},assignment_run:{assignment_id:'capacity-assignment',run_id:body.assignment_run_id,generation:1,kernel_version:2}};
  }});
 await assert.rejects(desktop.executeComputerLoopForTest('Prepare a document package using graphical applications.',{
  inputScopeAdapter:{assertControl:async()=>{},authorizeInput:async()=>{throw Error('OS input forbidden');},captureScoped:async()=>{throw Error('OS capture forbidden');}},
  readBackendComputerConfig:async()=>({available:true,model:'gpt-6.2-sol',reasoning_effort:'medium'}),
  tryFastConfirmedScheduleOpen:async()=>null,tryFastEnlargedPlanPlacementFromPrompt:async()=>null,tryFastSheetNameUpdate:async()=>null,tryFastSheetParameterUpdateFromPrompt:async()=>null,tryFastPanelParameterUpdateFromPrompt:async()=>null,
  prepareComputerImageStorage:()=>desktop.prepareComputerImageStorage(async()=>{checked++;const r=capacity();r.capacity.remaining_objects=0;r.capacity.ready_for_task=false;return r;}),
  captureScreenshot:async()=>{captured++;throw Error('capture forbidden');},requestComputerResponse:async()=>{paid++;throw Error('provider forbidden');},launchLocalApp:async()=>{launched++;throw Error('launch forbidden');},executeFunctionToolCallSafely:async()=>{actions++;throw Error('input forbidden');}
 }),/image_storage_start_headroom/);
 assert.deepEqual({checked,captured,paid,launched,actions},{checked:1,captured:0,paid:0,launched:0,actions:0});
 await assert.rejects(desktop.executeComputerLoopForTest('Prepare a document package using graphical applications.',{
  inputScopeAdapter:{assertControl:async()=>{},authorizeInput:async()=>{throw Error('OS input forbidden');},captureScoped:async()=>{throw Error('OS capture forbidden');}},
  readBackendComputerConfig:async()=>({available:true,model:'gpt-6.2-sol',reasoning_effort:'medium'}),
  tryFastConfirmedScheduleOpen:async()=>null,tryFastEnlargedPlanPlacementFromPrompt:async()=>null,tryFastSheetNameUpdate:async()=>null,tryFastSheetParameterUpdateFromPrompt:async()=>null,tryFastPanelParameterUpdateFromPrompt:async()=>null,
  prepareComputerImageStorage:()=>desktop.prepareComputerImageStorage(async()=>{checked++;return capacity();}),
  captureScreenshot:async()=>{captured++;throw Error('positive path reached capture boundary');},requestComputerResponse:async()=>{paid++;throw Error('provider forbidden');}
 }),/positive path reached capture boundary/);
 assert.deepEqual({checked,captured,paid},{checked:2,captured:1,paid:0});
});
