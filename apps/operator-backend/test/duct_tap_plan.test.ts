import {test} from "node:test";
import assert from "node:assert/strict";
import {analyzeDesignStudy} from "../src/design/study.js";

const main={id:9,a:[0,0,12],b:[25,0,12],widthIn:20,heightIn:14,occupiedFt:[]};
const device={id:10,port:4,at:[12,8,9],widthIn:6,heightIn:6};
const body=[10,0,11,7,8,13,9,9];
const q={source:"host_bounds",service:"return",bandFt:[8,15],main,devices:[device],boxes:[body],held:[]};
const study=(changes:object={})=>(analyzeDesignStudy({method:"duct_taps",items:[{...q,...changes}]})as any).rows[0];
test("screen a direct path from a measured collar, regardless of assigned main direction",()=>{
  for(const service of ["supply","return","exhaust"])for(const swap of [true,false]){
    const m=swap?{...main,a:main.b,b:main.a}:main;
    const res=study({service,main:m,held:[77]});
    assert.equal(res.planned,1);assert.deepEqual(res.held,[77]);
    assert.match(res.limits,/Host bounding boxes/);
    assert.equal(res.rows[0].port,4);
    assert.equal(res.rows[0].status,"sketch");
    assert.equal(res.rows[0].tapFt,swap?13:12);
    assert.equal(res.rows[0].ft,11);
    assert.deepEqual(res.rows[0].waypointsFt,[device.at,[12,8,12],[12,0,12]]);
  }
});
test("respect occupied taps, use perpendicular final leg and avoid giving a station to two devices",()=>{
  const d2={...device,id:6,at:[-8,12,9]};
  const vertical={...main,b:[0,24,12],occupiedFt:[12]};
  const r=study({main:vertical,devices:[d2,{...device,at:[8,12,9]}],boxes:[[10,0,7,11,8,9,13,9],[6,0,-9,11,8,-7,13,9]]});
  assert.equal(r.planned,2);
  assert.equal(r.rows[0].id,6);
  assert.ok(Math.abs(r.rows[0].tapFt-r.rows[1].tapFt)>=1);
  for(const v of r.rows){
    const pts=v.waypointsFt;assert.equal(v.elbows,2);assert.ok(Math.abs(v.tapFt-12)>=.75);
    assert.deepEqual(pts.at(-1),[0,v.tapFt,12]);assert.deepEqual(pts.at(-2).slice(1),[v.tapFt,12]);
  }
});
test("small pressure pipe stays visible but does not force a needless detour",()=>{
  const crossing=[4,2,0,3.5,11.9,25,4,12.1];
  const r=study({boxes:[body,crossing]}).rows[0];
  assert.equal(r.status,"coordinate");assert.equal(r.elbows,1);assert.deepEqual(r.hits,[[4,2]]);
  for(const kind of [0,1]){
    const s=study({boxes:[body,[4,kind,...crossing.slice(2)]]}).rows[0];
    assert.equal(s.status,"sketch");assert.equal(s.elbows,3);
    assert.ok(s.straightCheck.straightIn.every((inches:number)=>inches>=12));
    assert.equal(s.hitCount,0);
  }
});
test("move along a finite main when clear, respect screening limits and report holds separately",()=>{
  const r=study({boxes:[body,[2,1,11,3,7,13,5,16]]}).rows[0];
  assert.equal(r.status,"sketch");assert.equal(r.elbows,2);
  assert.ok(Math.abs(r.tapFt-12)>1.3);
  assert.equal(study({main:{...main,b:[2,0,12]}}).rows[0].status,"hold");
  const h=study({boxes:[body,[2,0,11,7,9.1,13,9,16]]}).rows[0];
  assert.equal(h.status,"hold");assert.deepEqual(h.nearestScreen.hits,[[2,0]]);
  assert.equal(h.waypointsFt,undefined);
  assert.equal(study({bandFt:[8,12],devices:[{...device,at:[12,8,11.8]}]}).planned,0);
});
test("reject ambiguous scope, truncated owners and inverted bounds",()=>{
  for(const item of [
    {service:"air"},{source:"link"},{bandFt:[12,8]},{held:[10]},{devices:[device,device]},
    {boxes:[]},{boxes:[body,body]},{boxes:[body,[12,1,3,2,1,0,1,2]]},
    ...[[1,1,12],[10,0,13],[0,0,12]].map(b=>({main:{...main,b}})),
    {main:{...main,occupiedFt:[40]}},{devices:Array(7).fill(device)}
  ])assert.throws(()=>study(item));
});

