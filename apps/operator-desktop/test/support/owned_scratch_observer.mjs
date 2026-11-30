import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {scopedKeys} from '../../task_input_scope.mjs';

// TEST FIXTURE ADAPTER ONLY. No attach-by-HWND/PID, existing-app enrollment,
// model tool or service listener. A future production adapter cannot substitute
// arbitrary UIA IDs for this fixture's cooperative lifetime/document evidence.
const fail=code=>{throw Error(`owned_scratch_${code}`);};
const digest=value=>createHash('sha256').update(value).digest('hex');
const bindingKey=b=>{
 if(!b||!['assignment_id','session_id','run_id'].every(k=>typeof b[k]==='string'&&b[k])||!Number.isSafeInteger(b.generation)||b.generation<1)fail('binding_required');
 return JSON.stringify([b.assignment_id,b.session_id,b.run_id,b.generation]);
};
const windowFields=['process_id','process_epoch','root_handle','editor_handle','window_epoch','editor_epoch','document_id','launch_id'];
const sameWindow=(a,b)=>windowFields.every(k=>a[k]===b[k]);
const validRect=r=>r&&['x','y','width','height'].every(k=>Number.isSafeInteger(r[k]))&&r.width>0&&r.height>0;
const layout=s=>JSON.stringify([s.bounds,s.editor_bounds,s.dpi]);
function validateSnapshot(s,pid,launchId){
 if(!s||s.schema!=='operator.owned-scratch-observation.v1'||s.process_id!==pid||s.launch_id!==launchId
  ||!['root_handle','editor_handle'].every(k=>/^0x[1-9a-f][0-9a-f]*$/i.test(s[k]))
  ||!['process_epoch','window_epoch','editor_epoch'].every(k=>typeof s[k]==='string'&&/^[1-9][0-9]*$/.test(s[k]))
  ||typeof s.document_id!=='string'||!s.document_id||!Number.isSafeInteger(s.document_revision)||s.document_revision<0
  ||!validRect(s.bounds)||!validRect(s.editor_bounds)||!Number.isSafeInteger(s.dpi)||s.dpi<=0
  ||typeof s.foreground_owned!=='boolean'||typeof s.focus_editor!=='boolean'||!(/^[a-f0-9]{64}$/.test(s.text_sha256)))fail('observation_invalid');
 return s;
}

/** Inherited stdio of the exact child launched by this host. This function is
 * separately exercised with fake streams offline; it performs no OS reads. */
export function ownedScratchChannel(child,launchId,{timeoutMs=2000,onRevoked=()=>{}}={}){
 let valid=true,buffer='',initial,readyResolve,readyReject,readyDone=false;
 const pending=new Map();
 const ready=new Promise((resolve,reject)=>{readyResolve=resolve;readyReject=reject;});
 const revoke=reason=>{
  if(!valid)return;valid=false;clearTimeout(readyTimer);
  if(!readyDone){readyDone=true;readyReject(Error(`owned_scratch_${reason}`));}
  for(const item of pending.values()){clearTimeout(item.timer);item.reject(Error(`owned_scratch_${reason}`));}pending.clear();onRevoked(reason);
 };
 const readyTimer=setTimeout(()=>{revoke('ready_timeout');child.stdin.end();},timeoutMs);
 child.once('error',()=>revoke('child_error'));child.once('exit',()=>revoke('child_exit'));
 child.stdout.once('error',()=>revoke('channel_error'));child.stdout.once('end',()=>revoke('channel_ended'));
 child.stdin.on('error',()=>revoke('channel_write_failed'));
 // stderr is drained, not retained (no credentials, paths or HTTP bodies).
 child.stderr?.on('data',()=>{});
 child.stdout.on('data',chunk=>{
  if(!valid)return;buffer+=chunk.toString('utf8');if(buffer.length>12*1024*1024){revoke('response_too_large');return;}
  let end;
  while(valid&&(end=buffer.indexOf('\n'))!==-1){
   const line=buffer.slice(0,end);buffer=buffer.slice(end+1);let message;
   try{message=JSON.parse(line);}catch{revoke('response_invalid');return;}
   if(message.kind==='revoked'){revoke('lifecycle_changed');return;}
   if(message.kind==='ready'){
    if(readyDone){revoke('duplicate_ready');return;}
    try{initial=structuredClone(validateSnapshot(message.snapshot,child.pid,launchId));}
    catch{revoke('initial_identity_invalid');return;}
    readyDone=true;clearTimeout(readyTimer);readyResolve(structuredClone(initial));continue;
   }
   const item=pending.get(message.id);
   if(!item||!['response','error'].includes(message.kind)){revoke('response_binding_changed');return;}
   clearTimeout(item.timer);pending.delete(message.id);
   if(message.kind==='error'){item.reject(Error('owned_scratch_observation_failed'));revoke('observation_failed');continue;}
   try{validateSnapshot(message.snapshot,child.pid,launchId);if(!sameWindow(initial,message.snapshot))fail('lifetime_changed');}
   catch{item.reject(Error('owned_scratch_lifetime_changed'));revoke('lifetime_changed');continue;}
   item.resolve(structuredClone(message.snapshot));
  }
 });
 return Object.freeze({ready,
  isValid:()=>valid,
  async request(command,point){
   await ready;if(!valid)fail('revoked');if(pending.size)fail('observation_busy');
   if(!['observe','capture'].includes(command))fail('command_unsupported');
   if(point&&(!Number.isSafeInteger(point.x)||!Number.isSafeInteger(point.y)))fail('point_invalid');
   const id=randomUUID();
   return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>revoke('observation_timeout'),timeoutMs);pending.set(id,{resolve,reject,timer});
    child.stdin.write(JSON.stringify({id,command,...(point?{x:point.x,y:point.y}:{})})+'\n',error=>{if(error)revoke('channel_write_failed');});
   });
  },
  close(){revoke('host_closed');child.stdin.end();}
 });
}

