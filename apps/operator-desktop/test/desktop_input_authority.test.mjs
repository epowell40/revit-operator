import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {runInNewContext} from 'node:vm';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {fileURLToPath} from 'node:url';
import {createDesktopInputAuthority} from '../desktop_input_authority.mjs';
const exec=promisify(execFile),source=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
const driver=fileURLToPath(new URL('./desktop_input_authority_driver.ps1',import.meta.url));
const start=source.indexOf('async function runDesktopScript(args,'),end=source.indexOf('\nfunction stripHtmlError',start);
const binding={assignment_id:'task',session_id:'session',run_id:'run',generation:1};
function fixture(transformEnvironment=env=>env,powershell='pwsh'){
 let current={...binding},checks=0,spawns=0;
 const authority=createDesktopInputAuthority({getCurrentBinding:()=>current});
 const adapter={assertControl:async()=>{},authorizeInput:async()=>{checks++;return true;},captureScoped:async()=>{throw Error('scratch capture adapter unavailable');}};
 const state={stopRequested:false,sidecarAssignment:{...binding,goal_id:'task'}};
 const native=Symbol('native');
 const fn=runInNewContext(source.slice(start,end)+';runDesktopScript',{
  computerState:state,desktopInputAuthority:authority,NATIVE_OWNED_INPUT_AUTHORITY:native,computerInputScopeBinding:()=>current,
  POWERSHELL_BIN:powershell,DESKTOP_SCRIPT:driver,process,computerControlIndicator:{inputStopEvent:()=>''},desktopReadinessObligation:()=>({filename:''}),
  execFileAsync:async(file,args,options)=>{spawns++;return exec(file,args,{...options,env:transformEnvironment(options.env)});}});
 return {authority,adapter,state,run:fn,native,enroll:()=>authority.enroll(binding,adapter,{revision:1,expires_at:Date.now()+30000}),
  changeBinding:()=>{current={...current,generation:2};},checks:()=>checks,spawns:()=>spawns};
}
const windows={skip:process.platform!=='win32'};

test('slow fresh scope decision does not become a two-second transport failure',windows,async()=>{
 for(const shell of ['pwsh','powershell']){
 const f=fixture(env=>env,shell);let decisions=0;
 f.adapter.authorizeInput=async()=>{if(++decisions===1)await new Promise(r=>setTimeout(r,2500));return true;};
 f.enroll();const result=JSON.parse(await f.run(['-Action','click','-X','10','-Y','10']));
 assert.equal(result.error,null);assert(result.emissions.length>0);assert.equal(result.os_input_sent,false);
 }
});

test('slow host denial and changed target still prevent the real emitter',windows,async()=>{
 for(const reason of ['denied','target_changed','binding_changed']){
  const f=fixture(env=>({...env,...(reason==='target_changed'?{OPERATOR_TEST_TARGET_CHANGE_AFTER:'1'}:{})}));
  let decisions=0;f.adapter.authorizeInput=async()=>{if(++decisions===1)await new Promise(r=>setTimeout(r,2500));if(reason==='binding_changed')f.changeBinding();return reason!=='denied';};
  f.enroll();const result=JSON.parse(await f.run(['-Action','click','-X','10','-Y','10']));
  assert.match(result.error,reason==='target_changed'?/TARGET_CHANGED/:/SCOPE_DENIED/);assert.deepEqual(result.emissions,[]);
 }
});

test('scope wait observes local Pause promptly and an unavailable host stays bounded',windows,async()=>{
 for(const paused of [true,false]){
  const f=fixture(env=>({...env,...(paused?{OPERATOR_TEST_PAUSE_AFTER_SCOPE_MS:'150'}:{})}));
  f.adapter.authorizeInput=async()=>new Promise(()=>{});f.enroll();
  const started=Date.now();const result=JSON.parse(await f.run(['-Action','click','-X','10','-Y','10']));
  assert.match(result.error,paused?/paused/:/SCOPE_TIMEOUT/);assert.deepEqual(result.emissions,[]);
  assert(Date.now()-started<(paused?7000:16000));assert.equal(result.os_input_sent,false);
 }
});

