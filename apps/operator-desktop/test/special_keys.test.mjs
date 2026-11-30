import test from 'node:test';
import assert from 'node:assert/strict';
import {desktopKeys,scopedKeys} from '../task_input_scope.mjs';
import {createGeneralDesktopInputAdapter,generalDesktopPolicy} from '../general_desktop_input.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('ordinary Windows and screenshot shortcuts normalize actual provider aliases',()=>{
 for(const [input,expected] of [
  [['WIN','TAB'],['WIN','TAB']], [['META','SHIFT','S'],['WIN','SHIFT','S']],
  [['WINDOWS','E'],['WIN','E']], [['SUPER'],['WIN']],
  [['PRINTSCREEN'],['PRINTSCREEN']], [['PRTSC'],['PRINTSCREEN']],
  [['Print'],['PRINTSCREEN']], [['ALT','Print'],['ALT','PRINTSCREEN']],
  [['ALT','PRTSCN'],['ALT','PRINTSCREEN']]
 ]) assert.deepEqual(desktopKeys(input),expected);
 for(const input of [['WIN','META','E'],['WIN','SHIFT'],['PRINTSCREEN','S'],['{PRTSC}']])
  assert.throws(()=>desktopKeys(input),/invalid_keys/);
});

test('actual keyboard INPUT payload has correct ABI and observes failed injection',{skip:process.platform!=='win32'},()=>{
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./computer_keyboard_payload.test.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PASS actual keyboard payload/);
});

test('strict scopes and restricted capture do not gain desktop shortcuts',()=>{
 for(const input of [['WIN','TAB'],['WIN'],['PRINTSCREEN'],['ALT','PRINTSCREEN'],['Print'],['ALT','Print']])
  assert.throws(()=>scopedKeys(input),/unscoped_switch/);
 const make=value=>createGeneralDesktopInputAdapter({policy:generalDesktopPolicy(JSON.stringify(value)),assertControl:async()=>{}});
 const ordinary=make({protected_roots:['0x99'],whole_desktop_capture:true});
 assert.deepEqual(ordinary.normalizeKeys(['META','SHIFT','S']),['WIN','SHIFT','S']);
 const restricted=make({whole_desktop_capture:false});
 for(const keys of [['PRINTSCREEN'],['Print'],['WIN','SHIFT','S']])assert.throws(()=>restricted.normalizeKeys(keys),/capture_required/);
 const scoped=make({allowed_roots:[{root_handle:'0x10',process_id:12}],whole_desktop_capture:true});
 for(const keys of [['WIN','TAB'],['PRINTSCREEN'],['Print']])assert.throws(()=>scoped.normalizeKeys(keys),/targeted_transition/);
});
