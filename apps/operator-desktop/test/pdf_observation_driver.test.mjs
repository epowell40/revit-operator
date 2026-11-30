import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {collectOnce,runPdfObservation} from '../observers/run_pdf_observation.mjs';
const hash=x=>createHash('sha256').update(x).digest('hex');
const empty=()=>({Kind:'empty',Length:0,Sha256:hash(''),Value:null});
const root=()=>({Index:0,Parent:-1,Depth:0,ControlType:50032,Name:empty(),HelpText:empty(),ItemStatus:empty(),Enabled:true,Offscreen:false,PatternIds:[],PropertyIds:[],TextProperties:[]});
const report=()=>({Schema:'operator.pdf-readonly-observation.v1',Status:'observed',Reason:null,
 Identity:{ProcessId:7,StartedUtcTicks:'123',RootHandle:'A',ExecutableSha256:'a'.repeat(64),OwnerResolution:'expected_pid_verified'},Nodes:[root()],ExpectedPathObserved:false,
 EventContinuity:'bounded_notifications_only_not_lifetime_proof',InputAuthority:false,DirtyState:'not_qualified',SaveCompletion:'not_qualified',Counters:{VisitedNodes:1,QueuedNodes:0,DeepestObserved:0,TextCharacters:0}});
// Actual driver, fake ChildProcess and streams. No process spawn or OS read.
function fake({data=JSON.stringify(report()),code=0,signal=null,hang=false,unresolved=false,stdinThrows=false,startError=false,killThrows=false,noPid=false}={}){
 const child=new EventEmitter();Object.assign(child,{pid:42,stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough()});
 let kills=0,released=0;
 if(noPid)child.pid=undefined;
 child.kill=()=>{kills++;if(killThrows)throw Error('mock kill failed');if(!unresolved)queueMicrotask(()=>child.emit('close',null,'SIGTERM'));return !unresolved;};child.unref=()=>{released++;};
 if(stdinThrows)child.stdin.end=()=>{throw Error('mock stdin');};
 return {spawn:(exe,args,options)=>{assert.equal(exe,'sealed-observer.exe');assert.deepEqual(args,['--read-once']);assert.equal(options.windowsHide,true);assert.equal(options.shell,false);
  queueMicrotask(()=>{if(startError)child.emit('error',Error('private error text'));else if(!hang&&!stdinThrows){child.stdout.write(data);child.emit('close',code,signal);}});return child;},
  counts:()=>({kills,released}),child};
}
const collect=f=>collectOnce('sealed-observer.exe',{ProcessId:7,RootHandle:'A',ExecutableSha256:'a'.repeat(64)}, {spawnChild:f.spawn,timeoutMs:10,cleanupMs:10});
test('actual driver accepts only observed zero exit, no input authority',async()=>{const f=fake();const r=await collect(f);assert.equal(r.status,'observed');assert.equal(r.input_authority,false);assert.equal(r.cleanup_resolved,true);assert.equal(f.counts().kills,0);});
test('nonzero or signaled exit never passes',async()=>{for(const opt of [{code:1},{code:null,signal:'SIGTERM'}])assert.equal((await collect(fake(opt))).status,'unavailable');});
test('hung observer is failed, exact retained child terminated once',async()=>{const f=fake({hang:true});const r=await collect(f);assert.equal(r.status,'unavailable');assert.equal(r.reason,'observer_timeout');assert.equal(r.cleanup_resolved,true);assert.equal(f.counts().kills,1);});
test('unresolved exact-child cleanup cannot pass or keep handles',async()=>{const f=fake({hang:true,unresolved:true});const r=await collect(f);assert.equal(r.cleanup_resolved,false);assert.equal(r.status,'unavailable');assert.equal(f.counts().kills,1);assert.equal(f.counts().released,1);assert(f.child.stdout.destroyed);});
test('startup/write failure retains child ownership through cleanup',async()=>{const f=fake({stdinThrows:true});const r=await collect(f);assert.equal(r.status,'unavailable');assert.equal(f.counts().kills,1);assert.equal(r.cleanup_resolved,true);});
test('launch errors leak no raw text',async()=>{const r=await collect(fake({startError:true}));assert.equal(r.status,'unavailable');assert(!JSON.stringify(r).includes('private error text'));});
test('error after spawn does not abandon retained child',async()=>{const f=fake({startError:true});const r=await collect(f);assert.equal(f.counts().kills,1);assert.equal(r.cleanup_resolved,true);assert.equal(r.status,'unavailable');});
test('failed spawn without PID cannot target any process',async()=>{const f=fake({startError:true,noPid:true});const r=await collect(f);assert.equal(f.counts().kills,0);assert.equal(r.child_pid,null);assert.equal(r.status,'unavailable');});
test('kill failure remains unresolved and never retries or passes',async()=>{const f=fake({startError:true,killThrows:true});const r=await collect(f);assert.equal(f.counts().kills,1);assert.equal(r.cleanup_resolved,false);assert.equal(r.status,'unavailable');});
test('output limit refuses any partial success',async()=>{const r=await collect(fake({data:'x'.repeat(524289)}));assert.equal(r.reason,'output_limit');assert.equal(r.report,null);});
test('malformed, extra raw text, or authority-bearing reports rejected',async()=>{
 for(const data of ['not json',JSON.stringify({...report(),raw_ui:'secret'}),JSON.stringify({...report(),InputAuthority:true}),JSON.stringify({...report(),DirtyState:'clean'})]){
  const r=await collect(fake({data}));assert.equal(r.reason,'invalid_report');assert.equal(r.report,null);
 }
});
test('foreign selected identity is rejected',async()=>{for(const patch of [{ProcessId:8},{RootHandle:'B'},{ExecutableSha256:'b'.repeat(64)}]){
 const r=report();Object.assign(r.Identity,patch);const result=await collect(fake({data:JSON.stringify(r)}));assert.equal(result.reason,'invalid_report');assert.equal(result.report,null);
}});
test('missing expected PID accepts only explicit reader-start resolution label',async()=>{
 const selection={RootHandle:'A',ExecutableSha256:'a'.repeat(64)};const r=report();r.Identity.OwnerResolution='resolved_at_reader_start';
 assert.equal((await collectOnce('sealed-observer.exe',selection,{spawnChild:fake({data:JSON.stringify(r)}).spawn})).status,'observed');
 assert.equal((await collectOnce('sealed-observer.exe',selection,{spawnChild:fake().spawn})).reason,'invalid_report');
 r.Identity.RootHandle='B';assert.equal((await collectOnce('sealed-observer.exe',selection,{spawnChild:fake({data:JSON.stringify(r)}).spawn})).reason,'invalid_report');
});
test('expected PID cannot be silently downgraded to reader resolution',async()=>{const r=report();r.Identity.OwnerResolution='resolved_at_reader_start';assert.equal((await collect(fake({data:JSON.stringify(r)}))).reason,'invalid_report');});
test('invalid expected PID refuses without spawning',async()=>{let spawns=0;await assert.rejects(collectOnce('sealed-observer.exe',{ProcessId:0},{spawnChild:()=>{spawns++;throw Error('must not spawn');}}),/invalid_expected_pid/);assert.equal(spawns,0);});
test('typed identity refusal retains no UIA nodes or path proof',async()=>{const r={...report(),Status:'unavailable',Reason:'expected_pid_mismatch',Identity:null,Nodes:[],ExpectedPathObserved:false,EventContinuity:'not_established'};const actual=await collect(fake({data:JSON.stringify(r),code:1}));assert.equal(actual.report.Reason,'expected_pid_mismatch');assert.deepEqual(actual.report.Nodes,[]);});
test('sanitized unavailable reader report preserves no stale snapshot',async()=>{
 const data=JSON.stringify({...report(),Status:'unavailable',Reason:'tree_changed',Identity:null,Nodes:[],EventContinuity:'not_established'});
 const r=await collect(fake({data,code:1}));assert.equal(r.status,'unavailable');assert.equal(r.report.Reason,'tree_changed');assert.deepEqual(r.report.Nodes,[]);
});
test('empty roots, malformed hierarchy and inconsistent path flags refuse',async()=>{
 const cases=[{...report(),Nodes:[]},{...report(),Nodes:[{...root(),Index:1}]},{...report(),Nodes:[{...root(),Parent:0}]},
  {...report(),Nodes:[root(),{...root(),Index:1,Parent:0,Depth:3}]},{...report(),ExpectedPathObserved:true},
  {...report(),Status:'unavailable',Reason:'tree_changed',Identity:null,Nodes:[],ExpectedPathObserved:true,EventContinuity:'not_established'}];
 for(const r of cases){const result=await collect(fake({data:JSON.stringify(r)}));assert.equal(result.report,null);assert.equal(result.status,'unavailable');}
});
function fixture({exists=false,badHash=false}={}){
 const target={ExecutablePath:'pdf.exe',ExecutableSha256:hash('pdf'),ExpectedPdfPath:'synthetic.pdf',ExpectedPdfSha256:hash('source')};
 const payload=['reader.exe','reader.dll','reader.deps.json','reader.runtimeconfig.json'].map(p=>({path:p,sha256:hash(p)}));
 const manifest={schema:'operator.pdf-observer-seal.v1',executable:'reader.exe',payload,target:{executable_path:'pdf.exe',executable_sha256:target.ExecutableSha256,synthetic_pdf_sha256:target.ExpectedPdfSha256}};
 const data=new Map([['manifest',JSON.stringify(manifest)],['selection',JSON.stringify(target)],['pdf.exe','pdf'],['synthetic.pdf','source'],...payload.map(x=>[x.path,badHash?'wrong':x.path])]);
 let calls=0;const writes=[];
 return {io:{readFile:async p=>data.get(p),mkdir:async()=>{if(exists)throw Object.assign(Error('exists'),{code:'EEXIST'});},writeFile:async(p,v,o)=>{assert.equal(o.flag,'wx');writes.push(v);}},collect:async()=>{calls++;return {status:'observed'};},calls:()=>calls,writes};
}
test('existing evidence path refuses before any child',async()=>{const f=fixture({exists:true});await assert.rejects(runPdfObservation('manifest','selection','existing',f),{code:'EEXIST'});assert.equal(f.calls(),0);assert.equal(f.writes.length,0);});
test('payload mismatch refuses before any child',async()=>{const f=fixture({badHash:true});await assert.rejects(runPdfObservation('manifest','selection','new',f),/payload_mismatch/);assert.equal(f.calls(),0);});
test('verified manifest writes one exclusive sanitized receipt',async()=>{const f=fixture();await runPdfObservation('manifest','selection','new',f);assert.equal(f.calls(),1);assert.equal(f.writes.length,1);});
test('read-only OS source has enumerated boundaries and no emitter/desktop root',()=>{
 const source=fs.readFileSync(new URL('../observers/windows_pdf_observer/WindowsSurface.cs',import.meta.url),'utf8');
 const imports=[...source.matchAll(/extern\s+\w+\s+(\w+)\(/g)].map(x=>x[1]);
 assert.deepEqual(imports,['IsWindow','GetAncestor','GetWindowThreadProcessId']);
 for(const api of ['AutomationElement.FromHandle','GetSupportedPatterns','GetSupportedProperties','TreeWalker.RawViewWalker','AddStructureChangedEventHandler','RemoveStructureChangedEventHandler','process.StartTime','process.Handle'])assert(source.includes(api),api);
 assert(!/SendInput|SetForegroundWindow|\.Invoke\(|\.SetValue\(|RootElement|FindAll\(|Process\.Start|PrintWindow|CopyFromScreen|File\.Write/.test(source));
 assert(source.indexOf('if(p.ProcessId!=expectedPid)')<source.indexOf('p.Name??'));
 const program=fs.readFileSync(new URL('../observers/windows_pdf_observer/Program.cs',import.meta.url),'utf8');
 assert(program.indexOf('OfflineTests.Run()')<program.indexOf('WindowsSurface.Open'));
 assert(source.includes('RootIdentity.Start(selected,new WindowsIdentityOs(),identity=>new WindowsSurface(identity))'));
});
