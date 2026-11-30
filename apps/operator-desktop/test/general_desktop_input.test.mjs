import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {runInNewContext} from 'node:vm';
import {execFile} from 'node:child_process';import {promisify} from 'node:util';import {fileURLToPath} from 'node:url';
import {createDesktopInputAuthority} from '../desktop_input_authority.mjs';
import {generalDesktopPolicy,createGeneralDesktopInputAdapter} from '../general_desktop_input.mjs';
const exec=promisify(execFile),source=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
const driver=fileURLToPath(new URL('./desktop_input_authority_driver.ps1',import.meta.url));
const binding={assignment_id:'general-task',session_id:'session',run_id:'run',generation:1};
const windows={skip:process.platform!=='win32'},keys=k=>['-Action','keypress','-KeysJsonBase64',Buffer.from(JSON.stringify(k)).toString('base64')];
function fixture(raw='',environment={}) {
 let current={...binding},spawns=0,control=async()=>{},observations=[];
 const state={stopRequested:false},policy=generalDesktopPolicy(raw);
 const authority=createDesktopInputAuthority({getCurrentBinding:()=>current});
 const context={computerState:state,desktopInputAuthority:authority,desktopInputPolicy:policy,computerInputScopeBinding:()=>current,
  createGeneralDesktopInputAdapter:options=>{const adapter=createGeneralDesktopInputAdapter(options);return {...adapter,authorizeInput:r=>{observations.push(r);return adapter.authorizeInput(r);}};},
  assertComputerActionControl:()=>control(),NATIVE_OWNED_INPUT_AUTHORITY:Symbol(),POWERSHELL_BIN:'pwsh',DESKTOP_SCRIPT:driver,process,
  computerControlIndicator:{inputStopEvent:()=>''},desktopReadinessObligation:()=>({filename:''}),
  execFileAsync:async(file,args,options)=>{spawns++;return exec(file,args,{...options,env:{...options.env,...environment}});}};
 const prepStart=source.indexOf('async function prepareDesktopInputAuthority('),prepEnd=source.indexOf('\nconst desktopPdfHostClient=',prepStart);
 const start=source.indexOf('async function runDesktopScript(args,'),end=source.indexOf('\nfunction stripHtmlError',start);
 const prepare=runInNewContext(source.slice(prepStart,prepEnd)+';prepareDesktopInputAuthority',context);
 const run=runInNewContext(source.slice(start,end)+';runDesktopScript',context);
 return {prepare,run,authority,state,context,policy,observations,spawns:()=>spawns,change:()=>current={...current,generation:2},control:fn=>control=fn};
}

test('actual server prepares task-bound general desktop input without a PDF/app observer',async()=>{
 const f=fixture();await assert.rejects(f.run(keys(['CTRL','S'])),/enrollment_required/);
 await f.prepare();assert.equal(f.authority.readiness(binding).mode,'general_desktop');
 assert.equal(f.authority.hostCapability(binding,'pdfPersistence'),false,'general input must not invent persistence authority');
 assert.equal(f.spawns(),0);
});

test('ordinary letter keypress preserves only explicitly requested Shift through actual dispatcher',windows,async()=>{
 const f=fixture();await f.prepare();
 // SendKeys upper-case character tokens synthesize Shift via VkKeyScan; a
 // provider key name is a key identity, not an instruction to type a capital.
 // Exercise normalized provider aliases and the real guarded PowerShell mapper.
 for(const [input,expected] of [
  [['CTRL','t'],'^t'],[['CONTROL','T'],'^t'],[['CTRL','v'],'^v'],[['CTRL','C'],'^c'],
  [['CTRL','a'],'^a'],[['CTRL','L'],'^l'],[['CTRL','s'],'^s'],[['CTRL','z'],'^z'],
  [['CTRL','SHIFT','T'],'^+t'],[['CTRL','SHIFT','V'],'^+v'],[['SHIFT','a'],'+a'],
  [['ALT','f'],'%f'],[['A'],'a'],[['CTRL','1'],'^1'],[['CTRL','TAB'],'^{TAB}']
 ]){
  const result=JSON.parse(await f.run(keys(input)));
  assert.equal(result.error,null,JSON.stringify(input));
  assert.deepEqual(result.emissions,[expected],JSON.stringify(input));
  assert.equal(result.os_input_sent,false);assert(result.emitter_audit_passed);
 }
 assert(f.observations.length>=15,'every shortcut retains actual host authorization');
});