test('canonical PDF transitions use exact keys at actual server/PowerShell emitters without widening actor input',windows,async()=>{
 const f=fixture();const observed=[];f.adapter.pdfPersistence={};f.adapter.authorizeInput=async request=>{observed.push(request);return true;};f.enroll();
 const keys=k=>['-Action','keypress','-KeysJsonBase64',Buffer.from(JSON.stringify(k)).toString('base64')];
 for(const k of [['CTRL','SHIFT','S'],['CTRL','W'],['CTRL','O']])await assert.rejects(f.run(keys(k)),/unscoped_switch/);
 let escaped;
 await f.authority.withHostAdapter(binding,'pdfPersistence',async(_adapter,scope)=>{
  escaped=scope;
  await assert.rejects(scope.keyTransition('save_as',f.run),/not_admitted/);
  scope.setGuard(async()=>{},{phase:'pdf_save'});
  // Being inside a host operation alone does not authorize a shortcut.
  await assert.rejects(f.run(keys(['CTRL','SHIFT','S'])),/unscoped_switch/);
  await assert.rejects(scope.keyTransition('open_document',f.run),/not_admitted/);
  for(const name of ['__proto__','alt_tab','send_mail'])await assert.rejects(scope.keyTransition(name,f.run),/not_admitted/);
  let result=JSON.parse(await scope.keyTransition('save_as',f.run));
  assert.equal(result.error,null);assert.deepEqual(result.emissions,['^+s']);assert.equal(result.os_input_sent,false);assert(result.emitter_audit_passed);
  scope.setGuard(async()=>{},{phase:'pdf_readback'});
  await assert.rejects(scope.keyTransition('save_as',f.run),/not_admitted/);
  for(const [name,token] of [['close_document','^w'],['open_document','^o']]){
   result=JSON.parse(await scope.keyTransition(name,f.run));assert.equal(result.error,null);assert.deepEqual(result.emissions,[token]);assert.equal(result.os_input_sent,false);
  }
 });
 assert.equal(f.spawns(),3);assert(observed.length>=6);
 assert(observed.every(r=>r.host_transition?.capability==='pdfPersistence'));
 assert.deepEqual([...new Set(observed.map(r=>r.host_transition.transition))],['save_as','close_document','open_document']);
 await assert.rejects(escaped.keyTransition('save_as',f.run),/revoked/);
 await assert.rejects(f.run(keys(['CONTROL','TAB'])),/unscoped_switch/);
});

test('PDF transition cannot substitute keys, replay one permit, escape its phase, or survive revocation',windows,async()=>{
 const f=fixture();f.adapter.pdfPersistence={};f.enroll();
 await f.authority.withHostAdapter(binding,'pdfPersistence',async(_adapter,scope)=>{
  scope.setGuard(async()=>{},{phase:'pdf_save'});
  await assert.rejects(scope.keyTransition('save_as',args=>f.run([...args,'-ExpectedRevitProcessId','12'])),/native_authority_required/);
  await assert.rejects(scope.keyTransition('save_as',args=>{args[3]=Buffer.from('["ALT","TAB"]').toString('base64');return f.run(args);}),/transition_mismatch/);
  assert.equal(f.spawns(),0);
  await scope.keyTransition('save_as',async args=>{
   assert.equal(JSON.parse(await f.run(args)).error,null);
   await assert.rejects(f.run(args),/transition_mismatch/);
  });
  await assert.rejects(scope.keyTransition('save_as',async args=>{scope.setGuard(async()=>{},{phase:'pdf_readback'});return f.run(args);}),/transition_revoked/);
  scope.setGuard(async()=>{},{phase:'pdf_save'});
  f.adapter.authorizeInput=async()=>{f.authority.revoke();return true;};
  const denied=JSON.parse(await scope.keyTransition('save_as',f.run));assert.match(denied.error,/SCOPE_/);assert.deepEqual(denied.emissions,[]);
 });
});

