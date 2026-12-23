import {observationHints} from "../src/assignments/observation_hints.js";
import test from "node:test";
import assert from "node:assert/strict";
import {expandDesignSurvey} from "../src/design/survey.js";
import {analyzeDesignStudy} from "../src/design/study.js";

const scope={source:"duct_group",levelId:3,phaseId:4,wallBandFt:[0,18],wallAreaFt:[-12,-12,18,18],
  wallsFt:[["header",5,3,5,9,6]],wallHeld:false};
const main=[10,"D",false,0,[[0,"E",0,0,10],[0,"E",10,0,10],[11,"C",5,0,10]]];
const tap=[11,"F",false,0,[[10,"E",5,.5,10],[12,"E",5,1,10]]];
const run=[12,"D",false,12,[[11,"E",5,1,10],[13,"E",5,9,10]]];
const end=[13,"T",false,0,[[12,"E",5,9,10]]];
const members=[main,tap,run,end];
const boxes=[[10,1,0,-.5,9.5,10,.5,10.5],[11,1,4.5,.5,9.5,5.5,1,10.5],
  [12,1,4.5,1,9.5,5.5,9,10.5],[13,0,4.5,9,9.5,5.5,10,10.5]];
const trials=[{axis:"X",carry:[12],offsetsIn:[3,12,18,-12]}];
function study(extra:object={}){
  return (analyzeDesignStudy({method:"duct_shift",items:[{...scope,members,boxes,trials,...extra}]})as any).rows[0];
}

test("read stays on the requested host group with reciprocal links and nearby bounds",()=>{
  const q={step:"duct_shift",source:0,level:3,phase:4,target_revit_year:"2024",element_ids:[10,11,12,13]};
  const p=expandDesignSurvey(q);
  assert.equal(p.mode,"read");
  assert.match(p.source,/ReadBounds/);
  assert.match(p.source,/IsConnectedTo/);
  for(const change of [{source:7},{view_id:9},{phase:3},{element_ids:[10,10]},
    {element_ids:Array.from({length:33},(_,i)=>10+i)},{target_revit_year:"2023",element_ids:[2**32]}])
    assert.throws(()=>expandDesignSurvey({...q,...change}));
  assert.ok(JSON.stringify(analyzeDesignStudy({method:"duct_shift"})).includes("trials"));
});

test("slide tap, branch and device as one without moving the main or adding fittings",()=>{
  const r=study();
  assert.equal(r.checked,4);
  assert.equal(r.improved,3);
  assert.ok(r.baseline.walls.includes("12:header"));
  assert.deepEqual(r.options[0].translate,[[11,12,0],[12,12,0],[13,12,0]]);
  assert.deepEqual(r.options[0].taps,[[10,11,12]]);
  assert.equal(r.options[0].deltaFt,0);
  const soft=study({trials:[{axis:"X",carry:[12],offsetsIn:[10,15]}]});
  assert.deepEqual(soft.options.map((p:any)=>p.inches),[[15,0],[10,0]]);
  assert.equal(soft.improved,2);
  assert.deepEqual(r.options[0].blocking,[]);
  const w=study({boxes:[...boxes,[70,1,5.45,4,9,7,6,11]]});
  assert.ok(w.rejected.some(([s]:string[])=>s==="deeper:12"));
  assert.deepEqual(w.options.map((p:any)=>p.inches),[[-12,0]]);
});

test("external ports and pins hold the component and one loose flex end requires a redraw",()=>{
  const missing=study({members:members.slice(1)});
  assert.deepEqual(missing.stops,[10]);
  assert.deepEqual(missing.blockedBy,[{part:11,peer:10,axis:"X",cause:"outside group"}]);
  assert.ok(study({members:[main,tap,run,[13,"T",true,0,end[4]]]}).blockedBy.every((x:any)=>x.cause==="fixed"));
  assert.deepEqual(study({members:[main,tap,run,[13,"T",true,0,end[4]]]}).stops,[13]);
  const loose=[13,"L",false,0,[[12,"E",5,9,10],[0,"E",5,10,10]]];
  const subset=[main,tap,run,loose];
  assert.deepEqual(study({members:subset}).stops,[13]);
  assert.equal(study({members:subset}).blockedBy[0].cause,"flex");
  const r=study({members:subset,revisitOpenFlex:[13]});
  assert.deepEqual(r.redraw,[13]);
  assert.deepEqual(r.options[0].translate,[[11,12,0],[12,12,0]]);
  assert.throws(()=>study({revisitOpenFlex:[13]}));
});

