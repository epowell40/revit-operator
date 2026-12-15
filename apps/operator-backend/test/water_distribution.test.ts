import {test} from "node:test";
import assert from "node:assert/strict";
import {designScope,analyzeDesignStudy} from "../src/design/study.js";
import {fixtureRegister,fixtureStudy} from "../src/distribution/fixtures.js";
import {reconcileFixtures,parseFixtureInches} from "../src/distribution/fixture_schedule.js";
import {design,waterLayout} from "../src/distribution/index.js";
import {parallelStudy} from "../src/distribution/parallel.js";
import {classify,type Request} from "../src/distribution/schema.js";

const row={designation:"P-A",ref:"local print",fixture:"sink",coldRoughIn:[.5],hotRoughIn:[.5]};
const m={source:0,id:11,typeId:1,class:"sink",type:"P-A",designation:"P-A",originFt:[0,0,0],
  facingXY:[1,0],side:"front",roomKey:"1/A",roomBasis:"side_probe",coldPort:{id:"0/11/1",pointFt:[0,0,1]}};
const a={source:1,id:22,typeId:2,class:"sink",originFt:[.1,1,0],bodyFt:[1.3,1,1],roomKey:"1/A",roomBasis:"body"};
const input=(markers:unknown[]=[m],architecture:unknown[]=[a],schedule:unknown[]=[row])=>
  fixtureStudy.input.parse({frame:"aligned floor",markers,architecture,schedule});
const service=(...args:Parameters<typeof input>)=>fixtureRegister(input(...args));
const table={
  revision:"test",hostSource:0,units:"in",markers:[{source:0,id:11,typeId:45,pose:"abc",observedTag:"P-A"},
    {source:0,id:12,typeId:45,pose:"abc",observedTag:"P-A"}],
  types:[{source:0,id:45,name:"P-A",designation:"P-A",hot:{rough:'1/2"'}}],
  bodies:[{source:3,id:11,typeId:46,role:"sink",kind:"fixture"},{source:3,id:12,role:"cabinet",kind:"context"}],
  schedule:[{mark:"P-A",reference:"approved example",hot:{rough:null,runout:null},quantity:1}]
};

