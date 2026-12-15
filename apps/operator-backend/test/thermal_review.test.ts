import test from "node:test";
import assert from "node:assert/strict";
import { analyzeDesignStudy,designStudyGuidance } from "../src/design/study.js";

const call=(method:string,item:object):any=>(analyzeDesignStudy({method,items:[item]}) as any).rows[0];
const rooms=[
  {id:"hall",name:"Corridor",loops:[[0,0,8,0,8,20,0,20]],exposure:[],ahu:"A",smoke:"I"},
  {id:"station",name:"Care station",use:"nursing",disposition:"serve",priority:1,
    loops:[[8.4,3,15,3,15,12,8.4,12]],exposure:[],ahu:"A",smoke:"I"}
];
const optical={floor:"2",rooms,open:[["hall","station"]],shareMode:"open_bays"};
const plans=(patch:object={})=>call("zone_layout",{...optical,...patch});

test("conditioned open counters need evidence, field segregation and actual common frontage",()=>{
  assert.equal(plans().stats.zones,1);
  assert.match(plans().rows[0].basis,/open/);
  assert.equal(plans().rows[0].ttRoom,"station");
  for(const p of [{shareMode:"individual"},{shareMode:"like_use"},{open:[]},{separate:[["hall","station"]]}])
    assert.equal(plans(p).stats.zones,2);
  for(const p of [{exposure:[0]},{exposure:undefined},{ahu:"b"},{smoke:"II"},{department:"B"},
    {dedicated:true},{flow:"variable"},{pressure:"positive"},{hours:"24"},{loadClass:"critical"},
    {loops:[[10,3,17,3,17,12,10,12]]},{use:undefined}]){
    const q=plans({rooms:[rooms[0],{...rooms[1],...p}]});
    assert.equal(q.stats.zones,2,JSON.stringify(p));
  }
  assert.throws(()=>plans({shareMode:"individual",maxOpenBays:2}));
});

const roster=[
  {id:"a",name:"ICU",areaSqFt:175,exposure:[],department:"ICU",smoke:"A"},
  {id:"b",name:"Office",areaSqFt:182,exposure:[0,90],department:"admin",smoke:"B"},
  {id:"c",name:"Exam room",areaSqFt:166,exposure:[0],smoke:"A"},
  {id:"d",name:"Chase",areaSqFt:52,scope:"excluded"}
];
const zone=(id:string,rooms:string[])=>({id,rooms,ttRoom:rooms[0],sensors:1,terminals:1});
const audit=(zones:object[],more:object={})=>call("zone_review",{rooms:roster,zones,...more});
test("compare actual area, priority, corner and boundary performance independently of issued membership",()=>{
  const bad=audit([zone("group",["a","b","c"])],{separate:[["a","b"]],controlRange:[2,4]});
  assert.equal(bad.decision,"revise");
  for(const code of ["priority_shared","corner_shared","interior_perimeter","department","smoke","separation"])
    assert.equal(bad.stats.violationsByZone[code],1,code);
  assert.equal(bad.stats.unknownByZone.department,1);
  assert.equal(bad.stats.planningOnly.comparison,"below");
  const fair=audit([zone("a",["a"]),{...zone("b",["b"]),terminals:2},zone("c",["c"])],{controlRange:[2,3]});
  assert.equal(fair.decision,"checked_scope");
  assert.equal(fair.stats.surveyedControlSqFt,523);
  assert.equal(fair.stats.transmitters,3);
  assert.equal(fair.stats.terminals,4);
  assert.deepEqual(fair.stats.corners,{required:1,independent:1});
  assert.deepEqual(fair.stats.priority,{required:1,independent:1});
  assert.match(designStudyGuidance("Check our thermal zoning",true),/zone_review/);
});
test("unknown and omitted inputs cannot inflate successful checks",()=>{
  const sample=audit([zone("group",["a","c"])],{controlRange:[1,2]});
  assert.equal(sample.stats.unassigned,1);
  assert.equal(sample.stats.planningOnly.comparison,"scope_incomplete");
  assert.equal(sample.stats.corners.independent,0);
  const ev=roster.slice(0,2).map(r=>({...r,name:"OFFICE",smoke:undefined,exposure:undefined,department:undefined}));
  const unknown=audit([zone("z",["a","b"])],{rooms:ev,controlRange:[1,3]});
  assert.equal(unknown.decision,"review");
  assert.equal(unknown.stats.unknownByZone.smoke,1);
  assert.equal(unknown.stats.unknownExposure,2);
  assert.throws(()=>audit([zone("a",["a"]),zone("b",["a"])]));
  assert.throws(()=>audit([zone("b",["x"])]));
  assert.throws(()=>audit([],{controlRange:[4,2]}));
});

test("recovery sharing is opt-in and never overrides isolation, a corner or a service boundary",()=>{
  const rows=[0,1,2,3].map(i=>({id:"p"+i,name:"Prep and recovery",use:"recovery",disposition:"serve",
    loops:[[i*10,0,i*10+10,0,i*10+10,10,i*10,10]],exposure:[],ahu:"a",smoke:"s"}));
  const run=(max?:number,patch?:object)=>call("zone_layout",{floor:"2",rooms:rows.map((r,i)=>i===0?{...r,...patch}:r),
    maxRecoveryBays:max});
  assert.equal(run().stats.zones,4);
  assert.equal(run(2).stats.zones,2);
  assert.equal(run(4).stats.zones,1);
  assert.match(run(4).rows[0].review.join(" "),/pressures/);
  for(const patch of [{use:undefined},{ahu:undefined},{smoke:"B"},{dedicated:true},{exposure:[0,90]},
    {department:"B"},{pressure:"negative"},{use:"isolation"},{name:"PACU phase II"}])
    assert.equal(run(4,patch).stats.zones,2);
  const independent=call("zone_layout",{floor:"1",rooms:rows.map(({use,disposition,...r})=>r),maxRecoveryBays:4});
  assert.equal(independent.stats.zones,4);
});
