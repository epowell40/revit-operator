// Disposable validation source/build trees, never installed runtimes or user
// outputs. One compressed content-addressed archive replaces repeated trees.
import fs from 'node:fs';import path from 'node:path';import {randomUUID} from 'node:crypto';import assert from 'node:assert/strict';
import {Archive,direct,under} from './development-archive.mjs';
export const VALIDATION_STAGE_LIMITS={maxExpanded:4,maxExpandedBytes:512*1024**2,maxArchiveBytes:1024**3,minFreeBytes:5*1024**3};
const marker='.validation-stage.json';
function child(root,stage){root=path.resolve(root);stage=path.resolve(stage);assert(under(root,stage)&&stage!==root,'Validation stage must be a child of its dedicated root');direct(root);direct(stage);return{root,stage};}
function inventory(stage){const links=[],directories=[],files=[];let bytes=0;
 function walk(dir){directories.push(dir);for(const e of fs.readdirSync(dir,{withFileTypes:true})){const file=path.join(dir,e.name),s=fs.lstatSync(file);if(s.isSymbolicLink()){links.push({path:file,target:fs.readlinkSync(file),directory:fs.statSync(file).isDirectory()});continue;}if(s.isDirectory())walk(file);else{assert(s.isFile(),'Unsupported validation entry');files.push(file);bytes+=s.size;}}}
 walk(stage);return{links,directories,files,bytes};
}
export function createValidationStage({root,stage,estimatedBytes=64*1024**2,limits=VALIDATION_STAGE_LIMITS}){
 ({root,stage}=child(root,stage));fs.mkdirSync(root,{recursive:true});assert(!fs.existsSync(stage),'Validation stage already exists');
 let count=0,bytes=0;for(const e of fs.readdirSync(root,{withFileTypes:true})){if(!e.isDirectory()||e.isSymbolicLink())continue;const dir=path.join(root,e.name);if(!fs.existsSync(path.join(dir,marker)))continue;count++;bytes+=inventory(dir).bytes;}
 assert(Number.isSafeInteger(estimatedBytes)&&estimatedBytes>=0,'Bounded stage reservation required');
 assert(count<limits.maxExpanded&&bytes+estimatedBytes<=limits.maxExpandedBytes,'Validation staging budget reached; finish existing validation stages first');
 const disk=fs.statfsSync(root);assert(disk.bavail*disk.bsize>=estimatedBytes+(limits.minFreeBytes??VALIDATION_STAGE_LIMITS.minFreeBytes),'Validation staging disk headroom exhausted');
 fs.mkdirSync(stage);const lease={schema:'operator.validation-stage.v1',id:randomUUID(),root,stage,pid:process.pid,created_at:new Date().toISOString(),purpose:'disposable_validation_only'};
 fs.writeFileSync(path.join(stage,marker),JSON.stringify(lease),{flag:'wx'});return lease;
}
/** Caller must await every build/test child before finishing. Live foreign PID
 * leases and explicit retention markers are never swept. No process is killed.
 * Test failure is an archive outcome, not permission to discard its evidence. */
export function finishValidationStage({root,stage,archiveStore,outcome,limits=VALIDATION_STAGE_LIMITS}){
 ({root,stage}=child(root,stage));assert(['passed','failed','cancelled','abandoned'].includes(outcome),'Explicit test outcome required');
 assert(!fs.existsSync(path.join(stage,'.retain')),'Validation stage pinned');
 const lease=JSON.parse(fs.readFileSync(path.join(stage,marker),'utf8'));
 assert(lease.schema==='operator.validation-stage.v1'&&lease.purpose==='disposable_validation_only'&&lease.root===root&&lease.stage===stage,'Stage ownership mismatch');
 if(lease.pid!==process.pid){let dead=false;try{process.kill(lease.pid,0);}catch(e){dead=e.code==='ESRCH';}assert(dead,'Validation stage owner is alive or unknown');}
 assert(!under(stage,archiveStore),'Archive cannot be inside disposable stage');const before=inventory(stage);
 const archive=new Archive(archiveStore,{maxBytes:limits.maxArchiveBytes});let group;
 try{group=archive.archiveTree(stage,{allowedRoots:[root],protectedPaths:before.links.map(l=>l.path),remove:true,beforeRemove(){
  assert(!fs.existsSync(path.join(stage,'.retain')),'Validation stage pinned during archive');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(stage,marker),'utf8')),lease,'Validation owner changed');
  const after=inventory(stage);assert.deepEqual(after.links,before.links,'Dependency links changed');assert.deepEqual(after.files,before.files,'Stage file set changed');
 }});}finally{archive.close();}
 // Archive removed verified regular files only. Unlink the dependency references
 // themselves; never traverse their targets or recursively delete a junction.
 for(const l of before.links){assert.equal(fs.readlinkSync(l.path),l.target,'Dependency link changed');if(process.platform==='win32'&&l.directory)fs.rmdirSync(l.path);else fs.unlinkSync(l.path);}
 for(const dir of before.directories.sort((a,b)=>b.length-a.length))if(fs.existsSync(dir))fs.rmdirSync(dir);
 assert(!fs.existsSync(stage),'Validation cleanup incomplete');
 const receipt={schema:'operator.validation-stage-retirement.v1',at:new Date().toISOString(),stage,id:lease.id,outcome,archive:group,expanded_bytes_removed:before.bytes,dependency_targets_untouched:true};
 fs.appendFileSync(path.join(archiveStore,'validation-retirement.jsonl'),JSON.stringify(receipt)+'\n');return receipt;
}
export async function withValidationStage(options,work){const lease=createValidationStage(options);let outcome='failed';try{const result=await work(lease.stage);outcome='passed';return result;}finally{finishValidationStage({...options,outcome});}}