test("keep duplicate scheduling markers and service positions distinct from physical quantity",()=>{
  const copy={...m,id:12,coldPort:{...m.coldPort,id:"0/12/1"}};
  const result=service([m,copy]);
  assert.equal(result.summary.markerRows,2);assert.equal(result.summary.markerSites,1);
  assert.equal(result.summary.planningSites,1);assert.equal(result.sites[0].markers.length,2);
  const conflict=service([m,{...copy,coldPort:{...copy.coldPort,pointFt:[0,.03,1]}}]);
  assert.equal(conflict.sites[0].status,"hold");assert.equal(conflict.sites[0].coldPointFt,null);
  assert.throws(()=>service([m,{...copy,coldPort:m.coldPort}]),/unique/);
  for(const cold of [null,[.5,.5]])assert.equal(service([m],[a],[{...row,coldRoughIn:cold}]).sites[0].status,"hold");
  assert.equal(service([{...m,coldPort:undefined}]).sites[0].status,"hold");
  assert.equal(service([m],[],[{...row,hotRoughIn:null}]).sites[0].hot,"verify");
});
test("a ray to one displaced fixture is a clue, not direct pairing or a second device",()=>{
  const result=service();
  assert.equal(result.markers[0].assembly,null);assert.equal(result.markers[0].offsetReview?.assembly,"1/22");
  assert.equal(result.assemblies[0].action,"review");
  const reverse=service([{...m,facingXY:[0,1],side:"back"}],[{...a,originFt:[1,-.1,0],bodyFt:[1,-1.3,1]}]);
  assert.equal(reverse.summary.offsetReviews,1);assert.equal(reverse.markers[0].assembly,null);
  for(const other of [{...a,roomKey:"OTHER"},{...a,class:"wc"},{...a,bodyFt:[-1,1,1]},{...a,roomBasis:undefined}])
    assert.equal(service([m],[other]).summary.offsetReviews,0);
  assert.equal(service([m],[{...a,originFt:[0,.1,0],bodyFt:[.6,.1,1]}]).markers[0].assembly,"1/22");
  assert.throws(()=>service([m,m]));
});
test("a schedule comparison preserves source, suffixes, dash, rough-in and quantity disagreements",()=>{
  const r=reconcileFixtures(table);
  assert.deepEqual([r.summary.hostMarkers,r.summary.linkedRows,r.summary.coincidentGroups,r.summary.authority],[2,2,1,"none"]);
  assert.ok(r.types[0].flags.includes("hot_rough_size_against_dash"));
  assert.ok(!r.types[0].flags.includes("hot_model_duty_against_schedule_dashes"));
  const explicit=reconcileFixtures({...table,types:[{...table.types[0],hot:{units:1}}]});
  assert.ok(explicit.types[0].flags.includes("hot_model_duty_against_schedule_dashes"));
  assert.ok(r.schedule[0].flags.includes("quantity_differs_from_raw_markers"));
  const amb=reconcileFixtures({...table,markers:[table.markers[0],{...table.markers[1],observedTag:"P-A-2"}]});
  assert.ok(amb.types[0].flags.includes("designation_conflict"));assert.equal(amb.types[0].printed,null);
  assert.deepEqual(parseFixtureInches('(1) 1" (2) 1/2"'),{state:"sizes",inches:[.5,.5,1]});
  assert.equal(parseFixtureInches("1 1/2").state,"sizes");assert.equal(parseFixtureInches(null).state,"dash");
  assert.equal(parseFixtureInches(undefined).state,"unknown");assert.equal(parseFixtureInches("22 mm").state,"unparsed");
  assert.throws(()=>reconcileFixtures({...table,markers:[table.markers[0],table.markers[0]]}));
});
const rectangle=(x:number,y:number,r:number,t:number)=>[x,y,r,y,r,t,x,t];
const supply=():Request=>({
  frame:"demo L1",service:"domestic_cold",basis:"illustrative",
  valve:{id:"V",pointFt:[2,10],ref:"west",leadToFt:[4,10]},rack:{widthIn:12,ref:"hypothesis"},
  envelopeFt:[rectangle(0,0,30,25)],areas:[{kind:"room",id:"Z1",name:"Stair",ringsFt:[rectangle(11,1,15,16)]}],
  destinations:[{id:"a",kind:"basin",basis:"port",room:"A",pointFt:[23,10],hot:"also_hot",units:1},
    {id:"b",kind:"ice",basis:"marker",room:"B",pointFt:[9,19]},{id:"c",kind:"wc",basis:"architectural",pointFt:[12,2]},
    {id:"d",kind:"unit",basis:"equipment",pointFt:[4,18],hold:"confirm service"}]
});
test("a cold-water tree keeps its own service holds, verified lead, geometry and partial load separate",()=>{
  const q=supply();
  for(const name of ["IT","I.T. closet","TR","T.D.R.", "Electrical room","Stairwell","shaft","elevator machine","data room"])
    assert.equal(classify({...q.areas[0],name}),"exclude");
  assert.equal(classify({...q.areas[0],name:"elevator lobby"}),"room");
  for(const option of ["passage","compact"] as const){
    const p=design(q)[option];assert.equal(p.summary.held,2);assert.equal(p.summary.reached,2);
    assert.equal(p.summary.load.units,null);assert.equal(p.summary.load.knownUnits,1);
    assert.equal(p.summary.sourceLegs,1);assert.equal(p.runs[0].points,2);
    assert.equal(p.summary.load.alsoHot,1);assert.equal(p.summary.load.hotUnknown,1);
    assert.ok(p.runs.every(({a,b})=>Math.max(a[0],b[0])<10.5||Math.min(a[0],b[0])>15.5||Math.min(a[1],b[1])>16.5));
  }
  q.destinations[2].approach={pointFt:[10,2],maxOffsetIn:25,ref:"room side"};
  const shifted=design(q).passage.destinations.find(d=>d.id==="c");
  assert.equal(shifted?.approachOffsetIn,24);assert(shifted?.verifyFinalConnection);
  q.destinations[2].approach.maxOffsetIn=18;assert.equal(design(q).compact.summary.held,2);
  q.valve.leadToFt=[5,8];assert.throws(()=>design(q),/axis/);
});
test("parallel checks separate close terminal drops, competing mains, incident legs and incomplete screens",()=>{
  const q=supply();q.rack!.widthIn=24;
  const legs=[{id:1,from:0,a:[3,3],b:[3,4],points:2},{id:2,from:0,a:[3,3],b:[20,3],points:1},
    {id:3,from:1,a:[3,4],b:[20,4],points:1}] as Parameters<typeof parallelStudy>[1];
  const ends=[{end:2},{end:3}];
  assert.equal(parallelStudy(q,legs,ends).summary.pairedTerminal,1);
  legs[2].points=3;assert.equal(parallelStudy(q,legs,ends).summary.otherSustained,1);
  assert.equal(parallelStudy(q,legs,ends,0).summary.status,"incomplete");
  assert.equal(parallelStudy({...q,rack:undefined},legs,ends).summary.status,"centerlines_only");
});
test("discover and execute each distribution study from the shared dispatcher",()=>{
  const brief="Inventory plumbing fixtures, check the fixture schedule and route cold water to each sink.";
  for(const [method,item] of [["water_layout",supply()],["water_fixtures",input()],["fixture_schedule",table]] as const){
    assert.ok(designScope(brief).includes(method));assert.ok(!designScope("Lay out lighting fixtures").includes(method));
    const schema=analyzeDesignStudy({method});assert.ok(JSON.stringify(schema).length<24576);
    const packet=analyzeDesignStudy({method,items:[item]});
    assert("rows" in packet);assert.equal(packet.rows.length,1);
    assert.throws(()=>analyzeDesignStudy({method,items:[item,item]}));
    assert.throws(()=>analyzeDesignStudy({method,items:[{...item,fabricated:true}]}));
  }
  assert(!designScope("Lay out hot water recirculation").includes("water_layout"));
  assert.throws(()=>waterLayout.calculate({...supply(),report:"compare",start:1}));
});
