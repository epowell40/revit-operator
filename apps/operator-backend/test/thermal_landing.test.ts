import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { landingStudy as method } from "../src/thermal/landing.js";

type Input = z.output<typeof method.input>;
type Body = Input["section"]["obstacles"][number];

function sample(): Input {
  return {
    room:"studio",wall:"east",loops:[[0,0,12,0,12,14,0,14]],
    section:{originFt:[12,7,83],inward:[-1,0],along:[0,1],
      offset:0,next:null,bodies:0,geometryGaps:0,obstacles:[]},
    spanIn:[-33,33],faceAffIn:[0,96],windowIn:[110,78,54],
    plateIn:[3,4,1],centerIn:46,gapIn:1.5,approachIn:[24,30,3],heatGapIn:24,complete:true,
    travel:{entry:"door",xy:[0,7],widthIn:36,complete:true,barriers:[]}
  };
}

function measured(x:Input,...rows:Body[]) {
  x.section.obstacles=rows;
  x.section.bodies=rows.length;
  return x;
}
function run(x:Input) {
  return method.calculate(method.input.parse(x));
}
function panel(): Body {
  return {id:"A",alongIn:[-33,33],depthIn:[0,1.5],affIn:[51,64],kind:"wallFeature"};
}
function alternate() {
  const x=measured(sample(),panel());
  x.shallow={offsetIn:6,projectionIn:2};
  return x;
}

test("direct wall sample uses absolute host z, keeps standing space and records no acceptance",()=>{
  const row=run(sample());
  assert.equal(row.status,"provisional");
  assert.deepEqual(row.xy,[12,7]);
  assert.ok(Math.abs(row.zFt-83-46/12)<1e-6);
  assert.deepEqual(row.landingCenterFt,[10.75,7]);
  assert.equal(row.featureCount,0);
  assert.equal(method.single,true);
  assert.ok(JSON.stringify(z.toJSONSchema(method.input,{io:"input",target:"draft-7"})).length<22000);
});

test("upper and lower features need a measured non-overlapping height and clear floor offset",()=>{
  const a=alternate();
  const top=run(a);
  assert.equal(top.status,"height-review");
  assert.deepEqual(top.features,[{id:"A",side:"above",gapIn:3}]);
  assert.deepEqual(top.landingCenterFt,[10.25,7]);
  a.section.obstacles[0].affIn=[26,42];
  const low=run(a);
  assert.equal(low.status,"height-review");
  assert.deepEqual(low.features,[{id:"A",side:"below",gapIn:2}]);
  a.section.obstacles[0].affIn=[26,43];
  assert.equal(run(a).status,"hold");
  a.centerIn=50;
  a.section.obstacles[0].affIn=[51,64];
  assert.equal(run(a).status,"hold");
});

test("unclassified and deep objects remain hard even at a different elevation",()=>{
  const x=alternate();
  x.section.obstacles[0].kind=undefined;
  assert.equal(run(x).status,"hold");
  x.section.obstacles[0]=panel();
  x.section.obstacles[0].depthIn=[0,24];
  assert.equal(run(x).status,"hold");
  assert.equal(run(measured(sample(),panel())).status,"hold");
});

test("a broad shallow feature never hides a nested device or heat source",()=>{
  const x=measured(alternate(),panel(),{id:"B",alongIn:[-10,10],depthIn:[0,.5],affIn:[40,49]});
  assert.equal(run(x).status,"hold");
  x.section.obstacles[1]={id:"heater",alongIn:[-2,2],depthIn:[0,1],affIn:[48,50],kind:"heat"};
  assert.equal(run(x).status,"hold");
  assert.throws(()=>run(measured(alternate(),panel(),panel())),/Duplicate/);
});

test("continuous intervals recover a narrow off-center option without crossing the solids",()=>{
  const x=measured(sample(),{id:"left",alongIn:[-48,-8],depthIn:[0,5],affIn:[2,59]},
    {id:"right",alongIn:[22.36,39],depthIn:[0,30],affIn:[12,58]});
  const q=run(x);
  assert.equal(q.status,"provisional");
  assert.ok(q.alongIn>7 && q.alongIn<7.36);
  x.section.obstacles[1].alongIn=[22,39];
  assert.equal(run(x).status,"hold");
});

test("travel uses physical door leaves, retaining the clearance rectangle at the landing",()=>{
  const x=measured(sample(),{id:"leaf",kind:"doorClearance",
    alongIn:[-25,25],depthIn:[38,98],affIn:[0,84]});
  assert.equal(run(x).status,"hold");
  x.travel!.barriers=[{id:"leaf",footprints:[[3,1,6,1.2]]}];
  assert.equal(run(x).status,"provisional");
  x.section.obstacles[0].depthIn=[20,80];
  assert.equal(run(x).status,"hold");
});

