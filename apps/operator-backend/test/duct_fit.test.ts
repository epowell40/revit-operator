import {ductRuns} from "../src/air_layout/rectangular_runs.js";
import test from "node:test";
import assert from "node:assert/strict";
import Ajv from "ajv";
import {expandDesignSurvey,DESIGN_SURVEY_TOOL} from "../src/design/survey.js";
import {analyzeDesignStudy} from "../src/design/study.js";

const scope={step:"duct_fit",source:0,level:8,phase:9,target_revit_year:"2024",element_ids:[41,43]};
const one=[41,0,0,12,3,0,12,12,10,12,0];
const two=[43,4,1,12,4,1.85,12,10,0,10,1];
const bends=[[55,77,90,10,10,11,41,43]];
const item={source:"duct_ends",phaseId:9,levelId:8,cuts:[one,two],turns:bends,other:1,held:[],uncertain:[]};
const report=(args:object={})=>(analyzeDesignStudy({method:"duct_fit",items:[{...item,...args}]}) as any).rows[0];

test("duct_fit reads actual duct ends and unique neighbouring elbows only",()=>{
  const valid=new Ajv({strict:false}).compile(DESIGN_SURVEY_TOOL.inputSchema);
  assert.match(DESIGN_SURVEY_TOOL.description,/duct_fit: source 0/);
  for(const y of ["2023","2024","2025","2026","2027"]){
    assert.equal(valid({...scope,target_revit_year:y}),true);
    const s=expandDesignSurvey({...scope,target_revit_year:y});
    assert.equal(s.mode,"read");
    assert.equal(s.target_revit_year,y);
    assert.match(s.source,/PartType.Elbow/);
    assert.match(s.source,/Dictionary<long,FamilyInstance>/);
    assert.match(s.source,/c.IsConnectedTo\(r\).*r.IsConnectedTo\(c\)/);
    assert.match(s.source,/ReferenceLevel/);
    assert.match(s.source,/CoordinateSystem/);
    assert.match(s.source,/GetPhaseStatus/);
    assert.doesNotMatch(s.source,/Transaction|\.Create\(|\.Set\(|\.Delete\(|FilteredElementCollector/);
    assert.ok(s.source.includes(y==="2023"?"IntegerValue":"id.Value"));
  }
  for(const a of [{source:1},{phase:8},{room_ids:[2]},{element_ids:[]},{element_ids:[8]},{tap_projection_in:3},
    {element_ids:[1,1]},{element_ids:Array.from({length:65},(_,i)=>i+20)},{target_revit_year:"2023",element_ids:[2**31]}])
    assert.throws(()=>expandDesignSurvey({...scope,...a}));
});

test("under twelve inches after fittings applies to round and rectangular",()=>{
  const a=report();
  assert.equal(a.measured,2);assert.deepEqual(a.straight.tight,[[43,10.2]]);
  assert.deepEqual(a.straight.underFive,[[41,3]]);
  assert.deepEqual(a.open,[[43,1]]);
  assert.deepEqual(a.elbows.compact,[[55,90,10,10,15]]);
  assert.deepEqual(a.elbows.squeezed,[[43,6.2]]);
  assert.deepEqual(a.elbows.byType,[[77,1,1]]);
  assert.ok(!a.wall);
  const b=report({cuts:[[41,0,0,12,5,0,12,10,8,10,0],[43,5,0,12,5,1,12,8,0,8,1]],turns:[]});
  assert.deepEqual(b.straight.tight,[]);assert.deepEqual(b.straight.underFive,[]);
});

test("reserve both ends of the same cut, with angle-specific tangent length",()=>{
  const r=report({cuts:[[41,0,0,10,1.5,0,10,8,8,8,0]],
    turns:[[56,77,90,8,8,8,61,41],[55,77,90,8,8,8,41,62]],other:0});
  assert.deepEqual(r.elbows.squeezed,[[41,10]]);
  assert.deepEqual(r.elbows.unknownEnds,[56,55]);
  const v=report({turns:[[56,77,45,8,5,5,41,43]]});
  assert.deepEqual(v.elbows.compact,[]);
  assert.deepEqual(report({turns:[[56,77,45,8,4,4,41,43]]}).elbows.compact,[[56,45,8,4,4.9706]]);
});

test("scope gaps remain visible and partial wall coverage cannot clear a floor",()=>{
  const wallsFt=[["A",1,-2,1,3,6],["B",0,.35,2,.35,6]];
  const w={wallsFt,wallAreaFt:[-1,-1,5,3],wallBandFt:[0,16]};
  const v=report(w);assert.equal(v.wall.complete,true);
  assert.deepEqual(v.wall.crossings,[[41,"A"]]);assert.deepEqual(v.wall.exceptions,[[41,"B","parallel"]]);
  assert.equal(report({...w,wallHeld:true}).wall.complete,false);
  assert.deepEqual(report({...w,wallAreaFt:[-1,-1,3.75,3]}).wall.outside,[43]);
  assert.equal(report({...w,wallBandFt:[20,32]}).wall.measured,0);
  const u=report({...w,held:[72],uncertain:[66]});
  assert.equal(u.wall.complete,false);assert.deepEqual(u.held,[72]);assert.deepEqual(u.elbows.unclassified,[66]);
  assert.deepEqual(report({cuts:[],turns:[],held:[41],other:0}).held,[41]);
});

test("pitched ducts cannot earn a square crossing at the projected end",()=>{
  const v=report({cuts:[[41,0,0,10,1,0,11,8,12,8,0]],turns:[],other:0,
    wallsFt:[["W",1.28,-2,1.28,3,1]],wallAreaFt:[-1,-2,3,3],wallBandFt:[0,14]});
  assert.equal(v.wall.square,0);
  assert.deepEqual(v.wall.exceptions,[[41,"W","rise"]]);
});

test("reject repeated, impossible or unrelated measurements",()=>{
  for(const bad of [{cuts:[one,one]},{held:[41]},{other:9},{phaseId:8},{turns:[[55,77,90,8,5,5,0,0]]},
    {turns:[[55,77,90,8,5,5,72,70]]},{cuts:[[41,0,0,12,0,0,12,12,10,12,0]]},
    {cuts:[[41,0,0,12,4,0,12,12,10,8,0]]},{wallHeld:true},{turns:[...bends,[56,77,90,10,5,5,43,44]]}])
     assert.throws(()=>report(bad));
});
const header={wallsFt:[["over door",0,-10,0,10,6]],wallAreaFt:[-9,-10,9,10],wallBandFt:[0,18]};
const bare={cuts:[],turns:[],other:0};
const box=[52,-1,0,12,1,0,12,-1.25,-1,11.5,1.25,1,12.5,10,14,5,4];

test("never use the open door below a terminal as an overhead opening",()=>{
  const q={...bare,units:[box],...header};
  const r=report(q);
  assert.equal(r.service.betweenPorts,1);
  assert.equal(r.wall.square,0);
  assert.equal(r.wall.complete,true);
  const c=r.service.contact[0];
  assert.deepEqual(c.axis,["over door"]);
  assert.deepEqual(c.slides,[[-21,0,39,69],[21,0,81,27]]);
  const short=[...box];short[15]=4;
  assert.deepEqual(report({...q,units:[short]}).service.contact[0].slides,[[21,0,69,27]]);
  assert.deepEqual(report({...q,wallHeld:true}).service.contact[0].slides,[]);
  assert.equal(report({...q,wallAreaFt:[0,-5,4,4]}).wall.complete,false);
  assert.equal(report({...q,wallsFt:[["edge",0,.8,0,10,6]]}).service.betweenPorts,0);
  assert.equal(report({...q,wallsFt:[["edge",0,.8,0,10,6]]}).service.contact.length,1);
  assert.throws(()=>report({...q,units:[box,box]}));
  assert.throws(()=>report({...q,units:[[52,-3,...box.slice(2)]]}));
});

test("a flex cannot cross a partition even square, including during a drop",()=>{
  const a=[73,"R",6,8,0,[[-3,0,12],[3,0,12]]];
  const b=[74,"S",6.01,8,1,[[5,2,15],[5,2,8.99]]];
  const c=[75,"E",4,6,0,[[.35,5,14],[.35,5,10]]];
  const d=[76,"S",4,6,0,[[2,-2,11],[6,-2,11]]];
  const q={...bare,...header,flex:[a,b,c,d]};
  const r=report(q);
  assert.equal(r.wall.complete,true);assert.equal(r.wall.square,0);
  assert.deepEqual(r.service.systems,{S:2,R:1,E:1,"?":0});
  const f=r.service.check;
  assert.equal(f.length,3);assert.equal(f[0].over,false);
  assert.deepEqual(f[0].walls,["over door"]);assert.equal(f[1].open,1);
  assert.equal(f[1].over,true);assert.deepEqual(f[1].walls,[]);
  assert.deepEqual(f[2].walls,["over door"]);
  assert.equal(report({...q,wallAreaFt:[-3,-3,9,10]}).wall.complete,false);
  assert.throws(()=>report({...q,flex:[[73,"S",1,8,0,a[5]]]}));
  assert.throws(()=>report({...q,flex:[a],held:[73]}));
  assert.throws(()=>report({...q,flex:[[73,"S",1,8,0,[[1,2,3],[1,2,3]]]]}));
});

test("redline offsets use tangent length in the actual turn plane",()=>{
  const trial=(end:number[],size:number[])=>ductRuns([
    {id:1,parent:0,a:[0,0,0],b:[1,0,0],size},
    {id:2,parent:1,a:[1,0,0],b:end,size}
  ]);
  const p=trial([2,1,0],[12,8]);
  assert.deepEqual(p.fabrication.elbows,[[1,2,18]]);
  assert.equal(p.fabrication.tight[0][2],.37868);
  assert.equal(trial([2,0,1],[12,8]).fabrication.tight[0][2],.58579);
  assert.deepEqual(trial([2,1,1],[12,8]).fabrication.review,[1]);
  assert.equal(trial([2,1,1],[12]).fabrication.elbows.length,1);
  assert.deepEqual(trial([0,1,0],[12]).fabrication.review,[1]);
  assert.deepEqual(trial([0,0,0],[12]).fabrication.review,[1]);
});

test("distinguish symbolic extents from solid casing and included access above doors",()=>{
  const q={...bare,units:[box],...header};
  const casings=[[52,3,-1,-.95,11.5,1,.95,12.5]];
  const fit=report({...q,casings}).service;
  assert.deepEqual(fit.casingIds,[52]);
  assert.deepEqual(fit.contact[0].axis,["over door"]);
  assert.ok(fit.contact[0].slides.some(([x]:number[])=>x<0&&x>=-16));
  const edge={wallsFt:[["edge",0,.98,0,5,6]]};
  assert.equal(report({...q,...edge}).service.contact.length,1);
  assert.equal(report({...q,...edge,casings}).service.contact.length,0);
  for(const a of [[[55,3,-1,-1,11.5,1,1,12.5]],[[52,3,-.2,-1,11.5,1,1,12.5]],
      [[52,4,-1,-1,11,1,1,12.5]],casings.concat(casings)]){
    assert.throws(()=>report({...q,casings:a}));
  }
});