test('actual startup refuses Pause, changed binding and explicitly requested unsupported strict scope without fallback',async()=>{
 const stopped=fixture();stopped.state.stopRequested=true;await assert.rejects(stopped.prepare(),/Stopped/);
 const paused=fixture();paused.control(async()=>{throw Error('canonical paused');});await assert.rejects(paused.prepare(),/paused/);
 const changed=fixture();changed.control(async()=>changed.change());await assert.rejects(changed.prepare(),/binding_changed/);
 const strict=fixture('{"mode":"scoped"}');await assert.rejects(strict.prepare(),/enrollment_required/);
 for(const f of [stopped,paused,changed,strict]){assert.equal(f.authority.hasEnrollment(),false);assert.equal(f.spawns(),0);}
});

test('general normalization preserves mapper grammar and ordinary unfamiliar-app shortcuts',()=>{
 const a=createGeneralDesktopInputAdapter({assertControl:async()=>{}});
 for(const k of [['CONTROL','SHIFT','S'],['CTRL','O'],['ALT','TAB'],['F5'],['ALT','F4'],['CTRL','TAB'],['RETURN']])assert(a.normalizeKeys(k).length);
 for(const k of [['CTRL','CONTROL','S'],['{ENTER}'],['CTRL','S','O'],['ALT+TAB'],['F13']])assert.throws(()=>a.normalizeKeys(k),/invalid_keys/);
});

test('actual dispatcher and PowerShell accept Save As, app switching and literal newlines with fresh task checks',windows,async()=>{
 const f=fixture();await f.prepare();
 for(const [k,token] of [[['CONTROL','SHIFT','S'],'^+s'],[['ALT','TAB'],'%{TAB}'],[['CTRL','O'],'^o'],[['F5'],'{F5}']]) {
  const r=JSON.parse(await f.run(keys(k)));assert.equal(r.error,null);assert.deepEqual(r.emissions,[token]);assert.equal(r.os_input_sent,false);assert(r.emitter_audit_passed);
 }
 const r=JSON.parse(await f.run(['-Action','type','-TextBase64',Buffer.from('A\nB').toString('base64')]));
 assert.equal(r.error,null);assert.deepEqual(r.emissions,['A','{ENTER}','B']);assert(f.observations.length>=8);
});

test('controller foreground permits only guarded OS task switching, not controller interaction',windows,async()=>{
 const f=fixture('',{OPERATOR_TEST_CONTROLLER_FOREGROUND:'1'});await f.prepare();
 for(const [k,token] of [[['ALT','TAB'],'%{TAB}'],[['SHIFT','ALT','TAB'],'+%{TAB}']]){
  const r=JSON.parse(await f.run(keys(k)));assert.equal(r.error,null);assert.deepEqual(r.emissions,[token]);assert.equal(r.os_input_sent,false);assert(r.emitter_audit_passed);
 }
 for(const args of [keys(['ENTER']),keys(['CTRL','T']),keys(['ALT','F4']),['-Action','type','-TextBase64',Buffer.from('test').toString('base64')]]){
  const r=JSON.parse(await f.run(args));assert.match(r.error,/controller denied/);assert.deepEqual(r.emissions,[]);
 }
});