/** Host fixture plan supplies a sealed payload manifest, never model/action
 * JSON. Verify every file before launching; the main apphost and managed DLL
 * are both required. This function is NOT called by offline tests. */
export async function verifyOwnedScratchBuild(manifest){
 if(!manifest||manifest.kind!=='operator.owned-scratch-build.v1'||!path.isAbsolute(manifest.directory)
  ||!Array.isArray(manifest.files)||manifest.files.length!==4)fail('sealed_build_required');
 const directory=await fs.realpath(manifest.directory);
 const expected=['OwnedScratchEditor.exe','OwnedScratchEditor.dll','OwnedScratchEditor.deps.json','OwnedScratchEditor.runtimeconfig.json'];
 if(new Set(manifest.files.map(f=>f.name)).size!==4)fail('sealed_build_required');
 for(const file of manifest.files){
  if(!expected.includes(file.name)||!(/^[a-f0-9]{64}$/.test(file.sha256)))fail('sealed_build_required');
  const filename=await fs.realpath(path.join(directory,file.name));if(path.dirname(filename)!==directory)fail('payload_outside_root');
  if(digest(await fs.readFile(filename))!==file.sha256)fail('payload_changed');
 }
 return directory;
}
export async function launchOwnedScratch(manifest,{onRevoked=()=>{}}={}){
 if(process.platform!=='win32')fail('windows_required');
 const directory=await verifyOwnedScratchBuild(manifest);
 const launchId=randomUUID(),env={...process.env,OPERATOR_SCRATCH_LAUNCH_ID:launchId};
 for(const key of Object.keys(env))if(/^(DOTNET_|CORECLR_|COR_|COMPlus_)/i.test(key))delete env[key];
 // This WinExe is the explicitly interactive test surface. Background input
 // helpers keep their own hidden launch options; visibility is not activation.
 const child=spawn(path.join(directory,'OwnedScratchEditor.exe'),['--owned-scratch'],{cwd:directory,windowsHide:false,stdio:['pipe','pipe','pipe'],env,shell:false});
 const exited=new Promise(resolve=>child.once('exit',(code,signal)=>resolve({code,signal})));
 const channel=ownedScratchChannel(child,launchId,{onRevoked});
 const owned={channel,pid:child.pid,exited,close:()=>channel.close(),releaseResources:()=>{
  // Release only this retained child object's pipes/host handle. Never kill by
  // PID, enumerate processes or touch other apps. Pending exit remains unresolved.
  child.stdin.destroy();child.stdout.destroy();child.stderr.destroy();child.unref();
 }};
 let initial;try{initial=await channel.ready;}catch(error){error.child_cleanup=await closeOwnedScratch(owned);throw error;}
 return Object.freeze({...owned,initial});
}

