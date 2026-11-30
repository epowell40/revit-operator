import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

test('literal typing plans newlines without submitting keyboard chords', {skip:process.platform!=='win32'},()=>{
 const p=spawnSync('pwsh',['-NoProfile','-NonInteractive','-File',fileURLToPath(new URL('./computer_text.test.ps1',import.meta.url))],{encoding:'utf8',windowsHide:true,timeout:30000});
 assert.equal(p.status,0,p.stdout+'\n'+p.stderr);
 assert.match(p.stdout,/PASS literal newline/);
});
test('desktop type boundary uses literal sender with original input guards',()=>{
 const source=fs.readFileSync(new URL('../scripts/desktop.ps1',import.meta.url),'utf8');
 assert.match(source,/\. "\$PSScriptRoot\\computer_text\.ps1"/);
 const action=source.slice(source.indexOf('  "type" {'),source.indexOf('  "keypress" {'));
 assert.match(action,/Send-OperatorLiteralText -Text \$text -ValidateForeground \{ Assert-ForegroundInputAllowed \}/);
 assert.match(action,/\[System\.Windows\.Forms\.SendKeys\]::SendWait\(\$token\)/);
 assert.doesNotMatch(action,/GetTextElementEnumerator|SendWait\(\(Escape/);
});
