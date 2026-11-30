import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough,Writable} from 'node:stream';
import fs from 'node:fs';
import os from 'node:os';import path from 'node:path';import {createHash} from 'node:crypto';
import {ownedScratchChannel,scratchInputAdapter,verifyOwnedScratchBuild} from './support/owned_scratch_observer.mjs';
import {createDesktopInputAuthority} from '../desktop_input_authority.mjs';
import {runInNewContext} from 'node:vm';

// Protocol tests, NOT live Win32 observation tests. The fixture executable is
// never launched here; real API behavior needs the separate unpaid UI gate.
const binding={assignment_id:'scratch-task',session_id:'scratch-session',run_id:'scratch-run',generation:1};
const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.writeUInt32BE(900,16);png.writeUInt32BE(560,20);
const snapshot=()=>({schema:'operator.owned-scratch-observation.v1',launch_id:'owned-launch',process_id:42,process_epoch:'12345',
 root_handle:'0x10',editor_handle:'0x11',window_epoch:'1',editor_epoch:'1',document_id:'scratch-document',document_revision:0,text_sha256:'a'.repeat(64),
 foreground_owned:true,focus_editor:true,point_editor:true,bounds:{x:80,y:80,width:900,height:560},editor_bounds:{x:80,y:124,width:900,height:516},dpi:96,
 capture_kind:'owned_client_printwindow_preview',image_base64:png.toString('base64')});
function fixture({initial=snapshot(),timeoutMs=200}={}){
 const child=new EventEmitter();child.pid=42;child.stdout=new PassThrough();child.stderr=new PassThrough();
 let state=structuredClone(initial),respond=true,writes=0,revoked=[];
 child.stdin=new Writable({write(chunk,_,done){writes++;const request=JSON.parse(chunk.toString());done();
  if(respond)queueMicrotask(()=>child.stdout.write(JSON.stringify({kind:'response',id:request.id,snapshot:state})+'\n'));}});
 const channel=ownedScratchChannel(child,'owned-launch',{timeoutMs,onRevoked:reason=>revoked.push(reason)});
 queueMicrotask(()=>child.stdout.write(JSON.stringify({kind:'ready',snapshot:state})+'\n'));
 return {child,channel,state,revoked,writes:()=>writes,noResponse:()=>respond=false};
}
const request=(action='type',extra={})=>({binding,action,args:[],lease_id:'lease1',observation:{target:'foreground'},...extra});
async function adapter(f,control=async()=>{}){return scratchInputAdapter({channel:f.channel,binding,assertControl:control});}

test('owned child PID and launch identity are required; no existing-window attach command exists',async()=>{
 for(const changed of [{process_id:99},{launch_id:'foreign'}]){
  const f=fixture({initial:{...snapshot(),...changed}});await assert.rejects(f.channel.ready,/initial_identity_invalid/);assert.equal(f.channel.isValid(),false);
 }
 const f=fixture();await f.channel.ready;
 await assert.rejects(f.channel.request('attach',{x:1,y:1}),/command_unsupported/);assert.equal(f.writes(),0);f.channel.close();
});

test('launch preflight verifies the whole sealed app payload and rejects mutation without launching',async()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'operator-scratch-build-test-'));
 try{
  const files=['OwnedScratchEditor.exe','OwnedScratchEditor.dll','OwnedScratchEditor.deps.json','OwnedScratchEditor.runtimeconfig.json'].map(name=>{
   const bytes=Buffer.from('test bytes: not executable');fs.writeFileSync(path.join(directory,name),bytes);return {name,sha256:createHash('sha256').update(bytes).digest('hex')};
  });
  const manifest={kind:'operator.owned-scratch-build.v1',directory,files};assert.equal(await verifyOwnedScratchBuild(manifest),await fs.promises.realpath(directory));
  fs.writeFileSync(path.join(directory,files[1].name),'changed');await assert.rejects(verifyOwnedScratchBuild(manifest),/payload_changed/);
  await assert.rejects(verifyOwnedScratchBuild({...manifest,files:files.slice(1)}),/sealed_build_required/);
 }finally{for(const name of fs.readdirSync(directory))fs.unlinkSync(path.join(directory,name));fs.rmdirSync(directory);}
});

test('OS/lifecycle identity changes and channel loss permanently revoke the initial enrollment',async()=>{
 for(const field of ['process_epoch','root_handle','editor_handle','window_epoch','editor_epoch','document_id']){
  const f=fixture();await f.channel.ready;f.state[field]=field.includes('handle')?'0x99':'999';
  await assert.rejects(f.channel.request('observe'),/lifetime_changed/);assert.equal(f.channel.isValid(),false);assert.equal(f.revoked.length,1);
 }
 for(const event of ['exit','end','lifecycle']){
  const f=fixture();await f.channel.ready;
  if(event==='exit')f.child.emit('exit',0);else if(event==='end')f.child.stdout.end();else f.child.stdout.write('{"kind":"revoked","reason":"document_replaced"}\n');
  await new Promise(resolve=>setImmediate(resolve));assert.equal(f.channel.isValid(),false);await assert.rejects(f.channel.request('observe'),/revoked/);
 }
});

test('unknown response ID and a timed out observation revoke without retry',async()=>{
 const f=fixture();await f.channel.ready;f.child.stdout.write('{"kind":"response","id":"foreign"}\n');assert.equal(f.channel.isValid(),false);
 const g=fixture({timeoutMs:20});await g.channel.ready;g.noResponse();await assert.rejects(g.channel.request('observe'),/observation_timeout/);assert.equal(g.writes(),1);assert.equal(g.channel.isValid(),false);
});