test('controller task switching retains explicit exclusions, Pause and target-change checks',windows,async()=>{
 const excluded=fixture('{"protected_roots":["0x10"],"whole_desktop_capture":true}',{OPERATOR_TEST_CONTROLLER_FOREGROUND:'1'});await excluded.prepare();
 const a=JSON.parse(await excluded.run(keys(['ALT','TAB'])));assert.match(a.error,/SCOPE_DENIED/);assert.deepEqual(a.emissions,[]);
 const paused=fixture('',{OPERATOR_TEST_CONTROLLER_FOREGROUND:'1',OPERATOR_TEST_PAUSED:'1'});await paused.prepare();
 const b=JSON.parse(await paused.run(keys(['ALT','TAB'])));assert.match(b.error,/paused/);assert.deepEqual(b.emissions,[]);
 const changed=fixture('',{OPERATOR_TEST_CONTROLLER_FOREGROUND:'1',OPERATOR_TEST_TARGET_CHANGE_AFTER:'1'});await changed.prepare();
 const c=JSON.parse(await changed.run(keys(['ALT','TAB'])));assert.match(c.error,/TARGET_CHANGED/);assert.deepEqual(c.emissions,[]);
 const point=fixture('',{OPERATOR_TEST_CONTROLLER_POINT:'1'});await point.prepare();
 const d=JSON.parse(await point.run(['-Action','click','-X','10','-Y','10']));assert.match(d.error,/controller denied|SCOPE_DENIED|INPUT_TARGET_CHANGED/);assert.deepEqual(d.emissions,[]);
 const revoked=fixture('',{OPERATOR_TEST_CONTROLLER_FOREGROUND:'1'});await revoked.prepare();revoked.authority.revoke();
 await assert.rejects(revoked.run(keys(['ALT','TAB'])),/enrollment_required/);assert.equal(revoked.spawns(),0);
});

test('controller navigation host decision uses exact admitted chord and never a caller bypass flag',async()=>{
 const a=createGeneralDesktopInputAdapter({assertControl:async()=>{}});
 const observation={target:'foreground',window:{available:true,handle:'0x10',processId:12,isOperatorDesktopController:true,ownerChain:{available:true,roots:[],reason:null}}};
 assert.equal(await a.authorizeInput({action:'keypress',args:keys(['ALT','TAB']),observation}),true);
 for(const [action,args] of [['type',keys(['ALT','TAB'])],['keypress',keys(['ALT','TAB','ENTER'])],['keypress',keys(['CTRL','TAB'])],['keypress',['-AllowControllerNavigation','true']],['keypress',[...keys(['ALT','TAB']),...keys(['ALT','F4'])]]]){
  assert.equal(await a.authorizeInput({action,args,observation,allowControllerNavigation:true}),false);
 }
 const restricted=createGeneralDesktopInputAdapter({policy:generalDesktopPolicy('{"allowed_roots":[{"root_handle":"0x10","process_id":12}],"whole_desktop_capture":true}'),assertControl:async()=>{}});
 assert.equal(await restricted.authorizeInput({action:'keypress',args:keys(['ALT','TAB']),observation}),false);
 const heldOwner=createGeneralDesktopInputAdapter({policy:generalDesktopPolicy('{"protected_roots":["0x11"],"whole_desktop_capture":true}'),assertControl:async()=>{}});
 assert.equal(await heldOwner.authorizeInput({action:'keypress',args:keys(['ALT','TAB']),observation:{...observation,window:{...observation.window,ownerChain:{available:true,reason:null,roots:[{handle:'0x11',processId:12,isOperatorDesktopController:false}]}}}}),false);
});

test('actual dispatcher emits normalized Windows/screenshot chords and releases only its keys',windows,async()=>{
 const f=fixture();await f.prepare();
 for(const [input,codes] of [[['META','SHIFT','S'],[91,16,83]],[['S','SHIFT','META'],[16,91,83]],[['PRTSC'],[44]],[['Print'],[44]],[['ALT','Print'],[18,44]],[['WIN','TAB'],[91,9]],[['SUPER'],[91]]]){
  const r=JSON.parse(await f.run(keys(input)));assert.equal(r.error,null);
  assert.deepEqual(r.emissions,[...codes.map(c=>'key_down:'+c),...codes.toReversed().map(c=>'key_up:'+c)]);
  assert.equal(r.os_input_sent,false);assert(r.emitter_audit_passed);
 }
});

