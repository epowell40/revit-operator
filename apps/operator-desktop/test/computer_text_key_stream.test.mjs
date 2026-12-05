import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
test('Windows SendKeys parser cannot turn literal paragraphs into Ctrl+Enter',{skip:process.platform!=='win32'},()=>{
 const p=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('./computer_text_key_stream.test.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(p.status,0,p.stdout+'\n'+p.stderr);
 assert.match(p.stdout,/PASS actual SendKeys key stream/);
 console.log(p.stdout.trim());
});
