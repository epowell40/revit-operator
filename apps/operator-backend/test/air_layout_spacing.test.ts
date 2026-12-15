import assert from "node:assert/strict";
import test from "node:test";
import { axes, edgeGap, rectangle } from "../src/air_layout/geometry.js";
import { airBatch } from "../src/air_layout/index.js";
import type { XY } from "../src/air_layout/schema.js";

const ref="Project spacing brief";
const policy=(minFt:number,basis:"centers"|"edges"="centers")=>({supplyReturnSeparation:{minFt,basis,ref}});
const ring=(w:number,h:number):XY[]=>[[0,0],[w,0],[w,h],[0,h]];
function trial(w:number,h:number,options:Record<string,unknown>={}){
  const [r]=airBatch([{id:"A",name:"Office",frame:"host",ringsFt:[ring(w,h)],floorFt:0,
    ceilingStatus:"unknown",obstaclesComplete:true,
    loads:{basis:"balance",supplyCfm:100,returnCfm:100,exhaustCfm:0},...options}]);
  assert.ok("coverage" in r);
  return r;
}
const near=(x:number,y:number)=>assert.ok(Math.abs(x-y)<1e-6,`${x} vs ${y}`);

test("shortest plan distance covers oblique edges, corners, crossings and common rotations",()=>{
  const a=rectangle([0,0],[24,24],axes(0));
  const b=rectangle([6,0],[48,24],axes(45));
  near(edgeGap(a,b),5-3/Math.SQRT2);
  near(edgeGap(b,a),edgeGap(a,b));
  near(edgeGap(a,rectangle([2,0],[24,24],axes(0))),0);
  near(edgeGap(rectangle([0,0],[72,12],axes(90)),rectangle([0,0],[72,12],axes(0))),0);
  const frame=axes(-31),[x,y]=frame.host([6,7]);
  near(edgeGap(rectangle([4000,-3000],[48,24],frame),rectangle([4000+x,-3000+y],[24,48],frame)),5);
});

test("centers and edges produce different legal pairs and an explicit unresolved return",()=>{
  const base=trial(8,2);
  assert.equal(base.coverage?.supplyReturnSeparation,undefined);
  const centered=trial(8,2,{policy:policy(6)});
  assert.equal(centered.proposed,2);
  assert.deepEqual(centered.coverage?.supplyReturnSeparation,
    {minFt:6,basis:"centers",ref,nearestFt:6,expectedPairs:1,checkedPairs:1,status:"measured"});
  const edged=trial(8,2,{policy:policy(6,"edges")});
  assert.equal(edged.status,"partial");
  assert.equal(edged.devices[1].positionFt,null);
  assert.ok(edged.devices[1].checks.includes("review_supply_return_separation"));
  assert.ok(edged.holds.includes("supply_return_separation_unverified"));
  assert.equal(edged.coverage?.supplyReturnSeparation?.nearestFt,null);
  assert.equal(edged.coverage?.supplyReturnSeparation?.status,"held");
  assert.throws(()=>trial(8,2,{policy:{supplyReturnSeparation:{basis:"edges",minFt:2}}}));
});

const type=(role:string,faceIn:XY)=>({typeId:role,mark:role,product:"Schedule",role,mount:"ceiling",
  style:role==="supply"?"louvered":"fixed_blade",moduleIn:[24,24],faceIn,neckIn:[9,9],maxCfm:120,ref});

test("larger face and module control edge measurement while margins still control fit",()=>{
  const face={id:"c",kind:"act",zFt:9,ringsFt:[ring(10,4)],
    grid:{originFt:[2,2],pitchIn:[72,60],angleDeg:0,ref}};
  const settings={ceilingStatus:"observed",ceilings:[face],catalog:[type("supply",[36,12]),type("return",[12,24])]};
  const pair=trial(10,4,{...settings,policy:{...policy(3.5,"edges"),marginIn:3}});
  assert.equal(pair.proposed,2);
  assert.equal(pair.coverage?.supplyReturnSeparation?.nearestFt,3.5);
  assert.equal(trial(10,4,{...settings,policy:policy(3.51,"edges")}).proposed,1);
  assert.equal(trial(10,4,{...settings,policy:{...policy(3.5,"edges"),marginIn:7}}).proposed,1);
});