test("move a box between straight cuts without consuming inlet or nearest discharge station",()=>{
  const q={members:[
    [80,"D",false,12,[[0,"E",0,0,10],[81,"E",4,0,10]]],
    [81,"V",false,12,[[80,"I",4,0,10],[82,"E",6,0,10]]],
    [82,"D",false,0,[[81,"E",6,0,10],[100,"C",9,0,10],[0,"E",14,0,10]]]],
    boxes:[[80,1,0,-.5,9.5,4,.5,10.5],[81,1,4,-1,9,6,1,11],[82,1,6,-.5,9.5,14,.5,10.5]],
    wallsFt:[["wall",5,-6,5,6,6]],trials:[{axis:"X",carry:[81],offsetsIn:[-24,-6,18,30]}]};
  const r=study(q);
  assert.equal(r.improved,1);
  assert.deepEqual(r.options[0].inlet,[[81,66,36]]);
  assert.equal(r.options[0].square,1);
  assert.deepEqual(r.options[0].stretch,[[80,0,0,18,0,66],[82,18,0,0,0,78]]);
  assert.ok(r.rejected.some(([reason]:string[])=>reason==="outlet:81"));
  assert.ok(r.rejected.some(([reason]:string[])=>reason==="inlet:81"));
});

test("reject incomplete or ambiguous evidence",()=>{
  for(const change of [{wallHeld:true},{wallAreaFt:[0,0,1,1]},{wallBandFt:[0,8]},{wallsFt:undefined},
    {members:[main,tap,run,[13,"T",false,0,[[0,"E",5,9,10]]]]},{members:[...members,tap]},
    {boxes:boxes.slice(1)},{trials:[...trials,...trials]},{trials:[{...trials[0],offsetsIn:[39]}]},
    {trials:[{...trials[0],carry:[999]}]}])assert.throws(()=>study(change));
});

test("two-axis search uses the actual tap face when Curve stations differ",()=>{
  const altered=[10,"D",false,0,[[0,"E",0,0,10],[0,"E",10,0,10],[11,"C",3,0,10]]];
  const r=study({members:[altered,tap,run,end],trials:[{...trials[0],offsetsIn:[-18,18]},
    {axis:"Y",carry:[13],offsetsIn:[-12,12]}]});
  assert.equal(r.checked,4);
  assert.deepEqual(r.offsets,[[10,11,24]]);
  for(const p of r.options)assert.deepEqual(p.tapStations,[[10,11,"X",3+p.inches[0]/12,5+p.inches[0]/12]]);
  assert.equal(study().options[0].tapStations,undefined);
  assert.ok(r.options.every((p:any)=>p.stretch[0][0]===12&&p.stretch[0][1]!==0));
  assert.ok(r.improved);
  const near=[10,"D",false,0,[[0,"E",0,0,10],[0,"E",6,0,10],[11,"C",3,0,10]]];
  const t=study({members:[near,tap,run,end],boxes:[[10,1,0,-.5,9.5,6,.5,10.5],...boxes.slice(1)]});
  assert.deepEqual(t.options.map((p:any)=>p.inches),[[-12,0]]);
  assert.ok(t.rejected.some(([reason]:string[])=>reason==="tap:10"));
});

test("use solid bounds for the box, never a missing port or another family",()=>{
  const parts=[
    [30,"D",false,12,[[0,"E",0,0,10],[31,"E",6,0,10]]],
    [31,"V",false,12,[[30,"I",6,0,10],[32,"E",8,0,10]]],
    [32,"D",false,0,[[31,"E",8,0,10],[0,"E",13,0,10]]]];
  const q={members:parts,
    boxes:[[30,1,0,-.5,9.5,6,.5,10.5],[31,1,6,-1,9,10,1,11],[32,1,8,-.5,9.5,13,.5,10.5]],
    wallsFt:[["edge",7,-6,7,6,6]],trials:[{axis:"X",carry:[31],offsetsIn:[-21]}]};
  const casings=[[31,4,6,-.8,9,8,1,11]];
  assert.equal(study(q).options.length,0);
  const solid=study({...q,casings});
  assert.deepEqual(solid.casingIds,[31]);
  assert.deepEqual(solid.options[0].inlet,[[31,51,36]]);
  assert.equal(solid.options[0].square,1);
  for(const v of [[[31,1,6,-1,9,7,1,11]],[[30,1,0,-.5,9.5,6,.5,10.5]],casings.concat(casings)])
    assert.throws(()=>study({...q,casings:v}));
});

test("give a local coordination move specific advice without asking for a floor layout",()=>{
  for(const prompt of [
    "The VAVs sit over the sliding door headers. Fix both and preserve the straight inlets.",
    "The low pressure main and box need to move off the wall. Check tags afterward.",
    "Slide that exhaust branch and grille south so they clear the partition.",
    "Shift the supply runout north to clear the furring. Move the tag as needed.",
  ]){
    const h=observationHints(prompt,"apply").join(" ");
    assert.match(h,/trace the existing joints.*duct_shift.*duct_walls.*door headers/);
    assert.match(h,/casing and access solids.*connectivity.*tag legibility/);
    assert.doesNotMatch(h,/Sketch the main and service groups/);
  }
  for(const prompt of [
    "Move the VAV label out of the wall.",
    "Move the return main off the wall beside the heating water piping.",
    "Move the pull box for the wall display.",
    "Remove the terminal in the wall.",
    "Move the room name clear of the supply duct.",
    "Fix the controls for the VAV damper.",
    "Lay out the whole floor of ductwork and move the VAV off the wall."
  ])assert.doesNotMatch(observationHints(prompt,"apply").join(" "),/For a connected duct or box move/);
});