test("change elevation away from the obstruction when the tap and the vertical are blocked",()=>{
  const r=study({main:{...main,occupiedFt:[12]},boxes:[body,
    [12,1,0,7.6,10.7,25,8.4,11.9],
    [13,1,0,7.5,8,11.55,8.5,13],
    [14,1,12.45,7.5,8,25,8.5,13]
  ]}).rows[0];
  // The obstruction leaves less than 17 in above the collar. A 9 in
  // radius elbow cannot also leave 12 in of straight duct there.
  assert.equal(r.status,"coordinate");assert.equal(r.hitCount,0);
  assert.ok(r.straightCheck.short>0);
  assert.ok(r.straightCheck.straightIn[0]<12);
  assert.match(r.shortCheck,/12 inches/);
  const p=r.waypointsFt;assert.ok(p[1][2]<10.4);assert.ok(p[2][1]<7);
  assert.deepEqual(p.at(-1),[r.tapFt,0,12]);assert.ok(Math.abs(r.tapFt-12)>=.75);
});

test("identical width and height are not evidence of round shape or a specific level",()=>{
  const old=study();
  assert.equal(old.scope.levelId,null);
  assert.equal(old.scope.main.profile,null);
  assert.equal(old.rows[0].collar.profile,null);
  assert.throws(()=>study({main:{...main,profile:"round"}}));
  assert.throws(()=>study({devices:[{...device,profile:"round",heightIn:4}]}));
  assert.throws(()=>study({phaseId:9}));
  assert.throws(()=>study({levelId:44,phaseId:44}));
});

test("compact rigid examples preserve measured port zero, station, scope and profile",()=>{
  for(const profile of ["round","rectangular"]){
    const result=study({levelId:44,phaseId:28,main:{...main,profile:"rectangular"},
      devices:[{...device,port:0,profile}]});
    const r=result.rows[0];
    assert.equal(result.scope.levelId,44);assert.equal(result.scope.phaseId,28);
    assert.deepEqual(result.scope.main,{a:main.a,b:main.b,widthIn:20,heightIn:14,profile:"rectangular"});
    assert.equal(result.service,"return");assert.equal(result.mainId,main.id);
    assert.deepEqual(r.collar,{profile,widthIn:6,heightIn:6});assert.equal(r.port,0);
    assert.deepEqual(r.waypointsFt[0],device.at);
    assert.equal(r.rigidExample.segments,r.waypointsFt.length-1);
    assert.equal(r.rigidExample.takeoffs,1);assert.equal(r.elbows,r.rigidExample.segments-1);
    assert.match(result.next,/authorized rigid/);
    assert.match(result.next,/all intended segment/);
  }
  const blocked=study({bandFt:[9,12],devices:[{...device,at:[12,8,11.9]}]});
  assert.equal(blocked.planned,0);
  assert.equal(blocked.next,undefined);assert.equal(blocked.rows[0].rigidExample,undefined);
});

test("a station spilling past the main face is not a clear opening",()=>{
  const close=[["wall",0,1,25,1,3]];
  const direct=study({wallsFt:close,tapProjectionIn:6}).rows[0];
  assert.equal(direct.wallPlan.square,0);
  assert.equal(direct.wallPlan.issues,1);
  assert.deepEqual(direct.wallPlan.first,[[2,"wall","station"]]);
  const away=study({wallsFt:[["wall",0,3,25,3,3]],tapProjectionIn:6}).rows[0];
  assert.equal(away.wallPlan.square,1);
  assert.equal(away.wallPlan.issues,0);
});
test("discard unmeasured offsets without rejecting an otherwise covered tap",()=>{
  const wallsFt=[["wall",0,3,25,3,3]];
  const ok=study({wallsFt,wallAreaFt:[10.25,-1,13.75,9]}).rows[0];
  assert.equal(ok.tapFt,12);
  assert.equal(ok.wallPlan.square,1);
  const narrow=study({wallsFt,wallAreaFt:[11.9,-1,12.1,9]}).rows[0];
  assert.equal(narrow.status,"hold");
  assert.match(narrow.check,/wall survey/);
  assert.equal(narrow.waypointsFt,undefined);
});
