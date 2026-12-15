import {analyzeDesignInput} from '../src/assignments/design_read_input.js';
import {analyzePowerInput} from '../src/assignments/power_read_input.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {payloadDigestV2} from '@revitoperator/payload-digest-v2';
import {storeEvidence} from '../src/evidence/evidence_store.js';
import {__closeForTests} from '../src/memory/sqlite_store.js';
import {AssignmentJournalV2,canonicalJsonV2} from '../src/domain/assignment-kernel/index.js';
import {buildHostProgressEpochV2} from '../src/assignments/supporting_discovery_progress.js';
import {nativeProgramDiscoveryMembersV2,nativeProgramDiscoveryIdentitiesV2} from '../src/assignments/native_program_discovery_progress.js';
import {observationAdmissibilityForCriterionV2} from '../src/domain/assignment-kernel/semantic_admissibility.js';

const sha=(s:string)=>'sha256:'+createHash('sha256').update(s).digest('hex');
const packed=(a:string[])=>a.map(v=>`${v.length}:${v}\n`).join('');
const binding={assignment_id:'read-discovery',run_id:'run',session_id:'session',generation:1,principal_id:'local',document_fingerprint:'c'.repeat(64)};
const apiA='P:Autodesk.Revit.DB.Document.ProjectInformation',apiB='P:Autodesk.Revit.DB.View.ViewTemplateId',apiC='P:Autodesk.Revit.DB.IndependentTag.TagHeadPosition';
function workspace(fn:()=>void){const prior=process.env.OPERATOR_WORKSPACE_ROOT,root=fs.mkdtempSync(path.join(os.tmpdir(),'native-discovery-'));
 process.env.OPERATOR_WORKSPACE_ROOT=root;try{fn();}finally{__closeForTests();if(prior===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;else process.env.OPERATOR_WORKSPACE_ROOT=prior;fs.rmSync(root,{recursive:true,force:true});}}
function initial():any{
 const j=new AssignmentJournalV2();j.append({schema:'revit-operator.assignment-event/v2',event_id:'created',assignment_id:binding.assignment_id,assignment_version:1,binding,
  occurred_at:'2026-11-11T10:00:00Z',actor:'test',event_type:'assignment_created',spec:{schema:'revit-operator.assignment-spec/v2',binding,
   source_user_request:'Correct the marked sheets.',requested_effect:'apply',semantic_evidence_contract:'revit-operator.semantic-evidence-contract/v2',
   criteria:[{criterion_id:'work',requirement:'Marked content corrected.',required:true,semantic_fact_requirements:['requested_change_verified'],accepted_evaluator_authority_ids:['deterministic-controller'],accepted_observation_authority_ids:['native-host'],
    evidence_policy:{schema:'revit-operator.criterion-evidence-policy/v2',allowed_evidence_classes:['task_result'],allowed_fulfillment_roles:['delegated_task_execution'],allowed_fact_classes:['domain'],
     allowed_capability_ids:['operator_run_dynamic_revit_program'],allowed_result_schema_ids:['operator-dynamic-runtime/mcp-program/v2'],required_fact_ids:['requested_change_verified'],require_native_dispatch:true,require_current_generation:true}}],
   input_variables:[],work_units:[],authorization_policy_id:'policy',created_at:'2026-11-11T10:00:00Z'}} as any);return j.snapshot();
}
function read(before:any,id:string,members:string[],options:{source?:string;output?:string;mutate?:(p:any)=>void;trust?:any;sourceLabel?:string}={}){
 const b=before.current_binding,source=options.source??'public class Inspect { /* native read */ }',sourceHash=sha(source.replace(/\r\n?/g,'\n'));
 const input={mode:'read',source,target_revit_year:'2024',native_program:{entry_type:'Inspect'}};
 const a:any={schema:'dynamic-revit-native-compile-artifact/v1',revitYear:2024,mode:'read',entryType:'Inspect',sourceHash,assemblyHash:sha('assembly'),
  references:[{name:'RevitAPI',version:'24.3.0.0',sha256:sha('reference')}],directNativeMembers:members.map(v=>({id:v,declaringType:v.slice(2,v.lastIndexOf('.')),name:v.slice(v.lastIndexOf('.')+1),mutationHint:false}))};
 const scope={EffectScope:'listed_elements',DocumentFingerprint:'sha256:'+b.document_fingerprint,DocumentSessionId:'native-session',DocumentRevision:0,
  NativeScopeHash:sha('scope'),AllowCreate:false,MaxAffectedElements:0,AllowedExistingElementIds:[],DeadlineMs:5000};
 const sorted=[...a.directNativeMembers].sort((x,y)=>x.id<y.id?-1:x.id>y.id?1:0);
 const artifactHash=sha(packed([a.schema,'2024',a.mode,a.entryType,sourceHash,a.assemblyHash,'RevitAPI','24.3.0.0',sha('reference'),String(sorted.length),...sorted.flatMap(m=>[m.id,m.declaringType,m.name,'0'])]));
 const n={schema:'dynamic-revit-native-execution-receipt/v1',preparation_id:'prep-'+id,success:true,read_only:true,source_hash:sourceHash,assembly_hash:a.assemblyHash,
  native_binding_hash:sha(packed(['dynamic-revit-native-program-binding/v1',artifactHash,scope.DocumentFingerprint,scope.DocumentSessionId,'0',scope.NativeScopeHash,'0','0','5000'])),
  document_fingerprint:scope.DocumentFingerprint,document_session_id:scope.DocumentSessionId,document_revision_before:0,program_result:options.output??'Actual native program output',
  transaction:{status:'not_started',committed:false,added_element_ids:[],modified_element_ids:[],deleted_element_ids:[],affected_element_ids:[]}};
 const prep={Schema:'dynamic-revit-native-preparation/v1',PreparationId:n.preparation_id,SourceHash:sourceHash,Scope:scope,
  Document:{ProjectFingerprint:scope.DocumentFingerprint,SessionId:scope.DocumentSessionId},References:[{Name:'RevitAPI',Version:'24.3.0.0',Sha256:sha('reference')}]};
 const p:any={schema:'revit-operator.dynamic-revit-program-run.v1',execution_lane:'native',requested_mode:'read',execution_status:'completed',execution_ok:true,iteration:{source_sha256:sourceHash},
  evidence:{schema:'dynamic-revit-native-program-evidence/v1',ok:true,nativeExecutionReceipt:JSON.stringify(n),snapshotReceipt:JSON.stringify(prep),workerOutput:{nativeProgramArtifact:a}}};
 options.mutate?.(p);
 const ref=storeEvidence({scope:{...b,attempt_id:id},source:options.sourceLabel??'assignment_kernel_v2:operator_run_dynamic_revit_program',trust_level:options.trust??'authoritative_native',raw:p}).ref;
 const cap='operator_run_dynamic_revit_program',request={request_signature:sha(canonicalJsonV2({capability_id:cap,input})).slice(7)},digest=payloadDigestV2(p).digest;
 const op:any={operation_id:id,binding:b,capability_id:cap,input,requested_effect:'read',purpose:'discovery',fulfillment_role:'supporting_control',admission_state:'admitted',dispatch_state:'dispatched',
  settlement_state:'settled',persistent_effect:'none',request_identity:request,observation_ids:['obs-'+id],verification_operation_ids:[],advances_criterion_ids:[],eligible_criterion_ids:[],resolves_gap_ids:['criterion:work'],
  target:{document_fingerprint:b.document_fingerprint},opened_at:'2026-11-11T10:00:01Z',settled_assignment_version:Object.keys(before.operations).length+2,
  result:{operation_id:id,binding:b,authority:'native-host',status:'succeeded',dispatch_state:'dispatched',persistent_effect:'none',native_transaction_state:'not_started',
   request_identity:request,result_schema_id:'operator-dynamic-runtime/mcp-program/v2',receipt_id:'receipt-'+id,native_correlation_id:'native-'+id,raw_payload_hash:digest,completed_at:'2026-11-11T10:00:02Z'}};
 const obs:any={observation_id:'obs-'+id,operation_id:id,binding:b,capability_id:cap,authority:'native-host',evidence_class:'control',fulfillment_role:'supporting_control',
  eligible_criterion_ids:[],raw_payload_hash:digest,raw_payload_ref:'evidence:'+ref.evidence_id,facts:[{fact_id:'control.domain_succeeded',fact_class:'control',value:true}]};
 return {...before,operations:{...before.operations,[id]:op},observations:{...before.observations,[obs.observation_id]:obs}};
}
const epoch=(before:any,after:any)=>buildHostProgressEpochV2({before,after,stated_gap_ids:['criterion:work'],recorded_at:'2026-11-11T10:00:03Z'});

test('native C# distinct compiled read coverage reaches the existing controller without completing work',()=>workspace(()=>{
 const before=read(initial(),'first',[apiA]),after=read(before,'second',[apiA,apiB]);
 assert.deepEqual(epoch(before,after).progress_reasons,['controller_knowledge_added']);
 assert.equal(observationAdmissibilityForCriterionV2({snapshot:after,criterion:after.spec.criteria[0],observation:after.observations['obs-second']}).admissible,false);
 assert.deepEqual(after.criteria,before.criteria);assert.equal(after.terminal,false);
 assert.deepEqual(epoch(JSON.parse(JSON.stringify(before)),JSON.parse(JSON.stringify(after))),epoch(before,after));
}));
test('repeats, cosmetic sources, result text, subset reads and recombinations cannot renew discovery',()=>workspace(()=>{
 const one=read(initial(),'one',[apiA]),two=read(one,'two',[apiB]);
 for(const [name,members,opts] of [
  ['repeat',[apiB],{}],['comments',[apiB],{source:'// different comment\npublic class Inspect { }'}],
  ['output',[apiB],{output:'different timestamp or claimed progress'}],['combination',[apiA,apiB],{}],['reorder',[apiB,apiA],{}],
  ['different-selector',[apiB],{source:'public class Inspect { /* different target, same API: conservative */ }'}]
 ] as Array<[string,string[],any]>){const after=read(two,name,members,opts);assert.equal(epoch(two,after).genuine_progress,false,name);}
 const three=read(two,'three',[apiC]);assert.equal(epoch(two,three).genuine_progress,true);
 const resumed=structuredClone(three);resumed.current_binding={...resumed.current_binding,generation:2};
 const reread=read(resumed,'resumed',[apiC]);assert.equal(epoch(resumed,reread).genuine_progress,false,'resume does not forget prior coverage');
}));
test('native receipt, compilation metadata, source, binding and trust must agree',()=>workspace(()=>{
 const before=read(initial(),'seed',[apiA]);
 const native=(p:any,fn:(n:any)=>void)=>{const n=JSON.parse(p.evidence.nativeExecutionReceipt);fn(n);p.evidence.nativeExecutionReceipt=JSON.stringify(n);};
 const prep=(p:any,fn:(n:any)=>void)=>{const n=JSON.parse(p.evidence.snapshotReceipt);fn(n);p.evidence.snapshotReceipt=JSON.stringify(n);};
 const bad:Array<(p:any)=>void>=[p=>p.execution_ok=false,p=>p.execution_lane='snapshot',p=>p.iteration.source_sha256=sha('wrong'),
  p=>native(p,n=>n.source_hash=sha('wrong')),p=>native(p,n=>n.success=false),p=>native(p,n=>n.read_only=false),
  p=>native(p,n=>n.transaction.modified_element_ids=[1]),p=>native(p,n=>n.transaction.committed=true),p=>native(p,n=>n.document_fingerprint=sha('foreign')),
  p=>native(p,n=>n.preparation_id='foreign'),p=>native(p,n=>n.assembly_hash=sha('other')),p=>native(p,n=>n.native_binding_hash=sha('other')),
  p=>prep(p,n=>n.Scope.NativeScopeHash=sha('other')),p=>prep(p,n=>n.Scope.AllowCreate=true),p=>prep(p,n=>n.References=[]),
  p=>p.evidence.workerOutput.nativeProgramArtifact.directNativeMembers[0].id=apiC,
  p=>p.evidence.workerOutput.nativeProgramArtifact.directNativeMembers[0].mutationHint=true,
  p=>p.evidence.workerOutput.nativeProgramArtifact.directNativeMembers=[],p=>p.evidence.nativeExecutionReceipt='malformed'];
 for(const [i,mutate] of bad.entries()){const after=read(before,'bad-'+i,[apiB],{mutate});assert.equal(nativeProgramDiscoveryMembersV2(after,after.operations['bad-'+i]),null,String(i));assert.equal(epoch(before,after).genuine_progress,false,String(i));}
 for(const options of [{trust:'model_report'},{sourceLabel:'foreign-producer'}]){const after=read(before,'untrusted',[apiB],options);assert.equal(epoch(before,after).genuine_progress,false);}
}));
test('failed, stale, invalidated, detached and gapless observations cannot create progress',()=>workspace(()=>{
 const before=read(initial(),'seed',[apiA]),good=read(before,'next',[apiB]);
 for(const mutate of [
  (s:any)=>s.operations.next.result.status='failed_after_dispatch',(s:any)=>s.operations.next.dispatch_state='not_dispatched',
  (s:any)=>s.operations.next.result.raw_payload_hash='wrong',(s:any)=>s.operations.next.input.source+=' altered',
  (s:any)=>s.operations.next.binding={...binding,principal_id:'foreign'},(s:any)=>s.observations['obs-next'].binding={...binding,generation:0},
  (s:any)=>s.input_invalidated_operation_ids=['next'],(s:any)=>s.operations.next.observation_ids=[],
  (s:any)=>s.operations.next.resolves_gap_ids=[],(s:any)=>s.observations['obs-next'].facts[0].value=false
 ]){const after=structuredClone(good);mutate(after);assert.equal(epoch(before,after).genuine_progress,false,String(mutate));}
 assert.deepEqual(Object.keys(nativeProgramDiscoveryIdentitiesV2(good)),['seed','next']);
}));

// This fixture writes an actual scoped EvidenceRef and a synthetic native receipt.
test('power study reuses only the named same-task read and never exposes source text',()=>workspace(()=>{
 const input={schema:"operator.power-input.v1",method:"plate",items:[
  {aff:46,use:"equipment",surface:{state:"open"},standardLow:18}
 ]};
 const args={method:input.method,readOperationId:"survey"};
 const output=JSON.stringify(input);
 const fixture=read(initial(),"survey",[apiA],{output});
 const before=structuredClone(fixture);
 const answer:any=analyzePowerInput(args,()=>fixture);
 assert.equal(answer.readOperationId,"survey");
 assert.equal(answer.rows[0].heightNote,46);
 assert.equal(answer.rows[0].aboveCounter,false);
 assert.equal(JSON.stringify(answer).includes("operator.power-input"),false);
 assert.deepEqual(fixture,before);
 assert.throws(()=>analyzePowerInput(args,()=>null));
 assert.throws(()=>analyzePowerInput({...args,items:[]},()=>fixture));
 assert.throws(()=>analyzePowerInput({...args,method:"seats"},()=>fixture));
 assert.throws(()=>analyzePowerInput({...args,readOperationId:"__proto__"},()=>fixture));
 assert.throws(()=>analyzePowerInput({...args,readOperationId:"elsewhere"},()=>fixture));
 for(const mutate of [
  (s:any)=>s.operations.survey.input.source+=" changed",
  (s:any)=>s.observations["obs-survey"].binding={...binding,assignment_id:"another"},
  (s:any)=>s.operations.survey.result.raw_payload_hash="wrong",
  (s:any)=>s.operations.survey.result.persistent_effect="applied",
  (s:any)=>s.operations.survey.result.operation_id="wrong",
  (s:any)=>s.operations.survey.requested_effect="apply",
  (s:any)=>s.current_binding={...binding,document_fingerprint:"d".repeat(64)},
  (s:any)=>s.current_binding={...binding,generation:2},
  (s:any)=>s.operations.edit={requested_effect:"apply",persistent_effect:"applied",settlement_state:"settled",
    operation_id:"edit",result:{completed_at:s.operations.survey.opened_at}},
  (s:any)=>s.operations.edit={requested_effect:"apply",settlement_state:"pending"},
  (s:any)=>s.input_invalidated_operation_ids=["survey"],
  (s:any)=>s.unresolved_unknown_operation_ids=["unknown"],
  (s:any)=>s.terminal=true,
  (s:any)=>s.execution_control={state:"paused"}
 ]){
  const altered=structuredClone(fixture);mutate(altered);
  assert.throws(()=>analyzePowerInput(args,()=>altered),/current completed/,String(mutate));
 }
 const current=read(initial(),"long",[apiA],{output:" ".repeat(4200)+output});
 const long:any=analyzePowerInput({...args,readOperationId:"long"},()=>current);
 assert.deepEqual(long.rows,answer.rows);
 for(const [i,options] of [
  {output:"raw-private-field"}, {output:" ".repeat(32768)+output},
  {output:JSON.stringify({...input,schema:"other"})},{output:JSON.stringify({...input,readOperationId:"other"})},
  {output,trust:"model_report"}, {output,sourceLabel:"another"},
  {output,mutate:(p:any)=>{const r=JSON.parse(p.evidence.nativeExecutionReceipt);r.transaction.committed=true;
    p.evidence.nativeExecutionReceipt=JSON.stringify(r);}},
  {output,mutate:(p:any)=>{const r=JSON.parse(p.evidence.snapshotReceipt);r.Document.SessionId="other";
    p.evidence.snapshotReceipt=JSON.stringify(r);}}
 ].entries()){
  const id="bad-"+i;
  const state=read(initial(),id,[apiA],options);
  assert.throws(()=>analyzePowerInput({...args,readOperationId:id},()=>state),
    (e:any)=>!e.message.includes("raw-private-field"));
 }
}));

test("retained runout pages pin service, flow, actual ports and excluded devices",()=>workspace(()=>{
 const method="air_runout",args={method,readOperationId:"one"};
 const x={id:1,typeId:8,family:"Supply diffuser",type:"C1",description:"Louvered ceiling diffuser",
   cfm:150,system:"SupplyAir",neckIn:6,branch:{id:10,kind:"flex",diameterIn:8},transitionId:21};
 const y={...x,id:2,typeId:9,description:"HEPA louvered ceiling diffuser",branch:{...x.branch,id:11},transitionId:22};
 const z={...x,id:3,cfm:null,branch:undefined,issue:"inspect_local_link",transitionId:undefined};
 const page={source:14,level:21,phase:9,schema:"operator.air-runouts.v1",bandFt:[20,32],limit:3,
   total:4,noLevelInSource:3,unlocatedInSource:2,offset:0,devices:[x,y,z]};
 const one=(patch:object={})=>read(initial(),"one",[apiA],{output:JSON.stringify({...page,...patch})});
 const a=one();
 const result:any=analyzeDesignInput(args,()=>a);
 assert.equal(result.readOperationId,"one");
 assert.equal(result.context.nextOffset,3);
 assert.equal(result.rows.length,1);
 assert.equal(result.rows[0].target.observedMatch,false);
 assert.equal(result.rows[0].branchId,10);assert.equal(result.rows[0].transitionId,21);
 assert.equal(result.rows[0].target.neckMatchesOffice,false);
 assert.equal(result.rows[0].target.branchMatchesOffice,true);
 assert.deepEqual(result.holds.map((h:any)=>h.id),[2,3]);
 for(const patch of [{items:[]},{shared:{cfm:10}},{readOperationId:"absent"},{readOperationIds:["one"]}])
   assert.throws(()=>analyzeDesignInput({...args,...patch},()=>a));
 for(const patch of [{total:2},{offset:2},{devices:[x,x,z]},{devices:[x,{...y,branch:x.branch},z]},
   {devices:[{...x,issue:"check_fitting"},y,z]},{devices:[z,y,x]},{schema:"other"},{bandFt:[32,20]}])
   assert.throws(()=>analyzeDesignInput(args,()=>one(patch)));
 assert.throws(()=>analyzeDesignInput(args,()=>null));
}));
test("registered air layout consumes the retained room and ceiling at the same revision",()=>workspace(()=>{
 const scope={source:14,level:21,phase:9,floorFt:0,maxHeightFt:12};
 const ring=[[0,0],[10,0],[10,8],[0,8]];
 const room={id:42,number:"office",name:"Office",areaSqFt:80,department:"Admin",
   ringsFt:[ring],edgeOwners:[[10,20,30,40]]};
 const plan={...scope,schema:"operator.air-context.v1",rooms:[room],separators:[],bodies:[],
    layers:[{source:14,phase:9,screened:2,excluded:1,unbounded:0}]};
 const top={...scope,schema:"operator.ceiling-survey.v1",roomIds:[42],excluded:0,
   ceilings:[{id:70,level:21,partial:false,boundsFt:[0,0,10,8],faces:[{zFt:9,ringsFt:[ring]}]}]};
 const method="air_layout";
 const a=read(initial(),"use",[apiA],{output:JSON.stringify(plan)});
 const b=read(a,"above",[apiB],{output:JSON.stringify(top)});
 const args={method,readOperationIds:["use","above"],shared:{roomSettings:[
   {id:42,loads:{basis:"room takeoff",supplyCfm:130,returnCfm:70,exhaustCfm:0}}]}};
 const result:any=analyzeDesignInput(args,()=>b);
 assert.deepEqual(result.readOperationIds,args.readOperationIds);
 assert.equal(result.rows[0].devices[0].cfm,130);
 assert.equal(result.rows[0].devices[0].positionFt[2],9);
 const old:any=analyzeDesignInput({method,readOperationId:"use"},()=>a);
 assert.equal(old.rows[0].devices[0].positionFt[2],null);
 for(const patch of [{readOperationIds:["above","use"]},{readOperationIds:["absent","above"]},
   {readOperationIds:["use","use"]},{shared:{rooms:[room]}},{extra:true},{readOperationId:"above"}])
   assert.throws(()=>analyzeDesignInput({...args,...patch},()=>b));
 assert.throws(()=>analyzeDesignInput(args,()=>a));
 const custom=read(initial(),"approved",[apiA],{output:JSON.stringify({schema:"operator.design-input.v1",method,
    items:[{id:"room",frame:"registered",name:"Staff office",floorFt:0,ringsFt:[ring],ceilingStatus:"unknown"}]})});
 const x:any=analyzeDesignInput({method,readOperationId:"approved"},()=>custom);
 assert.equal(x.rows[0].devices[0].cfm,80);
}));

test("measured backing consumes one current room survey without retyping or overriding the placement frame",()=>workspace(()=>{
 const method="call_backing",args={method,readOperationId:"panel"};
 const packet={schema:"operator.design-input.v1",method,items:[{frame:"host first floor",roomId:"room",id:"unit",
  insertionFt:[0,3],facing:[1,0],ringsFt:[[[0,0],[9,0],[9,6],[0,6]]],missingOwners:[],
  faces:[{id:"partition",normal:[1,0],slices:[24,48,72].map(affIn=>({affIn,spansFt:[[[0,0],[0,4]]]}))}]}]};
 const state=read(initial(),"panel",[apiA],{output:JSON.stringify(packet)});
 const r:any=analyzeDesignInput(args,()=>state);
 assert.equal(r.readOperationId,"panel");
 assert.equal(r.rows[0].reference.id,"partition");
 assert.deepEqual(r.rows[0].reference.availableIn,[36,12]);
 for(const patch of [{readOperationId:"elsewhere"},{shared:{frame:"2"}},{method:"call_inventory"},{items:packet.items}])
  assert.throws(()=>analyzeDesignInput({...args,...patch},()=>state));
}));

// Exercise the real read resolver with synthetic, source-bound receipts.
test("data projection uses the exact retained frame, preserves missing heights and never borrows another level",()=>workspace(()=>{
  const method="data_transfer";
  const packet={schema:"operator.design-input.v1",method,shared:{mode:"project",frame:"A level 4 / phase 2",plateIn:[3,4]},
    items:[{room:"lobby",points:[{id:"display",xyFt:[2,1]}],
      faces:[{id:"outer",normal:[0,1],startFt:[0,0],endFt:[4,0],interruptions:[
        {ref:"recess",alongIn:[20,30],affIn:[45,60]}]}]}]};
  const one=read(initial(),"projection",[apiA],{output:JSON.stringify(packet)});
  const args={method,readOperationId:"projection"};
  const result:any=analyzeDesignInput(args,()=>one);
  assert.equal(result.readOperationId,args.readOperationId);
  assert.equal(result.rows[0].frame,packet.shared.frame);
  assert.equal(result.rows[0].planOnly,true);
  const device=result.rows[0].results[0];
  assert.equal(device.affIn,null);
  assert.deepEqual(device.candidates[0].projectedFt,[2,0]);
  assert.ok(device.candidates[0].flags.includes("check_blocked_heights"));
  for(const patch of [{readOperationId:"different"},{shared:{frame:"B"}},{items:packet.items},{method:"data_rough_in"}])
    assert.throws(()=>analyzeDesignInput({...args,...patch},()=>one));
  const second=read(one,"other",[apiA],{output:JSON.stringify({...packet,shared:{...packet.shared,frame:"B"}})});
  assert.throws(()=>analyzeDesignInput({method,readOperationIds:["projection","other"]},()=>second));
}));

test("design reads reject substitutions and keep complete split surveys on one revision",()=>workspace(()=>{
  const method="zone_layout";
  const common={schema:"operator.design-input.v1",method,shared:{floor:"1",ahu:"A",smoke:"S"}};
  const room=(id:string,x:number)=>({id,name:"Office",exposure:[],loops:[[x,0,x+10,0,x+10,10,x,10]]});
  const rooms=[room("a",0),room("b",10.4)];
  const packet={...common,items:[{rooms}]};
  const a={...common,series:"batch",page:1,pages:2,items:[{rooms:[rooms[0]]}]};
  const b={...common,series:"batch",page:2,pages:2,items:[{rooms:[rooms[1]]}]};
  const one=read(initial(),"one",[apiA],{output:JSON.stringify(packet)});
  const first=read(one,"first",[apiA],{output:JSON.stringify(a)});
  const second=(body:any,mutate?:(p:any)=>void)=>read(first,"second",[apiA],{output:JSON.stringify(body),mutate});
  const both=second(b);
  const original=structuredClone(both);
  const args={method,readOperationIds:["first","second"]};
  const result:any=analyzeDesignInput(args,()=>both);
  const whole:any=analyzeDesignInput({method,readOperationId:"one"},()=>both);
  assert.deepEqual(result.rows,whole.rows);
  const later:any=analyzeDesignInput({...args,resultOffset:1},()=>both);
  assert.equal(later.rows[0].offset,1);
  assert.deepEqual(later.rows[0].rows,whole.rows[0].rows.slice(1));
  const single:any=analyzeDesignInput({method,readOperationId:"one",resultOffset:1},()=>both);
  assert.deepEqual(single.rows,later.rows);
  for (const resultOffset of [-1,"0",0.1,NaN,undefined,null,256,4096])
    assert.throws(()=>analyzeDesignInput({...args,resultOffset},()=>both));
  for(const p of [{...packet,shared:{...packet.shared,offset:0}},{...packet,items:[{rooms,offset:0}]}]){
    const withOffset=read(initial(),"locked",[apiA],{output:JSON.stringify(p)});
    assert.throws(()=>analyzeDesignInput({method,readOperationId:"locked",resultOffset:1},()=>withOffset));
  }
  assert.equal(JSON.stringify(result).includes("native-session"),false);
  assert.deepEqual(original,both);
  for(const bad of [
    {...args,readOperationIds:["second","first"]},{...args,readOperationIds:["first","first"]},
    {...args,readOperationIds:["one","second"]},{...args,method:"call_plan"},
    {...args,shared:{floor:"2"}},{...args,readOperationId:"one"},
    {method,readOperationId:"first"},{method,readOperationId:"__proto__"},
    {method,readOperationId:"one",items:[{rooms}]},{method:"data_inventory",readOperationId:"one"}
  ]) assert.throws(()=>analyzeDesignInput(bad,()=>both));
  for(const change of [
    {method:"data_inventory"},{schema:"operator.power-input.v1"},{page:3},{pages:3},
    {series:"wrong"},{shared:{floor:"one"}},{items:a.items},{items:[{rooms:[]}]},
    {items:[{rooms:[rooms[1]],floor:"2"}]},{filename:"unknown"}
  ]) assert.throws(()=>analyzeDesignInput(args,()=>second({...b,...change})));
  for (const revision of [null,1]) {
    const other=second(b,p=>{
      const receipt=JSON.parse(p.evidence.nativeExecutionReceipt);
      const prep=JSON.parse(p.evidence.snapshotReceipt);
      receipt.document_revision_before=revision;
      prep.Scope.DocumentRevision=revision;
      p.evidence.nativeExecutionReceipt=JSON.stringify(receipt);
      p.evidence.snapshotReceipt=JSON.stringify(prep);
    });
    assert.throws(()=>analyzeDesignInput(args,()=>other));
  }
  for(const mutate of [
    (s:any)=>s.operations.first.input.source+=" changed",
    (s:any)=>s.operations.second.result.raw_payload_hash="changed",
    (s:any)=>s.operations.first.persistent_effect="unknown",
    (s:any)=>s.execution_control={state:"paused"},
    (s:any)=>s.terminal=true,
    (s:any)=>s.input_invalidated_operation_ids=["first"]
  ]){
    const changed=structuredClone(both);
    mutate(changed);
    assert.throws(()=>analyzeDesignInput(args,()=>changed));
  }
}));

function sampleCorridor() {
 const tag="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
 const seen:number[]=[];
 const add=(v:number)=>{
   let i=seen.indexOf(v);
   if(i===-1)i=seen.push(v)-1;
   return tag.charAt(i>>6)+tag.charAt(i%64);
 };
 const loops=[[[0,0],[80,0],[80,8],[0,8]], [[21.13,3],[26,3],[26,5],[21.13,5]]];
 const sites=Array.from({length:480},(_,i)=>({
   id:"site-"+i,x:i*.15625+.1,y:0,nx:0,ny:1,aff:18,
   use:i===0?"fixed":i%2?"clear":"review"
 }));
 const meta={floor:"trial",cordFt:50,allowReview:true,convenience:true,offset:[0.25,0]};
 const order=[...loops.flat(2), ...sites.flatMap(p=>[p.x,p.y,p.nx,p.ny,p.aff])].map(add).join("");
 const bytes=Buffer.alloc(seen.length*8);
 seen.forEach((v,j)=>bytes.writeDoubleLE(v,j*8));
 const surveyV1={values:bytes.toString("base64"),order,ids:sites.map(s=>s.id),
   roles:sites.map(s=>s.use.charAt(0)).join(""),rings:loops.map(r=>r.length)};
 return {
   regular:{method:"corridor_layout",items:[{...meta,loops,sites}]},
   packet:{schema:"operator.power-input.v1",method:"corridor_layout",items:[{...meta,surveyV1}]}
 };
}
test("compact corridor read preserves measurements, roles and ring holes",()=>workspace(()=>{
 const {regular,packet}=sampleCorridor();
 const text=JSON.stringify(packet);
 assert.ok(JSON.stringify(regular).length>32768 && text.length<32768);
 const args={method:packet.method,readOperationId:"path"};
 const fixture=read(initial(),"path",[apiA],{output:text});
 const help:any=analyzePowerInput({method:packet.method},()=>null);
 assert.match(help.retainedSurvey.csharp,/static string PackCorridor\(/);
 const direct:any=analyzePowerInput(regular,()=>null);
 const actual:any=analyzePowerInput(args,()=>fixture);
 assert.deepEqual(actual,{...direct,readOperationId:"path"});
 assert.equal(actual.rows[0].before.points,1);
 const whole=structuredClone(regular);
 whole.items[0]!.loops.pop();
 assert.ok((analyzePowerInput(whole,()=>null) as any).rows[0].before.samples>direct.rows[0].before.samples);
 // Only the retained route accepts the compact format.
 assert.throws(()=>analyzePowerInput({method:packet.method,items:packet.items},()=>null));
 const stale=structuredClone(fixture);
 stale.input_invalidated_operation_ids=["path"];
 assert.throws(()=>analyzePowerInput(args,()=>stale),/current completed/);
 assert.throws(()=>analyzePowerInput({...args,shared:{}},()=>fixture),/current completed/);
 assert.throws(()=>analyzePowerInput({...args,method:"corridor"},()=>fixture),/current completed/);
}));

test("compact corridor packets cannot override normal study limits or supply partial geometry",()=>workspace(()=>{
 const {packet}=sampleCorridor();
 const edits=[
   (q:any)=>q.order=q.order.slice(2), (q:any)=>q.order="//"+q.order.slice(2),
   (q:any)=>q.order="?A"+q.order.slice(2), (q:any)=>q.rings=[2048,4],
   (q:any)=>q.rings[0]=4.5, (q:any)=>q.roles=q.roles.slice(1),
   (q:any)=>q.roles="X"+q.roles.slice(1), (q:any)=>q.ids[0]=q.ids[1],
   (q:any)=>q.ids[0]="  bad", (q:any)=>q.values+="!", (q:any)=>q.unused=true,
   (q:any)=>{const b=Buffer.from(q.values,"base64");b.writeDoubleLE(NaN);q.values=b.toString("base64");},
   (q:any)=>{const b=Buffer.from(q.values,"base64");b.writeDoubleLE(1e10);q.values=b.toString("base64");},
   (q:any)=>q.values=Buffer.concat([Buffer.from(q.values,"base64"),Buffer.alloc(8)]).toString("base64"),
   (q:any,r:any)=>r.sites=[], (q:any,r:any)=>r.loops=[], (q:any,r:any)=>r.cordFt=-1,
   (q:any,r:any)=>r.readOperationId="not-an-id", (q:any,r:any,p:any)=>p.shared={},
   (q:any,r:any,p:any)=>p.items.push(r)
 ];
 for(const [j,edit]of edits.entries()){
   const copy=structuredClone(packet);const row=copy.items[0]!;
   edit(row.surveyV1,row,copy);
   const id="compact-"+j;
   const fixture=read(initial(),id,[apiA],{output:JSON.stringify(copy)});
   assert.throws(()=>analyzePowerInput({method:copy.method,readOperationId:id},()=>fixture),
     (e:any)=>!e.message.includes("not-an-id")&&!e.message.includes("site-"),String(edit));
 }
}));

test("registered supply paths can cross packet boundaries and cannot splice surveys",()=>workspace(()=>{
  const method="zone_trace";
  const shared={focusOutlet:"d"};
  const up={id:"u",kind:"unit",mark:"2-01",ports:[["supply","out","d"]],cfm:160};
  const down={id:"d",kind:"outlet",room:"Office",ports:[["supply","in","u"]],cfm:160};
  const common={schema:"operator.design-input.v1",method,shared};
  const whole=read(initial(),"unit",[apiA],{output:JSON.stringify({...common,items:[{nodes:[up,down]}]})});
  const page={...common,series:"supply",page:1,pages:2,items:[{nodes:[up]}]};
  const first=read(whole,"up",[apiA],{output:JSON.stringify(page)});
  const readPair=(patch:object={})=>read(first,"down",[apiA],{
    output:JSON.stringify({...page,page:2,items:[{nodes:[down]}],...patch})
  });
  const pieces={method,readOperationIds:["up","down"]};
  const result:any=analyzeDesignInput(pieces,()=>readPair());
  const continued:any=analyzeDesignInput({...pieces,resultOffset:1},()=>readPair());
  assert.equal(continued.rows[0].offset,1);
  assert.deepEqual(continued.rows[0].rows,result.rows[0].rows.slice(1));
  assert.deepEqual(result.rows,(analyzeDesignInput({method,readOperationId:"unit"},()=>whole) as any).rows);
  for (const bad of [{items:[{nodes:[up]}]},{series:"other"}, {pages:3}, {shared:{}}, {items:[{rooms:[down]}]}])
    assert.throws(()=>analyzeDesignInput(pieces,()=>readPair(bad)));
}));

test("retained room context can inform only a matching inventory through a valid native read",()=>workspace(()=>{
  const packet={schema:"operator.space-survey.v1",source:14,level:21,phase:9,floorFt:0,
    rooms:[{id:20,name:"Office",department:"",number:"8",areaSqFt:64,
      ringsFt:[[[0,0],[8,0],[8,8],[0,8]]],edgeOwners:[[12,13,14,15]]}],
    instances:[{id:71,type:81,label:"Computer",category:"Furniture",parent:-1,
      position:[4,3,0],center:[4,3,2],description:"",facing:[0,1],joins:null}],
    adjacent:[],focus:"data",screened:6,excluded:0,outside:3,restricted:false
  };
  const survey=read(initial(),"space",[apiB],{output:JSON.stringify(packet)});
  const q={method:"data_inventory",readOperationId:"space"};
  const a:any=analyzeDesignInput(q,()=>survey);
  assert.equal(a.rows[0].endpoint,"14:71");
  assert.equal(a.context.screened,6);
  assert.throws(()=>analyzeDesignInput({...q,resultOffset:0},()=>survey));
  assert.equal(a.readOperationId,"space");
  const schedule={scope:"Level L",revision:"C",rows:[{ref:"S1:80",description:"Terminal",service:"wired"}]};
  const cat={method:"data_catalog",schedule,readOperationId:"device"};
  const device={...packet,instances:[{...packet.instances[0],description:"Terminal"}]};
  const step=read(initial(),"device",[apiB],{output:JSON.stringify(device)});
  const r:any=analyzeDesignInput(cat,()=>step);
  assert.equal(r.rows[0].totals.requested,1);
  assert.equal(r.rows[0].groups[0].ref,"S1:80");
  const list={method:cat.method,schedule,readOperationIds:["device","other"]};
  const two=(patch:object={})=>read(step,"other",[apiB],{output:JSON.stringify({...device,...patch})});
  const result:any=analyzeDesignInput({...list,resultOffset:0},()=>two());
  assert.equal(result.rows[0].unique,1);
  assert.equal(result.rows[0].repeated,1);
  assert.deepEqual(result.rows[0].groups[0].endpoints,["14:71"]);
  for(const variant of [{level:22},{phase:10},{focus:"call"},{source:15},{floorFt:2},
      {instances:[{...device.instances[0],description:"Other"}]}]){
    assert.throws(()=>analyzeDesignInput(list,()=>two(variant)));
  }
  for(const bad of [{...list,readOperationId:"device"},{...list,items:[{}]},
      {...list,readOperationIds:["device","device"]},{...list,readOperationIds:["other"]},
      {...list,schedule:{...schedule,equipment:[]}},{...list,schedule:{...schedule,offset:0}},
      {...list,resultOffset:undefined},{...list,resultOffset:-1},{...list,resultOffset:"0"},
      {...list,method:"data_inventory"}, {...cat,shared:{}},{...cat,items:[]}])
    assert.throws(()=>analyzeDesignInput(bad,()=>two()));
  assert.throws(()=>analyzeDesignInput(list,()=>null));
  for(const method of ["call_inventory","zone_layout","data_rough_in"])assert.throws(()=>analyzeDesignInput({...q,method},()=>survey));
  assert.throws(()=>analyzeDesignInput({...q,items:[]},()=>survey));
  const stale=structuredClone(survey);
  stale.input_invalidated_operation_ids=["space"];
  assert.throws(()=>analyzeDesignInput(q,()=>stale));
}));

test("a retained enclosing shell follows the room packets on the same revision only",()=>workspace(()=>{
  const method="zone_layout", common={schema:"operator.design-input.v1",method,shared:{floor:"1"},
    series:"2:3:4:5",pages:2,floorFt:0};
  const rooms=[{id:"2:8",name:"Exam",loops:[[6,6,10,6,10,10,6,10]]}];
  const facade={part:1,parts:1,scope:[8],count:4,shell:7,shellPhase:2,gaps:0,checked:true,runs:[
    [1,1,0,1,0,0,22,0,1,0,10,0],[1,2,0,1,22,0,22,22,1,0,10,0],
    [1,3,0,1,22,22,0,22,1,0,10,0],[1,4,0,1,0,22,0,0,1,0,10,0]
  ]};
  const one={...common,page:1,items:[{rooms}]};
  const first=read(initial(),"rooms",[apiA],{output:JSON.stringify(one)});
  const second=(patch={})=>read(first,"shell",[apiA],{output:JSON.stringify({...common,page:2,items:[{facade}],...patch})});
  const args={method,readOperationIds:["rooms","shell"]};
  const design:any=analyzeDesignInput(args,()=>second());
  assert.equal(design.rows[0].stats.unknownExposure,0);
  assert.equal(design.facade.interior,1);
  assert.deepEqual(design.rows[0].rows[0].faces,[]);
  for(const p of [{floorFt:12},{floorFt:undefined},{series:"2:3:14:5"},{items:[{facade,rooms}]},
    {shared:{floor:"2"}},{items:[{facade:{...facade,exposure:[]}}]}])
    assert.throws(()=>analyzeDesignInput(args,()=>second(p)));
  const stale=structuredClone(second());
  stale.input_invalidated_operation_ids=["rooms"];
  assert.throws(()=>analyzeDesignInput(args,()=>stale));
  assert.throws(()=>analyzeDesignInput({method,readOperationId:"shell"},()=>second()));
}));

test("aperture input preserves current native cuts when adding proposed hardware",()=>workspace(()=>{
  const survey={source:1,room:2,element:3,solids:1,smallLoops:0,geometryGaps:0,columns:"from front",limits:"bounds",
    floorOriginFt:[0,0,10],right:[0,1],inward:[1,0],planes:[{depthIn:0,cuts:[[12,24,3,4,1,[0,1,12],true]]}]};
  const valid=read(initial(),"face",[apiA],{output:JSON.stringify(survey)});
  const hardware={plane:0,evidence:"detail and family",coverIn:[4,5],edgeIn:0,gapIn:0,probes:[]};
  const args={method:"call_aperture",hardware,readOperationId:"face"};
  const solved:any=analyzeDesignInput(args,()=>valid);
  assert.equal(solved.rows[0].element,3);
  assert.equal(solved.rows[0].throughChecked,false);
  for(const patch of [{readOperationIds:["face"]},{items:[{}]},{readOperationId:"bad"},{resultOffset:0},
    {hardware:{...hardware,survey}},{hardware:{...hardware,free:true}},{method:"zone_layout"}])
    assert.throws(()=>analyzeDesignInput({...args,...patch},()=>valid));
  const stale=structuredClone(valid);
  stale.input_invalidated_operation_ids=["face"];
  assert.throws(()=>analyzeDesignInput(args,()=>stale));
}));

test("only a current room-side control read can supply placement evidence",()=>workspace(()=>{
  const packet={schema:"operator.control-survey.v1",source:0,level:8,phase:7,floorFt:4,heightFt:4,
    rooms:[{number:"Q",room:{id:"0:123",name:"Exam",loops:[[0,0,10,0,10,10,0,10]]}}],
    faces:[[222,0,0,10,0,0,1]],skipped:0,obstacles:[]};
  const valid=read(initial(),"finish",[apiA],{output:JSON.stringify(packet)});
  const query={method:"zone_sensor",readOperationId:"finish"};
  const res:any=analyzeDesignInput(query,()=>valid);
  assert.equal(res.rows[0].status,"provisional");
  assert.equal(res.context.rooms[0].number,"Q");
  assert.equal(res.rows[0].wall,"0:222");
  for(const q of [{method:"zone_layout"},{items:[]},{verified:true},{resultOffset:0}])
    assert.throws(()=>analyzeDesignInput({...query,...q},()=>valid));
  const stale=structuredClone(valid);
  stale.input_invalidated_operation_ids=["finish"];
  assert.throws(()=>analyzeDesignInput(query,()=>stale));
}));

test("one authorized room read can start the nurse call service list before any placement",()=>workspace(()=>{
  const instance={id:401,type:101,label:"Hospital Bed",category:"Furniture",parent:-1,
    position:[6,3,2],center:[6,3,2],description:"",facing:[0,1],joins:null};
  const rooms=[
    {id:10,name:"Patient Room",department:"Unit",number:"A",areaSqFt:100,
      ringsFt:[[[0,0],[10,0],[10,10],[0,10]]],edgeOwners:[[501,502,503,504]]},
    {id:20,name:"TLT",department:"Unit",number:"B",areaSqFt:50,
      ringsFt:[[[10,0],[15,0],[15,10],[10,10]]],edgeOwners:[[-1,-1,-1,-1]],footprintSource:"closed_shell"}];
  const packet={schema:"operator.space-survey.v1",source:71,level:51,phase:12,floorFt:0,rooms,
    adjacent:[{id:30,name:"Corridor"}],focus:"call",screened:7,excluded:2,outside:4,restricted:false,
    instances:[instance,
      {...instance,id:402,category:"Doors",label:"Door",position:[0,5,0],joins:[10,30]},
      {...instance,id:403,category:"Doors",label:"Door",position:[10,5,0],joins:[10,20]},
      {...instance,id:404,label:"Wall TV",position:[2,2,5]},
      {...instance,id:405,label:"Water Closet",position:[12,2,0]},
      {...instance,id:406,label:"Shower base",position:[12,7,0]},
      {...instance,id:407,label:"Shower Head",position:[12,8,6]}]};
  const make=(change:object={})=>read(initial(),"suite",[apiB],{output:JSON.stringify({...packet,...change})});
  const suite=make();
  const shared={setting:"hospital",rows:[
    {uses:["inpatient"],at:"bed",needs:["patient_call","bed_connector"],basis:"example",source:"Example room"},
    {uses:["patient_bath"],at:"shower",needs:["emergency_pull","wet_location"],basis:"project",source:"Bath detail"}],
    legend:[
      {type:"station",at:["bed"],provides:["patient_call"],source:"Legend"},
      {type:"link",at:["bed"],provides:["bed_connector"],source:"Legend"},
      {type:"pull",at:["shower"],provides:["emergency_pull"],source:"Legend"}]};
  const q={method:"call_plan",readOperationId:"suite",shared};
  const before=JSON.stringify(suite);
  const response:any=analyzeDesignInput(q,()=>suite);
  assert.equal(before,JSON.stringify(suite));
  assert.equal(response.readOperationId,"suite");
  assert.equal(response.context.phase,12);
  assert.equal(response.context.excluded,2);
  assert.deepEqual(response.context.withoutEdgeOwners,["71:20"]);
  assert.deepEqual(response.context.rooms.map((r:any)=>r.number),["A","B"]);
  assert.equal(response.context.rooms[1].connectedPatientRoom,"71:10");
  const [bed,bath]=response.rows;
  assert.equal(bed.use,"inpatient");
  assert.equal(bath.use,"patient_bath");
  assert.equal(bed.stations.length,3);
  assert.equal(bath.stations.length,2);
  const patient=bed.stations.find((s:any)=>s.at==="bed");
  assert.equal(patient.anchor,"71:401");
  assert.equal(patient.basis,"example");
  assert.deepEqual(patient.propose,["station","link"]);
  assert.ok(bed.open.some((x:string)=>x.includes("edition")));
  const shower=bath.stations.find((s:any)=>s.at==="shower");
  assert.deepEqual(shower.propose,[]);
  assert.deepEqual(shower.unresolved,["emergency_pull","wet_location"]);
  assert.deepEqual(shower.partialLegend,[{type:"pull",provides:["emergency_pull"]}]);
  assert.ok(bath.stations.every((s:any)=>s.existing.length===0&&s.covered.length===0));
  const draft:any=analyzeDesignInput({...q,shared:{setting:"hospital"}},()=>suite);
  assert.ok(draft.rows[0].stations.every((s:any)=>s.basis==="sketch"));
  const flat:any=analyzeDesignInput({...q,shared:{setting:"outpatient"}},()=>suite);
  assert.ok(flat.rows.every((r:any)=>!r.stations.length));
  const empty:any=analyzeDesignInput(q,()=>make({instances:[]}));
  assert.deepEqual(empty.rows[0].missing,["bed","entry"]);
  assert.ok(empty.rows[1].open.length);
  const stale=structuredClone(suite);
  stale.input_invalidated_operation_ids=["suite"];
  for(const bad of [stale,null,make({focus:"data"}),make({instances:[instance,instance]}),
      make({focus:"all",screened:0,outside:0,restricted:true})]){
    assert.throws(()=>analyzeDesignInput(q,()=>bad));
  }
  for(const wrong of [{shared:{}},{shared:{setting:"hospital",existing:[]}},{shared:{...shared,anchors:[]}},
    {shared:{...shared,use:"receiving"}},{shared:{...shared,rows:[{...shared.rows[0],source:""}]}},
    {items:[{}]},{readOperationIds:["suite","extra"]},{resultOffset:0},{readOperationId:"other"}]){
    assert.throws(()=>analyzeDesignInput({...q,...wrong},()=>suite));
  }
}));

test("office control evidence augments only its own live retained room and facade series",()=>workspace(()=>{
  const method="zone_layout", common={schema:"operator.design-input.v1",method,shared:{floor:"L"},
    series:"2:3:4:5",pages:2,floorFt:12};
  const rooms=[{id:"2:8",name:"Office",loops:[[6,6,14,6,14,16,6,16]]},
    {id:"2:9",name:"Manager office",loops:[[14.5,6,22,6,22,16,14.5,16]]}];
  const facade={part:1,parts:1,scope:[8,9],count:4,shell:7,shellPhase:2,gaps:0,checked:true,runs:[
    [1,1,0,1,0,0,28,0,1,12,22,0],[1,2,0,1,28,0,28,22,1,12,22,0],
    [1,3,0,1,28,22,0,22,1,12,22,0],[1,4,0,1,0,22,0,0,1,12,22,0]
  ]};
  const first=read(initial(),"rooms",[apiA],{output:JSON.stringify({...common,page:1,items:[{rooms}]})});
  const shell=read(first,"shell",[apiB],{output:JSON.stringify({...common,page:2,items:[{facade}]})});
  const source={schema:"operator.control-survey.v1",source:2,level:3,phase:4,floorFt:12,heightFt:4,skipped:1,faces:[],
    rooms:rooms.map((room,i)=>({number:String(i),room})),obstacles:[8,12,17].map((x,i)=>
      [20+i,"furniture","Task Chair",x-1,9,x+1,11,0,3,[x,10],null,null])};
  const last=(changes={})=>read(shell,"controls",[apiB],{output:JSON.stringify({...source,...changes})});
  const args={method,readOperationIds:["rooms","shell"]};
  const augmented={...args,controlReadOperationId:"controls"};
  const run=(a:any,s=last()):any=>analyzeDesignInput(a,()=>s);
  assert.equal(run(args).rows[0].stats.zones,1);
  const proposal=run(augmented);
  assert.equal(proposal.rows[0].stats.zones,2);
  assert.equal(proposal.officeEvidence.skipped,1);
  assert.deepEqual(proposal.officeEvidence.rooms.map((r:any)=>r.taskSeats),[["2:20","2:21"],["2:22"]]);
  assert.equal(proposal.controlReadOperationId,"controls");
  const layoutReview={scope:"Control locations"};
  const checked=run({...augmented,layoutReview});
  assert.deepEqual(checked.rows[0].rows,proposal.rows[0].rows);
  assert.equal(checked.rows[0].review.scope,layoutReview.scope);
  assert.equal(checked.controlReadOperationId,"controls");
  assert.deepEqual(checked.readOperationIds,args.readOperationIds);
  assert.ok(checked.rows[0].review.basis);
  assert.throws(()=>run({...augmented,layoutReview,resultOffset:1}));
  const later=run({...augmented,resultOffset:1,layoutReview:{...layoutReview,fingerprint:checked.rows[0].review.fingerprint}});
  assert.equal(later.rows[0].review.fingerprint,checked.rows[0].review.fingerprint);
  assert.equal(run({...args,layoutReview}).rows[0].stats.zones,1);
  for(const invalid of [null,{}, {...layoutReview,rooms}, {...layoutReview,floor:"other"},
    {...layoutReview,measuredSensors:12},{...layoutReview,ttRooms:[{rooms:["2:8"],ttRoom:"2:9",reason:"switch"}]}])
    assert.throws(()=>run({...augmented,layoutReview:invalid}));
  const single=(overrides={})=>read(initial(),"single",[apiA],{output:JSON.stringify({
    schema:common.schema,method,shared:common.shared,items:[{rooms,...overrides}]})});
  const one={method,readOperationId:"single",layoutReview};
  assert.equal(run(one,single()).rows[0].review.scope,layoutReview.scope);
  assert.throws(()=>run(one,single({review:{scope:"retained"}})));
  assert.throws(()=>run({...one,method:"zone_trace"},single()));
  assert.equal(run({...augmented,resultOffset:1}).rows[0].rows.length,1);
  for(const changes of [{phase:5},{source:1},{level:9},{floorFt:0},{rooms:[{number:"1",room:{...rooms[0],name:"Office 2"}}]},
    {rooms:[{number:"1",room:{...rooms[0],loops:[[6,6,13,6,13,16,6,16]]}}]}])
    assert.throws(()=>run(augmented,last(changes)));
  for(const bad of [{...augmented,method:"zone_trace"},{...augmented,readOperationId:"rooms"},
    {...augmented,controlReadOperationId:"shell"},{...augmented,controlReadOperationId:""},
    {method,readOperationId:"rooms",controlReadOperationId:"controls"}])assert.throws(()=>run(bad));
  const stale=structuredClone(last());
  stale.input_invalidated_operation_ids=["controls"];
  assert.throws(()=>run(augmented,stale));
}));

test("grouped call intake keeps per-room service decisions and refuses mismatched surveys",()=>workspace(()=>{
  const room=(id:number,x:number)=>({id,name:"Patient room",number:String(id),department:"Unit",areaSqFt:100,
    ringsFt:[[[x,0],[x+10,0],[x+10,10],[x,10]]],edgeOwners:[[51,52,53,54]]});
  const bed=(id:number,x:number)=>({id,type:31,category:"Furniture",label:"Hospital bed",description:"",
    position:[x,2,0],center:null,facing:[0,1],joins:null,parent:-1});
  const packet={schema:"operator.space-survey.v1",source:2,level:9,phase:3,floorFt:0,
    focus:"call",adjacent:[],outside:0,excluded:0,screened:2,restricted:false};
  const snap=read(initial(),"first",[apiA],{output:JSON.stringify({...packet,rooms:[room(10,0)],instances:[bed(15,4)]})});
  const build=(changes={})=>read(snap,"second",[apiB],{output:JSON.stringify({...packet,
    rooms:[room(11,12),room(12,24)],instances:[bed(16,16)],...changes})});
  const shared={setting:"hospital",marks:[
    {uses:["inpatient"],at:"bed",symbol:"N",form:"station",source:"typical"},
    {uses:["inpatient"],at:"bed",symbol:"J",form:"future",source:"future provision"}],
    legend:[{type:"N",at:["bed"],provides:["patient_call"],source:"legend"}]};
  const args={method:"call_plan",shared,readOperationIds:["first","second"]};
  const run=(s=build(),params:any=args):any=>analyzeDesignInput(params,()=>s);
  const answer=run();
  assert.equal(answer.groups.length,2);
  assert.equal(answer.stats.rooms,3);
  assert.equal(answer.stats.stationPositions,2);
  assert.equal(answer.stats.markDecisions,3);
  assert.equal(answer.stats.futureDecisions,3);
  const [common,absent]=answer.groups;
  assert.deepEqual(common.members.map((r:any)=>r.anchors["bed/1"].id),["2:15","2:16"]);
  assert.deepEqual(common.members.map((r:any)=>r.room),["2:10","2:11"]);
  assert.equal(common.serviceList[0].anchor,"bed/1");
  assert.equal(common.serviceList[0].state,"candidate");
  assert.equal(absent.serviceList[0].anchor,null);
  assert.equal(absent.serviceList[0].state,"locate_anchor");
  assert.ok(absent.missing.includes("bed"));
  assert.equal(answer.context.surveys[1].screened,2);
  assert.deepEqual(answer.readOperationIds,args.readOperationIds);
  for(const changes of [{source:3},{phase:2},{level:1},{floorFt:1},{rooms:[room(10,0)]},
    {instances:[bed(15,17)]},{instances:[bed(10,17)]},{adjacent:[{id:10,name:"Storage"}]},
    {focus:"all",screened:0},{restricted:true}])assert.throws(()=>run(build(changes)));
  for(const patch of [{items:[]},{readOperationId:"first"},{readOperationIds:["first","first"]},
    {readOperationIds:["first"]},{shared:{setting:"hospital",anchors:[]}},{shared:{}},{shared:{setting:"bad"}}])
    assert.throws(()=>run(build(),{...args,...patch}));
  const stale=structuredClone(build());
  stale.input_invalidated_operation_ids=["first"];
  assert.throws(()=>run(stale));
}));

test("call_entry uses a restricted corridor outline only with a complete current patient door survey",()=>workspace(()=>{
  const fields={schema:"operator.space-survey.v1",source:21,level:8,phase:5,floorFt:0,excluded:0,outside:0,screened:0};
  const room=(id:number,name:string,y:number,v:number)=>({id,name,number:"N"+id,department:"Unit",areaSqFt:99,
    ringsFt:[[[0,y],[10,y],[10,v],[0,v]]],edgeOwners:[[61,62,63,64]]});
  const a=room(20,"Patient room",0,10),b=room(22,"Corridor",-8,-.5);
  const door={id:406,type:62,label:"Door",description:"",category:"Doors",parent:-1,
    position:[5,-.25,0],center:[5,-.2,3],joins:[20,22],facing:[0,1]};
  const inRoom={...fields,focus:"call",restricted:false,rooms:[a],adjacent:[{id:b.id,name:b.name}],instances:[door]};
  const side={...fields,focus:"all",restricted:true,rooms:[b],adjacent:[{id:a.id,name:a.name}],instances:[door]};
  const head=read(initial(),"bedroom",[apiA],{output:JSON.stringify(inRoom)});
  const next=(patch={})=>read(head,"hall",[apiB],{output:JSON.stringify({...side,...patch})});
  const args={method:"call_entry",readOperationIds:["bedroom","hall"]};
  const run=(s=next(),q:any=args):any=>analyzeDesignInput(q,()=>s);
  const result=run();
  assert.equal(result.rows[0].entries[0].state,"candidate");
  assert.deepEqual(result.rows[0].entries[0].proposal.pointFt,[5,-2.5]);
  assert.equal(result.rows[0].entries[0].proposal.to,"21:22");
  const tile={id:490,level:8,partial:false,boundsFt:[0,-8,10,-.5],faces:[{zFt:9,ringsFt:b.ringsFt}]};
  const survey={schema:"operator.ceiling-survey.v1",source:21,level:8,phase:5,floorFt:0,
    maxHeightFt:12,roomIds:[22],excluded:0,ceilings:[tile]};
  const top=(patch={})=>read(next(),"tile",[apiA],{output:JSON.stringify({...survey,...patch})});
  const check={method:args.method,readOperationIds:["bedroom","tile","hall"],shared:{radiusIn:4}};
  const measured=run(top(),check);
  assert.equal(measured.rows[0].entries[0].proposal.support.ceiling,"21:490");
  assert.equal(measured.rows[0].entries[0].proposal.support.zFt,9);
  assert.deepEqual(measured.context.ceiling,{maxHeightFt:12,excluded:0,partial:0});
  assert.equal(run(top({ceilings:[]}),check).rows[0].entries[0].state,"hold");
  assert.equal(run(top({ceilings:[{...tile,level:7}]}),check).rows[0].entries[0].state,"hold");
  for(const patch of [{source:99},{phase:6},{level:7},{floorFt:1},{roomIds:[20]},{roomIds:[22,29]},
    {roomIds:[]},{ceilings:[tile,tile]},{ceilings:[{...tile,id:406}]},{maxHeightFt:8}])
    assert.throws(()=>run(top(patch),check));
  assert.throws(()=>run(top(),{...check,shared:{radiusIn:4,complete:true}}));
  assert.throws(()=>run(top(),{...check,shared:{}}));
  assert.throws(()=>run(top(),{...args,shared:check.shared}));
  assert.throws(()=>run(top(),{method:args.method,readOperationIds:check.readOperationIds}));
  const changed=structuredClone(top());
  changed.input_invalidated_operation_ids=["tile"];
  assert.throws(()=>run(changed,check));
  const other={id:28,name:"Observation"};
  const additional={...door,id:409,joins:[22,28],position:[8,-.25,0]};
  const sweep={adjacent:[...side.adjacent,other],instances:[additional,door]};
  const shared=run(next(sweep));
  assert.deepEqual(shared.rows,result.rows);
  assert.equal(shared.context.ignoredCorridorDoors,1);
  assert.equal(result.context.ignoredCorridorDoors,0);
  const bed={...door,id:501,label:"Patient bed",category:"Equipment",joins:null,position:[6,6,0]};
  const double=(item:typeof bed|typeof door)=>{
    const pair=read(initial(),"bedroom",[apiA],{output:JSON.stringify({...inRoom,
      instances:[door,...(item===bed?[bed]:[]),{...item,id:502}]})});
    return run(read(pair,"hall",[apiB],{output:JSON.stringify(side)}));
  };
  const twoBeds=double(bed);
  assert.deepEqual(twoBeds.rows,result.rows);
  assert.equal(twoBeds.context.checks[0].duplicates.length,1);
  assert.notEqual(double(door).rows[0].entries[0].state,"candidate");
  assert.deepEqual(run(next(sweep),{...args,readOperationIds:["hall","bedroom"]}).rows,result.rows);
  // An unmeasured room cannot supply patient evidence or contradict a
  // complete survey. Each outline still needs an exact connecting door.
  for(const changed of [
    [additional],[additional,{...door,position:[3,-.25,0]}],[door,{...additional,joins:[20,22]}],
    [door,{...additional,joins:[22,22]}],[door,{...additional,joins:[28,20]}],
    [door,{...additional,category:"Equipment"}],[door,{...additional,joins:null}]
  ])assert.throws(()=>run(next({...sweep,instances:changed})));
  assert.throws(()=>run(next({...sweep,excluded:1})));
  assert.throws(()=>run(next({...sweep,rooms:[b,room(29,"Hall",20,30)]})));
  assert.throws(()=>run(next({...sweep,adjacent:[...sweep.adjacent,{id:406,name:"Other"}]})));
  const only=(id:string)=>({method:args.method,readOperationId:id});
  assert.equal(run(head,only("bedroom")).rows[0].entries[0].state,"hold");
  assert.throws(()=>run(next(),only("hall")));
  for(const patch of [{phase:7},{floorFt:3},{source:0},{level:9},{instances:[{...door,facing:[1,0]}]},
    {adjacent:[{id:a.id,name:"Storage"}]},{rooms:[{...b,name:"Waiting"}]},{instances:[]}])
    assert.throws(()=>run(next(patch)));
  const stale=structuredClone(next());
  stale.input_invalidated_operation_ids=["hall"];
  assert.throws(()=>run(stale));
  for(const patch of [{readOperationId:"hall"},{items:[]},{shared:{complete:true}},{resultOffset:0}])
    assert.throws(()=>run(next(),{...args,...patch}));
}));

test("call_route screens retained walks at the actual observed points, including glass and guide limits",()=>workspace(()=>{
  const fields={schema:"operator.sightlines.v1",source:31,level:42,phase:4,floorFt:100,eyeFt:105,
    walkFt:[[0,0],[0,2],[3,2]],stationsFt:[0,1,2,3,4,5],spacingIn:12,
    measured:7,excluded:1,triangles:60,geometryGaps:[34],selectedOnly:false,limits:"geometry"};
  const panel={id:66,category:"Doors",materialId:16,material:"glass",hits:[[[0,2]]]};
  const target={...fields,targetsFt:[[3,2,109]],intersections:[panel]};
  const guide={...fields,targetsFt:[[0,2,108.5]],intersections:[]};
  const settings={group:"wing",source:"drawings",pathBasis:"estimated",rangeFt:25,barriers:[],
    indicators:[{id:"D",kind:"door",state:"existing"}]};
  const shared={...settings,indicators:[...settings.indicators,{id:"G",kind:"guide",state:"candidate"}]};
  const head=read(initial(),"D",[apiA],{output:JSON.stringify(target)});
  const both=(patch={})=>read(head,"G",[apiB],{output:JSON.stringify({...guide,...patch})});
  const method="call_route",query={method,readOperationIds:["D","G"],shared};
  const run=(s=both(),q:any=query):any=>analyzeDesignInput(q,()=>s);
  const screen=run(head,{method,readOperationId:"D",shared:settings});
  assert.equal(screen.result,"sampled_gap");
  assert.deepEqual(screen.existing.firstRunsFt,[[0,2]]);
  assert.equal(screen.indicators[0].heightFt,9);
  assert.deepEqual(screen.surveys[0].geometryGaps,[34]);
  assert.deepEqual(screen.surveys[0].intersected,[66]);
  assert.equal(run().result,"no_gap_sampled");
  assert.equal(run().withCandidates.missed,0);
  assert.equal(run().withCandidates.destinationAtEnd,true);
  const change=(patch:any)=>({...query,shared:{...shared,indicators:[settings.indicators[0],{...shared.indicators[1],...patch}]}});
  assert.equal(run(both(),change({throughFt:1})).withCandidates.missed,1);
  assert.equal(run(both(),change({state:"unconfirmed"})).withCandidates.missed,3);
  assert.equal(run(both(),change({facing:[0,1]})).withCandidates.missed,3);
  assert.equal(run(both(),{...query,shared:{...shared,pathBasis:"unknown"}}).result,"hold");
  assert.equal(run(both(),{...query,shared:{...shared,rangeFt:1}}).result,"sampled_gap");
  for(const patch of [{source:0},{phase:6},{eyeFt:104},{floorFt:98},{level:44},{spacingIn:13},
    {targetsFt:target.targetsFt},{targetsFt:[[1,2,99]]},{walkFt:[[0,0],[1,2],[3,2]]},
    {stationsFt:[0,1,3,4,5]},{intersections:[{...panel,hits:[[[4,6]]]}]}])
    assert.throws(()=>run(both(patch)));
  for(const change of [{shared:settings},{shared:{...shared,eyeFt:9}},{readOperationId:"D"},{readOperationIds:["D","D"]}])
    assert.throws(()=>run(both(),{...query,...change}));
  assert.throws(()=>run(both(),change({heightFt:11})));
  const stale=structuredClone(both());
  stale.input_invalidated_operation_ids=["D"];
  assert.throws(()=>run(stale));
  const bad={...target,walkFt:[[0,0],[0,2],[3,2]],stationsFt:[0,2,3,4,5]};
  assert.throws(()=>run(read(initial(),"D",[apiA],{output:JSON.stringify(bad)}),{method,readOperationId:"D",shared:settings}));
}));

test("zone_suite shows only same-revision door associations for selected patient toilets",()=>workspace(()=>{
  const door={id:601,type:21,category:"Doors",label:"Single leaf",description:"",parent:-1,
    position:[5.25,4,0],center:[5.25,4,3],facing:[1,0],joins:[1,2]};
  const room=(id:number,name:string,x:number)=>({id,number:"R"+id,name,department:"Care",areaSqFt:40,
    ringsFt:[[[x,0],[x+5,0],[x+5,8],[x,8]]],edgeOwners:[[33,34,35,36]]});
  const a=room(1,"TLT",0),b=room(2,"PATIENT ROOM",5.5);
  const group={schema:"operator.space-survey.v1",source:14,phase:15,level:16,floorFt:0,
    focus:"call",screened:6,outside:41,excluded:0,restricted:false,instances:[door]};
  const first=read(initial(),"wet",[apiA],{output:JSON.stringify({...group,rooms:[a],adjacent:[{id:b.id,name:b.name}]})});
  const pair=(patch={})=>read(first,"dry",[apiB],{output:JSON.stringify({...group,rooms:[b],adjacent:[{id:a.id,name:a.name}],...patch})});
  const query={method:"zone_suite",readOperationIds:["wet","dry"]};
  const run=(s=pair(),q:any=query):any=>analyzeDesignInput(q,()=>s);
  const result=run();
  assert.deepEqual(result.readOperationIds,query.readOperationIds);
  assert.deepEqual(result.rows[0].rows,[{room:"14:1",number:"R1",doors:1,service:"unresolved",door:"14:601",status:"display",displayWith:"14:2"}]);
  assert.equal(run(first,{method:query.method,readOperationId:"wet"}).rows[0].rows[0].status,"hold");
  assert.equal(run(pair({excluded:1})).rows[0].rows[0].status,"hold");
  for(const change of [{source:17},{level:2},{phase:11},{focus:"data"}])assert.throws(()=>run(pair(change)));
  for(const change of [{shared:{}},{items:[]},{readOperationId:"dry"},{readOperationIds:["wet","wet"]}])
    assert.throws(()=>run(pair(),{...query,...change}));
  const stale=structuredClone(pair());
  stale.input_invalidated_operation_ids=["dry"];
  assert.throws(()=>run(stale));
}));

test("data_display batches use current model surveys and project-specific display profiles",()=>workspace(()=>{
  const settings={source:7,plateIn:[4,5],reachIn:12,
    profiles:[{type:3,basis:"TV plan and type dimensions",widthIn:45,heightIn:24,bottomFromInsertionIn:0,
      height:"center",offsetIn:0}]};
  const part=(id:number,x:number)=>({schema:"operator.space-survey.v1",source:7,phase:2,level:6,floorFt:100,
    focus:"data",excluded:0,screened:12,outside:9,restricted:false,adjacent:[],
    rooms:[{id,number:"LR"+id,department:"",name:"Lounge",areaSqFt:50,
      ringsFt:[[[x,0],[x+10,0],[x+10,5],[x,5]]],edgeOwners:[[61,62,63,64]]}],
    instances:[{id:id+20,type:3,category:"Equipment",label:"TV",description:"",parent:-1,joins:null,
      position:[x+4,0,104],center:[x+4,.25,105],facing:[0,-1]}]});
  const first=read(initial(),"a",[apiA],{output:JSON.stringify(part(1,0))});
  const both=read(first,"b",[apiB],{output:JSON.stringify(part(2,12))});
  const query={method:"data_display",shared:settings,readOperationIds:["a","b"]};
  const run=(s=both,q:any=query):any=>analyzeDesignInput(q,()=>s);
  assert.deepEqual(run().rows[0].rows.map((r:any)=>r.originFt),[[4,0,105],[16,0,105]]);
  assert.equal(run(first,{method:query.method,shared:settings,readOperationId:"a"}).rows[0].candidates,1);
  const stale=structuredClone(both);
  stale.input_invalidated_operation_ids=["b"];
  assert.throws(()=>run(stale));
  for(const patch of [{shared:{...settings,source:77}},{shared:{...settings,surveys:[part(6,13)]}},
    {shared:{}},{readOperationId:"a"},{readOperationIds:["a","a"]},{resultOffset:0}])
    assert.throws(()=>run(both,{...query,...patch}));
  assert.throws(()=>run(both,{method:query.method,readOperationId:"a"}));
}));

test("air_balance retains a measured run across pages and refuses substituted branches or settings",()=>workspace(()=>{
  const port=(id:number,other:number,p:number,dir:string)=>[id,[[other,p]],[id,2,8],dir,"SupplyAir",0];
  const device=[1,"terminal",7,"Diffuser","Type","","","",null,0,[port(1,2,3,"In")],"OBD"];
  const damper=[2,"accessory",8,"Manual balancing damper","Round","","","",null,0,[port(3,1,1,"Out"),port(4,3,1,"In")],""];
  const unit=[3,"equipment",9,"Terminal unit","VAV","","","",null,0,[port(1,2,4,"Out")],""];
  const base={source:0,phase:5,level:6,bandFt:null,schema:"operator.air-branch.v1",count:3,pages:2,
    terminalIds:[1],stamp:8,cut:false};
  const p={...base,page:1,nodes:[device]};
  const q={...base,page:2,nodes:[damper,unit]};
  const first=read(initial(),"one",[apiA],{output:JSON.stringify(p)});
  const both=(row:unknown)=>read(first,"two",[apiB],{output:JSON.stringify(row)});
  const input={method:"air_balance",readOperationIds:["one","two"]};
  const run=(s=both(q),query:any=input):any=>analyzeDesignInput(query,()=>s);
  assert.equal(run().rows[0].summary.manual,1);
  assert.equal(run().context.inspected,3);
  const all={...base,pages:1,page:1,nodes:[device,damper,unit]};
  const single=read(initial(),"one",[apiA],{output:JSON.stringify(all)});
  assert.equal(run(single,{method:input.method,readOperationId:"one",shared:{}}).rows[0].summary.manual,1);
  const opted=run(single,{method:input.method,readOperationId:"one",shared:{readFaceRemarks:true}});
  assert.equal(opted.rows[0].summary.requested,1);
  assert.equal(opted.context.devices[0].typeRemarks,"OBD");
  const stale=structuredClone(both(q));
  stale.input_invalidated_operation_ids=["two"];
  assert.throws(()=>run(stale));
  for(const patch of [{source:4},{phase:4},{level:5},{bandFt:[0,12]},{count:2},{stamp:7},{page:1},{cut:true},{nodes:[device,unit]}])
    assert.throws(()=>run(both({...q,...patch})));
  for(const patch of [{readOperationId:"one"},{readOperationIds:["two","one"]},{shared:{terminalIds:[1]}},
    {shared:{nodes:[]}},{items:[]},{resultOffset:0},{shared:{notes:[{terminalIds:[8],ref:"row",text:"OBD"}]}}])
    assert.throws(()=>run(both(q),{...input,...patch}));
  assert.throws(()=>run(first,{method:input.method,readOperationId:"one"}));
}));

test("pipe_endpoints reads a single domestic service and a retained competition inventory without manual equipment coordinates",()=>workspace(()=>{
  const common={source:0,phase:5,level:6,bandFt:[5,16],page:1,pages:1,count:2,stamp:8};
  const p=(id:number,x:number,refs:number[][],d="Bidirectional")=>[id,refs,[x,2,8],d,"DomesticColdWater",0];
  const walk={...common,schema:"operator.pipe-branch.v1",service:"cold",root:1,port:0,cut:false,nodes:[
    [1,"fitting",7,"Tap","","","","",null,0,[p(0,1,[[2,0]])],6,"CW"],
    [2,"pipe",8,"Rigid","","","","",2,0,[p(0,1,[[1,0]]),p(1,3,[])],6,"CW"]]};
  const inv={...common,schema:"operator.pipe-fixtures.v1",errors:0,rows:[
    [3,"fixture",9,"WC","","","","",null,0,[p(0,3.5,[],"In")],6,""],
    ["end",2,1,6,"DomesticColdWater",[3,2,8],"pipe"]]};
  const first=read(initial(),"tap",[apiA],{output:JSON.stringify(walk)});
  const both=(x:unknown)=>read(first,"owners",[apiB],{output:JSON.stringify(x)});
  const shared={inventoryVerified:true,ref:"Room survey",tolerance:{planFt:1,verticalFt:1,ref:"Plan screen"}};
  const args={method:"pipe_endpoints",readOperationIds:["tap","owners"],shared};
  const run=(snapshot=both(inv),a:any=args):any=>analyzeDesignInput(a,()=>snapshot);
  assert.equal(run().rows[0].summary.provisionalFixtures,1);
  assert.equal(run().rows[0].summary.editsAuthorized,false);
  assert.equal(run(both({...inv,errors:1})).rows[0].summary.provisionalFixtures,0);
  assert.throws(()=>run(both({...inv,source:2})));
  for(const patch of [{readOperationIds:["owners","tap"]},{shared:{...shared,scope:{complete:true}}},{items:[]}])
    assert.throws(()=>run(both(inv),{...args,...patch}));
  const stale=structuredClone(both(inv));
  stale.input_invalidated_operation_ids=["owners"];
  assert.throws(()=>run(stale));
}));

test("pipe_drops holds an unverified full-floor inventory and rejects stale reads",()=>workspace(()=>{
  const p={source:0,level:7,phase:4,bandFt:[0,20],schema:"operator.pipe-drops.v1",page:1,pages:1,count:0,rows:[],stamp:1,errors:0};
  const readback=read(initial(),"full",[apiA],{output:JSON.stringify(p)});
  const query={method:"pipe_drops",readOperationId:"full",shared:{inventoryVerified:false,ref:"Draft",
    tolerance:{planFt:2,verticalFt:3,ref:"Plan screen"},pairedDrops:{ref:"Owner practice",maxSeparationFt:1,breakWithinIn:1}}};
  const response:any=analyzeDesignInput(query,()=>readback);
  assert.equal(response.rows[0].summary.localIntent,0);
  assert.equal(response.rows[0].problems.length,1);
  readback.input_invalidated_operation_ids=["full"];
  assert.throws(()=>analyzeDesignInput(query,()=>readback));
}));

test("air_floor binds the complete current series to one survey and never accepts a replacement read or caller-supplied geometry",()=>workspace(()=>{
  const records=[["terminal",11,"Air terminal","Small","","","OBD"],["In","SupplyAir",0],[1,0,"",0,[[0,0]]]];
  let stamp=1;
  for(const row of records)for(const c of JSON.stringify(row))stamp=(stamp*131+c.charCodeAt(0))%2147483647;
  const base={source:0,phase:2,level:5,bandFt:null,schema:"operator.air-floor.v1",count:1,
    types:1,codes:1,pages:2,selected:1,total:1,unlocated:0,offset:0,stamp,cut:false};
  const first=read(initial(),"floor1",[apiA],{output:JSON.stringify({...base,page:1,records:records.slice(0,2)})});
  const both=read(first,"floor2",[apiB],{output:JSON.stringify({...base,page:2,records:records.slice(2)})});
  const request={method:"air_floor",readOperationIds:["floor1","floor2"]};
  const run=(s=both,patch:object={}):any=>analyzeDesignInput({...request,...patch},()=>s);
  assert.equal(run().rows[0].summary.unresolved,1);
  assert.equal(run(both,{shared:{readFaceRemarks:true}}).rows[0].summary.local,1);
  for(const patch of [{method:"air_balance"},{readOperationIds:["floor2","floor1"]},{items:[{}]},
      {readOperationId:"floor1"},{shared:{packets:[{}]}},{shared:{terminalIds:[4]}}])assert.throws(()=>run(both,patch));
  const stale=structuredClone(both);
  stale.input_invalidated_operation_ids=["floor2"];
  assert.throws(()=>run(stale));
}));
