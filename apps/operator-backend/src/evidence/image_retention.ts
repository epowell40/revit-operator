import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {reduceAssignmentEventsV2} from '../domain/assignment-kernel/reducer.js';
import type {EvidenceRefV1} from './evidence_ref.js';

export const IMAGE_EVIDENCE_RETENTION={maxBytes:256*1024**2,maxObjects:512,maxAgeMs:24*3600_000,minFreeBytes:1024**3} as const;
export const SCREENSHOT_HISTORY={idleGraceMs:3600_000,keepLatest:2,maxAgeMs:7*24*3600_000} as const;
type Policy={maxBytes:number;maxObjects:number;maxAgeMs:number;minFreeBytes:number};
// Operator-host configuration only. Request/model arguments cannot change it.
// Invalid configuration is visible,
// never silently interpreted as unlimited retention or permission to delete.
export function imageEvidenceRetentionPolicy(env:NodeJS.ProcessEnv=process.env):Policy {
 const bounded=(key:string,fallback:number,max:number)=>{
  const raw=env[key];if(raw===undefined||raw.trim()==='')return fallback;
  if(!/^[1-9][0-9]*$/.test(raw.trim()))throw Error('invalid_image_retention_configuration: '+key);
  const value=Number(raw);if(!Number.isSafeInteger(value)||value>max)throw Error('invalid_image_retention_configuration: '+key);
  return value;
 };
 return {...IMAGE_EVIDENCE_RETENTION,
  maxObjects:bounded('OPERATOR_IMAGE_EVIDENCE_MAX_OBJECTS',IMAGE_EVIDENCE_RETENTION.maxObjects,100_000),
  maxBytes:bounded('OPERATOR_IMAGE_EVIDENCE_MAX_BYTES',IMAGE_EVIDENCE_RETENTION.maxBytes,64*1024**3)};
}
type Row={hash:string;file:string;bytes:number;at:number;refs:EvidenceRefV1[]};
type State={at:number;rows:Map<string,Row>};
const states=new Map<string,State>();
function direct(root:string,file:string):void {
 const relative=path.relative(root,file);if(relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('image_retention_path_escape');
 for(let cursor=path.resolve(file);;){
  // One fresh observation per component. An existence probe followed by lstat
  // doubles filesystem work and introduces another check/use gap. Missing
  // components are valid before creation; every other observation failure
  // remains a failure. Never cache these checks across paths or sweeps.
  try{if(fs.lstatSync(cursor).isSymbolicLink())throw Error('image_retention_reparse_path');}
  catch(error){if((error as NodeJS.ErrnoException)?.code!=='ENOENT')throw error;}
  const parent=path.dirname(cursor);if(parent===cursor)break;cursor=parent;
 }
}
function objectFile(evidence:string,hash:string):string {return path.join(evidence,'objects','sha256',hash.slice(0,2),hash+'.bin');}
function refNames(evidence:string):string[] {
 const refs=path.join(evidence,'refs');direct(evidence,refs);
 return fs.existsSync(refs)?fs.readdirSync(refs).filter(name=>/^ev1_[A-Za-z0-9_-]{32}\.json$/.test(name)).sort():[];
}
function* scanSteps(evidence:string,now:number,names:string[]):Generator<void,State> {
 const rows=new Map<string,Row>(),references=new Map<string,EvidenceRefV1[]>(),refs=path.join(evidence,'refs');direct(evidence,refs);
 let count=0;
 for(const name of names){
  const file=path.join(refs,name);direct(evidence,file);const ref=JSON.parse(fs.readFileSync(file,'utf8')) as EvidenceRefV1;
  const hash=ref.content_hash?.replace(/^sha256:/,'');if(ref.schema!=='revit-operator.evidence-ref.v1'||!hash||!/^[a-f0-9]{64}$/.test(hash))throw Error('image_retention_scan_incomplete');
  const expected=path.posix.join('evidence','objects','sha256',hash.slice(0,2),hash+'.bin');
  if(ref.artifact_location!==expected&&!(ref.artifact_location===expected+'.gz'&&!ref.media_type.startsWith('image/'))||!Number.isSafeInteger(ref.byte_count)||!Number.isFinite(Date.parse(ref.created_at_utc)))throw Error('image_retention_scan_incomplete');
  const shared=references.get(hash)??[];shared.push(ref);references.set(hash,shared);
  if(++count%32===0)yield;
 }
 // Inspect every ref, including non-image aliases, but only stat image objects.
 // Large native/text histories are not image-capacity candidates. Shared
 // non-image refs still protect the image bytes from deletion.
 for(const [hash,shared] of references){
  if(!shared.some(ref=>ref.media_type?.startsWith('image/')))continue;
  const object=objectFile(evidence,hash);direct(evidence,object);if(!fs.existsSync(object))continue;
  rows.set(hash,{hash,file:object,bytes:fs.statSync(object).size,at:shared.reduce((at,ref)=>Math.max(at,Date.parse(ref.created_at_utc)||now),0),refs:shared});
  if(++count%32===0)yield;
 }
 return{at:now,rows};
}
function scan(evidence:string,now:number):State {
 const steps=scanSteps(evidence,now,refNames(evidence));let next=steps.next();while(!next.done)next=steps.next();return next.value;
}
const yieldToControls=()=>new Promise<void>(resolve=>setImmediate(resolve));
async function scanAsync(evidence:string):Promise<{state:State;names:string[]}> {
 const names=refNames(evidence),steps=scanSteps(evidence,Date.now(),names);let next=steps.next();
 while(!next.done){await yieldToControls();next=steps.next();}
 if(JSON.stringify(refNames(evidence))!==JSON.stringify(names))throw Error('image_retention_scan_changed');
 return{state:next.value,names};
}
type JournalSnapshots=Map<string,{raw:string;snapshot:ReturnType<typeof reduceAssignmentEventsV2>}>;
function journalSnapshot(file:string,raw:string,snapshots:JournalSnapshots) {
 const prior=snapshots.get(file);if(prior?.raw===raw)return prior.snapshot;
 const events=JSON.parse(raw).assignment_kernel_v2?.events;if(!Array.isArray(events)||!events.length)throw Error('image_retention_journal_unavailable');
 const snapshot=reduceAssignmentEventsV2(events);snapshots.set(file,{raw,snapshot});return snapshot;
}
function terminalAssignments(workspace:string,assignmentIds:Iterable<string>,journalReads:Map<string,string>,snapshots:JournalSnapshots):Set<string> {
 const result=new Set<string>(),goals=path.join(workspace,'artifacts','goals');direct(workspace,goals);
 if(!fs.existsSync(goals))return result;
 // Only journals referenced by retained images can authorize their expiry.
 // Replaying unrelated task histories blocks control/profile HTTP requests on
 // long-lived workspaces without providing additional deletion authority.
 for(const name of new Set(assignmentIds)){
  if(!/^[A-Za-z0-9_-]+$/.test(name))continue;
  const file=path.join(goals,name,'goal.json');direct(workspace,file);if(!fs.existsSync(file))continue;
  try{
   const raw=journalReads.get(file)??fs.readFileSync(file,'utf8');
   const snapshot=journalSnapshot(file,raw,snapshots);
   if(snapshot.current_binding.assignment_id===name&&snapshot.terminal&&snapshot.quiescent&&!snapshot.unresolved_unknown_operation_ids.length&&!snapshot.in_flight_provider_call_ids.length&&Object.values(snapshot.provider_calls).every(c=>c.usage))result.add(name);
  }catch{ /* malformed, interrupted or legacy state remains protected */ }
 }
 return result;
}
/** Ordinary navigation pixels are a bounded trace, not a deliverable. A paused
 * or review-ready task need not be relabeled complete to prune its old trace.
 * Only the real journal supplies idleness/settlement; missing usage, unknown
 * effects, live work, input requests and malformed journals remain protected.
 * References actually used by the canonical journal remain evidence, not trace.
 */
function idleScreenshotHistory(workspace:string,state:State,now:number,journalReads:Map<string,string>,snapshots:JournalSnapshots):Map<string,Array<{file:string;raw:string}>> {
 const goals=path.join(workspace,'artifacts','goals');direct(workspace,goals);
 const eligible=new Map<string,{file:string;raw:string}>(),tails=new Set<string>();
 const byAssignment=new Map<string,Row[]>();
 for(const row of state.rows.values())for(const id of new Set(row.refs.map(r=>r.assignment_id).filter(Boolean))){
  const rows=byAssignment.get(id!)??[];rows.push(row);byAssignment.set(id!,rows);
 }
 for(const [id,rows] of byAssignment){
  if((rows.length<=SCREENSHOT_HISTORY.keepLatest&&!rows.some(r=>now-r.at>SCREENSHOT_HISTORY.maxAgeMs))||!rows.some(r=>now-r.at>=SCREENSHOT_HISTORY.idleGraceMs&&r.refs.every(ref=>ref.source==='operator_desktop.screenshot')))continue;
  if(!/^[A-Za-z0-9_-]+$/.test(id))continue;
  const file=path.join(goals,id,'goal.json');direct(workspace,file);
  try{
   const raw=fs.readFileSync(file,'utf8');journalReads.set(file,raw);const g=JSON.parse(raw),events=g.assignment_kernel_v2?.events;
   if(!Array.isArray(events)||!events.length)continue;
   const s=journalSnapshot(file,raw,snapshots),last=events.reduce((at,e)=>Math.max(at,Date.parse(e.occurred_at)),0);
   if(!Number.isFinite(last)||now-last<SCREENSHOT_HISTORY.idleGraceMs||s.current_binding.assignment_id!==id
    ||!s.quiescent||s.provider_usage_hold||s.unresolved_unknown_operation_ids.length||s.in_flight_operation_ids.length||s.in_flight_provider_call_ids.length
    ||!(s.terminal||s.outcome==='awaiting_user_review'||s.execution_control?.state==='paused')
    ||s.pending_input_variable_ids.length||Object.values(s.provider_calls).some(c=>!c.usage||!c.completed_at))continue;
   const trace=rows.filter(row=>row.refs.every(r=>r.source==='operator_desktop.screenshot'&&r.verification_relevance==='supporting'
    &&!r.relationships?.length&&!raw.includes(r.evidence_id)&&!raw.includes(r.content_hash)));
   for(const row of trace.sort((a,b)=>b.at-a.at||a.hash.localeCompare(b.hash)).slice(0,SCREENSHOT_HISTORY.keepLatest))if(now-row.at<=SCREENSHOT_HISTORY.maxAgeMs)tails.add(row.hash);
   for(const row of trace)eligible.set(id+'|'+row.hash,{file,raw});
  }catch{/* Missing, corrupt or unreplayable state cannot authorize expiry. */}
 }
 return new Map([...state.rows.values()].filter(row=>!tails.has(row.hash)&&now-row.at>=SCREENSHOT_HISTORY.idleGraceMs
  &&row.refs.every(r=>r.assignment_id&&eligible.has(r.assignment_id+'|'+row.hash)))
  .map(row=>[row.hash,row.refs.map(r=>eligible.get(r.assignment_id+'|'+row.hash)!)]));
}
function appendAudit(evidence:string,row:unknown):void {
 const file=path.join(evidence,'image-retention.jsonl');direct(evidence,file);
 if(fs.existsSync(file)&&fs.statSync(file).size>1024**2){
  const oldest=file+'.3';if(fs.existsSync(oldest))fs.unlinkSync(oldest);
  for(let i=2;i>=1;i--)if(fs.existsSync(file+'.'+i))fs.renameSync(file+'.'+i,file+'.'+(i+1));fs.renameSync(file,file+'.1');
 }
 fs.appendFileSync(file,JSON.stringify(row)+'\n');
}
export function sweepImageEvidence(workspace:string,evidence:string,options:{now?:number;policy?:Policy;terminalAssignments?:Set<string>;dryRun?:boolean}={}){
 const now=options.now??Date.now(),policy=options.policy??imageEvidenceRetentionPolicy(),state=scan(evidence,now);
 return sweepScannedImages(workspace,evidence,state,now,policy,options);
}
function sweepScannedImages(workspace:string,evidence:string,state:State,now:number,policy:Policy,options:{terminalAssignments?:Set<string>;dryRun?:boolean},journalReads=new Map<string,string>(),snapshots:JournalSnapshots=new Map()){
 let terminal=options.terminalAssignments;
 let bytes=[...state.rows.values()].reduce((n,r)=>n+r.bytes,0),objects=state.rows.size,removedBytes=0,removedObjects=0;
 const expired:Array<{hash:string;bytes:number;reason:string}>=[];
 const pinsFile=path.join(evidence,'retention-pins.json');direct(evidence,pinsFile);
 const pins=new Set<string>(fs.existsSync(pinsFile)?JSON.parse(fs.readFileSync(pinsFile,'utf8')).content_hashes??[]:[]);
 // Injected terminal sets are a legacy policy-test seam, never an authorization
 // for pruning paused traces. That path always requires a real journal replay.
 const traceExpiry=options.terminalAssignments===undefined?idleScreenshotHistory(workspace,state,now,journalReads,snapshots):new Map<string,Array<{file:string;raw:string}>>();
 for(const row of [...state.rows.values()].sort((a,b)=>a.at-b.at)){
  const expiredTrace=traceExpiry.has(row.hash);
  if(!expiredTrace&&now-row.at<=policy.maxAgeMs&&bytes<=policy.maxBytes&&objects<=policy.maxObjects)continue;
  if(pins.has('sha256:'+row.hash)||row.refs.some(ref=>!ref.media_type?.startsWith('image/')||!ref.assignment_id||['required','authoritative'].includes(ref.verification_relevance)
   ||ref.source!=='operator_desktop.screenshot'||Boolean(ref.relationships?.length)))continue;
  // Replaying task history is needed only for a real deletion candidate. Fresh
  // under-budget captures and permanently protected rows need no task lookup.
  // Discover current canonical state once per pressured sweep, never cache it
  // across sweeps or infer terminal state from a goal's presentation status.
  if(!expiredTrace){terminal??=terminalAssignments(workspace,[...state.rows.values()].flatMap(r=>r.refs.map(ref=>ref.assignment_id).filter((id):id is string=>!!id)),journalReads,snapshots);
   if(row.refs.some(ref=>!terminal!.has(ref.assignment_id!)))continue;
   if(options.terminalAssignments===undefined){
    let protectedReference=false;
    for(const ref of row.refs){try{
     if(!/^[A-Za-z0-9_-]+$/.test(ref.assignment_id!))throw Error('invalid assignment');
     const file=path.join(workspace,'artifacts','goals',ref.assignment_id!,'goal.json');direct(workspace,file);
     // Re-read actual bytes before every deletion. Only the pure replay of
     // identical bytes is reused within this sweep; changed journals replay.
     const text=fs.readFileSync(file,'utf8'),s=journalSnapshot(file,text,snapshots);
     if(text.includes(ref.evidence_id)||text.includes(ref.content_hash)||!s.terminal||!s.quiescent||s.unresolved_unknown_operation_ids.length||s.in_flight_operation_ids.length||s.in_flight_provider_call_ids.length||s.provider_usage_hold||Object.values(s.provider_calls).some(c=>!c.usage||!c.completed_at))protectedReference=true;
    }catch{protectedReference=true;}}
    if(protectedReference)continue;
   }
  }
  direct(evidence,row.file);const raw=fs.readFileSync(row.file);if(createHash('sha256').update(raw).digest('hex')!==row.hash)throw Error('image_retention_digest_mismatch');
  if(expiredTrace&&traceExpiry.get(row.hash)!.some(g=>{direct(workspace,g.file);return fs.readFileSync(g.file,'utf8')!==g.raw;}))continue;
  // Preserve immutable refs, bindings and an explicit expiry audit. Never edit
  // a native observation/criterion or manufacture replacement image evidence.
  const reason=expiredTrace?'idle_screenshot_history':now-row.at>policy.maxAgeMs?'age':'storage_budget';
  if(!options.dryRun){appendAudit(evidence,{at:new Date(now).toISOString(),event:'image_expired',content_hash:'sha256:'+row.hash,bytes:row.bytes,evidence_ids:row.refs.map(r=>r.evidence_id),reason});fs.unlinkSync(row.file);}
  expired.push({hash:row.hash,bytes:row.bytes,reason});state.rows.delete(row.hash);bytes-=row.bytes;objects--;removedBytes+=row.bytes;removedObjects++;
 }
 if(!options.dryRun){state.at=Date.now();states.set(evidence,state);while(states.size>8)states.delete(states.keys().next().value!);}
 return{bytes,objects,removedBytes,removedObjects,dryRun:options.dryRun===true,expired};
}
export function admitEvidenceImage(workspace:string,evidence:string,hash:string,bytes:number,policy:Policy=imageEvidenceRetentionPolicy()):void {
 const now=Date.now();let state=states.get(evidence);
 if(!state||now-state.at>60_000){sweepImageEvidence(workspace,evidence,{policy});state=states.get(evidence)!;}
 let total=[...state.rows.values()].reduce((n,r)=>n+r.bytes,0),count=state.rows.size;
 if(!state.rows.has(hash)&&(total+bytes>policy.maxBytes||count+1>policy.maxObjects)){
  // Reserve this incoming image before the sweep; never exceed the cap merely
  // because all retained work is active, pinned, unknown or awaiting usage.
  const result=sweepImageEvidence(workspace,evidence,{policy:{...policy,maxBytes:Math.max(0,policy.maxBytes-bytes),maxObjects:policy.maxObjects-1}});total=result.bytes;count=result.objects;state=states.get(evidence)!;
 }
 if(!state.rows.has(hash)&&(total+bytes>policy.maxBytes||count+1>policy.maxObjects))throw Error(`image_storage_budget_reached: retained images ${count}/${policy.maxObjects}, bytes ${total}/${policy.maxBytes}; required evidence is protected. Review host evidence capacity before continuing.`);
 const disk=fs.statfsSync(evidence);if(disk.bavail*disk.bsize<policy.minFreeBytes+bytes)throw Error('image_storage_disk_headroom');
}
/** Read-only, freshly scanned capacity. No expiry or canonical state changes.
 * The startup allowance is an early warning, not a task reservation or a promise
 * that later captures fit. Every retained image still passes ordinary admission.
 */
export function readImageEvidenceCapacity(evidence:string,policy:Policy=imageEvidenceRetentionPolicy()) {
 const state=scan(evidence,Date.now()),bytes=[...state.rows.values()].reduce((n,r)=>n+r.bytes,0),objects=state.rows.size;
 return capacityForCounts(evidence,bytes,objects,policy);
}
/** Synchronous maintenance and its exact resulting capacity share one scan.
 * No await or caller-supplied counts can intervene between expiry and reporting. */
export function maintainImageEvidence(workspace:string,evidence:string) {
 const policy=imageEvidenceRetentionPolicy(),cleanup=sweepImageEvidence(workspace,evidence,{policy});
 return{cleanup,capacity:capacityForCounts(evidence,cleanup.bytes,cleanup.objects,policy)};
}
const maintenanceJobs=new Map<string,Promise<ReturnType<typeof maintainImageEvidence>>>();
/** Yield during discovery and pure replay so health, Pause and profile requests
 * remain serviceable. Mutation stays synchronous, with fresh journal bytes,
 * path/digest checks and an unchanged immutable-ref catalog before expiry. */
export function maintainImageEvidenceAsync(workspace:string,evidence:string) {
 const prior=maintenanceJobs.get(evidence);if(prior)return prior;
 const job=(async()=>{
  const policy=imageEvidenceRetentionPolicy(),{state,names}=await scanAsync(evidence),snapshots:JournalSnapshots=new Map<string,never>();
  for(const id of new Set([...state.rows.values()].flatMap(row=>row.refs.map(ref=>ref.assignment_id)))){
   if(!id||!/^[A-Za-z0-9_-]+$/.test(id))continue;
   const file=path.join(workspace,'artifacts','goals',id,'goal.json');direct(workspace,file);
   try{journalSnapshot(file,fs.readFileSync(file,'utf8'),snapshots);}catch{/* Unproven journals remain protected. */}
   await yieldToControls();
  }
  if(JSON.stringify(refNames(evidence))!==JSON.stringify(names))throw Error('image_retention_scan_changed');
  const cleanup=sweepScannedImages(workspace,evidence,state,Date.now(),policy,{},new Map(),snapshots);
  return{cleanup,capacity:capacityForCounts(evidence,cleanup.bytes,cleanup.objects,policy)};
 })().finally(()=>{if(maintenanceJobs.get(evidence)===job)maintenanceJobs.delete(evidence);});
 maintenanceJobs.set(evidence,job);return job;
}
export async function prepareImageEvidenceAdmission(workspace:string,evidence:string) {
 const pending=maintenanceJobs.get(evidence);if(pending){await pending;return;}
 const state=states.get(evidence);if(!state||Date.now()-state.at>60_000)await maintainImageEvidenceAsync(workspace,evidence);
}
export async function readImageEvidenceCapacityAsync(evidence:string) {
 const policy=imageEvidenceRetentionPolicy(),{state}=await scanAsync(evidence);
 return capacityForCounts(evidence,[...state.rows.values()].reduce((n,row)=>n+row.bytes,0),state.rows.size,policy);
}
function capacityForCounts(evidence:string,bytes:number,objects:number,policy:Policy) {
 direct(evidence,evidence);const disk=fs.statfsSync(evidence),freeBytes=disk.bavail*disk.bsize;
 const remainingObjects=Math.max(0,policy.maxObjects-objects),remainingBytes=Math.max(0,policy.maxBytes-bytes);
 const minimumStartObjects=32,minimumStartBytes=32*1024**2;
 return {schema:'operator.image-evidence-capacity.v1',observed_at_utc:new Date().toISOString(),
  objects,bytes,max_objects:policy.maxObjects,max_bytes:policy.maxBytes,remaining_objects:remainingObjects,remaining_bytes:remainingBytes,
  free_bytes:freeBytes,min_free_bytes:policy.minFreeBytes,minimum_start_objects:minimumStartObjects,minimum_start_bytes:minimumStartBytes,
  ready_for_task:remainingObjects>=minimumStartObjects&&remainingBytes>=minimumStartBytes&&freeBytes>=policy.minFreeBytes+minimumStartBytes,
  reservation:false};
}
export function noteStoredEvidenceImage(evidence:string,ref:EvidenceRefV1):void {
 const state=states.get(evidence);if(!state)return;const hash=ref.content_hash.replace(/^sha256:/,''),row=state.rows.get(hash)??{hash,file:objectFile(evidence,hash),bytes:ref.byte_count,at:Date.parse(ref.created_at_utc),refs:[]};
 if(!row.refs.some(r=>r.evidence_id===ref.evidence_id))row.refs.push(ref);row.at=Math.max(row.at,Date.parse(ref.created_at_utc));state.rows.set(hash,row);
}
