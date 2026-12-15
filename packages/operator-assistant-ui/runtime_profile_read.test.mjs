import test from 'node:test';
import assert from 'node:assert/strict';
import { readRuntimeProfileWithTransportRetry as read } from './runtime_profile_read.mjs';
import * as profileReads from './runtime_profile_read.mjs';
const lost = code => new TypeError('fetch failed', { cause: { code } });
const gateway = (status, fields = {}) => Object.assign(new Error('gateway'), {
  status, method:'GET', pathname:'/desktop/computer/config', configRetryAfterAbsent:true, ...fields
});
test('the second config GET recovers only the profile after a transient gateway failure', async () => {
  for (const status of [502,503,504]) {
    const calls = [], failures = [], signal = new AbortController().signal;
    const pair = profileReads.readSidecarConfigAndProfile(async (route, options) => {
      calls.push({route, ...options});
      if(calls.length===1) throw gateway(status);
      return {sidecar_agent_profile:{sample:2}};
    }, data => data, {signal,onFailure:f=>failures.push(f)});
    const [a,b] = await Promise.allSettled([pair.computer, pair.profile]);
    assert.equal(a.status,'rejected');
    assert.deepEqual(b,{status:'fulfilled',value:{sample:2}});
    assert.equal(calls.length,2);
    assert.deepEqual(calls[0],calls[1]);
    assert.deepEqual(failures,[{attempt:1,code:'profile_read_failed',status,retry:true}]);
  }
});
test('respect the deadline, refresh budget, Retry-After and standalone access reads',async()=>{
  for(const fault of [gateway(401),gateway(403),gateway(429),gateway(500),gateway(501),
      gateway(503,{configRetryAfterAbsent:false}),gateway(503,{configRetryAfterAbsent:undefined}),
      gateway(503,{method:'POST'}),gateway(503,{pathname:'/other'}),gateway(503,{name:'AbortError'})]){
    let calls=0;
    const pair=profileReads.readSidecarConfigAndProfile(async()=>{calls++;throw fault;},data=>data);
    const results=await Promise.allSettled([pair.computer,pair.profile]);
    assert.ok(results.every(r=>r.status==='rejected'));
    assert.equal(calls,1);
  }
  let direct=0;
  await assert.rejects(read(async()=>{direct++;throw gateway(503);}));
  assert.equal(direct,1);
  for(const mode of ['abort','consumed','exhausted']){
    const controller=new AbortController();
    let calls=0;
    const pair=profileReads.readSidecarConfigAndProfile(async()=>{calls++;throw gateway(503);},data=>data,{
      signal:controller.signal,canRetry:()=>mode!=='consumed',
      onFailure:()=>{if(mode==='abort')controller.abort();}
    });
    const results=await Promise.allSettled([pair.computer,pair.profile]);
    assert.ok(results.every(r=>r.status==='rejected'));
    assert.equal(calls,mode==='exhausted'?2:1);
  }
});
test('config and profile share one GET per config pass, never an access check', async () => {
  const calls = [], signal = new AbortController().signal;
  const get = async (route, options) => {
    calls.push({route, ...options});
    return {model: calls.length, sidecar_agent_profile: {sample: calls.length}};
  };
  const results = await Promise.all([1,2].map(async n => {
    const {computer, profile} = profileReads.readSidecarConfigAndProfile(get, data => data.model, {signal});
    assert.equal(await computer, n);
    return profile;
  }));
  assert.deepEqual(results, [{sample:1}, {sample:2}]);
  assert.equal(calls.length, 2);
  assert.deepEqual(await read(get, {signal}), {sample:3});
  assert.equal(calls.length, 3);
  for (const call of calls) assert.deepEqual(call, {route:'/desktop/computer/config', method:'GET', signal});
});
test('only the profile retries a lost config response and the computer result stays rejected', async () => {
  for (const code of ['ECONNRESET','UND_ERR_SOCKET']) {
    const calls = [], failures = [], signal = new AbortController().signal;
    const {computer, profile} = profileReads.readSidecarConfigAndProfile(async (route, options) => {
      calls.push({route, ...options});
      if (calls.length === 1) throw lost(code);
      return {sidecar_agent_profile: {sample:2}};
    }, data => data, {signal, onFailure: f => failures.push(f)});
    const [a,b] = await Promise.allSettled([computer, profile]);
    assert.equal(a.status, 'rejected');
    assert.deepEqual(b, {status:'fulfilled', value:{sample:2}});
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
    assert.deepEqual(failures, [{attempt:1,code,status:null,retry:true}]);
  }
});
test('abort, HTTP status and malformed config do not authorize another request', async () => {
  for (const aborted of [false,true]) {
    const controller = new AbortController(), failures = [];
    if (aborted) controller.abort();
    let calls = 0;
    const {computer, profile} = profileReads.readSidecarConfigAndProfile(async () => {
      calls++;
      throw Object.assign(lost('ECONNRESET'), {status:503});
    }, data => data, {signal:controller.signal, onFailure:f => failures.push(f)});
    const settled = await Promise.allSettled([computer, profile]);
    assert.ok(settled.every(x => x.status === 'rejected'));
    assert.equal(calls, aborted ? 0 : 1);
    assert.equal(failures.length, 1);
    assert.equal(failures[0].retry, false);
    assert.equal(failures[0].status, aborted ? null : 503);
  }
  let calls = 0;
  const {computer, profile} = profileReads.readSidecarConfigAndProfile(async () => {
    calls++;
    return {sidecar_agent_profile:'bad'};
  }, () => { throw new Error('projection failed'); });
  await assert.rejects(computer, /projection failed/);
  assert.equal(await profile, null);
  assert.equal(calls, 1);
});
test('exact connection reset retries identical profile GET and retains first failure', async () => {
 for (const code of ['ECONNRESET','UND_ERR_SOCKET']) {
  const calls=[], failures=[], profile={general_agent_ready:true};
  const result=await read(async (route, options)=>{ calls.push({route,...options}); if(calls.length===1)throw lost(code);return {sidecar_agent_profile:profile}; }, {onFailure:f=>failures.push(f)});
  assert.equal(result,profile);assert.equal(calls.length,2);assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[0].route,'/desktop/computer/config');assert.equal(calls[0].method,'GET');
  assert.deepEqual(failures,[{attempt:1,code,status:null,retry:true}]);
 }
});
test('repeat transport failure stays bounded and never becomes ready',async()=>{
 let calls=0;const failures=[];
 await assert.rejects(read(async()=>{calls++;throw lost('ECONNRESET');},{onFailure:f=>failures.push(f)}),/fetch failed/);
 assert.equal(calls,2);assert.equal(failures[1].retry,false);
});
test('authorization, malformed JSON, abort and other errors do not retry',async()=>{
 for(const error of [Object.assign(new Error('denied'),{status:401}),Object.assign(new Error('denied'),{status:403}),new SyntaxError('bad JSON'),Object.assign(new Error('aborted'),{name:'AbortError'}),lost('ECONNREFUSED'),new Error('fetch failed')]){
  let calls=0;await assert.rejects(read(async()=>{calls++;throw error;}),e=>e===error);assert.equal(calls,1);
 }
 assert.equal(await read(async()=>({})),null);
});
test('abort between attempts prevents second request',async()=>{
 const controller=new AbortController();let calls=0;
 await assert.rejects(read(async()=>{calls++;throw lost('ECONNRESET');},{signal:controller.signal,onFailure:()=>controller.abort()}));assert.equal(calls,1);
});