test('no image or foreign foreground cannot produce a scoped screenshot; PrintWindow is labeled preview',async()=>{
 const f=fixture(),a=await adapter(f);f.state.foreground_owned=false;await assert.rejects(a.captureScoped(binding),/foreground_not_owned/);
 f.state.foreground_owned=true;f.state.image_base64='';await assert.rejects(a.captureScoped(binding),/capture_invalid/);
 f.state.image_base64=png.toString('base64');const image=JSON.parse(await a.captureScoped(binding));assert.equal(image.physicalForegroundProof,false);assert.equal(image.captureKind,'owned_client_printwindow_preview');f.channel.close();
});

test('actual authority invokes real fixture adapter; no capture, wrong focus and foreign point deny before OS spy',async()=>{
 const f=fixture(),a=await adapter(f);const authority=createDesktopInputAuthority({getCurrentBinding:()=>binding});
 authority.enroll(binding,a,{revision:1,expires_at:Date.now()+30000});let spawned=0;
 const source=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8'),start=source.indexOf('async function runDesktopScript(args,'),end=source.indexOf('\nfunction stripHtmlError',start);
 const run=runInNewContext(source.slice(start,end)+';runDesktopScript',{
  desktopInputAuthority:authority,computerInputScopeBinding:()=>binding,computerState:{stopRequested:false},NATIVE_OWNED_INPUT_AUTHORITY:Symbol(),process,
  computerControlIndicator:{inputStopEvent:()=>''},desktopReadinessObligation:()=>({filename:''}),POWERSHELL_BIN:'no-os',DESKTOP_SCRIPT:'spy',execFileAsync:()=>{spawned++;throw Error('OS spy must not execute screenshot');}
 });
 await assert.rejects(a.authorizeInput(request()),/capture_required_or_stale/);
 await run(['-Action','screenshot']);assert.equal(spawned,0);
 f.state.focus_editor=false;await assert.rejects(a.authorizeInput(request()),/target_not_editor/);
 f.state.focus_editor=true;await a.captureScoped(binding);f.state.point_editor=false;
 await assert.rejects(a.authorizeInput(request('click',{lease_id:'lease2',observation:{target:'point',x:100,y:200}})),/target_not_editor/);
 f.channel.close();authority.revoke();
});

test('one capture per action; per-token rechecks allow own edits but reject focus/lifetime changes',async()=>{
 const f=fixture(),a=await adapter(f);await a.captureScoped(binding);
 assert.equal(await a.authorizeInput(request()),true);f.state.document_revision++;f.state.text_sha256='b'.repeat(64);
 assert.equal(await a.authorizeInput(request()),true);
 await assert.rejects(a.authorizeInput(request('type',{lease_id:'lease2'})),/new_action_requires_capture/);
 f.state.focus_editor=false;await assert.rejects(a.authorizeInput(request()),/target_not_editor/);f.state.focus_editor=true;
 await a.captureScoped(binding);await assert.rejects(a.authorizeInput(request()),/lease_invalid/);
 assert.equal(await a.authorizeInput(request('type',{lease_id:'lease2'})),true);f.channel.close();
});

test('layout, prior document edits, Pause and foreign binding never grant input',async()=>{
 for(const mutation of [s=>s.bounds.x++,s=>s.dpi=144,s=>s.document_revision++]){
  const f=fixture(),a=await adapter(f);await a.captureScoped(binding);mutation(f.state);
  await assert.rejects(a.authorizeInput(request()),/stale|document_changed/);f.channel.close();
 }
 let paused=false;const f=fixture(),a=await adapter(f,async()=>{if(paused)throw Error('paused');});await a.captureScoped(binding);paused=true;
 await assert.rejects(a.authorizeInput(request()),/paused/);
 await assert.rejects(a.authorizeInput(request('type',{binding:{...binding,generation:2}})),/binding_or_lifetime_changed/);f.channel.close();
});

test('fixture has no clipboard, context-menu, launch, save or delivery authority',async()=>{
 const f=fixture(),a=await adapter(f);await a.captureScoped(binding);
 await assert.rejects(a.authorizeInput(request('click',{args:['-Button','right']})),/fixture_left_click_only/);
 const keys=Buffer.from(JSON.stringify(['CTRL','V'])).toString('base64');await assert.rejects(a.authorizeInput(request('keypress',{args:['-KeysJsonBase64',keys]})),/clipboard_shortcuts/);
 for(const action of ['launch','save','send','switch_window'])await assert.rejects(a.authorizeInput(request(action)),/action_unsupported/);
 for(const command of ['type','save','send'])await assert.rejects(f.channel.request(command),/command_unsupported/);f.channel.close();
});

test('compiled fixture source uses real OS queries but exposes no input/network/file-mutation RPC',()=>{
 const native=fs.readFileSync(new URL('./fixtures/owned-scratch-editor/NativeObservation.cs',import.meta.url),'utf8');
 const form=fs.readFileSync(new URL('./fixtures/owned-scratch-editor/Program.cs',import.meta.url),'utf8');
 for(const api of ['GetProcessTimes','GetWindowThreadProcessId','GetAncestor','GetGUIThreadInfo','WindowFromPoint','PrintWindow'])assert(native.includes(api));
 assert(form.includes('HandleCreated'));assert(form.includes('HandleDestroyed'));assert(form.includes('"observe" or "capture"'));
 assert.doesNotMatch(native+form,/extern\s+\w+\s+(SendInput|SetForegroundWindow|mouse_event)|File\.Write|HttpClient|TcpListener/);
});
