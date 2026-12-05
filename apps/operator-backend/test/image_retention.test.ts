import test,{mock} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {storeEvidence,readAuthoritativeEvidence} from '../src/evidence/evidence_store.js';
import {sweepImageEvidence,admitEvidenceImage,maintainImageEvidence,maintainImageEvidenceAsync,readImageEvidenceCapacityAsync,IMAGE_EVIDENCE_RETENTION} from '../src/evidence/image_retention.js';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lS0AAAAASUVORK5CYII=','base64');
function fixture(){const root=fs.mkdtempSync(path.join(os.tmpdir(),'operator-image-retention-')),previous=process.env.OPERATOR_WORKSPACE_ROOT;process.env.OPERATOR_WORKSPACE_ROOT=root;
 // Test storage policy against explicit capacity, not the developer's disk.
 // The minFreeBytes negative below still exercises the real admission guard.
 const disk=fs.statfsSync(root),capacity=mock.method(fs,'statfsSync',(file:fs.PathLike)=>{
  assert(path.resolve(String(file)).startsWith(root+path.sep));return {...disk,bavail:Math.ceil(4*1024**3/disk.bsize)};
 });
 return{root,evidence:path.join(root,'evidence'),dispose:()=>{capacity.mock.restore();if(previous===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;else process.env.OPERATOR_WORKSPACE_ROOT=previous;fs.rmSync(root,{recursive:true,force:true});}};}
const image=(assignment='done',extra:any={})=>storeEvidence({scope:{session_id:'session',assignment_id:assignment},source:'operator_desktop.screenshot',raw:png,media_type:'image/png',trust_level:'host_observed',verification_relevance:'supporting',...extra});

test('async capacity and shared maintenance yield without caching or mutating references',{concurrency:false},async()=>{
 const f=fixture();try{
  for(let i=0;i<65;i++)storeEvidence({scope:{session_id:'session'},source:'text',raw:'text '+i,media_type:'text/plain',trust_level:'untrusted_caller'});
  image();let yielded=false;setImmediate(()=>{yielded=true;});
  const capacity=await readImageEvidenceCapacityAsync(f.evidence);assert(yielded);assert.equal(capacity.objects,1);
  const first=maintainImageEvidenceAsync(f.root,f.evidence),second=maintainImageEvidenceAsync(f.root,f.evidence);
  assert.equal(first,second,'Concurrent callers share one bounded maintenance pass');
  assert.equal((await first).capacity.objects,1);assert.equal(fs.readdirSync(path.join(f.evidence,'refs')).length,66);
 }finally{f.dispose();}
});

test('a newly published ref during cooperative discovery aborts cleanup before any expiry',{concurrency:false},async()=>{
 const f=fixture();try{
  for(let i=0;i<65;i++)storeEvidence({scope:{session_id:'session'},source:'text',raw:'text '+i,media_type:'text/plain',trust_level:'untrusted_caller'});
  const stored=image();const pending=maintainImageEvidenceAsync(f.root,f.evidence);
  storeEvidence({scope:{session_id:'session'},source:'new-owner',raw:png,media_type:'application/octet-stream',trust_level:'untrusted_caller'});
  await assert.rejects(pending,/image_retention_scan_changed/);
  assert(fs.existsSync(path.join(f.root,stored.ref.artifact_location)));assert(!fs.existsSync(path.join(f.evidence,'image-retention.jsonl')));
 }finally{f.dispose();}
});

test('maintenance scans refs once and does not inspect unrelated non-image objects',{concurrency:false},t=>{
 const f=fixture();try{
  const stored=image(),text=storeEvidence({scope:{session_id:'session'},source:'native-text',raw:'retained text',media_type:'text/plain',trust_level:'untrusted_caller'});
  const object=path.join(f.root,text.ref.artifact_location),originalStat=fs.lstatSync,originalRead=fs.readdirSync;
  let scans=0;
  t.mock.method(fs,'lstatSync',((file:any,...args:any[])=>{assert.notEqual(path.resolve(String(file)),object,'Non-image payload is not an image-capacity candidate');return (originalStat as any)(file,...args);}) as any);
  t.mock.method(fs,'readdirSync',((file:any,...args:any[])=>{if(path.resolve(String(file))===path.join(f.evidence,'refs'))scans++;return (originalRead as any)(file,...args);}) as any);
  const result=maintainImageEvidence(f.root,f.evidence);
  assert.equal(scans,1);assert.equal(result.capacity.objects,1);assert.equal(result.capacity.bytes,png.length);
  assert.equal(result.cleanup.removedObjects,0);assert(fs.existsSync(path.join(f.root,stored.ref.artifact_location)));
 }finally{t.mock.restoreAll();f.dispose();}
});

test('pressured maintenance reads only image-referenced journals, not all saved tasks',{concurrency:false},t=>{
 const f=fixture();try{
  const stored=image(),goals=path.join(f.root,'artifacts','goals');
  for(const id of ['done','unrelated']){fs.mkdirSync(path.join(goals,id),{recursive:true});fs.writeFileSync(path.join(goals,id,'goal.json'),JSON.stringify({status:'complete'}));}
  const original=fs.readFileSync,reads:string[]=[];
  t.mock.method(fs,'readFileSync',((file:any,...args:any[])=>{if(String(file).endsWith('goal.json'))reads.push(path.basename(path.dirname(String(file))));return (original as any)(file,...args);}) as any);
  const result=sweepImageEvidence(f.root,f.evidence,{policy:{...IMAGE_EVIDENCE_RETENTION,maxObjects:0,maxBytes:0}});
  assert.equal(result.removedObjects,0,'A legacy complete label still cannot authorize deletion');
  assert.deepEqual(reads,['done'],'Unrelated retained histories must not block image maintenance');
  assert(fs.existsSync(path.join(f.root,stored.ref.artifact_location)));
 }finally{t.mock.restoreAll();f.dispose();}
});

test('retention path inspection uses one lstat per ancestor without a redundant existence probe',{concurrency:false},t=>{
 const f=fixture();try{
  const stored=image(),originalExists=fs.existsSync,originalStat=fs.lstatSync;
  let exists=0,stats=0;const inspected=new Set<string>();
  t.mock.method(fs,'existsSync',(file:fs.PathLike)=>{exists++;return originalExists(file);});
  t.mock.method(fs,'lstatSync',((file:fs.PathLike,...args:any[])=>{stats++;inspected.add(path.resolve(String(file)));return (originalStat as any)(file,...args);}) as any);
  const result=sweepImageEvidence(f.root,f.evidence,{terminalAssignments:new Set()});
  assert.equal(result.removedObjects,0);
  assert(inspected.has(path.join(f.evidence,'refs',stored.ref.evidence_id+'.json')));
  assert(inspected.has(path.join(f.root,stored.ref.artifact_location)));
  assert(exists<stats/2,`duplicate path probes: exists=${exists}, lstat=${stats}`);
 }finally{t.mock.restoreAll();f.dispose();}
});

test('retention rechecks leaf and ancestor symlinks and fails closed on non-ENOENT observation errors',{concurrency:false},t=>{
 const f=fixture();try{
  const stored=image(),file=path.join(f.evidence,'refs',stored.ref.evidence_id+'.json'),original=fs.lstatSync;
  assert.equal(sweepImageEvidence(f.root,f.evidence,{terminalAssignments:new Set()}).removedObjects,0);
  for(const target of [file,path.dirname(file)]){
   const probe=t.mock.method(fs,'lstatSync',((p:fs.PathLike,...args:any[])=>path.resolve(String(p))===target?{isSymbolicLink:()=>true}:(original as any)(p,...args)) as any);
   assert.throws(()=>sweepImageEvidence(f.root,f.evidence,{terminalAssignments:new Set()}),/reparse_path/);
   probe.mock.restore();
  }
  for(const code of ['EACCES','EIO']){
   const probe=t.mock.method(fs,'lstatSync',((p:fs.PathLike,...args:any[])=>{if(path.resolve(String(p))===file)throw Object.assign(Error(code),{code});return (original as any)(p,...args);}) as any);
   assert.throws(()=>sweepImageEvidence(f.root,f.evidence,{terminalAssignments:new Set()}),new RegExp(code));probe.mock.restore();
  }
  assert(fs.existsSync(path.join(f.root,stored.ref.artifact_location)));
 }finally{t.mock.restoreAll();f.dispose();}
});

test('fresh image admission does not replay unrelated assignment journals', {concurrency:false}, t=>{
 const f=fixture();try{
  const goals=path.join(f.root,'artifacts','goals');fs.mkdirSync(goals,{recursive:true});
  const readdir=fs.readdirSync;let goalScans=0;
  t.mock.method(fs,'readdirSync',(...args:any[])=>{if(String(args[0])===goals)goalScans++;return (readdir as any)(...args);});
  const stored=image();
  assert.equal(goalScans,0,'Fresh under-budget captures need no terminal-task discovery');
  assert.deepEqual(readAuthoritativeEvidence(stored.ref,{session_id:'session',assignment_id:'done'}),png);
 }finally{t.mock.restoreAll();f.dispose();}
});

test('pins and required or shared non-image refs need no terminal replay even under expiry pressure', {concurrency:false}, t=>{
 for(const kind of ['pin','required','authoritative','shared']){const f=fixture();try{
  const stored=image('done',['required','authoritative'].includes(kind)?{verification_relevance:kind}:{});
  if(kind==='pin')fs.writeFileSync(path.join(f.evidence,'retention-pins.json'),JSON.stringify({content_hashes:[stored.ref.content_hash]}));
  if(kind==='shared')image('done',{media_type:'application/octet-stream',source:'shared-protected'});
  const goals=path.join(f.root,'artifacts','goals');fs.mkdirSync(goals,{recursive:true});
  const readdir=fs.readdirSync;let goalScans=0;
  t.mock.method(fs,'readdirSync',(...args:any[])=>{if(String(args[0])===goals)goalScans++;return (readdir as any)(...args);});
  assert.equal(sweepImageEvidence(f.root,f.evidence,{now:Date.now()+8*24*3600_000,policy:{...IMAGE_EVIDENCE_RETENTION,maxObjects:0,maxBytes:0}}).removedObjects,0);
  assert.equal(goalScans,0);assert(fs.existsSync(path.join(f.root,stored.ref.artifact_location)));
 }finally{t.mock.restoreAll();f.dispose();}}
});

test('age, byte and count pressure still read current canonical journals and protect unproven terminal state', {concurrency:false}, t=>{
 for(const pressure of ['age','bytes','count']){const f=fixture();try{
  const stored=image(),goal=path.join(f.root,'artifacts','goals','done');fs.mkdirSync(goal,{recursive:true});
  const file=path.join(goal,'goal.json');fs.writeFileSync(file,JSON.stringify({status:'complete'}));
  const read=fs.readFileSync;let goalReads=0;
  t.mock.method(fs,'readFileSync',(...args:any[])=>{if(String(args[0])===file)goalReads++;return (read as any)(...args);});
  const options={now:Date.now()+(pressure==='age'?8*24*3600_000:0),policy:{...IMAGE_EVIDENCE_RETENTION,...(pressure==='bytes'?{maxBytes:0}:pressure==='count'?{maxObjects:0}:{})}};
  assert.equal(sweepImageEvidence(f.root,f.evidence,options).removedObjects,0);assert.equal(goalReads,1);
  fs.writeFileSync(file,'interrupted journal');
  assert.equal(sweepImageEvidence(f.root,f.evidence,options).removedObjects,0);assert.equal(goalReads,2,'Terminal discovery is fresh per pressured sweep, never cached across sweeps');
  assert(fs.existsSync(path.join(f.root,stored.ref.artifact_location)));
 }finally{t.mock.restoreAll();f.dispose();}}
});
test('completed supporting images expire without changing immutable refs; missing pixels cannot verify work',{concurrency:false},()=>{
 const f=fixture();try{
  const stored=image(),refFile=path.join(f.evidence,'refs',stored.ref.evidence_id+'.json'),before=fs.readFileSync(refFile);
  const result=sweepImageEvidence(f.root,f.evidence,{now:Date.now()+8*24*3600_000,terminalAssignments:new Set(['done'])});assert.equal(result.removedObjects,1);assert.equal(result.removedBytes,png.length);assert.deepEqual(fs.readFileSync(refFile),before);
  assert.throws(()=>readAuthoritativeEvidence(stored.ref,{session_id:'session',assignment_id:'done'}),/unavailable or expired/);
  assert.match(fs.readFileSync(path.join(f.evidence,'image-retention.jsonl'),'utf8'),/image_expired/);
 }finally{f.dispose();}
});
test('active, unknown, shared non-image, required and explicit qualification pins prevent image deletion',{concurrency:false},()=>{
 for(const kind of ['active','required','pin','shared']){const f=fixture();try{
  const stored=image('done',kind==='required'?{verification_relevance:'required'}:{});
  if(kind==='pin')fs.writeFileSync(path.join(f.evidence,'retention-pins.json'),JSON.stringify({content_hashes:[stored.ref.content_hash]}));
  if(kind==='shared')image('done',{media_type:'application/octet-stream',source:'non-image-copy'});
  const result=sweepImageEvidence(f.root,f.evidence,{now:Date.now()+8*24*3600_000,terminalAssignments:new Set(kind==='active'?[]:['done'])});assert.equal(result.removedObjects,0);assert(fs.existsSync(path.join(f.root,stored.ref.artifact_location)));
 }finally{f.dispose();}}
});
test('legacy complete labels do not establish canonical terminal state; quota protects pending data and headroom',{concurrency:false},()=>{
 const f=fixture();try{
  const stored=image(),goal=path.join(f.root,'artifacts','goals','done');fs.mkdirSync(goal,{recursive:true});fs.writeFileSync(path.join(goal,'goal.json'),JSON.stringify({id:'done',status:'complete'}));
  assert.equal(sweepImageEvidence(f.root,f.evidence,{now:Date.now()+8*24*3600_000}).removedObjects,0);
  assert.throws(()=>admitEvidenceImage(f.root,f.evidence,'a'.repeat(64),png.length,{...IMAGE_EVIDENCE_RETENTION,maxObjects:1,maxBytes:png.length,minFreeBytes:0}),/budget_reached/);
  assert.throws(()=>admitEvidenceImage(f.root,f.evidence,stored.ref.content_hash.slice(7),png.length,{...IMAGE_EVIDENCE_RETENTION,minFreeBytes:Number.MAX_SAFE_INTEGER}),/disk_headroom/);
  assert(fs.existsSync(path.join(f.root,stored.ref.artifact_location)));
 }finally{f.dispose();}
});
test('a malformed ref or changed object stops cleanup rather than erasing failure evidence',{concurrency:false},()=>{
 const f=fixture();try{
  const stored=image(),file=path.join(f.root,stored.ref.artifact_location);fs.appendFileSync(file,'changed');
  assert.throws(()=>sweepImageEvidence(f.root,f.evidence,{now:Date.now()+8*24*3600_000,terminalAssignments:new Set(['done'])}),/digest_mismatch/);assert(fs.existsSync(file));
 }finally{f.dispose();}
});
test('repeated completed captures remain bounded after inspection while user models and source images stay intact',{concurrency:false},()=>{
 const f=fixture();try{
  const model=path.join(f.root,'User model.rvt'),source=path.join(f.root,'Reference.png');fs.writeFileSync(model,'user-owned model');fs.writeFileSync(source,png);
  const counts=[];for(let i=0;i<30;i++){
   image('done',{raw:Buffer.concat([png,Buffer.from([i])])});
   const result=sweepImageEvidence(f.root,f.evidence,{terminalAssignments:new Set(['done']),policy:{...IMAGE_EVIDENCE_RETENTION,maxObjects:3,maxBytes:3*(png.length+1)}});counts.push(result.objects);assert(result.objects<=3);assert(result.bytes<=3*(png.length+1));
  }
  assert.equal(counts.at(-1),3);assert.equal(fs.readFileSync(model,'utf8'),'user-owned model');assert(fs.readFileSync(source).equals(png));
 }finally{f.dispose();}
});
