import {test} from "node:test";
import assert from "node:assert/strict";
import {analyzeDesignStudy,designScope,DESIGN_STUDY_TOOL} from "../src/design/study.js";
import {officeStudy} from "../src/project/office_study.js";

const sample=()=>({
  use:"dry_office",units:"in",room:[0,0,144,144],
  door:{wall:"bottom",hinge:[24,0],closedTip:[60,0],openTip:[24,36],height:84,reserveFloor:[24,0,60,36]},
  ceiling:{height:108,gridOrigin:[0,0],module:[24,24],reservedAccessTile:[48,48,72,72]},
  sites:{A:[0,72,24,120],B:[48,120,96,144],C:[120,48,144,96],P:[120,108,144,132]},
  basis:{grid:"assumed",backing:"unverified"}
});
const run=(changes:object={})=>officeStudy.calculate(officeStudy.input.parse({...sample(),...changes}));
test("a layout study returns independent reservations in local inches without a placement claim",()=>{
  const r=run(),a=r.answer!;
  assert.deepEqual([r.state,r.authority,r.placementVerified,r.review.length],["SKETCH","none",false,2]);
  assert.equal(a.wall.length,9);
  const tiles=new Set<string>();
  for(const [,x,y,right,top] of a.ceiling){
    assert.equal(x%24+y%24,0);
    assert.ok(x>=0&&y>=0&&right<=144&&top<=144);
    assert.equal(right-x,24);assert.equal(top-y,24);
    assert.ok(x!==48||y!==48);
    const key=[x,y].join();assert(!tiles.has(key));tiles.add(key);
  }
  for(const key of ["A","B","C","P"]){
    const pair=a.wall.filter(v=>v[1]===key);
    assert.equal(pair.length,2);
    const [p,q]=pair;
    assert.equal(p[0],"power");assert.equal(q[0],"data");
    assert.equal(p[4],q[4]);assert.equal(p[4],18);
    assert.equal(Math.hypot(p[2]-q[2],p[3]-q[3]),8);
  }
  assert.match(designScope("Plan the coordinated MEP design for an ordinary office"),/office_concept/);
  assert.ok(DESIGN_STUDY_TOOL.inputSchema.properties.method.enum.includes("office_concept"));
  const packet=analyzeDesignStudy({method:"office_concept",items:[sample()]});
  assert("rows" in packet);assert.deepEqual(packet.rows[0],r);
  assert.ok(JSON.stringify(analyzeDesignStudy({method:"office_concept"})).length<16384);
});
test("a service pair shifts together around casework and a tile reservation survives a grid change",()=>{
  const wall={side:"right",box:[66,10,70,31]};
  const a=run().answer!,b=run({exclusions:{walls:[wall]}}).answer!;
  const c=b.wall.filter(v=>v[1]==="C");
  assert.deepEqual(a.wall.filter(v=>v[1]!=="C"),b.wall.filter(v=>v[1]!=="C"));
  assert.equal(c[1][3]-c[0][3],8);
  assert.ok(c.every(v=>v[3]-2>=70));
  const grid=run({ceiling:{...sample().ceiling,gridOrigin:[3,7]}});
  for(const [,x,y,right,top] of grid.answer!.ceiling){
    assert.ok(x>=72||y>=72||right<=48||top<=48);
    assert.equal((x-3)%24,0);assert.equal((y-7)%24,0);
  }
});
test("no straddling a support, no points invented for missing backing, no hidden collisions",()=>{
  const split=run({sites:{A:[0,50,24,72]},exclusions:{walls:[{side:"left",box:[60,10,62,30]}]}});
  assert.equal(split.state,"HOLD");
  assert.equal(split.answer!.wall.filter(v=>v[1]==="A").length,0);
  assert.equal(run({sites:{A:[36,94,48,110]}}).state,"HOLD");
  assert.equal(run({sites:{A:[15,0,46,7]}}).answer,null);
  assert.equal(run({exclusions:{overhead:[[0,0,144,144]]}}).state,"HOLD");
  assert.equal(run({exclusions:{overhead:[[0,72,72,144]]}}).state,"HOLD");
  assert.equal(run({ceiling:{...sample().ceiling,module:[.0001,.0001]}}).state,"HOLD");
  assert.equal(run({door:{...sample().door,openTip:[24,38]}}).answer,null);
});
test("mirror top door, preserve assumptions, reject claims of approval or mismatched units",()=>{
  const top=run({door:{wall:"top",hinge:[18,144],closedTip:[54,144],openTip:[18,108],
    reserveFloor:[18,108,54,144],height:84},sites:{R:[128,30,144,72]},
    assumptions:{plateSize:5,pairClearance:5,outletHeight:42}});
  const [s,p,d]=top.answer!.wall;
  assert.deepEqual(s,["switch","ENTRY",60,144,44]);
  assert.equal(d[3]-p[3],10);assert.equal(d[4],42);
  for(const invalid of [{authority:"granted"},{use:"clinical"},{units:"ft"},{sites:{}},
      {sites:{ENTRY:[0,0,1,1]}},{sites:{A:[0,44,24,98],a:[12,100,100,130]}},
      {exclusions:{overhead:Array(129).fill([1,2,3,4])}}])assert.throws(()=>run(invalid));
});
test("site enumeration order must not decide who gets a service span",()=>{
  const sites=[["C",[0,80,20,120]],["A",[0,80,20,120]]];
  const a=run({sites:Object.fromEntries(sites)});
  assert.equal(a.state,"SKETCH");
  assert.deepEqual(a,run({sites:Object.fromEntries(sites.reverse())}));
  const ys=a.answer!.wall.filter(v=>v[1]!=="ENTRY").map(v=>v[3]).sort((x,y)=>x-y);
  assert.ok(ys.every((y,i)=>i===0||y>=ys[i-1]+4));
});