test('PDF transition canonical guard and real foreground checks can deny before the key emitter',windows,async()=>{
 for(const deny of ['canonical','foreground']){
  const f=fixture();f.adapter.pdfPersistence={};f.enroll();let calls=0;
  await f.authority.withHostAdapter(binding,'pdfPersistence',async(_adapter,scope)=>{
   scope.setGuard(async()=>{if(deny==='canonical'&&++calls>=4)throw Error('canonical Pause');},{phase:'pdf_save'});
   f.adapter.authorizeInput=async()=>deny!=='foreground';
   const denied=JSON.parse(await scope.keyTransition('save_as',f.run));assert.match(denied.error,/SCOPE_/);assert.deepEqual(denied.emissions,[]);assert.equal(denied.os_input_sent,false);
  });
 }
 const f=fixture();f.adapter.other={};f.enroll();
 await f.authority.withHostAdapter(binding,'other',async(_adapter,scope)=>{
  scope.setGuard(async()=>{},{phase:'pdf_save'});await assert.rejects(scope.keyTransition('save_as',f.run),/not_admitted/);
 });
 assert.equal(f.spawns(),0);
});

test('host phase change while control is awaited invalidates the exact transition before spawn',async()=>{
 const f=fixture();f.adapter.pdfPersistence={};f.enroll();let release,entered;
 const ready=new Promise(resolve=>entered=resolve),wait=new Promise(resolve=>release=resolve);
 await f.authority.withHostAdapter(binding,'pdfPersistence',async(_adapter,scope)=>{
  scope.setGuard(async()=>{},{phase:'pdf_save'});let reads=0;
  f.adapter.assertControl=async()=>{if(++reads===2){entered();await wait;}};
  const pending=scope.keyTransition('save_as',f.run);await ready;
  scope.setGuard(async()=>{},{phase:'pdf_readback'});release();
  await assert.rejects(pending,/transition_revoked/);assert.equal(f.spawns(),0);
 });
});
test('host save serializes dispatch and keeps the canonical guard at literal-token boundaries',windows,async()=>{
 const f=fixture();f.adapter.pdfPersistence={};f.enroll();
 await assert.rejects(f.authority.withHostAdapter(binding,'pdfPersistence',async()=>f.run(['-Action','type','-TextBase64','QQ=='])),/not_admitted/);
 assert.equal(f.spawns(),0);
 let guardCalls=0;
 await f.authority.withHostAdapter(binding,'pdfPersistence',async(_adapter,scope)=>{
  scope.setGuard(async()=>{if(++guardCalls>=6)throw Error('canonical pause');});
  const result=JSON.parse(await f.run(['-Action','type','-TextBase64',Buffer.from('AB').toString('base64')]));
  assert.match(result.error,/SCOPE_DENIED/);assert.equal(result.os_input_sent,false);assert(result.emissions.length<2);
 });
 const g=fixture();g.adapter.pdfPersistence={};g.enroll();let release,entered;
 const ready=new Promise(resolve=>entered=resolve),hold=new Promise(resolve=>release=resolve);
 const work=g.authority.withHostAdapter(binding,'pdfPersistence',async(_adapter,scope)=>{scope.setGuard(async()=>{});entered();await hold;});
 await ready;await assert.rejects(g.run(['-Action','click','-X','10','-Y','10']),/host_operation_busy/);assert.equal(g.spawns(),0);
 release();await work;
});
test('actual server dispatch refuses absent/foreign enrollment and caller-provided native PID before spawning',async()=>{
 const f=fixture();await assert.rejects(f.run(['-Action','type','-TextBase64','QQ==']),/enrollment_required/);assert.equal(f.spawns(),0);
 await assert.rejects(f.run(['-Action','click','-ExpectedRevitProcessId','12']),/native_authority_required/);assert.equal(f.spawns(),0);
 f.enroll();f.changeBinding();await assert.rejects(f.run(['-Action','click']),/enrollment_required/);assert.equal(f.spawns(),0);
});
test('actual server and PowerShell literal path use the real scoped pipe per token',windows,async()=>{
 const f=fixture();f.enroll();const result=JSON.parse(await f.run(['-Action','type','-TextBase64',Buffer.from('A\nB').toString('base64')]));
 assert.equal(result.error,null);assert.deepEqual(result.emissions,['A','{ENTER}','B']);assert.equal(result.os_input_sent,false);assert(f.checks()>=5);
});
test('point denial blocks real click body; scope revocation between literal tokens retains partial input',windows,async()=>{
 const f=fixture();f.adapter.authorizeInput=async()=>false;f.enroll();
 const blocked=JSON.parse(await f.run(['-Action','click','-X','10','-Y','10']));assert.match(blocked.error,/SCOPE_DENIED/);assert.deepEqual(blocked.emissions,[]);
 const g=fixture();let n=0;g.adapter.authorizeInput=async()=>++n<4;g.enroll();
 const partial=JSON.parse(await g.run(['-Action','type','-TextBase64',Buffer.from('AB').toString('base64')]));
 assert.match(partial.error,/SCOPE_DENIED/);assert.deepEqual(partial.emissions,['A']);assert.equal(partial.os_input_sent,false);
});
test('drag checks real segments and releases pressed button on denied continuation',windows,async()=>{
 const f=fixture();let n=0;f.adapter.authorizeInput=async()=>++n<5;f.enroll();
 const result=JSON.parse(await f.run(['-Action','drag']));assert.match(result.error,/SCOPE_DENIED/);assert.deepEqual(result.emissions,['1 0 0 0 0','2 0 0 0 0']);
});