test('expired runtime access refreshes host custody rather than treating cache expiry as authorization denial',async()=>{
 assert.equal(typeof profileReads.runtimeProfileForAccess,'function');
 let profile={general_agent:false},calls=0;
 const result=await profileReads.runtimeProfileForAccess(()=>profile,async()=>{calls++;profile={general_agent:true};});
 assert.equal(result.general_agent,true);assert.equal(calls,1);
 await profileReads.runtimeProfileForAccess(()=>profile,async()=>{throw Error('fresh profile needs no extra GET');});
});
test('freshening never trusts a refresh return, grants access after denial, or hides transport failure',async()=>{
 assert.equal(typeof profileReads.runtimeProfileForAccess,'function');
 const denied={general_agent:false};assert.equal(await profileReads.runtimeProfileForAccess(()=>denied,async()=>({general_agent:true})),denied);
 await assert.rejects(profileReads.runtimeProfileForAccess(()=>denied,async()=>{throw Error('profile unavailable');}),/profile unavailable/);
});


test('normal local/self-host availability requires the exact backend and loopback handshake',()=>{
  for(const mode of ['local','self_hosted']) {
    const env={REVIT_OPERATOR_MODE:mode,OPERATOR_TOOL_EXPOSURE_PROFILE:'general',OPERATOR_AUTH_MODE:'shared_token'};
    const profile={schema:'revit-operator.sidecar-agent-profile.v1',source:'backend_environment',runtime_mode:mode,tool_exposure_profile:'general',capability_profile:'general_agent',general_agent_ready:true,reason_code:'GENERAL_AGENT_LOCAL_READY'};
    const input={env,backendProfile:profile,backendUrl:'http://127.0.0.1:7007'};
    assert.equal(profileReads.isLocalGeneralAgentHandshake(input),true);
    for(const [field,value] of Object.entries({schema:'foreign',source:'caller',runtime_mode:'production',tool_exposure_profile:'certified',capability_profile:'general_agent_laboratory',general_agent_ready:false,reason_code:'GENERAL_AGENT_HOSTED_PRODUCTION_READY'}))
      assert.equal(profileReads.isLocalGeneralAgentHandshake({...input,backendProfile:{...profile,[field]:value}}),false,field);
    for(const url of ['http://foreign.example','https://127.0.0.1:7007','http://127.0.0.1.evil.test','http://user@127.0.0.1:7007','http://127.0.0.1:7007/foreign','http://127.0.0.1:7007/?foreign=1'])
      assert.equal(profileReads.isLocalGeneralAgentHandshake({...input,backendUrl:url}),false,url);
    for(const extra of [{REVIT_OPERATOR_MODE:'LOCAL'},{OPERATOR_TOOL_EXPOSURE_PROFILE:'laboratory'},{OPERATOR_HOSTED_ENABLED:'true'},{OPERATOR_AUTH_MODE:'principal_jwt'}])
      assert.equal(profileReads.isLocalGeneralAgentHandshake({...input,env:{...env,...extra}}),false);
    assert.equal(profileReads.isLocalGeneralAgentHandshake({...input,backendProfile:null}),false);
  }
});
