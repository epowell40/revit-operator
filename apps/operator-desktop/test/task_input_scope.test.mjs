import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createTaskInputScope} from '../task_input_scope.mjs';
function fixture(){
 const binding={assignment_id:'task',session_id:'session',run_id:'run',generation:1};
 const window={root_handle:'0x10',process_id:20,process_epoch:'created-1',window_epoch:'window-1',document_id:'work-draft',input_mode:'raw'};
 const held={...window,root_handle:'0x11',document_id:'held-mail'};
 const scope={binding,revision:1,windows:[window],protected_windows:[held]};
 const captured={binding,scope_revision:1,layout_id:'3520x1080-dpi100-origin0',capture_id:'capture1',scope_complete:true,windows:[window],image:'fresh-pixels'};
 const observed={...captured,target:window,hit_chain:[window],foreground:window,focus_root:window,entire_drag_path_in_scope:true};
 let dispatched=0,controls=0;
 const host={assertCurrentControl:async()=>{controls++;},captureScoped:async()=>captured,observeInputTarget:async()=>observed,
  dispatchIfUnchanged:async expected=>{assert.equal(expected.observation.capture_id,'capture1');dispatched++;return {dispatched:true};}};
 return {scope,captured,observed,window,held,host,create:()=>createTaskInputScope(scope,host),dispatched:()=>dispatched,controls:()=>controls};
}
test('only host-issued observed targets can dispatch; image unchanged and token single use',async()=>{
 const f=fixture(),input=f.create(),capture=await input.capture();assert.equal(capture.image,'fresh-pixels');
 await input.dispatch({type:'click',x:20,y:30},capture.token,'0x10');assert.equal(f.dispatched(),1);
 await assert.rejects(input.dispatch({type:'click'},capture.token,'0x10'),/capture_required/);
 await assert.rejects(input.dispatch({type:'click'},{capture_id:'capture1'},'0x10'),/capture_required/);
});
for(const [name,edit] of Object.entries({
 'protected click':f=>{f.observed.target=f.held;},
 'protected child root':f=>{f.observed.hit_chain=[f.window,f.held];},
 'reused process id':f=>{f.observed.target={...f.window,process_epoch:'new-process'};},
 'reused HWND':f=>{f.observed.target={...f.window,window_epoch:'new-window'};},
 'old browser tab':f=>{f.observed.target={...f.window,document_id:'held-mail'};},
 'unknown target':f=>{f.observed.target=null;},
 'changed DPI/origin':f=>{f.observed.layout_id='new-layout';},
 'old screenshot':f=>{f.observed.capture_id='new-capture';},
 'changed task':f=>{f.observed.binding={...f.scope.binding,run_id:'other'};},
 'changed scope revision':f=>{f.observed.scope_revision=2;}
}))test(`point input rejects ${name} without dispatch`,async()=>{
 const f=fixture(),input=f.create(),capture=await input.capture();edit(f);
 await assert.rejects(input.dispatch({type:'click',x:20,y:30},capture.token,'0x10'),/task_input_scope_/);assert.equal(f.dispatched(),0);
});
test('keyboard focus, drag route, window cycling and unobserved launches fail closed',async()=>{
 for(const variant of ['focus','foreground','drag','switch','new-window']) {
  const f=fixture(),input=f.create(),capture=await input.capture();let action={type:'type',text:'hello'},target='0x10';
  if(variant==='focus')f.observed.focus_root=f.held;
  if(variant==='foreground')f.observed.foreground=f.held;
  if(variant==='drag'){action={type:'drag'};f.observed.entire_drag_path_in_scope=false;}
  if(variant==='switch')action={type:'keypress',keys:['ALT','TAB']};
  if(variant==='new-window')target='0x12';
  await assert.rejects(input.dispatch(action,capture.token,target),/task_input_scope_/);assert.equal(f.dispatched(),0);
 }
});
test('Pause or unknown-effect guard after observation prevents input',async()=>{
 const f=fixture(),input=f.create(),capture=await input.capture();let reads=0;
 f.host.assertCurrentControl=async()=>{if(++reads===2)throw Error('unknown_effect');};
 await assert.rejects(input.dispatch({type:'click'},capture.token,'0x10'),/unknown_effect/);assert.equal(f.dispatched(),0);
});
test('adapter atomic recheck failure consumes capture without retry or claiming no effect',async()=>{
 const f=fixture(),input=f.create(),capture=await input.capture();let calls=0;
 f.host.dispatchIfUnchanged=async()=>{calls++;throw Error('focus changed at OS dispatch');};
 await assert.rejects(input.dispatch({type:'type',text:'abc'},capture.token,'0x10'),/focus changed/);
 await assert.rejects(input.dispatch({type:'type',text:'abc'},capture.token,'0x10'),/capture_required/);assert.equal(calls,1);
});
test('unscoped screenshot or overlapping protected enrollment is rejected',async()=>{
 const f=fixture();f.scope.windows.push(f.held);assert.throws(()=>f.create(),/protected/);
 const g=fixture(),input=g.create();g.captured.windows.push(g.held);await assert.rejects(input.capture(),/capture_unscoped/);
});
test('retained pre-enforcement ordinary guards admit held-window metadata; scoped boundary denies it before dispatch',{skip:process.platform!=='win32'},async()=>{
 const replay=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('./task_input_scope_legacy_replay.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:10000});
 assert.equal(replay.status,0,replay.stderr);assert.deepEqual(JSON.parse(replay.stdout),{legacy_foreground_allowed:true,legacy_point_allowed:true,legacy_alias_token:'^{TAB}',input_sent:false});
 const f=fixture(),input=f.create(),capture=await input.capture();f.observed.target=f.held;f.observed.foreground=f.held;
 await assert.rejects(input.dispatch({type:'type',text:'never sent'},capture.token,'0x10'),/target_changed/);assert.equal(f.dispatched(),0);
});
test('handle aliases cannot bypass protection and a new capture invalidates old coordinates',async()=>{
 const f=fixture();f.scope.windows[0]={...f.held,root_handle:'0x0011'};assert.throws(()=>f.create(),/protected/);
 const g=fixture(),input=g.create(),old=await input.capture();await input.capture();
 await assert.rejects(input.dispatch({type:'click'},old.token,'0x10'),/capture_required/);assert.equal(g.dispatched(),0);
});
test('semantic-only target cannot bypass delivery checks through a raw click, text or shortcut',async()=>{
 const f=fixture();f.scope.windows[0].input_mode='semantic_only';const input=f.create(),capture=await input.capture();
 for(const action of [{type:'click',x:100,y:100},{type:'type',text:'send'},{type:'keypress',keys:['CTRL','ENTER']},{type:'drag'}])
  await assert.rejects(input.dispatch(action,capture.token,'0x10'),/semantic_adapter_required/);
 assert.equal(f.dispatched(),0);
});
test('actual mapper modifier aliases and encoded key tokens cannot bypass scoped switching',async()=>{
 for(const keys of [['CONTROL','TAB'],['control','shift','tab'],['CONTROL','PAGEUP'],['CONTROL','PAGEDOWN'],['CONTROL','PGUP'],['control','pgdn'],['^','{TAB}'],['{TAB}'],['CTRL','9'],['CONTROL','1'],['CTRL','P'],['COMMAND','TAB'],['CTRL','CONTROL','C'],['CTRL','C','TAB'],['CTRL'],['F6']]) {
  const f=fixture(),input=f.create(),capture=await input.capture();
  await assert.rejects(input.dispatch({type:'keypress',keys},capture.token,'0x10'),/task_input_scope_/,'unsafe keys '+keys.join('+'));
  assert.equal(f.dispatched(),0);
 }
});
test('supported editing/navigation aliases are normalized before dispatch using mapper vocabulary',async()=>{
 for(const [keys,expected] of [[['control','c'],['CTRL','C']],[['return'],['ENTER']],[['escape'],['ESC']],[['del'],['DELETE']],[['pgdn'],['PAGEDOWN']],[['shift','tab'],['SHIFT','TAB']]]) {
  const f=fixture(),input=f.create(),capture=await input.capture();let actual;
  f.host.dispatchIfUnchanged=async e=>{actual=e.action.keys;return {dispatched:true};};
  await input.dispatch({type:'keypress',keys},capture.token,'0x10');assert.deepEqual(actual,expected);
 }
});
