import assert from "node:assert/strict";
import test from "node:test";
import { analyzeDesignStudy, designStudyGuidance } from "../src/design/study.js";
import { straightRound } from "../src/air_layout/runout.js";
import { airBatch } from "../src/air_layout/index.js";

const compare=(cfm:number,other:Record<string,unknown>={})=>
  (analyzeDesignStudy({method:"air_runout",items:[{role:"supply",cfm,...other}]}) as any).rows[0];
const make=(n:number)=>({role:"supply",mount:"ceiling",mark:"C"+(n/2-2),typeId:"D"+n,product:"Ceiling diffuser",
  style:"louvered",faceIn:[18,18],moduleIn:[24,24],neckIn:[n],ref:"Type and schedule",maxCfm:700});
const options=[6,8,10,12].map(make);
const outline=[[0,0],[18,0],[18,20],[0,20]];
function layout(cfm:number,catalog:unknown[]=options,extra:Record<string,unknown>={}):any{
  return airBatch([{id:"A",name:"Office",frame:"here",floorFt:0,ringsFt:[outline],ceilingStatus:"unknown",
    catalog,loads:{basis:"balance",supplyCfm:cfm,returnCfm:0,exhaustCfm:0},...extra}])[0];
}
test("ordinary unmarked round runouts include the upper end of every range and stop after the table",()=>{
  const points=[[.1,6],[100,6],[100.01,8],[101,8],[200,8],[200.01,10],[201,10],[400,10],[400.01,12],[401,12],[600,12]];
  for(const [cfm,d]of points){
    const {target}=compare(cfm);
    assert.equal(target.diameterIn,d);
    assert.equal(target.preferredNeckIn,d);
    assert.equal(target.observedMatch,null);
    if(cfm<=400){
      const [v]=layout(cfm).devices;
      assert.equal(v.runout.diameterIn,d);
      assert.equal(v.runout.preferredNeckIn,d);
      assert.equal(v.runout.match,"selected");
      assert.equal(v.neckIn[0],d);
      assert.equal(v.typeId,"D"+d);
    }
  }
  assert.equal(compare(0).target,null);
  assert.equal(compare(600.01).target,null);
  assert.equal(layout(0).devices.length,0);
  assert.throws(()=>compare(-1));
  assert.throws(()=>compare(100,{role:"main"}));
  assert.throws(()=>compare(150,{neck:{diameterIn:6}}));
});
test("use the true round neck and keep the office preference separate from alternate or unresolved systems",()=>{
  const types=[{...make(6),mark:"C2"},{...make(8),mark:"C6"},{...make(10),mark:"C1"}];
  const d=layout(151,types).devices[0];
  assert.equal(d.mark,"C6");assert.equal(d.typeId,"D8");
  const unsupported=layout(170,[make(6),make(10)]).devices[0];
  assert.equal(unsupported.typeId,null);assert.equal(unsupported.neckIn,null);
  assert.equal(unsupported.runout.preferredNeckIn,8);
  assert.equal(unsupported.runout.match,"review_selection");
  assert.ok(unsupported.checks.includes("match_runout_neck"));
  const low=layout(145,[{...make(8),minCfm:150},make(6)]).devices[0];
  assert.equal(low.typeId,null);assert.equal(low.runout.reviewMark,"C2");
  assert.ok(low.checks.includes("below_family_range"));
  const alternative=layout(175,[{...make(6),style:"perforated"}],{policy:{supplyStyle:"perforated"}}).devices[0];
  assert.equal(alternative.typeId,"D6");assert.equal(alternative.runout,undefined);
  assert.equal(layout(70,[],{name:"Operating Room"}).devices.length,0);
  assert.equal(layout(150,[],{ceilingStatus:"open"}).devices[0].runout,undefined);
  const grille=compare(425,{role:"exhaust"}).target;
  assert.equal(grille.diameterIn,12);assert.equal(grille.preferredNeckIn,null);
});
test("split before selection, conserve the last cent of CFM and fit each individual module",()=>{
  const sample=layout(400.01,[make(10),{...make(8),moduleIn:[36,36]}]);
  assert.deepEqual(sample.devices.map((d:any)=>[d.cfm,d.runout.diameterIn,d.moduleIn[0]]),[[200.01,10,24],[200,8,36]]);
  assert.equal(sample.proposed,2);
  assert.deepEqual(layout(600).devices.map((d:any)=>[d.cfm,d.neckIn[0]]),[[300,10],[300,10]]);
  assert.deepEqual(layout(1820).devices.map((d:any)=>d.cfm),[364,364,364,364,364]);
  assert.ok(compare(600).checks.includes("compare_multiple_supplies"));
});
test("report conflicting explicit sizes without changing them or quietly forcing a reducer",()=>{
  const branch={diameterIn:8,ref:"Printed branch"};
  const x=compare(300,{branch,neck:{diameterIn:6,ref:"Measured connector"}});
  assert.equal(x.action,"review");assert.equal(x.target.diameterIn,8);
  assert.equal(x.target.officeDiameterIn,10);assert.equal(x.target.observedMatch,false);
  for(const s of ["above_friction_target","explicit_branch_differs_from_default","resolve_runout_neck_mismatch"])
    assert.ok(x.checks.includes(s));
  assert.equal(compare(150,{branch,neck:branch}).target.observedMatch,true);
  assert.equal(compare(150,{neck:branch}).target.observedMatch,null);
  assert.equal(compare(150,{neck:branch}).target.neckMatchesOffice,true);
  assert.equal(compare(150,{neck:branch}).target.branchMatchesOffice,null);
  assert.equal(layout(150,[{...make(8),typeId:null}]).devices[0].runout.match,"schedule_only");
});
test("standard air rigid duct friction screen stays distinct from flex, fittings and diffuser loss",()=>{
  for(const [flow,diameter,expected]of [[100,6,.0832],[200,8,.0719],[300,8,.1507],[400,10,.0856],[600,12,.0737]]){
    const c=straightRound(flow,diameter);
    assert.ok(c.frictionInWgPer100Ft!==null&&Math.abs(c.frictionInWgPer100Ft-expected)<.0001);
  }
  assert.equal(straightRound(1,6).frictionInWgPer100Ft,null);
  assert.equal(straightRound(100,6).velocityFpm,509);
  assert.match(designStudyGuidance("Compare diffuser necks to low-pressure duct runouts",true),/air_runout/);
  assert.doesNotMatch(designStudyGuidance("Check friction for hydronic piping runouts",true),/air_runout/);
});
