import {test} from "node:test";
import assert from "node:assert/strict";
import {plateConvention as mark, type PlateEvidence} from "../src/equipment/plate_convention.js";

const station:PlateEvidence={use:"charging",surface:{state:"open"},standardLow:24,aff:46,provisionalCross:true};
test("same elevation has different graphics at a wall and work surface",()=>{
  assert.deepEqual(mark(station),{aboveCounter:false,heightNote:46,source:"service",issues:[]});
  assert.equal(mark({...station,aff:24}).heightNote,null);
  assert.deepEqual(mark({...station,surface:{state:"counter",height:36}}),
    {aboveCounter:true,heightNote:null,source:"surface",issues:[]});
  assert.equal(mark({...station,standardLow:undefined}).heightNote,null);
});
test("counter convention and a tagged height survive an incorrect modeled Z",()=>{
  const q=mark({...station,aff:18,explicitCross:true,explicitHeight:42,
    surface:{state:"counter",height:36}});
  assert.equal(q.aboveCounter,true);
  assert.equal(q.heightNote,42);
  assert.equal(q.source,"explicit");
  assert.equal(q.issues.length,1);
  const alt=mark({...station,use:"below",explicitCross:true,explicitHeight:46});
  assert.equal(alt.aboveCounter,true);
  assert.equal(alt.issues.length,2);
});
test("the model height by itself does not encode service",()=>{
  for(const aff of [16,34,42,46,48,60]){
    const e=mark({use:"unspecified",aff,surface:{state:"unknown"}});
    assert.equal(e.aboveCounter,null);
    assert.equal(e.heightNote,null);
    assert.equal(mark({...station,aff,surface:{state:"unknown"}}).source,"inherited");
  }
  assert.equal(mark({...station,use:"counter",aff:18}).aboveCounter,true);
  assert.ok(mark({...station,use:"below",surface:{state:"counter",height:36}}).issues.length>0);
  assert.equal(mark({...station,use:"display",surface:{state:"counter",height:36}}).aboveCounter,false);
});
test("do not move a dotted or explicitly plain connection to the upper tier",()=>{
  const p=mark({...station,explicitHeight:44,explicitCross:false,surface:{state:"counter",height:36}});
  assert.equal(p.heightNote,44);
  assert.equal(p.aboveCounter,false);
  assert.equal(p.issues.length,2);
  assert.equal(mark({...station,explicitHeight:24,aff:24}).heightNote,24);
});
test("reject ambiguous units or wrong field types at the boundary",()=>{
  for(const o of [{aff:NaN},{explicitHeight:-1},{surface:{state:"counter",height:null}},
     {provisionalCross:"false"},{standardLow:Infinity},{surface:{state:"empty"}},{use:""}])
    assert.throws(()=>mark({...station,...o} as PlateEvidence));
});
