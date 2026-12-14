import assert from "node:assert/strict";
import {test} from "node:test";
import {appliancePrecedent,applianceUse,type ApplianceSample,type ApplianceQuestion} from "../src/equipment/appliance_service.js";

const identity={category:"Specialty Equipment",family:"Temperature Control Unit",type:"Model 20",description:"Warming cabinet, dual"};
function example(i:number):ApplianceSample{
  return {key:"unit-"+i,space:"building/room-"+i,level:"North",identity,markers:[
    {id:"outlet-"+i,kind:"duplex",alongIn:i,normalIn:-2,facing:1,affIn:44,exclusive:true}
  ]};
}
const q:ApplianceQuestion={target:{key:"current",space:"building/room-B",level:"South",identity},
  occupied:false,service:"unknown",examples:[1,2,3].map(example)};
test("equipment function can come from a description without interpreting copied type comments",()=>{
  assert.equal(applianceUse(identity),"warming cabinet");
  assert.equal(applianceUse({...identity,description:"UC refrig, pharmacy"}),"cold storage");
  assert.equal(applianceUse({...identity,description:"Med dispensing unit"}),"medication dispenser");
  for(const desc of ["Warming cabinet bracket","Refrigerator water filter","ICE / WATER cup disp","mobile office printer",
    "heating pad","unpowered cold storage","cover for microwave","microwave and fridge","refrigerator, no power"]){
    assert.equal(applianceUse({...identity,description:desc}),null);
  }
  assert.equal(applianceUse({...identity,category:"Casework"}),null);
});
test("transfer is unit-specific and never implies an electrical configuration",()=>{
  const m=appliancePrecedent(q)!;
  assert.equal(m.observedRooms,3);
  assert.deepEqual(m.point,{kind:"duplex",alongIn:2,affIn:44,hint:"unknown"});
  for(const service of ["none","conflict","direct"] as const)
    assert.equal(appliancePrecedent({...q,service}),null);
  assert.equal(appliancePrecedent({...q,occupied:true}),null);
  assert.equal(appliancePrecedent({...q,target:{...q.target,identity:{...identity,type:"Another"}}}),null);
});
test("count empty observations and reject duplicates, target data and shared marker evidence",()=>{
  const ask=(...examples:ApplianceSample[])=>appliancePrecedent({...q,examples});
  const missing={...example(4),markers:[]};
  assert.equal(ask(...q.examples,missing)?.observedRooms,4);
  assert.equal(ask(...q.examples,missing,{...example(5),markers:[]}),null);
  assert.equal(ask(example(1),example(2),{...example(3),markers:example(1).markers}),null);
  assert.equal(ask(example(1),example(2),{...example(3),space:example(1).space}),null);
  assert.throws(()=>ask(example(1),example(1)),/Duplicate/);
  assert.throws(()=>ask({...example(2),level:" south "}),/independent/);
  assert.throws(()=>ask({...example(2),space:"building/ROOM-b"}),/independent/);
});
test("an opposed, reserved, distant or mixed-height plate cannot silently complete a profile",()=>{
  const ex=example(3);
  for(const changes of [{facing:-1},{alongIn:17},{affIn:24},{exclusive:false},{normalIn:-10}]){
    assert.equal(appliancePrecedent({...q,examples:[example(1),example(2),
      {...ex,markers:[{...ex.markers[0]!,...changes}]}]}),null);
  }
});