test('special shortcut refuses held keys and releases its keys on Pause or failed injection without retry',windows,async()=>{
 const held=fixture('',{OPERATOR_TEST_HELD_KEY:'16'});await held.prepare();
 const a=JSON.parse(await held.run(keys(['WIN','SHIFT','S'])));
 assert.match(a.error,/already held/);assert.deepEqual(a.emissions,[]);
 const paused=fixture('',{OPERATOR_TEST_PAUSE_AFTER_KEY:'91'});await paused.prepare();
 const b=JSON.parse(await paused.run(keys(['WIN','SHIFT','S'])));
 assert.match(b.error,/paused/);assert.deepEqual(b.emissions,['key_down:91','key_up:91']);
 const fail=fixture('',{OPERATOR_TEST_FAIL_KEY:'83'});await fail.prepare();
 const c=JSON.parse(await fail.run(keys(['WIN','SHIFT','S'])));
 assert.match(c.error,/injection failed/);assert.deepEqual(c.emissions,['key_down:91','key_down:16','key_down:83','key_up:83','key_up:16','key_up:91']);
});

test('special shortcuts retain protected foreground and capture authority at real dispatch',windows,async()=>{
 const denied=fixture('{"protected_roots":["0x10"],"whole_desktop_capture":true}');await denied.prepare();
 const r=JSON.parse(await denied.run(keys(['WIN','SHIFT','S'])));assert.match(r.error,/SCOPE_DENIED/);assert.deepEqual(r.emissions,[]);
 const changed=fixture('',{OPERATOR_TEST_TARGET_CHANGE_AFTER:'1'});await changed.prepare();
 const c=JSON.parse(await changed.run(keys(['PRINTSCREEN'])));assert.match(c.error,/TARGET_CHANGED/);assert.deepEqual(c.emissions,[]);
});

test('actual capture guard requires authenticated general policy; constrained scopes do not leak into raw capture',windows,async()=>{
 const f=fixture();await f.prepare();const r=JSON.parse(await f.run(['-Action','screenshot']));
 assert.equal(r.error,null);assert.deepEqual(r.emissions,['capture']);assert.equal(r.os_input_sent,false);
 assert.equal(f.observations.at(-1).observation.target,'capture');
 const g=fixture('{"allowed_roots":[{"root_handle":"0x10","process_id":12}]}');
 await assert.rejects(g.prepare(),/capture_adapter_unavailable/);assert.equal(g.spawns(),0);
});

test('generic root checks accept unfamiliar programs but reject unavailable, controller, protected and wrong-process targets',async()=>{
 const policy=generalDesktopPolicy('{"allowed_roots":[{"root_handle":"0x10","process_id":12}],"protected_roots":["0x11"]}');
 const a=createGeneralDesktopInputAdapter({policy,assertControl:async()=>{}});
 const window={available:true,handle:'0x10',processId:12,processName:'unfamiliar-load-program',isOperatorDesktopController:false,ownerChain:{available:true,roots:[],reason:null}};
 const check=(w,target='foreground')=>a.authorizeInput({action:'type',observation:{target,window:w}});
 assert.equal(await check(window),true);
 for(const patch of [{available:false},{handle:'0x11'},{processId:99},{isOperatorDesktopController:true},{handle:'bad'}])assert.equal(await check({...window,...patch}),false);
 assert.equal(await check(window,'point'),false);
 assert.throws(()=>a.normalizeKeys(['CONTROL','TAB']),/targeted_transition/);
 assert.throws(()=>a.normalizeKeys(['ALT','TAB']),/targeted_transition/);
 assert.deepEqual(a.normalizeKeys(['CTRL','SHIFT','S']),['CTRL','SHIFT','S']);
});