test('native marker cannot authorize full desktop capture, absent/zero PID or ordinary typing',async()=>{
 const f=fixture();
 await assert.rejects(f.run(['-Action','screenshot'],f.native),/enrollment_required/);
 for(const args of [['-Action','click'],['-Action','click','-ExpectedRevitProcessId','0'],['-Action','type','-ExpectedRevitProcessId','12']])
  await assert.rejects(f.run(args,f.native),/native_target_required/);
 for(const fake of [true,'native-owned-input',{nativeAuthority:true},Symbol('native-owned-input')])
  await assert.rejects(f.run(['-Action','click','-ExpectedRevitProcessId','12'],fake),/native_authority_required/);
 assert.equal(f.spawns(),0);
});

test('native permit still refuses a foreign foreground/point process at real PowerShell guard',windows,async()=>{
 const f=fixture();const result=JSON.parse(await f.run(['-Action','click','-ExpectedRevitProcessId','123'],f.native));
 assert.match(result.error,/EXACT_REVIT_WINDOW/);assert.deepEqual(result.emissions,[]);
});

test('missing PowerShell lease and forged PID fail before even a caption action',windows,async()=>{
 const env={...process.env};for(const key of Object.keys(env))if(key.startsWith('OPERATOR_INPUT_SCOPE_'))delete env[key];
 for(const args of [['-Action','click'],['-Action','click','-ExpectedRevitProcessId','123'],['-Action','screenshot']]){
  const result=JSON.parse((await exec('pwsh',['-NoProfile','-File',driver,...args],{env,windowsHide:true})).stdout);
  assert.match(result.error,/SCOPE_/);assert.deepEqual(result.emissions,[]);
 }
});

test('scroll rechecks after cursor motion and suppresses the wheel when scope changes',windows,async()=>{
 const f=fixture();let n=0;f.adapter.authorizeInput=async()=>++n<3;f.enroll();
 const result=JSON.parse(await f.run(['-Action','scroll','-X','10','-Y','10','-ScrollY','120']));
 assert.match(result.error,/SCOPE_DENIED/);assert.deepEqual(result.emissions,[]);
});

