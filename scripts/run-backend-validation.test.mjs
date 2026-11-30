import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import path from 'node:path';import os from 'node:os';
import {runBackendValidation} from './run-backend-validation.mjs';
test('real validation producer always retires a normally exited source copy; uncertain child preserves it',async()=>{
 for(const kind of ['pass','failure','uncertain']){const base=fs.mkdtempSync(path.join(os.tmpdir(),'backend-validation-'));try{
  const source=path.join(base,'source'),dependencies=path.join(base,'deps'),root=path.join(base,'pool');fs.mkdirSync(source);fs.mkdirSync(dependencies);fs.mkdirSync(path.join(source,'test'));fs.writeFileSync(path.join(source,'test','sample.test.ts'),'synthetic test');
  await assert.rejects(runBackendValidation({root:path.join(source,'scripts','recursive-copy'),source,dependencies,node:process.execPath,tests:['test/sample.test.ts']},{run(){throw Error('must not launch');}}),/separate from source/);
  const result=await runBackendValidation({root,source,dependencies,node:process.execPath,tests:['test/sample.test.ts']},{run(_node,args,options){assert(args.includes('test/sample.test.ts'));assert(fs.existsSync(path.join(options.cwd,'test/sample.test.ts')));assert.equal(options.windowsHide,true);if(kind!=='pass')throw Object.assign(Error(kind),kind==='failure'?{status:1}:{code:'ETIMEDOUT',signal:'SIGTERM'});}});
  assert.equal(result.expanded_retained,kind==='uncertain');assert.equal(result.exitCode,kind==='pass'?0:1);assert(fs.existsSync(result.log));
 }finally{fs.rmSync(base,{recursive:true,force:true});}}
});