test("a rotated ceiling grid cannot be bypassed to satisfy a larger separation",()=>{
  const frame=axes(37),boundary=ring(8.1,2.2).map(frame.host);
  const face={id:"c",kind:"act",zFt:9,ringsFt:[boundary],
    grid:{originFt:frame.host([1.05,1.1]),pitchIn:[72,24],angleDeg:37,ref}};
  const cfg={ringsFt:[boundary],ceilingStatus:"observed",ceilings:[face]};
  const ok=trial(0,0,{...cfg,policy:policy(3.99,"edges")});
  assert.equal(ok.proposed,2);near(ok.coverage!.supplyReturnSeparation!.nearestFt!,4);
  assert.ok(ok.devices.every(d=>d.angleDeg===37&&d.ceilingId==="c"));
  assert.equal(trial(0,0,{...cfg,policy:policy(4.1,"edges")}).proposed,1);
});

test("compare every supply to every return and leave the exhaust outside that rule",()=>{
  const loads={basis:"balance",supplyCfm:500,returnCfm:200,exhaustCfm:100};
  const r=trial(22,12,{policy:policy(6,"edges"),loads,catalog:[type("return",[24,24])]});
  assert.equal(r.proposed,5);
  const gaps:number[]=[];
  for(const s of r.devices.filter(d=>d.role==="supply"))for(const t of r.devices.filter(d=>d.role==="return")){
    const [a,b]=s.positionFt!,[x,y]=t.positionFt!;
    gaps.push(Math.hypot(Math.max(0,Math.abs(a-x)-2),Math.max(0,Math.abs(b-y)-2)));
  }
  assert.equal(gaps.length,4);assert.ok(Math.min(...gaps)>=6);
  const check=r.coverage!.supplyReturnSeparation!;
  assert.equal(check.checkedPairs,4);near(check.nearestFt!,Math.min(...gaps));
  const two={loads:{...loads,supplyCfm:100,returnCfm:0}};
  assert.deepEqual(trial(7,4,{...two,policy:policy(100,"edges")}),trial(7,4,two));
});

test("open supports respect XY separation despite elevation and expose provisional strip depth",()=>{
  const support=(id:string,x:number,z:number,role:string)=>({id,faceFt:[x,5,z],roles:[role],ref,
    mount:"duct",inwardDeg:0,clearIn:[30,30]});
  const nearSupply=support("near",10,8,"supply"),other=support("far",2,8,"supply");
  const first={ceilingStatus:"open",supports:[nearSupply,support("ret",13,15,"return")]};
  assert.equal(trial(20,10,{...first,policy:policy(6)}).proposed,1);
  const r=trial(20,10,{...first,supports:[...first.supports,other],policy:policy(6,"edges")});
  assert.equal(r.proposed,2);assert.equal(r.devices[0].supportId,"far");
  assert.equal(r.coverage?.supplyReturnSeparation?.nearestFt,10.5);
  assert.ok(r.holds.includes("verify_open_spacing_projection"));
});

test("bounded pair search retains opposite unobstructed extremes when only the diagonal fits",()=>{
  const limit=Math.hypot(15.3,9.7);
  const result=trial(19.3,13.7,{policy:policy(limit-.001,"edges")});
  assert.equal(result.proposed,2);near(result.coverage!.supplyReturnSeparation!.nearestFt!,limit);
});

test("a narrow offset without a grid can clear a light and retain unknown mount and elevation",()=>{
  const q={ringsFt:[[[0,2.9],[0,.5],[4.5,.5],[4.5,0],[6.5,0],[6.5,2.9]]],
    obstacles:[{id:"A",kind:"light",boxFt:[[3,2,8],[3.6,2.7,10]]}],loads:{basis:"source",supplyCfm:80}};
  const [d]=trial(0,0,q).devices;assert.ok(d.positionFt);
  const [x,y,z]=d.positionFt;
  assert.ok((x<=2||x>=4.6)&&y>=1&&y<=1.9);
  assert.equal(z,null);assert.equal(d.mount,"unknown");
  assert.equal(trial(0,0,{...q,policy:{marginIn:8}}).proposed,0);
});
