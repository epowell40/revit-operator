import test,{mock} from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import {imageEvidenceRetentionPolicy,readImageEvidenceCapacity,IMAGE_EVIDENCE_RETENTION} from '../src/evidence/image_retention.js';
import {storeEvidence,readAuthoritativeEvidence} from '../src/evidence/evidence_store.js';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/lS0AAAAASUVORK5CYII=','base64');
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'operator-image-capacity-')),keys=['OPERATOR_WORKSPACE_ROOT','OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS','OPERATOR_IMAGE_EVIDENCE_MAX_BYTES'],prior=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 process.env.OPERATOR_WORKSPACE_ROOT=root;delete process.env.OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS;delete process.env.OPERATOR_IMAGE_EVIDENCE_MAX_BYTES;
 const disk=fs.statfsSync(root),spy=mock.method(fs,'statfsSync',(file:fs.PathLike)=>{assert(path.resolve(String(file)).startsWith(root+path.sep));return {...disk,bavail:Math.ceil(4*1024**3/disk.bsize)};});
 const store=(n:number)=>storeEvidence({scope:{session_id:'current',assignment_id:'pending-review'},source:'capacity-regression',raw:Buffer.concat([png,Buffer.from([n])]),media_type:'image/png',trust_level:'untrusted_caller',verification_relevance:'supporting'});
 return {root,evidence:path.join(root,'evidence'),store,dispose(){spy.mock.restore();for(const k of keys){if(prior[k]===undefined)delete process.env[k];else process.env[k]=prior[k];}fs.rmSync(root,{recursive:true,force:true});}};
}
test('host policy is bounded, defaults are explicit, invalid values never mean unlimited',()=>{
 assert.deepEqual(imageEvidenceRetentionPolicy({}),IMAGE_EVIDENCE_RETENTION);
 assert.equal(imageEvidenceRetentionPolicy({OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS:'5000'}).maxObjects,5000);
 assert.equal(imageEvidenceRetentionPolicy({OPERATOR_IMAGE_EVIDENCE_MAX_BYTES:String(2*1024**3)}).maxBytes,2*1024**3);
 for(const key of ['OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS','OPERATOR_IMAGE_EVIDENCE_MAX_BYTES'])for(const value of ['0','-1','1.2','Infinity','NaN','1e4','9007199254740992'])assert.throws(()=>imageEvidenceRetentionPolicy({[key]:value}),/invalid_image_retention_configuration/);
 assert.throws(()=>imageEvidenceRetentionPolicy({OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS:'100001'}),/invalid/);
 assert.throws(()=>imageEvidenceRetentionPolicy({OPERATOR_IMAGE_EVIDENCE_MAX_BYTES:String(64*1024**3+1)}),/invalid/);
});
test('actual store uses host capacity, preserves pending evidence and resumes only after explicit bounded host change',{concurrency:false},()=>{
 const f=fixture();try{
  process.env.OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS='2';const first=f.store(1),second=f.store(2);
  assert.throws(()=>f.store(3),/image_storage_budget_reached/);
  const before=fs.readFileSync(path.join(f.evidence,'refs',first.ref.evidence_id+'.json'));
  const full=readImageEvidenceCapacity(f.evidence);assert.equal(full.objects,2);assert.equal(full.remaining_objects,0);assert.equal(full.ready_for_task,false);
  process.env.OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS='40';f.store(3);
  const after=readImageEvidenceCapacity(f.evidence);assert.equal(after.objects,3);assert.equal(after.max_objects,40);assert.equal(after.ready_for_task,true);assert.equal(after.reservation,false);
  assert.deepEqual(fs.readFileSync(path.join(f.evidence,'refs',first.ref.evidence_id+'.json')),before);
  for(const row of [first,second])assert.equal(readAuthoritativeEvidence(row.ref,{session_id:'current',assignment_id:'pending-review'}).length,png.length+1);
  assert(!fs.existsSync(path.join(f.evidence,'image-retention.jsonl')),'Capacity checks must not expire pending evidence');
 }finally{f.dispose();}
});
test('capacity checks remain fresh, read only, and distinguish object/byte/disk pressure',{concurrency:false},()=>{
 const f=fixture();try{
  f.store(1);const first=readImageEvidenceCapacity(f.evidence);f.store(2);assert.equal(readImageEvidenceCapacity(f.evidence).objects,first.objects+1);
  for(const policy of [{...IMAGE_EVIDENCE_RETENTION,maxObjects:33},{...IMAGE_EVIDENCE_RETENTION,maxBytes:32*1024**2},{...IMAGE_EVIDENCE_RETENTION,minFreeBytes:8*1024**3}])assert.equal(readImageEvidenceCapacity(f.evidence,policy).ready_for_task,false);
  assert.equal(readImageEvidenceCapacity(f.evidence).ready_for_task,true);
  assert.equal(fs.readdirSync(path.join(f.evidence,'refs')).length,2);
  assert(!fs.existsSync(path.join(f.evidence,'image-retention.jsonl')));
 }finally{f.dispose();}
});
test('capacity refuses malformed and escaped references rather than reporting stale success',{concurrency:false},()=>{
 const f=fixture();try{
  const stored=f.store(1),file=path.join(f.evidence,'refs',stored.ref.evidence_id+'.json'),ref=JSON.parse(fs.readFileSync(file,'utf8'));
  fs.writeFileSync(file,JSON.stringify({...ref,artifact_location:'../outside.bin'}));assert.throws(()=>readImageEvidenceCapacity(f.evidence),/scan_incomplete/);
  fs.writeFileSync(file,'broken');assert.throws(()=>readImageEvidenceCapacity(f.evidence));
 }finally{f.dispose();}
});
