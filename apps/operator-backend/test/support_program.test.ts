import assert from "node:assert/strict";
import {test} from "node:test";
import {supportProgram, supportUse, type SupportExample, type SupportTarget} from "../src/equipment/support_program.js";
import {generalPowerGuidance} from "../src/equipment/general_power.js";

const target: SupportTarget = {key:"target", name:"Elec. RM", areaFt2:110, level:"C", occupiedOrReserved:false};
const sample = (key:string, size=2, name="Electrical") : SupportExample => ({
  key, level:key[0]!, areaFt2:126, name, complete:true,
  marks:Array.from({length:size},(_,i) => ({id:key+"-"+i,kind:"lowDuplex",hint:i===0?"emergency":"normal"}))
});
const a = sample("a1"), b = sample("b1");
test("resolve enlarged plans and count a repeated mix independently of symbol order",()=>{
  const result = supportProgram(target,[a,{...b,marks:[...b.marks].reverse()}]);
  assert.deepEqual(result,{use:"distribution",count:2, mix:"emergency/normal",comparable:2,unresolved:0,
    samples:["a1","b1"],levels:2,disposition:"coordination-only"});
  assert.match(generalPowerGuidance("Draft power for the electrical rooms"),/enlarged plans/i);
  assert.equal(generalPowerGuidance("Edit the electrical diagram title"),"");
});
test("floor and detail identity matter",()=>{
  assert.throws(()=>supportProgram(target,[a,{...b,level:" c "}]), /target/);
  assert.throws(()=>supportProgram(target,[a,{...b,key:"TARGET"}]), /target/);
  assert.throws(()=>supportProgram(target,[a,a]), /repeated/);
  assert.throws(()=>supportProgram(target,[a,{...b,marks:a.marks}]), /duplicated/);
  assert.throws(()=>supportProgram({...target,areaFt2:NaN},[a,b]), /size/);
  assert.equal(supportProgram(target,[a,sample("a2")]),null);
});
test("retain negative examples and distinguish incomplete callouts from known zeros",()=>{
  const zero = sample("d1",0);
  assert.equal(supportProgram(target,[a,b,zero,sample("e1",0)]),null);
  assert.equal(supportProgram(target,[a,b,zero,{...sample("e1",0),complete:false}])?.unresolved,1);
  assert.equal(supportProgram(target,[a,b,{...zero,complete:false},{...sample("e1"),complete:false}]),null);
  assert.equal(supportProgram(target,[a,{...b,complete:false}]),null);
  assert.equal(supportProgram(target,[a,{...b,areaFt2:40}]),null);
  assert.equal(supportProgram(target,[a,{...b,marks:b.marks.map(m=>({...m,kind:"other"}))}]),null);
});
test("source disagreement cannot turn into an inferred branch",()=>{
  const conflict = {...b,marks:b.marks.map(m=>({...m,hint:"normal" as const}))};
  assert.equal(supportProgram(target,[a,conflict])?.mix,null);
  assert.equal(supportProgram({...target,occupiedOrReserved:true},[a,b]),null);
  for (const n of ["Main Electrical", "Electrical Equipment", "UPS","BDA EQUIPMENT FUTURE",
      "Emergency electrical", "Elec Kitchen","Electrical / Data","Fire Pump","SERVER","FACP ACCESS"]) {
    assert.equal(supportUse(n),null);
  }
  const alarm = {...target,areaFt2:32,name:"FIRE ALARM RM."};
  const radio = {...target,areaFt2:32,name:"B.D.A."};
  const controls = [a,b].map(r=>({...sample(r.key,1,"FACP"),areaFt2:24}));
  assert.equal(supportProgram(alarm,controls)?.count,1);
  assert.equal(supportProgram(radio,controls),null);
  assert.equal(supportUse("ERRCS CLOSET"),"radio");
  assert.equal(supportUse("ERCES room"),"radio");
});
