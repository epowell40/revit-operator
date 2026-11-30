import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
const exec=promisify(execFile);

test('actual bounded owner observer with OS spies: dialog, missing/reused/foreign roots, cycles and bounds', {skip:process.platform!=='win32'}, async()=>{
 const {stdout}=await exec('pwsh',['-NoProfile','-File',fileURLToPath(new URL('./desktop_owner_chain_driver.ps1',import.meta.url))]);
 const results=JSON.parse(stdout),byName=Object.fromEntries(results.map(r=>[r.name,r]));
 assert.equal(results.length,9);
 for(const r of results){assert.equal(r.os_reads,false);assert.equal(r.os_input_sent,false);assert.equal(r.audit_passed,true);assert(r.reads<30);}
 assert.deepEqual(byName.unowned.result,{available:true,roots:[],reason:null});
 assert.deepEqual(byName.dialog.result.roots.map(r=>[r.handle,r.processId]),[['0x20',12],['0x30',12]]);
 assert.equal(byName.dialog.result.available,true);
 assert.equal(byName.foreign.result.roots[0].processId,99,'observation retains foreign PID; policy must deny it');
 for(const [name,reason] of [['disappeared','owner_unavailable'],['cycle','owner_cycle'],['changed','owner_changed'],['wrong-initial-pid','owner_changed'],['error','owner_unavailable'],['bound','owner_bound']]) {
  assert.deepEqual(byName[name].result,{available:false,roots:[],reason});
 }
});