test('real emitter reobserves target after asynchronous control before type/click',windows,async()=>{
 for(const args of [keys(['CTRL','S']),['-Action','click','-X','10','-Y','10']]){
  const f=fixture('',{OPERATOR_TEST_TARGET_CHANGE_AFTER:'1'});await f.prepare();
  const r=JSON.parse(await f.run(args));assert.equal(r.error,'OPERATOR_INPUT_TARGET_CHANGED');assert.deepEqual(r.emissions,[]);assert.equal(r.os_input_sent,false);
 }
});

test('actual general dispatcher refuses a protected root and foreign process without an application-specific adapter',windows,async()=>{
 for(const raw of ['{"protected_roots":["0x10"],"whole_desktop_capture":true}',
  '{"allowed_roots":[{"root_handle":"0x10","process_id":99}],"whole_desktop_capture":true}']){
  const f=fixture(raw);await f.prepare();const r=JSON.parse(await f.run(['-Action','type','-TextBase64','QQ==']));
  assert.match(r.error,/SCOPE_DENIED/);assert.deepEqual(r.emissions,[]);assert.equal(r.os_input_sent,false);
 }
});

test('general exclusions permit normal menus and switching while the next protected input remains denied',windows,async()=>{
 const f=fixture('{"protected_roots":["0x99"],"whole_desktop_capture":true}');await f.prepare();
 for(const [k,token] of [[['ALT','F'],'%f'],[['ALT','TAB'],'%{TAB}'],[['CTRL','TAB'],'^{TAB}']]){
  const r=JSON.parse(await f.run(keys(k)));assert.equal(r.error,null);assert.deepEqual(r.emissions,[token]);assert.equal(r.os_input_sent,false);
 }
 const held=fixture('{"protected_roots":["0x10"],"whole_desktop_capture":true}');await held.prepare();
 const denied=JSON.parse(await held.run(keys(['CTRL','S'])));
 assert.match(denied.error,/SCOPE_DENIED/);assert.deepEqual(denied.emissions,[]);
});

test('general task revocation and changed binding fence the next action of a provider batch',windows,async()=>{
 const f=fixture();await f.prepare();assert.equal(JSON.parse(await f.run(keys(['CTRL','S']))).error,null);
 f.authority.revoke();await assert.rejects(f.run(keys(['CTRL','O'])),/enrollment_required/);assert.equal(f.spawns(),1);
 const g=fixture();await g.prepare();g.change();await assert.rejects(g.run(['-Action','click']),/enrollment_required/);assert.equal(g.spawns(),0);
});

test('invalid host policy cannot silently become unrestricted desktop access',()=>{
 for(const raw of ['null','[]','{"mode":"whatever"}','{"allowed_roots":[]}','{"protected_roots":["oops"]}','{"mode":"general_desktop","actor_allowed":true}',
  '{"allowed_roots":[{"root_handle":"0x10","process_id":12,"document_id":"not-observed"}]}'])assert.throws(()=>generalDesktopPolicy(raw));
 assert.equal(generalDesktopPolicy('{"mode":"scoped"}').whole_desktop_capture,false);
});

test('actual modifier wrapper rechecks both foreground and pointer through the authenticated dispatcher',windows,async()=>{
 for(const action of ['click','drag']) {
  const f=fixture('{"protected_roots":["0x99"],"whole_desktop_capture":true}');await f.prepare();
  const args=['-Action',action,'-X','10','-Y','10','-MouseModifiersBase64',Buffer.from('["SHIFT"]').toString('base64')];
  const r=JSON.parse((await f.run(args)).trim().split(/\r?\n/).at(-1));
  assert.equal(r.error,null);assert.equal(r.os_input_sent,false);assert(r.emitter_audit_passed);
  assert(r.emissions.includes('key_down:16'));assert.equal(r.emissions.at(-1),'key_up:16');
  assert(f.observations.some(o=>o.observation.target==='foreground'));
  assert(f.observations.some(o=>o.observation.target==='point'));
 }
});

