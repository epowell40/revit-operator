import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash,randomUUID} from 'node:crypto';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {runInNewContext} from 'node:vm';
import {launchOwnedScratch,scratchInputAdapter,closeOwnedScratch} from './support/owned_scratch_observer.mjs';
import {createDesktopInputAuthority} from '../desktop_input_authority.mjs';

// EXPLICIT LIVE SCRATCH TEST ONLY. Never invoked by node --test or a build.
// Requires a separately coordinated exclusive unpaid UI interval. No provider,
// backend, Revit, browser, PDF Studio, mail or existing-window attachment.
export async function runOwnedScratchUi(manifestFile,outputDirectory){
 const manifest=JSON.parse(await fs.readFile(manifestFile,'utf8'));
 // Atomic exclusive directory creation: parent must already exist. Reusing any
 // existing path (including an empty directory or symlink) refuses before launch.
 const output=path.resolve(outputDirectory);await fs.mkdir(output);
 const id=randomUUID(),binding={assignment_id:`scratch:${id}`,session_id:id,run_id:`scratch-run:${id}`,generation:1};
 const receipt={schema:'operator.unpaid-owned-scratch-ui.v1',started_at:new Date().toISOString(),binding,
  canonical_assignment:false,provider_calls:0,physical_capture_verified:false,steps:[],result:'unverified'};
 const authority=createDesktopInputAuthority({getCurrentBinding:()=>binding});
 let app,paused=false,spawns=0;
 try{
  app=await launchOwnedScratch(manifest,{onRevoked:()=>authority.revoke()});receipt.initial=app.initial;
  const adapter=await scratchInputAdapter({channel:app.channel,binding,assertControl:async()=>{if(paused)throw Error('host_fixture_paused');}});
  authority.enroll(binding,adapter,{revision:1,expires_at:Date.now()+120000});
  const server=await fs.readFile(new URL('../server.js',import.meta.url),'utf8');
  const start=server.indexOf('async function runDesktopScript(args,'),end=server.indexOf('\nfunction stripHtmlError',start);
  if(start<0||end<start)throw Error('actual_dispatcher_unavailable');
  const exec=promisify(execFile);
  const run=runInNewContext(server.slice(start,end)+';runDesktopScript',{
   desktopInputAuthority:authority,computerInputScopeBinding:()=>binding,computerState:{stopRequested:false},process,
   NATIVE_OWNED_INPUT_AUTHORITY:Symbol('unavailable-native'),computerControlIndicator:{inputStopEvent:()=>''},desktopReadinessObligation:()=>({filename:''}),
   POWERSHELL_BIN:'powershell.exe',DESKTOP_SCRIPT:fileURLToPath(new URL('../scripts/desktop.ps1',import.meta.url)),
   execFileAsync:async(file,args,options)=>{spawns++;return exec(file,args,{...options,timeout:20000});}
  });
  const capture=JSON.parse(await run(['-Action','screenshot']));
  await fs.writeFile(path.join(output,'own-window-rendered-preview.png'),Buffer.from(capture.imageBase64,'base64'),{flag:'wx'});
  receipt.steps.push({kind:'capture',capture_kind:capture.captureKind,physical_foreground_proof:false});
  // Fixed synthetic content only. No clipboard, file path, shortcut or Send.
  const text='Scratch scope A\nB';
  await run(['-Action','type','-TextBase64',Buffer.from(text).toString('base64')]);
  const typed=await app.channel.request('observe');
  const expected=createHash('sha256').update(text).digest('hex');
  if(typed.text_sha256!==expected)throw Error('scratch_text_readback_mismatch');
  receipt.steps.push({kind:'literal_readback',text_sha256:typed.text_sha256,document_revision:typed.document_revision});
  await run(['-Action','screenshot']);
  let denied=false;
  try{await run(['-Action','click','-X',String(typed.bounds.x+4),'-Y',String(typed.bounds.y+4),'-Button','left']);}
  catch(error){if(String(error).includes('OPERATOR_INPUT_SCOPE_DENIED'))denied=true;else throw error;}
  if(!denied)throw Error('outside_editor_was_not_denied');
  const afterDenied=await app.channel.request('observe');
  if(afterDenied.text_sha256!==expected||afterDenied.document_id!==typed.document_id)throw Error('negative_case_effect_unverified');
  receipt.steps.push({kind:'owned_toolbar_click_denied',text_unchanged:true});
  paused=true;authority.revoke();const before=spawns;
  try{await run(['-Action','type','-TextBase64','WA==']);throw Error('revoked_dispatch_accepted');}
  catch(error){if(!String(error).includes('enrollment_required'))throw error;}
  if(spawns!==before)throw Error('revoked_dispatch_spawned');
  receipt.steps.push({kind:'host_fixture_revocation',child_input_dispatches:0,canonical_pause_test:false});
  receipt.result='scratch_checks_passed_pending_independent_physical_and_lifecycle_review';
 }catch(error){receipt.error=String(error?.message||error).slice(0,1000);receipt.result='failed_or_unverified';if(error?.child_cleanup)receipt.child_close=error.child_cleanup;}
 finally{
  authority.revoke();
  if(app)receipt.child_close=await closeOwnedScratch(app);
  if(!receipt.child_close?.successful)receipt.result='failed_or_unverified';
  receipt.completed_at=new Date().toISOString();receipt.input_processes_started=spawns;
  await fs.writeFile(path.join(output,'scratch-ui-receipt.json'),JSON.stringify(receipt,null,2),{flag:'wx'});
 }
 return receipt;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv[2]!=='--approved-owned-scratch-ui'||process.argv.length!==5)throw Error('Explicit separately coordinated scratch UI interval and manifest/output paths required.');
 const result=await runOwnedScratchUi(process.argv[3],process.argv[4]);
 console.log(JSON.stringify({result:result.result,receipt:path.resolve(process.argv[4],'scratch-ui-receipt.json')}));
 if(result.result==='failed_or_unverified')process.exitCode=1;
}
