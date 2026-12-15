import assert from "node:assert/strict";
import test from "node:test";
import { expandDesignSurvey } from "../src/design/survey.js";
import { designStudyGuidance } from "../src/design/study.js";

const ask={step:"inline_examples",source:0,level:16,phase:3,target_revit_year:"2024",element_ids:[14,222]};
const trial={...ask,step:"inline_fit",port_id:0,example_port_id:1,poses:[[7,0],[7,-90],[11,180]]};
const mate={host:19,example:28,port_id:1,example_port_id:2,poses:[[10,0],[10,90],[11,180]]};

test("examples require two physically connected round ends of the correct classification and size",()=>{
  const q=expandDesignSurvey(ask);
  assert.equal(q.mode,"read");
  assert.match(q.source,/FamilyInstanceFilter/);
  assert.match(q.source,/peer.IsConnectedTo\(c\)/);
  assert.match(q.source,/peers.Count!=1/);
  assert.match(q.source,/ports.Count!=2/);
  assert.match(q.source,/Classification\(x.a\)==Classification\(host.a\)/);
  assert.match(q.source,/Math.abs\(x.a.Radius-host.a.Radius\)/i);
  assert.match(q.source,/Examples\(doc,phase,host,222L\)/);
  assert.doesNotMatch(q.source,/Transaction|CreateTransformed/);
  for(const p of [{source:3},{port_id:0},{element_ids:[22]},{element_ids:[22,22]},{poses:[]},{limit:10}])
    assert.throws(()=>expandDesignSurvey({...ask,...p}));
});

test("fit transforms actual geometry about the directed connector axis and compares both stations",()=>{
  const q=expandDesignSurvey({...trial,mate,band_ft:[5,26]});
  assert.equal(q.mode,"read");
  for(const item of ["SolidUtils.CreateTransformed","CreateRotationAtPoint","BooleanOperationsType.Intersect",
    "GetInstanceGeometry","GetTaggedLocalElementIds","CompareSolids(x.placed,y.placed)","GetBoundingBox()",
    "ShortCurveTolerance","if(remaining<=0)","if(piece is Mesh)","CategoryType.Model",
    "Run(doc,phase,19L),28L,1,2","{7d,-90d}","height>=5d","sameSystemType","partial","tagProjection","fromCurveStart","curveStart","footprint","lossMethod"])
    assert.ok(q.source.includes(item),item);
  assert.doesNotMatch(q.source,/Transaction|\.Set\(|BreakCurve|NewFamilyInstance|System\.IO|Regenerate\(|CopyElement/);
  const v=expandDesignSurvey({...trial,target_revit_year:"2023"});
  assert.match(v.source,/id.IntegerValue/);
  assert.match(v.source,/Trial b=null/);
  assert.match(designStudyGuidance("Check which branches need isolation valves on the heating water piping",true),/inline_fit/);
  assert.match(designStudyGuidance("Check manual balancing dampers for these air terminals",true),/inline_examples/);
});

test("opaque inputs, remote hosts, repeats and mismatched paired trials are rejected",()=>{
  for(const patch of [{source:4},{port_id:undefined},{poses:undefined},{example_port_id:1.2},
    {poses:[[2,360]]},{poses:[[0,0]]},{poses:[["4);1",0]]},{poses:[[2,0],[2,0]]},{poses:[[Infinity,180]]},
    {height_in:10},{mate:{...mate,poses:[[1,90]]}},{mate:{...mate,host:14}},{mate:{...mate,example:19}},
    {mate:{...mate,port_id:-1}},{mate:{...mate,extra:true}},{target_revit_year:"2023",mate:{...mate,example:2**32}},
    {poses:Array.from({length:9},(_,i)=>[1+i,90])}])
    assert.throws(()=>expandDesignSurvey({...trial,...patch}));
  assert.doesNotThrow(()=>expandDesignSurvey({...trial,poses:[[6,0],[6,0],[6,0]],mate}));
});
