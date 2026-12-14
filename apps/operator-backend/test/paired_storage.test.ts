import {test} from "node:test";
import assert from "node:assert/strict";
import {storageAllowance, storageSlots, type StorageExample, type StorageRequest} from "../src/equipment/paired_storage.js";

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

test("Pairing includes empty rooms and uses only independently observed floors and locations",()=>{
  const examples=peers(), a=storageAllowance(target,examples);
  assert.deepEqual(a,{
    low:18, high:44, pairs:3, pitch:3,
    evidence:{rooms:6,floors:2,pairedRooms:5,paired:20,requests:40,area:960,largest:8},
  });
  assert.deepEqual(storageAllowance(target,[...examples,{...examples[1],key:"empty"},
    {...examples[1],level:"other"}]),a);
  assert.equal(storageAllowance({...target,level:"0"},examples),null);
  assert.equal(storageAllowance(target,examples.slice(2)),null);
  assert.throws(()=>storageAllowance(target,[...examples,examples[1]]),/Repeated/);
  assert.equal(storageAllowance({...target,area:105},examples)?.pairs,3);
  assert.equal(storageAllowance({...target,entry:[]},examples)?.pairs,4);
});

test("Conflicting pairs, a single loaded example or opposing faces cannot establish the custom",()=>{
  const xs=peers();
  for (const p of xs.slice(1,4)) for (const q of p.marks) if(q.aff===44) q.aff=49;
  assert.equal(storageAllowance(target,xs),null);
  const ys=peers();
  for (const p of ys) for (const q of p.marks) if(q.aff===44) q.normal=[0,-1];
  assert.equal(storageAllowance(target,ys),null);
  assert.equal(storageAllowance(target,peers().map((s,i)=>i===1 ? s : {...s,marks:[]})),null);
  const zs=peers();
  zs[1].marks=[...zs[1].marks,zs[1].marks[0]];
  assert.throws(()=>storageAllowance(target,zs),/duplicate/);
});

test("An explicit design, plan reservation, furnished room or different purpose wins",()=>{
  for(const change of [{name:"Equipment repair"},{name:"General storage"},{area:520},{area:50},
    {reserved:true},{hasSpecificService:true},{furnished:true},{entry:[[2,0],[0,0]] as const}]){
    assert.equal(storageAllowance({...target,...change},peers()),null);
  }
  assert.throws(()=>storageAllowance({...target,area:NaN},peers()),/Missing/);
});

test("Both tiers use existing samples on clear runs and keep away from other stations",()=>{
  const runs=[row(0),row(9),row(4,2)];
  const q=storageSlots(target,peers(),runs);
  assert.equal(q.stations.length,3);
  assert.deepEqual(new Set(q.stations.map(p=>p.run)),new Set([0,1]));
  const xs=[...target.entry,...q.stations.map(p=>runs[p.run].stations[p.index])];
  for(const [i,p] of xs.entries()) for(const b of xs.slice(0,i))
    assert.ok(Math.hypot(p[0]-b[0],p[1]-b[1])>=2.6);
  assert.equal(storageSlots(target,peers(),[row(0,6),row(0,9)]).stations.length,0);
  assert.equal(storageSlots(target,peers(),[row(8,8)]).stations.length,1);
});

test("No bridging physical holes, corners or reversed station sequences",()=>{
  for(const stations of [[[0,0],[0,1]],[[0,0],[0,.3],[.1,.3]],[[0,0],[0,.4],[0,.3]]] as const)
    assert.throws(()=>storageSlots(target,peers(),[{stations}]),/Split/);
  assert.throws(()=>storageSlots(target,peers(),[{stations:[]}]),/Empty/);
});
