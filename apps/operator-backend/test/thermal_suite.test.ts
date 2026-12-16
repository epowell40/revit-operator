import assert from "node:assert/strict";
import test from "node:test";
import { suiteStudy } from "../src/design/suite.js";

function sample(){
  const room=(id:number,name:string,x:number,w:number)=>({
    id,number:"A"+id,name,department:"Patient Care",areaSqFt:w*8,
    ringsFt:[[[x,0],[x+w,0],[x+w,8],[x,8]]],edgeOwners:[[33,34,35,36]]
  });
  const door=(id:number,a:number,b:number,x:number)=>({
    id,type:25,category:"Doors",label:"Single leaf",description:"",parent:-1,
    position:[x,4,0],center:[x,4,3],facing:[1,0],joins:[a,b]
  });
  return {schema:"operator.space-survey.v1",source:14,phase:15,level:16,floorFt:0,
    focus:"call",screened:6,outside:41,excluded:0,restricted:false,
    rooms:[room(1,"PAT TLT",0,5),room(2,"ADA PATIENT ROOM",5.5,13)],
    adjacent:[{id:3,name:"CORRIDOR"}],instances:[door(101,1,2,5.25),door(102,2,3,18.75)]};
}
const result=(...surveys:unknown[])=>suiteStudy.calculate(suiteStudy.input.parse({surveys})).rows[0];
test("zone_suite gives a display cue while keeping toilet service open",()=>{
  const pair=sample();
  const original=structuredClone(pair);
  assert.deepEqual(result(pair),{
    room:"14:1",number:"A1",service:"unresolved",doors:1,door:"14:101",status:"display",displayWith:"14:2"
  });
  assert.deepEqual(pair,original);
});
test("zone_suite checks each end, isolation paths, use and both measured interiors",()=>{
  const pair=sample();
  for(const [q,status] of [
    [{adjacent:[{id:3,name:"ANTE ROOM"}]},"isolation"],
    [{rooms:[pair.rooms[0],{...pair.rooms[1],name:"AII Patient Room"}]},"isolation"],
    [{instances:[pair.instances[0],{...pair.instances[1],joins:[1,3]}]},"shared"],
    [{rooms:[{...pair.rooms[0],name:"STAFF TLT"},pair.rooms[1]]},"hold"],
    [{instances:[pair.instances[0],{...pair.instances[1],joins:null}]},"hold"],
    [{instances:[{...pair.instances[0],position:[3,3,0]},pair.instances[1]]},"hold"],
    [{excluded:1},"hold"]
  ] as const){
    const row=result({...pair,...q});
    assert.equal(row.status,status);
    assert.equal(row.service,"unresolved");
    assert.ok(!("displayWith" in row));
  }
});
test("zone_suite split reads require consistent and complete evidence",()=>{
  const pair=sample();
  const [wc,patient]=pair.rooms;
  const a={...pair,rooms:[wc],adjacent:[{id:2,name:patient.name}],instances:[pair.instances[0]]};
  const b={...pair,rooms:[patient],adjacent:[...pair.adjacent,{id:1,name:wc.name}]};
  assert.equal(result(a,b).status,"display");
  assert.equal(result(a).status,"hold");
  assert.equal(result(a,{...b,instances:b.instances.slice(1)}).status,"hold");
  for(const extra of [{source:1},{level:1},{phase:1},{floorFt:1},{focus:"data"},
    {focus:"all",outside:0,screened:0,restricted:true},
    {instances:[{...pair.instances[0],facing:[0,1]},pair.instances[1]]}
  ])assert.throws(()=>result(a,{...b,...extra}));
  assert.throws(()=>result(a,pair));
});