test('modifier foreground checks retain protected-target, Pause and changed-target refusal',windows,async()=>{
 for(const [policy,env] of [
  ['{"protected_roots":["0x10"],"whole_desktop_capture":true}',{}],
  ['{"protected_roots":["0x99"],"whole_desktop_capture":true}',{OPERATOR_TEST_FOREGROUND_ROOT:'0x99'}],
  ['{"protected_roots":["0x10"],"whole_desktop_capture":true}',{OPERATOR_TEST_FOREGROUND_ROOT:'0x20'}],
  ['',{OPERATOR_TEST_TARGET_CHANGE_AFTER:'1'}],
  ['',{OPERATOR_TEST_PAUSE_AFTER_KEY:'16'}]
 ]) {
  const f=fixture(policy,env);await f.prepare();
  const r=JSON.parse((await f.run(['-Action','drag','-MouseModifiersBase64',Buffer.from('["SHIFT"]').toString('base64')])).trim().split(/\r?\n/).at(-1));
  assert.match(r.error,/SCOPE_DENIED|TARGET_CHANGED|paused/);assert.equal(r.os_input_sent,false);
  assert(!r.emissions.includes('1'),'no mouse-down after denial');
  if(r.emissions.includes('key_down:16'))assert.equal(r.emissions.at(-1),'key_up:16');
 }
});

test('foreground allowance is limited to the actual valid mouse-modifier wrapper',async()=>{
 const adapter=createGeneralDesktopInputAdapter({assertControl:async()=>{}});
 const observation={target:'foreground',window:{available:true,handle:'0x10',processId:12,isOperatorDesktopController:false}};
 for(const args of [undefined,[],['-MouseModifiersBase64','bad'],['-MouseModifiersBase64',Buffer.from('["WIN"]').toString('base64')],
  ['-MouseModifiersBase64',Buffer.from('["CTRL","CTRL"]').toString('base64')],
  ['-MouseModifiersBase64','W10=','-MouseModifiersBase64','W10=']])
  assert.equal(await adapter.authorizeInput({action:'drag',args,observation}),false);
 for(const keys of [[],['SHIFT'],['CTRL','ALT','SHIFT']]) {
  const args=['-MouseModifiersBase64',Buffer.from(JSON.stringify(keys)).toString('base64')];
  assert.equal(await adapter.authorizeInput({action:'drag',args,observation}),true);
  assert.equal(await adapter.authorizeInput({action:'drag',args,observation:{...observation,window:{...observation.window,isOperatorDesktopController:true}}}),false);
 }
});

test('an observed owned dialog is usable only through its allowed same-process owner chain',async()=>{
 const policy=generalDesktopPolicy('{"allowed_roots":[{"root_handle":"0x10","process_id":12}],"protected_roots":["0x30"]}');
 const a=createGeneralDesktopInputAdapter({policy,assertControl:async()=>{}});
 const owner=(handle,processId=12)=>({handle,processId,isOperatorDesktopController:false});
 const base={available:true,handle:'0x20',processId:12,isOperatorDesktopController:false,
  ownerChain:{available:true,roots:[owner('0x10')],reason:null}};
 const check=w=>a.authorizeInput({action:'type',observation:{target:'foreground',window:w}});
 assert.equal(await check(base),true,'normal owned Save/Open dialog must not need an app-specific adapter');
 assert.equal(await check({...base,ownerChain:{available:true,roots:[owner('0x21'),owner('0x10')],reason:null}}),true);
 for(const chain of [undefined,{available:false,roots:[],reason:'bound'},
  {available:true,roots:[],reason:null},
  {available:true,roots:[owner('0x10',99)],reason:null},
  {available:true,roots:[owner('0x30'),owner('0x10')],reason:null},
  {available:true,roots:[owner('0x10'),owner('0x30')],reason:null},
  {available:true,roots:[owner('0x20'),owner('0x10')],reason:null},
  {available:true,roots:[{...owner('0x10'),isOperatorDesktopController:true}],reason:null},
  {available:true,roots:Array.from({length:9},(_,i)=>owner('0x'+(16+i).toString(16))),reason:null}]) {
  assert.equal(await check({...base,ownerChain:chain}),false,JSON.stringify(chain));
 }
 assert.equal(await check({...base,handle:'0x10',ownerChain:{available:true,roots:[owner('0x30')],reason:null}}),false,'protected ancestor takes priority over directly allowed root');
 const general=createGeneralDesktopInputAdapter({assertControl:async()=>{}});
 assert.equal(await general.authorizeInput({action:'type',observation:{target:'foreground',window:{...base,ownerChain:{available:false,roots:[],reason:'unavailable'}}}}),true,'unrestricted desktop must not demand ownership metadata');
});