test("blocked entrance, enclosed landing and a narrow path are never counted as clear",()=>{
  for (const footprints of [[[5,0,6,14]],[[0,4,.2,9]],[[5,0,6,6.1],[5,7.9,6,14]]]) {
    const x=sample();
    x.travel!.barriers=[{id:"trolley",footprints}];
    assert.equal(run(x).status,"hold");
  }
  const x=sample();
  x.travel!.barriers=[{id:"island",footprints:[[4,2,6,8]]}];
  assert.equal(run(x).status,"provisional");
});

test("room holes block both the standing area and travel, including very thin obstructions",()=>{
  const x=sample();
  x.loops.push([9.6,6,10.3,6,10.3,8,9.6,8]);
  assert.equal(run(x).status,"hold");
  x.loops[1]=[5,.5,5.02,.5,5.02,13.5,5,13.5];
  assert.equal(run(x).status,"hold");
});

test("unproven scope, sources and measured surface cannot be promoted",()=>{
  for (const patch of [{offset:1},{next:10},{geometryGaps:1},{bodies:0}]) {
    const x=alternate();
    Object.assign(x.section,patch);
    assert.equal(run(x).status,"hold");
  }
  const x=sample();
  assert.equal(run({...x,travel:undefined}).status,"hold");
  assert.equal(run({...x,complete:false}).status,"hold");
  assert.equal(run({...x,faceAffIn:[43,55]}).status,"hold");
  assert.equal(run({...x,windowIn:[110,78,25]}).status,"hold");
  assert.equal(run({...x,windowIn:[72,78,54]}).status,"hold");
  x.travel!.complete=false;
  assert.equal(run(x).status,"hold");
  assert.equal(method.input.safeParse({...x,assumeReach:true}).success,false);
});

test("orientation is bound to the measured face, including on an oblique translated wall",()=>{
  const x=alternate();
  const rotate=(p:number[])=>[.6*p[0]-.8*p[1]+320, .8*p[0]+.6*p[1]-815];
  x.loops=[[...rotate([0,0]),...rotate([12,0]),...rotate([12,14]),...rotate([0,14])]];
  x.travel!.xy=rotate([0,7]) as [number,number];
  const [a,b]=rotate([12,7]);
  x.section.originFt=[a,b,76];
  x.section.inward=[-.6,-.8];
  x.section.along=[-.8,.6];
  const q=run(x);
  assert.equal(q.status,"height-review");
  assert.ok(Math.hypot(q.xy[0]-a,q.xy[1]-b)<1e-6);
  x.section.inward=[.6,.8];
  assert.throws(()=>run(x),/axes/);
  x.section.along=[.8,-.6];
  assert.equal(run(x).status,"hold");
});

test("heat around the end of a return is checked outside the forward section",()=>{
  const x=sample();
  x.travel!.barriers=[{id:"fridge",heat:true,footprints:[[12.5,6.8,13,7.2]]}];
  assert.equal(run(x).status,"hold");
  x.travel!.barriers[0].heat=false;
  assert.equal(run(x).status,"provisional");
  measured(x,{id:"hot",kind:"heat",alongIn:[-1,1],depthIn:[-8,-2],affIn:[0,66]});
  assert.equal(run(x).status,"hold");
});

test("collinear boundary seams do not close an opening, but a physical return still does",()=>{
  const x=sample();
  x.loops=[[0,0,12,0,12,14,0,14,0,7.1,0,6.4]];
  assert.equal(run(x).status,"provisional");
  x.loops=[[0,0,12,0,12,14,0,14,0,7.1,3,7.1,3,6.8,0,6.8]];
  assert.equal(run(x).status,"hold");
});

test("the clearance disk cannot jump a partition in a long, busy room",()=>{
  const x=sample();
  x.loops=[[-190,0,12,0,12,14,-190,14]];
  x.travel!.xy=[-190,7];
  x.travel!.barriers=Array.from({length:155},(_,i)=>({
    id:String(i),footprints:[[-189+i,0,-188.5+i,.5]]
  }));
  assert.equal(run(x).status,"provisional");
  x.travel!.barriers.push({id:"curtain wall",footprints:[[-100,0,-99.999,14]]});
  assert.equal(run(x).status,"hold");
});

test("separate plan evidence retains a boundary item cropped from the section",()=>{
  const x=sample();
  x.travel!.barriers=[{id:"near-return",footprints:[[12.05,5,12.25,9]]}];
  assert.equal(run(x).status,"hold");
  x.travel!.barriers=[];
  measured(x,{id:"near-return",alongIn:[-20,20],affIn:[0,84],depthIn:[-7,-1]});
  assert.equal(run(x).status,"hold");
});

test("exact swept steps retain a narrow clear aisle without passing a tight obstruction",()=>{
  const x=sample();
  x.approachIn=[30,36,3];
  x.travel!.barriers=[{id:"shelves",footprints:[[2,0,7,5.72],[2,8.28,7,14]]}];
  assert.equal(run(x).status,"provisional");
  // 2.56 ft is clear for this trial. A 2.49 ft gap cannot pass a 2.5 ft disk.
  x.travel!.barriers[0].footprints[0]=[2,0,7,5.79];
  assert.equal(run(x).status,"hold");
});