test('actual native caption/focus helpers deny missing authority and Pause before any effect; recheck before click',windows,async()=>{
 for(const probe of ['caption','point'])for(const reason of ['authority','paused']){
  const env={...process.env,OPERATOR_INPUT_SCOPE_NATIVE_OWNED:reason==='authority'?'':'1',OPERATOR_TEST_PAUSED:reason==='paused'?'1':''};
  const result=JSON.parse((await exec('pwsh',['-NoProfile','-File',driver,'-Action','click','-NativeProbe',probe,'-ExpectedRevitProcessId','12'],{env,windowsHide:true})).stdout);
  assert.match(result.error,reason==='authority'?/AUTHORITY_REQUIRED/:/paused/);assert.deepEqual(result.emissions,[]);assert.equal(result.emitter_audit_passed,true);
 }
 const env={...process.env,OPERATOR_INPUT_SCOPE_NATIVE_OWNED:'1',OPERATOR_TEST_PAUSED:'',OPERATOR_TEST_PAUSE_AFTER_CURSOR:'1'};
 const result=JSON.parse((await exec('pwsh',['-NoProfile','-File',driver,'-Action','click','-NativeProbe','caption','-ExpectedRevitProcessId','12'],{env,windowsHide:true})).stdout);
 assert.equal(result.error,'paused');assert.deepEqual(result.emissions,['cursor']);
});

test('retained helper before enforcement admits cursor/caption despite Pause; corrected real helper refuses',windows,async()=>{
 const env={...process.env,OPERATOR_INPUT_SCOPE_NATIVE_OWNED:'',OPERATOR_TEST_PAUSED:'1'};
 const args=['-NoProfile','-File',driver,'-Action','click','-NativeProbe','caption','-ExpectedRevitProcessId','12'];
 const before=JSON.parse((await exec('pwsh',[...args,'-BeforeScope'],{env,windowsHide:true})).stdout);
 assert.equal(before.error,null);assert.deepEqual(before.emissions,['cursor','caption_click']);
 const after=JSON.parse((await exec('pwsh',args,{env,windowsHide:true})).stdout);
 assert.match(after.error,/AUTHORITY_REQUIRED/);assert.deepEqual(after.emissions,[]);
});

