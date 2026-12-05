// Standard disposable backend validation lane. Logs and an exact deduplicated
// archive survive; expanded source/build copies are retired on normal exit,
// including a failing test. Installed runtime directories are never targets.
import fs from 'node:fs';import path from 'node:path';import {execFileSync} from 'node:child_process';import {fileURLToPath} from 'node:url';import assert from 'node:assert/strict';
import {withValidationStage} from './development-validation-stage.mjs';
export async function runBackendValidation(config,{run=execFileSync}={}){
 const {root,source,dependencies,node,tests}=config;
 for(const p of [root,source,dependencies,node])assert(typeof p==='string'&&path.isAbsolute(p),'Explicit absolute paths required');
 assert(Array.isArray(tests)&&tests.length>0&&tests.every(t=>/^test\/[A-Za-z0-9_./-]+\.test\.ts$/.test(t)&&!t.split('/').includes('..')),'Exact source test files required');
 assert(path.resolve(root)!==path.resolve(source)&&!path.resolve(source).startsWith(path.resolve(root)+path.sep)&&!path.resolve(root).startsWith(path.resolve(source)+path.sep),'Validation root must be separate from source');
 fs.mkdirSync(root,{recursive:true});const id='validation-'+Date.now(),stage=path.join(root,id),archiveStore=path.join(root,'archive'),log=path.join(root,id+'.log');
 const inputs=['src','test','scripts','config','package.json','package-lock.json','tsconfig.json'].filter(name=>fs.existsSync(path.join(source,name)));
 const size=p=>{const s=fs.lstatSync(p);if(s.isSymbolicLink())return 0;return s.isDirectory()?fs.readdirSync(p).reduce((n,e)=>n+size(path.join(p,e)),0):s.size;};
 const estimatedBytes=inputs.reduce((n,e)=>n+size(path.join(source,e)),0)+1024**2;
 let exitCode=0;
 try{await withValidationStage({root,stage,archiveStore,estimatedBytes},async target=>{
  for(const name of inputs)fs.cpSync(path.join(source,name),path.join(target,name),{recursive:true,force:false,errorOnExist:true});
  const modules=path.join(target,'node_modules');fs.mkdirSync(modules);
  for(const e of fs.readdirSync(dependencies,{withFileTypes:true})){const from=path.join(dependencies,e.name),to=path.join(modules,e.name);if(fs.statSync(from).isDirectory())fs.symlinkSync(fs.realpathSync(from),to,'junction');else fs.copyFileSync(from,to,fs.constants.COPYFILE_EXCL);}
  const fd=fs.openSync(log,'wx');try{run(node,['--import','tsx','--test','--test-concurrency=2',...tests],{cwd:target,env:{...process.env,PATH:path.dirname(node)+path.delimiter+process.env.PATH},windowsHide:true,stdio:['ignore',fd,fd],timeout:600_000});}
  catch(error){if(error.signal||error.code==='ETIMEDOUT'||error.status==null)fs.writeFileSync(path.join(target,'.retain'),'Child completion uncertain; inspect exact child ownership before retiring.');throw error;}
  finally{fs.closeSync(fd);}
 });}catch(error){exitCode=1;fs.writeFileSync(path.join(root,id+'.failure.json'),JSON.stringify({error:String(error.message),stage,log,expanded_retained:fs.existsSync(stage)}),{flag:'wx'});}
 return{exitCode,log,stage,expanded_retained:fs.existsSync(stage),archiveStore};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const config=JSON.parse(fs.readFileSync(process.argv[2],'utf8')),result=await runBackendValidation(config);console.log(JSON.stringify(result));process.exitCode=result.exitCode;
}