test('real dispatcher permits an owned dialog and rejects owner changes before emitting a token or click',windows,async()=>{
 const raw='{"allowed_roots":[{"root_handle":"0x10","process_id":12}],"whole_desktop_capture":true}';
 const env={OPERATOR_TEST_TARGET_ROOT:'0x20',OPERATOR_TEST_OWNER_CHAIN:JSON.stringify({available:true,roots:[{handle:'0x10',processId:12,isOperatorDesktopController:false}],reason:null})};
 const accepted=fixture(raw,env);await accepted.prepare();
 const ok=JSON.parse(await accepted.run(keys(['ENTER'])));assert.equal(ok.error,null);assert.deepEqual(ok.emissions,['{ENTER}']);assert.equal(ok.os_input_sent,false);
 for(const args of [keys(['ENTER']),['-Action','click','-X','10','-Y','10']]) {
  const changed=fixture(raw,{...env,OPERATOR_TEST_OWNER_CHANGE_AFTER:'1'});await changed.prepare();
  const denied=JSON.parse(await changed.run(args));assert.equal(denied.error,'OPERATOR_INPUT_TARGET_CHANGED');assert.deepEqual(denied.emissions,[]);assert.equal(denied.os_input_sent,false);
 }
});

test('exclusions-only desktop permits a stable cross-process dialog owner without granting an allowlisted scope',windows,async()=>{
 const owner={handle:'0x20',processId:99,isOperatorDesktopController:false};
 const env={OPERATOR_TEST_OWNER_CHAIN:JSON.stringify({available:true,roots:[owner],reason:null})};
 const general=fixture('{"protected_roots":["0x99"],"whole_desktop_capture":true}',env);
 await general.prepare();
 for(const args of [['-Action','type','-TextBase64',Buffer.from('C:\\test\\image.png').toString('base64')],['-Action','click','-X','10','-Y','10']]) {
  // Positive click also prints its production metadata before the driver's
  // final compact receipt. Check that receipt without treating metadata as JSON.
  const result=JSON.parse((await general.run(args)).trim().split(/\r?\n/).at(-1));
  assert.equal(result.error,null);assert(result.emissions.length>0);assert.equal(result.os_input_sent,false);
 }
 const strict=fixture('{"allowed_roots":[{"root_handle":"0x20","process_id":99}],"whole_desktop_capture":true}',env);
 await strict.prepare();
 assert.match(JSON.parse(await strict.run(keys(['ENTER']))).error,/SCOPE_DENIED/);
 for(const variant of [
  {raw:'{"protected_roots":["0x20"],"whole_desktop_capture":true}',env},
  {raw:'{"protected_roots":["0x99"],"whole_desktop_capture":true}',env:{...env,OPERATOR_TEST_OWNER_CHANGE_AFTER:'1'}},
  {raw:'{"protected_roots":["0x99"],"whole_desktop_capture":true}',env:{OPERATOR_TEST_OWNER_CHAIN:JSON.stringify({available:true,roots:[{...owner,isOperatorDesktopController:true}],reason:null})}}
 ]) {
  const denied=fixture(variant.raw,variant.env);await denied.prepare();
  const result=JSON.parse(await denied.run(keys(['ENTER'])));
  assert.match(result.error,/SCOPE_DENIED|TARGET_CHANGED/);assert.deepEqual(result.emissions,[]);
 }
});
