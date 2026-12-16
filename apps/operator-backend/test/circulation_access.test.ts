import assert from "node:assert/strict";
import {test} from "node:test";
import {circulationAccess,circulationTargets,type RouteEvidence,type RouteOption} from "../src/equipment/circulation_access.js";
import {generalPowerGuidance} from "../src/equipment/general_power.js";

const example=(floor:string): RouteEvidence=>({
  floor,samples:10,contourFt:240,cordFt:50,available:3,halfReach:9,secondLocation:8
});
const history=[example("a"),example("b"),example("c")];
const sequence=Array.from({length:10},(_,i)=>i);
const point=(id:string,x:number,full=sequence,half=sequence,specialReview=false):RouteOption=>({
  id,x,y:0,full,half,specialReview
});
const survey={floor:"entry",samples:10,contourFt:240,cordFt:50,allowReview:true,
  existing:[point("first",0,sequence,[0])],candidates:[point("easy",15)]};

test("run nominal coverage first and stop after attaining both convenience targets",()=>{
  const r=circulationAccess({...survey,candidates:[...survey.candidates,point("tough",30,sequence,sequence,true)]},history);
  assert.deepEqual(r.targets,{surveyed:3,allowance:3,half:9,other:8});
  assert.deepEqual(r.before,{short:1,alternative:0,nominal:10});
  assert.deepEqual(r.after,{short:10,alternative:10,nominal:10});
  assert.deepEqual(r.selected,["easy"]);
  assert.deepEqual(r.review,[]);
  assert.match(generalPowerGuidance("Plan power in the corridors"),/shorter runs/i);
});

test("existing colocated service is one location and each sample needs two separate reaches",()=>{
  const r=circulationAccess({...survey,existing:[...survey.existing,point("same",1,sequence,[1])],
    candidates:[point("close",6),point("far",20,[1,2,3,4],[3,4])]},history);
  assert.deepEqual(r.before,{short:2,alternative:0,nominal:10});
  assert.deepEqual(r.selected,["far"]);
  assert.deepEqual(r.after,{short:4,alternative:4,nominal:10});
  assert.equal(circulationAccess({...survey,existing:[point("at",1),point("x",9)]},history).before.alternative,10);
});

test("an empty floor is a negative example, not missing evidence",()=>{
  const zero={...history[0]!,available:0,halfReach:0,secondLocation:0};
  assert.equal(circulationTargets(survey,[zero,{...zero,floor:"d"},history[1]!]),null);
  assert.deepEqual(circulationAccess(survey,history.slice(0,2)).selected,[]);
  assert.deepEqual(circulationAccess({...survey,contourFt:80},history).selected,[]);
  assert.throws(()=>circulationTargets(survey,[...history,example(" A ")]),/repeated/);
  assert.throws(()=>circulationTargets(survey,[...history,example("ENTRY")]),/target/);
  assert.throws(()=>circulationTargets(survey,[{...example("x"),cordFt:40},...history]),/incompatible/);
  assert.throws(()=>circulationTargets(survey,[{...example("x"),available:0},...history]),/incompatible/);
});

test("require consistent sample indices, distinct identities and wall review flags",()=>{
  for (const p of [point("bad",0,[1],[2]),point("bad",1,[1,1],[1]),point("bad",1,[-1],[]),
                   point("bad",1,[10],[]),point("bad",1,[2],[2,2])])
    assert.throws(()=>circulationAccess({...survey,candidates:[p]},history),/index/);
  assert.throws(()=>circulationAccess({...survey,candidates:[point("first",1)]},history),/point/);
  assert.throws(()=>circulationAccess({...survey,samples:NaN},history),/measurements/);
  const opts=[point("check",30,sequence,sequence,true)];
  assert.deepEqual(circulationAccess({...survey,candidates:opts,allowReview:false},history).selected,[]);
  assert.deepEqual(circulationAccess({...survey,candidates:opts},history).review,["check"]);
});
