import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import test from 'node:test';
import { listCachedGoals, listCachedGoalSteps, observeListedGoal, resetGoalListCaches } from '../src/goals/list_cache.js';
import { goalCandidateStepsForSessions, listGoalCandidatesForSessions, __testOnlyResetGoalListCache } from '../src/goals/service.js';
import { listTaskNavigationAsync } from '../src/assignments/task_navigation.js';
import { runWithRequestContext } from '../src/request_context.js';
import { createOperatorBackendAuth } from '../src/operator_backend_auth.js';
import { __closeForTests } from '../src/memory/sqlite_store.js';

const entry=(id:string,updated_at='2026-01-01T00:00:00Z')=>({id,updated_at,related_session_id:'own'});
test('the async navigator yields to queued work before completing a cold scan, even without candidate sessions',async()=>{
  const prior=process.env.OPERATOR_WORKSPACE_ROOT;
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'navigation-cold-'));
  process.env.OPERATOR_WORKSPACE_ROOT=root;
  try{
    const folder=path.join(root,'artifacts','goals');
    for(const id of ['a','b','c']){
      const dir=path.join(folder,id);fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,'goal.json'),JSON.stringify({...entry(id),related_session_id:null}));
    }
    let reads=0,observed=0;
    const original=fs.readFileSync;
    try{
      fs.readFileSync=((...args:Parameters<typeof original>)=>{
        const file=args[0];
        if(typeof file==='string' && file.startsWith(folder+path.sep) && file.endsWith(path.sep+'goal.json')){
          if(++reads===1)setImmediate(()=>{observed=reads;});
        }
        return original(...args);
      }) as typeof original;
      const page=await runWithRequestContext({operator_backend_auth:createOperatorBackendAuth('shared_token','fixture')},
        ()=>listTaskNavigationAsync());
      assert.equal(page.loading,false);assert.deepEqual(page.tasks,[]);
      assert.equal(reads,3);assert.equal(observed,1);
    }finally{fs.readFileSync=original;}
  }finally{
    __closeForTests();__testOnlyResetGoalListCache();
    if(prior===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;else process.env.OPERATOR_WORKSPACE_ROOT=prior;
  }
});
function directory(){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'listing-'));
  for(const id of ['a','b','c'])fs.mkdirSync(path.join(root,id));
  return root;
}
test('cold listing yields between attempts and never skips unreadable records on a future request',()=>{
  resetGoalListCaches();
  const root=directory(),read:string[]=[];
  const steps=listCachedGoalSteps(root,id=>{read.push(id);return id==='b'?null:entry(id);});
  for(let n=1;n<=3;n++){assert.equal(steps.next().done,false);assert.equal(read.length,n);}
  assert.deepEqual(steps.next(),{done:true,value:[entry('c'),entry('a')]});
  const later:string[]=[];
  assert.deepEqual(listCachedGoals(root,id=>{later.push(id);return entry(id);}),[entry('c'),entry('b'),entry('a')]);
  assert.deepEqual(later,['b']);
  const cached=listCachedGoalSteps(root,()=>assert.fail('cold read on a populated cache'));
  assert.equal(cached.next().done,true);
});
test('interleaved readers share completed work without overwriting a newly observed journal',()=>{
  resetGoalListCaches();
  const root=directory(),seen:string[]=[];
  const read=(id:string)=>{seen.push(id);return entry(id);};
  const first=listCachedGoalSteps(root,read);
  assert.equal(first.next().done,false);
  const changed=['a','b','c'].find(id=>!seen.includes(id))!;
  const fresh=entry(changed,'2026-02-01T00:00:00Z');
  observeListedGoal(root,fresh);
  const expected=listCachedGoals(root,read);
  assert.deepEqual(expected[0],fresh);
  assert.deepEqual(first.next(),{done:true,value:expected});
  assert.equal(seen.length,2);assert.equal(new Set(seen).size,2);assert(!seen.includes(changed));
});
test('navigation discovery preserves backup recovery, ownership filtering, metadata and timestamp order',()=>{
  const original=process.env.OPERATOR_WORKSPACE_ROOT;
  process.env.OPERATOR_WORKSPACE_ROOT=fs.mkdtempSync(path.join(os.tmpdir(),'navigation-'));
  try{
    const folder=path.join(process.env.OPERATOR_WORKSPACE_ROOT,'artifacts','goals');
    for(const id of ['a','b','c']){
      const dir=path.join(folder,id);fs.mkdirSync(dir,{recursive:true});
      const p=path.join(dir,'goal.json'),row={...entry(id),related_session_id:id==='a'?'foreign':'own',history:'private'};
      fs.writeFileSync(p,id==='c'?'{':JSON.stringify(row));
      if(id==='c')fs.writeFileSync(p+'.previous',JSON.stringify(row));
    }
    const owns=(id:string)=>id==='own';
    const steps=goalCandidateStepsForSessions(owns);let result=steps.next(),yields=0;
    while(!result.done){yields++;result=steps.next();}
    assert.equal(yields,3);assert.deepEqual(result.value,[entry('c'),entry('b')]);
    __testOnlyResetGoalListCache();assert.deepEqual(listGoalCandidatesForSessions(owns),result.value);
  }finally{
    __testOnlyResetGoalListCache();
    if(original===undefined)delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT=original;
  }
});