export async function closeOwnedScratch(app,timeoutMs=3000){
 let closeError=false,timer;
 try{app.close();}catch{closeError=true;}
 let exit;
 try{exit=await Promise.race([app.exited,new Promise(resolve=>{timer=setTimeout(()=>resolve({pending:true}),timeoutMs);})]);}
 catch{exit={unresolved:true};}finally{clearTimeout(timer);}
 let released=false;try{app.releaseResources();released=true;}catch{/* retain failure */}
 return {pid:app.pid,exit,normal_eof_requested:!closeError,host_resources_released:released,
  successful:!closeError&&released&&exit?.code===0&&exit?.signal==null&&!exit?.pending&&!exit?.unresolved,
  terminal_process_action:'none',manual_cleanup_required:exit?.pending===true||exit?.unresolved===true};
}

/** Concrete fixture adapter for the real mandatory dispatch gate. Snapshot
 * data is from the verified cooperative child's real Win32 observer, not action
 * JSON. One fresh capture per input action; no implicit provider-batch refresh. */
export async function scratchInputAdapter({channel,binding,assertControl}){
 const key=bindingKey(binding),initial=await channel.ready;
 let capture=null,activeLease=null;const retired=new Set();
 const check=async b=>{if(bindingKey(b)!==key||!channel.isValid())fail('binding_or_lifetime_changed');await assertControl(b);if(!channel.isValid())fail('revoked');};
 const current=async(command,point)=>{
  const s=await channel.request(command,point);
  if(!sameWindow(initial,s))fail('lifetime_changed');
  if(!s.foreground_owned)fail('foreground_not_owned');
  return s;
 };
 return Object.freeze({
  assertControl:check,
  async captureScoped(b){
   await check(b);const s=await current('capture');await check(b);
   if(s.capture_kind!=='owned_client_printwindow_preview'||typeof s.image_base64!=='string')fail('capture_unavailable');
   const png=Buffer.from(s.image_base64,'base64');
   if(png.length<24||!png.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))
    ||png.readUInt32BE(16)!==s.bounds.width||png.readUInt32BE(20)!==s.bounds.height)fail('capture_invalid');
   if(activeLease){retired.add(activeLease);activeLease=null;}if(retired.size>128)fail('fixture_lifetime_exhausted');
   capture={snapshot:s,layout:layout(s)};
   return JSON.stringify({x:s.bounds.x,y:s.bounds.y,width:s.bounds.width,height:s.bounds.height,monitorCount:1,monitors:[],
    imageBase64:s.image_base64,captureKind:s.capture_kind,physicalForegroundProof:false});
  },
  async authorizeInput({binding:b,action,args,lease_id,observation}){
   await check(b);if(!['type','keypress','click','double_click','move','scroll','drag'].includes(action))fail('action_unsupported');
   if(!Array.isArray(args))fail('arguments_required');
   if(['click','double_click'].includes(action)){
    const i=args.indexOf('-Button');if(i>=0&&args[i+1]!=='left')fail('fixture_left_click_only');
   }
   if(action==='keypress'){
    const i=args.indexOf('-KeysJsonBase64');if(i<0)fail('keys_required');
    const keys=scopedKeys(JSON.parse(Buffer.from(args[i+1],'base64').toString('utf8')));
    if(keys.includes('CTRL'))fail('fixture_clipboard_shortcuts_unsupported');
   }
   if(typeof lease_id!=='string'||!lease_id||retired.has(lease_id))fail('lease_invalid');
   const pointer=['click','double_click','move','scroll','drag'].includes(action);
   if(!observation||observation.target!==(pointer?'point':'foreground'))fail('target_kind_changed');
   const point=pointer?{x:observation.x,y:observation.y}:null;
   if(point&&(!Number.isSafeInteger(point.x)||!Number.isSafeInteger(point.y)))fail('point_invalid');
   const s=await current('observe',point);await check(b);
   if(!capture||capture.layout!==layout(s))fail('capture_required_or_stale');
   if(activeLease!==lease_id){
    if(activeLease)fail('new_action_requires_capture');
    if(capture.snapshot.document_revision!==s.document_revision||capture.snapshot.text_sha256!==s.text_sha256)fail('document_changed_since_capture');
    activeLease=lease_id;
   }
   if(pointer?s.point_editor!==true:!s.focus_editor)fail('target_not_editor');
   return true;
  }
 });
}
