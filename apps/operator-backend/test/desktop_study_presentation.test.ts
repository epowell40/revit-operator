import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { boundDesktopNativeOutput } from '../src/assignments/desktop_native_output.js';
import { retrieveEvidence } from '../src/evidence/evidence_store.js';
import { assertBoundedModelEvidencePayload, prepareBoundedModelEvidenceInput } from '../src/evidence/model_context_budget.js';

const scope={session_id:'study-test',assignment_id:'task',run_id:'run',generation:1};
const text=(value:unknown)=>({type:'inputText' as const,text:JSON.stringify(value)});
const example={method:'lighting_grid',scope:'Supplied data only',rows:[{values:'界'.repeat(3900)}]};
const schema={method:'lighting_grid',note:'Study inputs',limits:{replyBytes:24576},itemSchema:{description:'x'.repeat(8900)}};
const project=(id:string,value:unknown,success=true,extra:unknown[]=[])=>{
  const sent=boundDesktopNativeOutput({success,contentItems:[text(value),...extra.map(text)]},scope,id,'operator_design_study');
  return sent.contentItems.map(i=>{assert.equal(i.type,'inputText');return i.text;});
};
const unpack=(item:string)=>JSON.parse(item).evidence_projections[0];
const wire=(s:string,i:number)=>({type:'function_call_output',call_id:'batch'+i,output:[{type:'input_text',text:s}]});

test('an exact screened calculation or schema remains supporting with the original scope, digest and retrieval',()=>{
  for(const [i,value] of [example,schema].entries()){
    const [s]=project('study'+i,value);
    const p=unpack(s);
    assert.equal(p.trust_level,'untrusted_caller');assert.equal(p.verification_relevance,'supporting');
    assert.equal(p.inline_payload,undefined);assert.equal(p.effect_state,null);
    assert.equal(p.supporting_study.schema,'operator.supporting-study.v1');
    assert.equal(JSON.stringify(p.supporting_study.value),JSON.stringify(value));
    assert.equal(p.content_hash,'sha256:'+createHash('sha256').update(JSON.stringify(value)).digest('hex'));
    assert.doesNotThrow(()=>assertBoundedModelEvidencePayload([wire(s,i)]));
    const lookup={scope,evidence_id:p.evidence_id,fields:['method'],max_bytes:1024,purpose:'Check study identity'};
    assert.equal((retrieveEvidence(lookup).selection as any).method,value.method);
    assert.throws(()=>retrieveEvidence({...lookup,scope:{...scope,generation:2}}));
  }
});

test('bounded text, unmarked outputs, failures, unknown data, additional controls and oversized results stay on existing paths',()=>{
  assert.equal(project('tiny',{method:'x'})[0],text({method:'x'}).text);
  const other=boundDesktopNativeOutput({success:true,contentItems:[text(example)]},scope,'other');
  const without=unpack((other.contentItems[0] as any).text);
  assert.equal(without.supporting_study,undefined);
  for(const item of [project('failed',example,false)[0],project('unknown',{more:'x'.repeat(9150)})[0],
      project('controls',example,true,[example])[1],project('error',{...example,error:'failed'})[0],
      project('large',{...example,rows:[{value:'x'.repeat(24100)}]})[0]]) {
    const p=unpack(item);assert.equal(p.supporting_study,undefined);assert.equal(p.truncated,true);
  }
  assert.throws(()=>project('screen',{...example,other:'-----BEGIN PRIVATE KEY-----'}),/secret/i);
  assert.throws(()=>assertBoundedModelEvidencePayload([wire(text(example).text,0)]),/Raw function_call_output/);
});

test('a crowded request can drop exact study display copies while preserving evidence identities and controls',()=>{
  const items=Array.from({length:6},(_,i)=>project('batch'+i,{...example,scenario:i})[0]);
  const input=items.map(wire),held=structuredClone(input);
  const controls=JSON.stringify({pending_verification:[{state:'unknown'}],pause_requested:true});
  input[0].output.push({type:'input_text',text:controls});
  const limit={item_bytes:24576,request_bytes:32768};
  assert.throws(()=>assertBoundedModelEvidencePayload(input,limit),/Projected evidence/);
  const packed=prepareBoundedModelEvidenceInput(input,limit) as typeof input;
  assert.ok(assertBoundedModelEvidencePayload(packed,limit).projected_bytes<=limit.request_bytes);
  assert.equal(packed[0].output[1].text,controls);
  for(const [i,row] of packed.entries()){
    assert.equal(input[i].output[0].text,held[i].output[0].text);
    const p=unpack(row.output[0].text),original=unpack(items[i]);
    for(const key of ['evidence_id','source','content_hash','retrieval','trust_level','verification_relevance'])
      assert.deepEqual(p[key],original[key]);
    if(!p.supporting_study){
      const {supporting_study:_removed,...prior}=original;
      assert.deepEqual(p,prior,'under aggregate pressure retain every original field');
    }
  }
  const forged=input.map((row,i)=>{
    const env=JSON.parse(row.output[0].text);env.evidence_projections[0].supporting_study.value.scenario=-1;
    return wire(JSON.stringify(env),i);
  });
  assert.throws(()=>prepareBoundedModelEvidenceInput(forged,limit),/Projected evidence/);
});
