import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';import path from 'node:path';
import {desktopNativeModelTools,desktopNativeToolContract,desktopNativeResponseCall} from '../src/assignments/desktop_native_tools.js';
function fixture(name:string){const file=[path.join(import.meta.dirname,'fixtures',name),path.resolve(import.meta.dirname,'../../test/fixtures',name)].find(p=>fs.existsSync(p));assert(file);return JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
const program=fixture('desktop-native-program-contract293.json').tool;
const supplemental=fixture('desktop-owner-supplemental-tools298.json').tools;
test('deferred design and source helpers remain discoverable on unrelated or mixed prompts',()=>{
 const row=(name:string)=>({name,description:'existing schema',inputSchema:{type:'object'},deferLoading:true});
 const design=row('operator_design_study'),power=row('operator_survey_power'),word=row('read_word');
 const catalog=[program,design,power,word,row('arbitrary_alias')];
 const visible=desktopNativeModelTools(catalog,'Review this drawing set against our standard.');
 const description=visible.find(t=>t.name==='native__describe_tool')!.description;
 for(const item of [design,power,word]){
  assert.ok(description.includes(item.name));
  assert.ok(!visible.some(t=>t.name==='native__'+item.name));
  assert.equal(desktopNativeToolContract(catalog,{tool:item.name}).tool,item);
 }
 assert.doesNotMatch(description,/arbitrary_alias|operator_survey_design|web_fetch_evidence/);
 const duplicate=desktopNativeModelTools([...catalog,word]).find(t=>t.name==='native__describe_tool')!.description;
 assert.doesNotMatch(duplicate,/read_word/);
 assert.throws(()=>desktopNativeToolContract([...catalog,word],{tool:'read_word'}),/not_exposed/);
});
test('web evidence hint requires both a catalog entry and an enabled policy',()=>{
 const keys=['OPERATOR_WEB_RESEARCH_MODE','OPERATOR_WEB_RESEARCH_ALLOWLIST_DOMAINS'];
 const before=keys.map(k=>process.env[k]);
 const web={name:'web_fetch_evidence',description:'known URL',inputSchema:{type:'object'},deferLoading:true};
 const hint=()=>desktopNativeModelTools([web]).find(t=>t.name==='native__describe_tool')!.description;
 try{
  process.env.OPERATOR_WEB_RESEARCH_MODE='off';assert.doesNotMatch(hint(),/web_fetch_evidence/);
  process.env.OPERATOR_WEB_RESEARCH_MODE='whitelist';process.env.OPERATOR_WEB_RESEARCH_ALLOWLIST_DOMAINS='';
  assert.doesNotMatch(hint(),/web_fetch_evidence/);
  process.env.OPERATOR_WEB_RESEARCH_ALLOWLIST_DOMAINS='example.invalid';
  assert.match(hint(),/known public URL.*web_fetch_evidence/);
  process.env.OPERATOR_WEB_RESEARCH_MODE='unrestricted';
  assert.match(hint(),/web_fetch_evidence/);
 }finally{keys.forEach((k,i)=>{if(before[i]===undefined)delete process.env[k];else process.env[k]=before[i];});}
});
test('primary owner has the exact frequently-used work ledger schema without evidence lookup round trips',()=>{
 const plan=supplemental.find((t:any)=>t.name==='operator_manage_work_plan');assert(plan);
 const direct=desktopNativeModelTools([program,...supplemental]).find(t=>t.name==='native__operator_manage_work_plan');assert(direct);
 assert.equal(direct.description,plan.description);assert.deepEqual(direct.parameters,plan.inputSchema);
 assert(!desktopNativeModelTools([program]).some(t=>t.name==='native__operator_manage_work_plan'),'No fabricated tool when missing from current catalog');
});

test('single owner keeps executor and work ledger contracts while less-used supplemental schemas stay deferred',()=>{
 const catalog=[program,...supplemental,{name:'revit_set_parameters',description:'An ordinary known edit',inputSchema:{type:'object'},deferLoading:false}];
 const exposed=desktopNativeModelTools(catalog);
 for(const tool of supplemental.filter((t:any)=>t.name!=='operator_manage_work_plan'))assert(!exposed.some(t=>t.name==='native__'+tool.name),tool.name+' remains deferred');
 const direct=exposed.find(t=>t.name==='native__'+program.name);assert(direct);
 assert.equal(direct.description,program.description);assert.deepEqual(direct.parameters,program.inputSchema);
 assert(exposed.some(t=>t.name==='native__revit_set_parameters'));
 assert(exposed.some(t=>t.name==='native__invoke'));assert(exposed.some(t=>t.name==='native__describe_tool'));
 for(const tool of supplemental){
  const contract=desktopNativeToolContract(catalog,{tool:tool.name});
  assert.equal(contract.tool,tool,'on-demand documentation keeps the complete current contract');
  const record:any={status:'complete',message_id:'message',binding:{session_id:'session'},response:{id:'response',status:'completed',
   model_call_receipt:{call_id:'response',success:true,route:'desktop_computer'},
   provider_response_usage:{disposition:'completed',message_id:'message',session_id:'session',raw_response_ids:['response']},
   output:[{type:'function_call',call_id:'call',name:'native__invoke',arguments:JSON.stringify({tool:tool.name,arguments:{}})}]}};
  assert.deepEqual(desktopNativeResponseCall(record,'response','call'),{tool:tool.name,arguments:{}});
 }
 const bytes=(v:unknown)=>Buffer.byteLength(JSON.stringify(v),'utf8');
 assert(bytes(exposed)<bytes(desktopNativeModelTools(supplemental))+bytes(direct),'Unused schemas still stay out of the active catalog');
});
test('catalog without the general executor preserves legacy eager and already-deferred exposure',()=>{
 const ordinary=desktopNativeModelTools([...supplemental,{...program,name:'other_program'}]);
 for(const tool of supplemental)assert(ordinary.some(t=>t.name==='native__'+tool.name));
 assert(!ordinary.some(t=>t.name==='native__other_program'));
 assert(!ordinary.some(t=>t.name==='native__'+program.name));
 assert.throws(()=>desktopNativeToolContract(supplemental,{tool:program.name}),/not_exposed/);
});

test('read owners keep deferred discovery and reporting without an apply checklist',()=>{
 const catalog=[program,...supplemental], plan=supplemental.find((t:any)=>t.name==='operator_manage_work_plan');
 const before=JSON.stringify(catalog);
 for(const request of ['Check two rooms and report.','Change this drawing, then check it.']){
  const tools=desktopNativeModelTools(catalog,request,false,true);
  assert.ok(!tools.some(t=>t.name==='native__operator_manage_work_plan'));
  for(const name of ['describe_tool','invoke','operator_run_dynamic_revit_program'])
   assert.ok(tools.some(t=>t.name==='native__'+name));
  assert.equal(desktopNativeToolContract(catalog,{tool:plan.name}).tool,plan);
  assert.ok(desktopNativeModelTools(catalog,request,false,false).some(t=>t.name==='native__operator_manage_work_plan'));
 }
 assert.equal(JSON.stringify(catalog),before);
});
test('furnishing questions expose the actual survey if available, never an invented tool',()=>{
 const row=(name:string)=>({name,inputSchema:{type:'object'},description:'read',deferLoading:true});
 const shape=row('operator_survey_design'),study=row('operator_design_study');
 const request='Where is the desk relative to the window?';
 const shown=(catalog:any[],q:string)=>desktopNativeModelTools(catalog,q,false,true).map(x=>x.name);
 assert.ok(shown([program,shape,study],request).includes('native__operator_survey_design'));
 assert.ok(!shown([program,study],request).includes('native__operator_survey_design'));
 assert.ok(!shown([program,shape],'List levels').includes('native__operator_survey_design'));
});