test('ordinary action JSON cannot request native authority and owner changes across admission refuse dispatch',async()=>{
 const a=source.indexOf('async function executeComputerAction(action)'),b=source.indexOf('\nasync function executeComputerActionSafely',a);
 for(const change of [false,true]){
  const state={stopRequested:false},calls=[];
  const run=runInNewContext(source.slice(a,b)+';executeComputerAction',{
   computerState:state,assertComputerActionControl:async()=>{if(change)state.nativeInteractivePlacement={processId:999};return [];},
   runDesktopScript:async(args,permit)=>calls.push({args,permit}),NATIVE_OWNED_INPUT_AUTHORITY:Symbol('private'),
   addComputerEvent(){},formatRelativeToDesktopPoint:()=>'',summarizeComputerAction:()=>'',toAbsoluteDesktopPoint:(x,y)=>({x,y})
  });
  const action={type:'click',x:10,y:10,nativeAuthority:true,ExpectedRevitProcessId:999};
  if(change){await assert.rejects(run(action),/owner_changed/);assert.equal(calls.length,0);}
  else{await run(action);assert.equal(calls[0].permit,undefined);assert(!calls[0].args.includes('-ExpectedRevitProcessId'));}
 }
});
test('CONTROL+TAB is rejected before spawn and supported editing alias reaches actual mapper normalized',windows,async()=>{
 const f=fixture();f.enroll();const keys=k=>Buffer.from(JSON.stringify(k)).toString('base64');
 await assert.rejects(f.run(['-Action','keypress','-KeysJsonBase64',keys(['CONTROL','TAB'])]),/unscoped_switch/);assert.equal(f.spawns(),0);
 const result=JSON.parse(await f.run(['-Action','keypress','-KeysJsonBase64',keys(['CONTROL','C'])]));
 assert.equal(result.error,null);assert.deepEqual(result.emissions,['^c']);
});
test('expired/revoked enrollment and scoped capture have no legacy fallback',async()=>{
 const f=fixture();assert.throws(()=>f.authority.enroll(binding,f.adapter,{revision:1,expires_at:Date.now()-1}),/lifetime_required/);
 f.enroll();await assert.rejects(f.run(['-Action','screenshot']),/adapter unavailable/);assert.equal(f.spawns(),0);
 f.authority.revoke();await assert.rejects(f.run(['-Action','click']),/enrollment_required/);assert.equal(f.spawns(),0);
 assert.equal(f.authority.readiness(binding).available,false);
});
test('real PowerShell pipe rejects tampered four-field binding and scope revision',windows,async()=>{
 for(const field of ['assignment_id','session_id','run_id','generation','scope_revision']) {
  const f=fixture(env=>{const next={...env};if(field==='scope_revision')next.OPERATOR_INPUT_SCOPE_REVISION='2';
   else {const b=JSON.parse(Buffer.from(next.OPERATOR_INPUT_SCOPE_BINDING,'base64').toString());b[field]=field==='generation'?2:'foreign';next.OPERATOR_INPUT_SCOPE_BINDING=Buffer.from(JSON.stringify(b)).toString('base64');}return next;});
  f.enroll();const result=JSON.parse(await f.run(['-Action','click']));assert.match(result.error,/SCOPE_DENIED/);assert.deepEqual(result.emissions,[]);
 }
});
test('binding change and revoked lease stop current pipe and later provider-batch actions',windows,async()=>{
 const f=fixture();let n=0;f.adapter.authorizeInput=async()=>{if(++n===3)f.changeBinding();return true;};f.enroll();
 const result=JSON.parse(await f.run(['-Action','type','-TextBase64','QUI=']));assert.match(result.error,/SCOPE_/);assert.deepEqual(result.emissions,[]);
 const before=f.spawns();await assert.rejects(f.run(['-Action','click']),/enrollment_required/);assert.equal(f.spawns(),before);
 const g=fixture();const lease=g.enroll();g.adapter.authorizeInput=async()=>{lease.revoke();return true;};
 const denied=JSON.parse(await g.run(['-Action','click']));assert.match(denied.error,/SCOPE_/);assert.deepEqual(denied.emissions,[]);
});
test('explicit strict scope is refused at actual loop preflight before any provider request',async()=>{
 const f=fixture();const a=source.indexOf('async function executeComputerLoop(options = {})'),b=source.indexOf('\nasync function executeComputerLoopForTest',a);
 assert(a>0&&b>a);let providerOrLiveCalls=0;
 const forbidden=()=>{providerOrLiveCalls++;throw Error('Unexpected provider/live callback');};
 const prepStart=source.indexOf('async function prepareDesktopInputAuthority('),prepEnd=source.indexOf('\nconst desktopPdfHostClient=',prepStart);
 const run=runInNewContext(source.slice(prepStart,prepEnd)+'\n'+source.slice(a,b)+';executeComputerLoop',{
  desktopInputAuthority:f.authority,computerInputScopeBinding:()=>binding,updateComputerProgress(){},
  desktopInputPolicy:{mode:'scoped'},computerState:f.state,refreshBackendRuntimeProfile:async()=>{},assertGeneralAgentAvailable:()=>({}),
  latestComputerUserText:()=> 'Open the attached fixture',deterministicDelegateOnlyTurnPolicy:()=>false
 });
 await assert.rejects(run({__testHooks:new Proxy({}, {get:()=>forbidden})}),/enrollment_required/);
 assert.equal(providerOrLiveCalls,0);assert.equal(f.spawns(),0);
});
