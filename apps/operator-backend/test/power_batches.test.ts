import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {preparePowerBatch,registeredPowerPlan,resolvePowerBatch} from '../src/assignments/power_batches.js';

test('local power registration binds exact request, drawing, owner and pinned bytes',t=>{
 const dir=mkdtempSync(join(tmpdir(),'power-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
 const file=join(dir,'plan.json'), fingerprint=hash('template');
 const target={document_session_id:'doc',document_path:'input.rvt',revit_process_id:15};
 const b={document_fingerprint:fingerprint,session_id:'chat',assignment_id:'a',run_id:'b',generation:2};
 const spec={execution_policy:{mode:'local_advisory_v1'},requested_effect:'apply',source_user_request:'draft'};
 const owner={goal:{work_budget:target},snapshot:{spec,current_binding:b}} as any;
 const row={x:1,y:2,wall:44,aff:18,comment:'desk'};
 const raw=JSON.stringify({version:1,requestHash:hash('draft'),processId:15,documentSession:'doc',path:'input.rvt',
   fingerprint,link:12,symbol:55,level:'Level 1',view:88,batches:[[row],[{...row,aff:54}]]});
 writeFileSync(file,raw);
 const env={REVIT_OPERATOR_MODE:'local',OPERATOR_POWER_STUDY_PATH:file,OPERATOR_POWER_STUDY_SHA256:hash(raw)};
 const lookup=()=>registeredPowerPlan(owner,env,true);
 const entry=lookup();assert.ok(entry);
 assert.equal(registeredPowerPlan(owner,env,false),undefined);
 assert.equal(registeredPowerPlan(owner,{},true),undefined);
 for(const [object,field,value] of [[spec,'requested_effect','read'],[spec,'source_user_request','other'],
   [target,'document_session_id','other'],[target,'document_path','copy.rvt'],[target,'revit_process_id',17],
   [b,'document_fingerprint',hash('other')],[env,'REVIT_OPERATOR_MODE','hosted']] as const){
   const prev=(object as any)[field];(object as any)[field]=value;assert.equal(lookup(),undefined);(object as any)[field]=prev;
 }
 const call=(extra:object={})=>resolvePowerBatch('revit_call_tool',{method:'POST',path:'/revit/place-families',
   body:{power_plan:entry.key,batch:2,dryRun:true,...extra}},lookup).body as any;
 assert.equal(call().instances[0].z,4.5);
 assert.equal(call().instances[0].maxHostProjectionFt,.01);
 assert.equal(call({dryRun:false}).instances[0].maxHostProjectionFt,.01);
 assert.throws(()=>call({maxHostProjectionFt:100}),/power_plan_request_invalid/);
 assert.equal("expectedFaceNormal" in call().instances[0],false);
 assert.equal("faceOrientation" in call().instances[0],false);
 assert.throws(()=>call({faceOrientation:'local_y_up'}),/power_plan_request_invalid/);
 assert.throws(()=>call({expectedFaceNormal:[0,1,0]}),/power_plan_request_invalid/);
 assert.equal(call().dryRun,true);assert.equal(call({dryRun:false}).dryRun,false);
 assert.deepEqual(call().idempotency,{enabled:true,toleranceFt:0.01});
 for(const invalid of [{batch:0},{batch:3},{batch:1.5},{instances:[]},{dryRun:'false'},{power_plan:hash('wrong')}]){
   assert.throws(()=>call(invalid));
 }
 b.generation++;assert.throws(()=>call());b.generation--;
 const plain={body:{dryRun:false}};
 assert.equal(resolvePowerBatch('revit_call_tool',plain,()=>{throw Error()}),plain);
 writeFileSync(file,raw+' ');assert.equal(lookup(),undefined);
 const registered=JSON.parse(raw);
 const pin=()=>{
   const bytes=JSON.stringify(registered);
   writeFileSync(file,bytes);env.OPERATOR_POWER_STUDY_SHA256=hash(bytes);
   return lookup();
 };
 registered.faceOrientation='local_y_up';
 registered.batches[1][0].normal=[.6,-.8];
 const upright=pin();assert.ok(upright);
 assert.throws(()=>call(),/power_plan_request_invalid/);
 const instance=call({power_plan:upright.key}).instances[0];
 assert.deepEqual(instance.expectedFaceNormal,[.6,-.8,0]);
 assert.equal(instance.faceOrientation,'local_y_up');
 for(const bad of [[0,0],[1,1],[1,0,0],"W"]){
   registered.batches[1][0].normal=bad;assert.equal(pin(),undefined);
 }
 registered.batches[1][0].normal=[1,0];
 // A level hosted above or below the model origin cannot use AFF as
 // absolute Z. Neither a symbol nor the project elevation is caller-editable.
 const elevated=JSON.parse(raw);
 Object.assign(registered,{...elevated,version:2,faceOrientation:'local_y_up',levelModelZFt:130.75,
   batches:[{symbol:90,points:[{...row,normal:[0,1]}]},{symbol:91,points:[{...row,aff:48,normal:[-1,0]}]}]});
 assert.equal(pin(),undefined); // rejects ambiguous global symbol
 delete registered.symbol;
 const second=pin();assert.ok(second);
 const projected=call({power_plan:second.key,batch:2});
 assert.equal(projected.familySymbolId,91);
 assert.equal(projected.instances[0].z,134.75);
 assert.equal(projected.instances[0].coordinateMode,'absolute_model');
 assert.deepEqual(projected.instances[0].expectedFaceNormal,[-1,0,0]);
 assert.equal(call({power_plan:second.key,batch:1,dryRun:false}).instances[0].z,132.25);
 for(const forbidden of [{levelModelZFt:0},{symbol:12},{points:[]},{z:5}]){
  assert.throws(()=>call({power_plan:second.key,...forbidden}),/power_plan_request_invalid/);
 }
 registered.levelModelZFt=-13;
 const below=pin();assert.ok(below);
 assert.throws(()=>call({power_plan:second.key}),/power_plan_request_invalid/);
 assert.equal(call({power_plan:below.key}).instances[0].z,-9);
 assert.throws(()=>call({power_plan:below.key,batch:3}),/power_plan_batch_out_of_range/);
 for(const invalid of [null,undefined,true,'100',1e6]){
   registered.levelModelZFt=invalid;assert.equal(pin(),undefined);
 }
 registered.levelModelZFt=0;
 delete registered.batches[0].points[0].normal;assert.equal(pin(),undefined);
 registered.batches[0].points[0].normal=[0,1];assert.ok(pin());
 const point=registered.batches[1].points[0];
 const signed={profile:'counter_54in',aboveCounter:true,emergency:false,usb:true};
 point.graphics=signed;
 const graphic=pin();assert.ok(graphic);
 const saved=call({power_plan:graphic.key});
 assert.deepEqual(preparePowerBatch(registered,2,true),saved);
 for(const n of [0,3,NaN,1.4])assert.throws(()=>preparePowerBatch(registered,n,true));
 assert.throws(()=>preparePowerBatch(registered,1,'true' as any));
 assert.deepEqual(saved.instances[0].parameters,{'Comments':'desk','Counter 54in':'1','Emergency':'0','Text Side 1':'U'});
 assert.throws(()=>call({power_plan:graphic.key,graphics:signed}),/power_plan_request_invalid/);
 assert.throws(()=>call({power_plan:graphic.key,parameters:{Emergency:'1'}}),/power_plan_request_invalid/);
 for(const illegal of [{...signed,profile:'other'},{...signed,emergency:1},{...signed,parameters:{}},
   {...signed,branch:'A'},{...signed,usb:'X'},{aboveCounter:false},null]){
   point.graphics=illegal;assert.equal(pin(),undefined);
 }
 point.graphics={...signed,aboveCounter:false,emergency:true,usb:false};
 const red=pin();assert.ok(red);
 assert.deepEqual(call({power_plan:red.key}).instances[0].parameters,
   {'Comments':'desk','Counter 54in':'0','Emergency':'1'});
 delete point.graphics;
 registered.faceOrientation='guess';assert.equal(pin(),undefined);
 const bad=raw.replace('"wall":44','"wall":44,"parameters":{}');
 writeFileSync(file,bad);env.OPERATOR_POWER_STUDY_SHA256=hash(bad);assert.equal(lookup(),undefined);
});
