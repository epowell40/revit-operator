import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('actual drag emits mouse motion with guards and cleanup',{skip:process.platform!=='win32'},()=>{
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./computer_drag_motion.test.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PASS actual generic drag motion/);
});
test('actual Windows motion payload uses virtual coordinates and checks accepted count',{skip:process.platform!=='win32'},()=>{
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fileURLToPath(new URL('./computer_motion_payload.test.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/PASS actual C# motion payload/);
});
