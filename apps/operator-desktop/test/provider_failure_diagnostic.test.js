import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {safeProviderFailureDiagnostic} from '../provider_failure_diagnostic.mjs';
const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');
const extract=(name,next)=>source.slice(source.indexOf(`async function ${name}(`),source.indexOf(`\n${next}`,source.indexOf(`async function ${name}(`)));
const diagnostic={status:null,type:null,reason:'unclassified',parameter:null,request_id:null,failure_kind:'connection',transport_code:'ECONNRESET'};

test('actual backend error parser carries only safe diagnostic and unchanged failed usage',async()=>{
 const receipt={success:false,tokens:{input_tokens:null,output_tokens:null}};
 const parse=runInNewContext(extract('parseBackendJsonResponse','async function readBackendJson')+';parseBackendJsonResponse',{
  safeProviderFailureDiagnostic,readBoundedBackendErrorText:r=>r.text(),normalizeModelCallReceiptsEnvelope:p=>p.model_call_receipts??[],Error,JSON
 });
 const response=new Response(JSON.stringify({error:'Desktop computer provider request failed.',provider_diagnostic:{...diagnostic,message:'sk-private',headers:{Authorization:'secret'},body:'secret'},model_call_receipts:[receipt]}),{status:500});
 await assert.rejects(parse(response,'/desktop/computer/respond'),e=>{
  assert.equal(e.message,'Desktop computer provider request failed.');assert.equal(e.status,500);
  assert.deepEqual(e.provider_diagnostic,diagnostic);assert.deepEqual(e.model_call_receipts,[receipt]);
  assert(!JSON.stringify(e).includes('private'));return true;
 });
 assert.equal(safeProviderFailureDiagnostic(null),null);
 const unsafe=safeProviderFailureDiagnostic({status:200,type:'secret',reason:'secret',parameter:'secret',request_id:'secret',failure_kind:'secret',transport_code:'secret'});
 assert(!JSON.stringify(unsafe).includes('secret'));assert.equal(unsafe.failure_kind,'unclassified');
});

for(const recover of [false,true])test(`actual bound relay preserves diagnostic with no provider retry (recovery=${recover})`,async()=>{
 const binding={session_id:'session',assignment_id:'assignment',assignment_run_id:'run',assignment_generation:1};
 const computerState={sidecarAssignment:{session_id:'session'},stopRequested:false};
 const paths=[],events=[],usage=[];
 const failure={error:'Desktop computer provider request failed.',provider_diagnostic:diagnostic,model_call_receipts:[{success:false,tokens:{input_tokens:null,output_tokens:null}}]};
 const readJson=async(path,options)=>{
  paths.push(path);const body=JSON.parse(options.body);assert.equal(body.session_id,'session');assert.equal(body.message_id,'message');
  if(path.endsWith('/respond'))throw Object.assign(new Error(failure.error),recover?{status:502}:{...failure,status:500});
  return{status:'error',message_id:'message',binding:{session_id:'session',assignment_id:'assignment',run_id:'run',generation:1},failure};
 };
 const create=runInNewContext(extract('createComputerResponseViaBackend','function isAbortError')+';createComputerResponseViaBackend',{
  computerState,randomId:()=> 'message',sidecarAssignmentBindingPayload:()=>binding,withSidecarAssignmentBinding:b=>({...b,...binding}),
  beginProviderUsageRequest:()=>x=>usage.push(x),safeProviderFailureDiagnostic,addComputerEvent:x=>events.push(x),Error,JSON,Date,
 });
 await assert.rejects(create({input:'ordinary request'},{readBackendJson:readJson}),e=>{
  assert.equal(e.message,failure.error);assert.deepEqual(e.provider_diagnostic,diagnostic);return true;
 });
 assert.deepEqual(paths,recover?['/desktop/computer/respond','/desktop/computer/result']:['/desktop/computer/respond']);
 assert.deepEqual(computerState.providerFailureDiagnostic,diagnostic);assert.equal(events.length,1);
 assert.equal(usage.length,1);assert.equal(usage[0].model_call_receipts[0].success,false);
 assert.equal(usage[0].model_call_receipts[0].tokens.input_tokens,null);
});
