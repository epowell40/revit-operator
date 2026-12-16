import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CANONICAL_NATIVE_TASK_GUIDANCE} from '../native_task_routing.mjs';

test('owner delegation distinguishes requested written questions from unrequested engineering design',async t=>{
 const text=CANONICAL_NATIVE_TASK_GUIDANCE;
 assert.match(text,/request is only to list missing inputs, write questions or record a follow-up/);
 assert.match(text,/do not turn the underlying unrequested design into an unfinished model-edit checklist item/);
 assert.match(text,/actual unfinished requested design.*source-linked checklist deferral/);
 assert.match(text,/written findings.*task result/);
 assert.match(text,/Never bypass a required-input stop or unknown-effect reconciliation/);
 // Check both assembled prompts, including text composed from shared modules.
 const dir=mkdtempSync(join(tmpdir(),'operator-instructions-'));
 const env={OPERATOR_DESKTOP_NO_LISTEN:'1',OPERATOR_WORKSPACE_ROOT:dir,LOCALAPPDATA:join(dir,'local')};
 for(const [key,value] of Object.entries(env)){
  const prior=process.env[key];process.env[key]=value;
  t.after(()=>{if(prior===undefined)delete process.env[key];else process.env[key]=prior;});
 }
 const {SAFETY_INSTRUCTIONS:instructions,INSPECTION_INSTRUCTIONS:inspection}=await import('../server.js');
 assert.ok(instructions.includes(CANONICAL_NATIVE_TASK_GUIDANCE));
 assert.match(inspection,/missing decision prevents actual requested model work/);
 assert.match(inspection,/written questions separate from edits/);
 assert.doesNotMatch(inspection,/For a missing decision affecting only part of a marked set/);
 assert.match(instructions,/missing decision prevents actual requested model work/);
 assert.doesNotMatch(instructions,/For a missing decision affecting only part of a marked set/,'later owner instruction must not restore unconditional deferral');
});
