import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {spawn} from 'node:child_process';

const hash=b=>createHash('sha256').update(b).digest('hex');
const schema='operator.pdf-readonly-observation.v1';
const identityReasons=['invalid_root','root_owner_unavailable','expected_pid_mismatch','owner_process_unavailable','owner_metadata_unavailable','executable_path_mismatch','executable_hash_unavailable','executable_hash_mismatch','owner_process_exited','root_owner_changed','process_identity_changed'];
const names=new Set(['Open','Save','Save As','Save as','Close','Cancel','OK','No documents open','Document Properties','Properties','Highlight','Annotations','File','Home','View','Comment','Comments','Page','Pages','Total annotations']);
const keys=(o,allowed)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===allowed.length&&Object.keys(o).every(k=>allowed.includes(k));
const safeText=t=>keys(t,['Kind','Length','Sha256','Value'])&&Number.isInteger(t.Length)&&t.Length>=0&&t.Length<=4096&&/^[a-f0-9]{64}$/.test(t.Sha256)&&
 ['known_control','redacted','empty','expected_path_present'].includes(t.Kind)&&(t.Value===null||(t.Kind==='known_control'&&names.has(t.Value)));
function validReport(r){
 if(!keys(r,['Schema','Status','Reason','Identity','Nodes','ExpectedPathObserved','EventContinuity','InputAuthority','DirtyState','SaveCompletion','Counters']))return false;
 if(!keys(r.Counters,['VisitedNodes','QueuedNodes','DeepestObserved','TextCharacters'])||!Object.values(r.Counters).every(x=>Number.isSafeInteger(x)&&x>=0)||r.Counters.VisitedNodes>256||r.Counters.QueuedNodes>256||r.Counters.DeepestObserved>13||r.Counters.TextCharacters>16777216)return false;
 if(r?.Schema!==schema||!['observed','unavailable'].includes(r.Status)||r.InputAuthority!==false||r.DirtyState!=='not_qualified'||r.SaveCompletion!=='not_qualified'||!Array.isArray(r.Nodes)||r.Nodes.length>256)return false;
 if(typeof r.ExpectedPathObserved!=='boolean'||!['not_established','bounded_notifications_only_not_lifetime_proof'].includes(r.EventContinuity))return false;
 if(r.Status==='unavailable'&&(r.Nodes.length||r.Identity!==null||r.ExpectedPathObserved!==false||r.EventContinuity!=='not_established'||!['text_limit','node_limit','depth_limit','observation_limit','foreign_provider_process','observation_timeout','tree_changed','identity_changed','observation_failed','reader_unavailable',...identityReasons].includes(r.Reason)))return false;
 if(r.Status==='observed'&&(r.Reason!==null||!keys(r.Identity,['ProcessId','StartedUtcTicks','RootHandle','ExecutableSha256','OwnerResolution'])||!['expected_pid_verified','resolved_at_reader_start'].includes(r.Identity.OwnerResolution)||!Number.isInteger(r.Identity.ProcessId)||r.Identity.ProcessId<=0||! /^[1-9][0-9]{0,19}$/.test(r.Identity.StartedUtcTicks)||! /^[a-fA-F0-9]{1,16}$/.test(r.Identity.RootHandle)||! /^[a-f0-9]{64}$/.test(r.Identity.ExecutableSha256)))return false;
 if(r.Status==='observed'&&(!r.Nodes.length||r.Counters.VisitedNodes!==r.Nodes.length||r.Counters.QueuedNodes!==0||r.EventContinuity!=='bounded_notifications_only_not_lifetime_proof'))return false;
 const validNodes=r.Nodes.every((n,i)=>keys(n,['Index','Parent','Depth','ControlType','Name','HelpText','ItemStatus','Enabled','Offscreen','PatternIds','PropertyIds','TextProperties'])&&
  ['Index','Parent','Depth','ControlType'].every(k=>Number.isInteger(n[k]))&&typeof n.Enabled==='boolean'&&typeof n.Offscreen==='boolean'&&
  n.Index===i&&n.Depth>=0&&n.Depth<=12&&(i===0?n.Parent===-1&&n.Depth===0:n.Parent>=0&&n.Parent<i&&n.Depth===r.Nodes[n.Parent].Depth+1)&&
  ['Name','HelpText','ItemStatus'].every(k=>safeText(n[k]))&&Array.isArray(n.TextProperties)&&n.TextProperties.length<=128&&n.TextProperties.every(p=>keys(p,['Id','Text'])&&Number.isInteger(p.Id)&&safeText(p.Text))&&
  ['PatternIds','PropertyIds'].every(k=>Array.isArray(n[k])&&n[k].length<=128&&n[k].every(Number.isInteger)));
 if(!validNodes)return false;
 const texts=r.Nodes.flatMap(n=>[n.Name,n.HelpText,n.ItemStatus,...n.TextProperties.map(p=>p.Text)]);
 return texts.reduce((sum,t)=>sum+t.Length,0)<=16384&&r.ExpectedPathObserved===texts.some(t=>t.Kind==='expected_path_present');
}
// One exact new observer child, never the selected PDF app. A timeout is failure,
// not permission to retry. Termination only targets this retained ChildProcess.
export async function collectOnce(executable,selection,{spawnChild=spawn,timeoutMs=5000,cleanupMs=1000}={}){
 if(selection.ProcessId!=null&&(!Number.isSafeInteger(selection.ProcessId)||selection.ProcessId<=0))throw Error('invalid_expected_pid');
 let child,output='',bytes=0,stderrBytes=0,reason=null,exited=null,launchError=false;
 let timer,closed,errorNotice;
 async function drainOwnedChild(){
  if(!child||exited||!Number.isInteger(child.pid)||child.pid<=0)return;
  try{child.stdin.end();}catch{}
  try{child.kill();}catch{}
  await Promise.race([closed,new Promise(resolve=>{timer=setTimeout(resolve,cleanupMs);})]);clearTimeout(timer);
 }
 try {
  child=spawnChild(executable,['--read-once'],{windowsHide:true,stdio:['pipe','pipe','pipe'],shell:false});
  let notifyError;errorNotice=new Promise(resolve=>{notifyError=resolve;});
  closed=new Promise(resolve=>{
   child.once('error',()=>{launchError=true;reason??='child_error';notifyError('error');
    if(!Number.isInteger(child.pid)||child.pid<=0)resolve({code:null,signal:null,error:true});});
   child.once('close',(code,signal)=>{exited={code,signal};resolve(exited);});
  });
  child.stdout.on('data',data=>{bytes+=data.length;if(bytes>524288){reason='output_limit';child.stdout.pause();}else output+=data.toString('utf8');});
  child.stderr.on('data',data=>{stderrBytes+=data.length;if(stderrBytes>8192){reason='stderr_limit';child.stderr.pause();}});
  child.stdin.on('error',()=>{reason??='stdin_failed';});
  child.stdin.end(JSON.stringify(selection));
  const outcome=await Promise.race([closed,errorNotice,new Promise(resolve=>{timer=setTimeout(()=>resolve(null),timeoutMs);})]);
  clearTimeout(timer);
  if(outcome===null||outcome==='error'){reason??='observer_timeout';
   await drainOwnedChild();
  }
  if(!exited){reason??='cleanup_unresolved';}
  let report=null;
  if(!reason&&exited?.code===0&&!exited.signal){try{const parsed=JSON.parse(output);
   const expected=selection.ProcessId!=null;
   if(validReport(parsed)&&parsed.Status==='observed'&&(!expected||parsed.Identity.ProcessId===selection.ProcessId)&&
     parsed.Identity.OwnerResolution===(expected?'expected_pid_verified':'resolved_at_reader_start')&&
     parsed.Identity.ExecutableSha256===selection.ExecutableSha256&&BigInt('0x'+parsed.Identity.RootHandle)===BigInt('0x'+selection.RootHandle))report=parsed;
   else reason='invalid_report';}catch{reason='invalid_report';}}
  else reason??=launchError?'launch_failed':'reader_unavailable';
  // Sanitized unavailable reports are useful even when reader exits nonzero.
  if(!report&&exited?.code===1&&!reason?.includes('limit')){try{const r=JSON.parse(output);if(validReport(r)&&r.Status==='unavailable')report=r;}catch{}}
  return {status:!reason&&report?.Status==='observed'?'observed':'unavailable',reason,report,
   child_pid:child.pid??null,child_exit:exited,cleanup_resolved:!!exited,stdout_bytes:bytes,stderr_bytes:stderrBytes,
   input_authority:false,provider_calls:0};
 }catch{await drainOwnedChild();return {status:'unavailable',reason:'driver_failed',child_pid:child?.pid??null,child_exit:exited,cleanup_resolved:!!exited,input_authority:false,provider_calls:0};}
 finally{clearTimeout(timer);child?.stdin.destroy();child?.stdout.destroy();child?.stderr.destroy();child?.unref();}
}
export async function runPdfObservation(manifestFile,selectionFile,outputDirectory,{io=fs,collect=collectOnce}={}){
 const manifest=JSON.parse(await io.readFile(manifestFile,'utf8')),selection=JSON.parse(await io.readFile(selectionFile,'utf8'));
 if(manifest.schema!=='operator.pdf-observer-seal.v1'||!Array.isArray(manifest.payload)||manifest.payload.length!==4)throw Error('manifest_invalid');
 const executable=path.resolve(manifest.executable),base=executable.replace(/\.exe$/i,'');
 if(base===executable||JSON.stringify(manifest.payload.map(f=>path.resolve(f.path)).sort())!==JSON.stringify([base+'.exe',base+'.dll',base+'.deps.json',base+'.runtimeconfig.json'].sort()))throw Error('payload_composition_invalid');
 if(selection.ExecutablePath!==manifest.target.executable_path||selection.ExecutableSha256!==manifest.target.executable_sha256||selection.ExpectedPdfSha256!==manifest.target.synthetic_pdf_sha256)throw Error('selected_target_not_sealed');
 for(const file of manifest.payload)if(hash(await io.readFile(file.path))!==file.sha256)throw Error('payload_mismatch');
 if(!manifest.payload.some(f=>f.path===manifest.executable))throw Error('executable_unsealed');
 if(hash(await io.readFile(selection.ExecutablePath))!==selection.ExecutableSha256||hash(await io.readFile(selection.ExpectedPdfPath))!==selection.ExpectedPdfSha256)throw Error('selected_file_mismatch');
 // New evidence directory only. No overwrite and no recursive adoption.
 await io.mkdir(outputDirectory);
 const result=await collect(manifest.executable,selection);
 await io.writeFile(path.join(outputDirectory,'observation.json'),JSON.stringify(result,null,2),{flag:'wx'});
 return result;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv[2]!=='--approved-read-only-pdf-survey'||process.argv.length!==6)throw Error('Separately coordinated read-only PDF interval, manifest, selection and NEW output directory required');
 const result=await runPdfObservation(...process.argv.slice(3));
 console.log(JSON.stringify({status:result.status,reason:result.reason,cleanup_resolved:result.cleanup_resolved}));
 if(result.status!=='observed')process.exitCode=1;
}
