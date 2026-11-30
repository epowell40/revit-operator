import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createDesktopDeliveryObligation, type DeliveryHost} from '../src/verification/desktop_delivery_obligation.js';

function fixture() {
 const binding={assignment_id:'task',session_id:'session',run_id:'run',generation:1};
 const bytes=new TextEncoder().encode('same bytes can have a new genuine save');
 const file={path:'C:/output/checked.pdf',size:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')};
 const intent={from:'owner@example.test',to:['owner@example.test'],cc:[],bcc:[],subject:'Reviewed',body:'Both outputs checked.',
  artifacts:[{role:'checked_markup',path:file.path,filename:'checked.pdf'}]};
 const observation={binding:{...binding},save_id:'save-current',read_id:'reopen-current',editor_revision:'editor-2',save_sequence:5,read_sequence:6,
  save_completed:true,editor_modified:false,pending_dialog:false,content_verified:true,saved:{...file},reopened:{...file},bytes};
 const draft={binding:{...binding},draft_id:'draft',revision:'draft-2',from:intent.from,to:[...intent.to],cc:[],bcc:[],subject:intent.subject,body:intent.body,
  attachments:[{filename:'checked.pdf',sha256:file.sha256,size:file.size}]};
 let sends=0,controlReads=0;
 const host:DeliveryHost={artifactPathKey:p=>p,assertCurrentControl:async b=>{assert.deepEqual(b,binding);controlReads++;},
  observeSavedArtifact:async()=>observation,observeDraft:async()=>draft,
  compareAndSend:async(expected,artifacts,b)=>{assert.deepEqual(expected,draft);assert.deepEqual(b,binding);
   assert.deepEqual(artifacts,[{...file,save_id:observation.save_id,editor_revision:observation.editor_revision}]);sends++;return {message_id:'sent-1'};},
  observeDeliveredMessage:async()=>({...draft,message_id:'sent-1'})};
 return {binding,intent,observation,draft,host,create:()=>createDesktopDeliveryObligation(binding,intent,host),sends:()=>sends,controlReads:()=>controlReads};
}

test('same bytes with positive current save/reopen evidence can send once; independent receipt alone completes delivery',async()=>{
 const f=fixture(),delivery=f.create();
 assert.equal(delivery.status().delivery_verified,false);
 assert.deepEqual(await delivery.deliver(),{message_id:'sent-1',delivery_verified:false});
 assert.equal(f.sends(),1);assert.equal(f.controlReads(),2);
 assert.equal(delivery.status().state,'sent_unverified');
 await assert.rejects(delivery.deliver(),/already_started/);
 assert.deepEqual(await delivery.verifyDelivery(),{message_id:'sent-1',delivery_verified:true});
 assert.equal(f.sends(),1);
});
for(const [name,edit] of Object.entries({
 'pre-existing digest only':(f:ReturnType<typeof fixture>)=>{f.host.observeSavedArtifact=async()=>null;},
 'pending overwrite':(f:ReturnType<typeof fixture>)=>{f.observation.pending_dialog=true;},
 'unsaved editor':(f:ReturnType<typeof fixture>)=>{f.observation.editor_modified=true;},
 'uncompleted save':(f:ReturnType<typeof fixture>)=>{f.observation.save_completed=false;},
 'unverified content':(f:ReturnType<typeof fixture>)=>{f.observation.content_verified=false;},
 'old run':(f:ReturnType<typeof fixture>)=>{f.observation.binding.run_id='old';},
 'old generation':(f:ReturnType<typeof fixture>)=>{f.observation.binding.generation=2;},
 'old read':(f:ReturnType<typeof fixture>)=>{f.observation.read_sequence=4;},
 'same save/read receipt':(f:ReturnType<typeof fixture>)=>{f.observation.read_id=f.observation.save_id;},
 'missing revision':(f:ReturnType<typeof fixture>)=>{f.observation.editor_revision='';},
 'different bytes':(f:ReturnType<typeof fixture>)=>{f.observation.bytes=new TextEncoder().encode('stale');},
 'different saved target':(f:ReturnType<typeof fixture>)=>{f.observation.saved.path='C:/other.pdf';}
}))test(`current-artifact gate rejects ${name} before draft/send`,async()=>{
 const f=fixture();edit(f);let drafts=0;f.host.observeDraft=async()=>{drafts++;return f.draft;};
 const delivery=f.create();await assert.rejects(delivery.deliver(),/current_save_and_readback/);
 assert.equal(drafts,0);assert.equal(f.sends(),0);assert.equal(delivery.status().delivery_verified,false);
});
for(const field of ['subject','body','from','to','cc','bcc','attachments','binding'] as const)
test(`exact draft gate rejects changed ${field}`,async()=>{
 const f=fixture();if(field==='binding')f.draft.binding.session_id='other';
 else if(field==='attachments')f.draft.attachments[0]!.sha256='a'.repeat(64);
 else if(['to','cc','bcc'].includes(field))(f.draft as any)[field]=['third@example.test'];
 else (f.draft as any)[field]='changed';
 await assert.rejects(f.create().deliver(),/draft_mismatch/);assert.equal(f.sends(),0);
});
test('Pause after readback prevents dispatch; unknown send cannot automatically retry',async()=>{
 const f=fixture();let controls=0;f.host.assertCurrentControl=async()=>{if(++controls===2)throw Error('paused');};
 await assert.rejects(f.create().deliver(),/paused/);assert.equal(f.sends(),0);
 const g=fixture();let attempts=0;g.host.compareAndSend=async()=>{attempts++;throw Error('transport after admission');};
 const delivery=g.create();await assert.rejects(delivery.deliver(),/transport/);
 assert.equal(delivery.status().state,'unknown');await assert.rejects(delivery.deliver(),/already_started/);assert.equal(attempts,1);
});
test('concurrent attempts cannot duplicate send',async()=>{
 const f=fixture();let release!:()=>void;const barrier=new Promise<void>(r=>{release=r;});
 const compare=f.host.compareAndSend;f.host.compareAndSend=async(...args)=>{await barrier;return compare(...args);};
 const d=f.create(),first=d.deliver();await assert.rejects(d.deliver(),/already_started/);release();await first;assert.equal(f.sends(),1);
});
test('host compare-and-send rejects draft/editor changes after readback, before any send',async()=>{
 for(const changed of ['draft','editor']) {
  const f=fixture();let sendInputs=0;
  f.host.compareAndSend=async(expected,artifacts)=>{
   const currentDraftRevision=changed==='draft'?'new-draft':f.draft.revision;
   const currentEditorRevision=changed==='editor'?'new-unsaved-edit':f.observation.editor_revision;
   if(expected.revision!==currentDraftRevision||artifacts[0]!.editor_revision!==currentEditorRevision)throw Error('dispatch_compare_failed');
   sendInputs++;return {message_id:'sent'};
  };
  const d=f.create();await assert.rejects(d.deliver(),/dispatch_compare_failed/);assert.equal(sendInputs,0);
  assert.equal(d.status().delivery_verified,false);await assert.rejects(d.deliver(),/already_started/);
 }
});
test('two declared artifacts must both have current save/readback before any draft dispatch',async()=>{
 const f=fixture();f.intent.artifacts.push({role:'drawing',path:'C:/output/drawing.pdf',filename:'drawing.pdf'});
 const observe=f.host.observeSavedArtifact;f.host.observeSavedArtifact=async(a,b)=>a.role==='drawing'?null:observe(a,b);
 await assert.rejects(f.create().deliver(),/current_save_and_readback/);assert.equal(f.sends(),0);
});
test('send receipt is not delivery proof; stale received attachment or wrong message keeps obligation open',async()=>{
 const f=fixture(),d=f.create();await d.deliver();
 f.host.observeDeliveredMessage=async()=>({...f.draft,message_id:'old-message'});
 await assert.rejects(d.verifyDelivery(),/received_content/);assert.equal(d.status().state,'sent_unverified');
 f.host.observeDeliveredMessage=async()=>({...f.draft,message_id:'sent-1',attachments:[]});
 await assert.rejects(d.verifyDelivery(),/received_content/);assert.equal(d.status().delivery_verified,false);
});
test('path identity follows trusted host case policy, not the backend OS',async()=>{
 const sensitive=fixture();sensitive.observation.reopened.path='C:/output/CHECKED.pdf';
 await assert.rejects(sensitive.create().deliver(),/current_save_and_readback/);assert.equal(sensitive.sends(),0);
 const windows=fixture();windows.host.artifactPathKey=p=>p.replaceAll('\\','/').toLowerCase();
 windows.observation.reopened.path='C:\\output\\CHECKED.pdf';await windows.create().deliver();assert.equal(windows.sends(),1);
 const missing=fixture();missing.host.artifactPathKey=()=>'';assert.throws(()=>missing.create(),/path_identity_required/);
});
