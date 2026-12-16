import {test} from "node:test";
import assert from "node:assert/strict";
import {type StorageExample, type StorageRequest} from "../src/equipment/paired_storage.js";

import {storageFrontage} from "../src/equipment/storage_frontage.js";
const target: StorageRequest={
  name:"Mobile Eq. Stor.", key:"empty", level:"other", area:240,
  hasSpecificService:false, reserved:false, furnished:false, entry:[[0,0]],
};
function peers(): StorageExample[] {
  return Array.from({length:6},(_,i)=>({
    name:"Equipment storage",key:"example"+i,level:String(i%2),area:160,
    marks:i===0 ? [] : [0,2.5,5,7.5].flatMap(x=>[18,44].map(aff=>({
      point:[x,i] as const, normal:[0,1] as const, aff,
    }))),
  }));
}
const row=(y:number,n=33,x=0)=>({stations:Array.from({length:n},(_,j)=>[x+j/3,y] as const)});


function sample(){
  return peers().map((ex,i)=>i===1||i===3?{...ex,marks:[...ex.marks,...ex.marks.map(p=>({...p,point:[p.point[0]+14,p.point[1]] as const}))]}:ex);
}
test("size conditional budget counts empty rooms, preserves entry and stays inside the observed envelope",()=>{
  const examples=sample(),runs=[row(4),row(14),row(20,24)];
  const assertSizes=(area:number)=>{
    const ask=(mode:"pooled"|"upper"|"larger")=>storageFrontage({...target,area},examples,runs,mode)!;
    const a=ask("pooled"),b=ask("larger"),c=ask("upper");
    assert.equal(a.pairs,a.budget.pairs);
    assert.equal(b.pairs,area<=160?a.pairs:c.pairs);
    assert.equal(b.areaQ3,160);
    assert.equal(b.budget.evidence.rooms,6);
    assert.equal(b.budget.evidence.requests,56);
    assert.ok(c.pairs>=a.pairs&&c.pairs<=a.pairs+2&&c.pairs<=7);
    assert.equal(b.unplaced,0);
  };
  assertSizes(115);assertSizes(160);assertSizes(186);assertSizes(340);
});
test("distribute on measured samples and abstain on occupied or furnished space",()=>{
  const runs=[row(0,37),row(10,19),row(15,2)];
  const r=storageFrontage(target,peers(),runs)!;
  assert.equal(r.stations.length,3);
  assert.ok(r.stations.every(v=>v.run!==2));
  const pts=r.stations.map(v=>runs[v.run]!.stations[v.index]!);
  for(const [i,p]of pts.entries())
    for(const q of [...target.entry,...pts.slice(0,i)])
      assert.ok(Math.hypot(p[0]-q[0],p[1]-q[1])>=2.6);
  assert.equal(storageFrontage({...target,furnished:true},peers(),runs),null);
  assert.equal(storageFrontage({...target,reserved:true},peers(),runs),null);
  assert.equal(storageFrontage({...target,hasSpecificService:true},peers(),runs),null);
  assert.equal(storageFrontage(target,peers(),[row(4,2)])?.unplaced,3);
});
test("failed sampling and floor identity checks leave no plan",()=>{
  assert.throws(()=>storageFrontage(target,peers(),[{stations:[[0,1],[1,1]]}]),/Split/);
  assert.throws(()=>storageFrontage(target,peers(),[{stations:[[0,1],[0,.8],[.2,.8]]}]),/Split/);
  assert.throws(()=>storageFrontage(target,[...peers(),{...peers()[0]!,level:" OTHER ",key:"a"}],[]),/distinct/);
});

test("a change in sample density cannot expand the supported endpoints",()=>{
  const short={stations:[0,.45,.9,1.35,1.8].map(x=>[x,10] as const)};
  const sampled=(step:number)=>[12,8].map((span,k)=>({
    stations:Array.from({length:Math.round(span/step)+1},(_,j)=>[j*step,8+10*k] as const)
  }));
  assert.equal(storageFrontage(target,peers(),[short])!.stations.length,0);
  const distribution=(step:number)=>storageFrontage(target,peers(),sampled(step))!.stations.map(i=>i.run);
  assert.deepEqual(distribution(.5),distribution(.25));
});
