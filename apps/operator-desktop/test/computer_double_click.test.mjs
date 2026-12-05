import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('actual double-click action keeps gesture timing after slow authorization',{skip:process.platform!=='win32'},()=>{
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./computer_double_click.test.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PASS actual double-click clause/);
});
test('actual C# double-click payload retains partial counts and exact button release',{skip:process.platform!=='win32'},()=>{
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./computer_double_click_payload.test.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PASS actual double-click payload/);
});
