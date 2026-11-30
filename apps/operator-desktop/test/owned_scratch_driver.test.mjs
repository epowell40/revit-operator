import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {runInNewContext} from 'node:vm';
import {EventEmitter} from 'node:events';
import {closeOwnedScratch} from './support/owned_scratch_observer.mjs';

// Execute the actual driver function with every filesystem/child/input boundary
// replaced. No launch, OS observation, PowerShell or desktop input is possible.
const current=fs.readFileSync(new URL('./run_owned_scratch_ui.mjs',import.meta.url),'utf8');
const before=fs.readFileSync(new URL('./fixtures/scratch_driver_before_cleanup.mjs.txt',import.meta.url),'utf8');
function replay(source,{exit={code:0,signal:null},existing=false,closeThrows=false,releaseThrows=false}={}){
 let launched=0,released=0,closed=0,revoked=false;const writes=new Map();
 const digest=createHash('sha256').update('Scratch scope A\nB').digest('hex');
 const app={pid:42,initial:{},exited:exit==='pending'?new Promise(()=>{}):Promise.resolve(exit),
  close(){closed++;if(closeThrows)throw Error('close failed');},releaseResources(){released++;if(releaseThrows)throw Error('release failed');},
  channel:{request:async()=>({text_sha256:digest,document_revision:1,document_id:'doc',bounds:{x:80,y:80}})}};
 const mockFs={readFile:async name=>String(name).includes('server.js')?'async function runDesktopScript(args,nativeAuthority) {}\nfunction stripHtmlError(){}':'{}',
  mkdir:async(_p,options)=>{if(existing&&!options?.recursive){const e=Error('exists');e.code='EEXIST';throw e;}},
  writeFile:async(name,data,options)=>{if(writes.has(name)&&options?.flag==='wx')throw Error('EEXIST');writes.set(name,data);}};
 const start=source.indexOf('export async function runOwnedScratchUi('),end=source.indexOf('\nif(process.argv[1]',start);
 const run=runInNewContext(source.slice(start,end).replace('export async function','async function').replaceAll('import.meta.url',JSON.stringify(import.meta.url))+';runOwnedScratchUi',{
  fs:mockFs,path,fileURLToPath:x=>String(x),URL,Buffer,createHash,randomUUID:()=> 'fixed-id',process:{},
  launchOwnedScratch:async()=>{launched++;return app;},scratchInputAdapter:async()=>({}),
  closeOwnedScratch:owned=>closeOwnedScratch(owned,5),
  createDesktopInputAuthority:()=>({enroll(){},revoke(){revoked=true;}}),execFile(){throw Error('NO OS');},promisify:()=>()=>{throw Error('NO OS');},
  runInNewContext:()=>async args=>{
   if(revoked)throw Error('enrollment_required');
   if(args[1]==='screenshot')return JSON.stringify({imageBase64:'',captureKind:'preview'});
   if(args[1]==='click')throw Error('OPERATOR_INPUT_SCOPE_DENIED');return '';
  },
  setTimeout:fn=>setTimeout(fn,5)
 });
 return {run:()=>run('manifest.json','new-evidence'),counts:()=>({launched,released,closed}),writes};
}

test('failure-before: prior actual driver reports passed with pending, nonzero or signal exit',async()=>{
 for(const exit of ['pending',{code:2,signal:null},{code:null,signal:'SIGTERM'}]){
  const r=replay(before,{exit});const receipt=await r.run();assert.match(receipt.result,/checks_passed/);assert.equal(r.counts().released,0);
 }
});
test('failure-before: prior actual driver accepts existing evidence directory and writes into it',async()=>{
 const r=replay(before,{existing:true});await r.run();assert.equal(r.counts().launched,1);assert.equal(r.writes.size,2);
});
test('actual driver refuses existing evidence path before launch or writes',async()=>{
 const r=replay(current,{existing:true});await assert.rejects(r.run(),{code:'EEXIST'});assert.equal(r.counts().launched,0);assert.equal(r.writes.size,0);
});
test('actual driver requires zero exit, no signal and successful resource release for pass',async()=>{
 const r=replay(current);const receipt=await r.run();assert.match(receipt.result,/checks_passed/);assert.equal(receipt.child_close.successful,true);
 assert.deepEqual(r.counts(),{launched:1,released:1,closed:1});
});
test('actual driver fails and preserves unresolved pending cleanup within the bounded wait',async()=>{
 const r=replay(current,{exit:'pending'});const receipt=await r.run();assert.equal(receipt.result,'failed_or_unverified');
 assert.equal(receipt.child_close.exit.pending,true);assert.equal(receipt.child_close.manual_cleanup_required,true);assert.equal(receipt.child_close.terminal_process_action,'none');
 assert.equal(r.counts().released,1);assert.equal(r.writes.size,2);
});
test('actual driver never passes nonzero/signal exit, EOF error or resource-release error',async()=>{
 for(const options of [{exit:{code:2,signal:null}},{exit:{code:null,signal:'SIGTERM'}},{closeThrows:true},{releaseThrows:true}]){
  const r=replay(current,options);const receipt=await r.run();assert.equal(receipt.result,'failed_or_unverified');assert.equal(receipt.child_close.successful,false);
 }
});
test('cleanup rejects exit-promise failure and never invokes a PID/process kill fallback',async()=>{
 let released=0;const result=await closeOwnedScratch({pid:42,close(){},exited:Promise.reject(Error('exit unavailable')),releaseResources(){released++;}},5);
 assert.equal(result.successful,false);assert.equal(result.manual_cleanup_required,true);assert.equal(released,1);
 const source=fs.readFileSync(new URL('./support/owned_scratch_observer.mjs',import.meta.url),'utf8');
 assert.doesNotMatch(source,/\.kill\(|process\.kill\(|taskkill|Stop-Process/);
 assert.match(source,/child\.stdin\.destroy\(\);child\.stdout\.destroy\(\);child\.stderr\.destroy\(\);child\.unref\(\)/);
});
test('actual driver uses exclusive creation for both retained evidence files',()=>{
 assert.equal((current.match(/flag:'wx'/g)||[]).length,2);assert.match(current,/await fs\.mkdir\(output\)/);
});
test('actual launcher releases only retained child pipes/handle on pending exit and startup failure',async()=>{
 const source=fs.readFileSync(new URL('./support/owned_scratch_observer.mjs',import.meta.url),'utf8');
 const start=source.indexOf('export async function launchOwnedScratch('),end=source.indexOf('/** Concrete fixture adapter',start);
 for(const startupFailure of [false,true]){
  const child=new EventEmitter();child.pid=42;let destroyed=0,unref=0,closed=0,spawns=0;
  child.stdin={destroy(){destroyed++;}};child.stdout={destroy(){destroyed++;}};child.stderr={destroy(){destroyed++;}};child.unref=()=>unref++;
  let launchOptions,launchFile,launchArgs;
  const launch=runInNewContext(source.slice(start,end).replaceAll('export async function','async function')+';launchOwnedScratch',{
   process:{platform:'win32',env:{}},path,randomUUID:()=> 'fixture-id',verifyOwnedScratchBuild:async()=> 'sealed',
   spawn(file,args,options){spawns++;launchFile=file;launchArgs=args;launchOptions=options;return child;},ownedScratchChannel:()=>({ready:startupFailure?Promise.reject(Error('startup failed')):Promise.resolve({}),close(){closed++;}}),
   setTimeout:fn=>setTimeout(fn,5),clearTimeout
  });
  if(startupFailure){await assert.rejects(launch({}),error=>error.child_cleanup?.successful===false&&error.child_cleanup?.manual_cleanup_required===true);}
  else{const app=await launch({});const result=await closeOwnedScratch(app,5);assert.equal(result.successful,false);}
  assert.deepEqual({destroyed,unref,closed,spawns},{destroyed:3,unref:1,closed:1,spawns:1});
  assert.equal(launchOptions.windowsHide,false,'Explicit interactive WinExe must request visible startup');
  assert.equal(launchOptions.shell,false);assert.equal(launchFile,path.join('sealed','OwnedScratchEditor.exe'));
  assert.deepEqual(Array.from(launchArgs),['--owned-scratch']);
 }
});
