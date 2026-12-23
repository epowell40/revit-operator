import {test} from "node:test";
import assert from "node:assert/strict";
import {ductTapsStudy} from "../src/air_layout/duct_taps.js";

const main={id:70,a:[3,2,17],b:[33,2,17],profile:"rectangular",widthIn:18,heightIn:10,occupiedFt:[] as number[]};
const port={id:90,port:2,at:[16.625,13,10],profile:"round",widthIn:12,heightIn:12};
function body(d:typeof port){
  const [x,y,z]=d.at;
  return [d.id,0,x-.8,y-.8,z-1,x+.8,y+.8,z];
}
function study(changes:object={},d=port,m=main){
  const item={source:"host_bounds",service:"supply",bandFt:[8,22],main:m,devices:[d],boxes:[body(d)],held:[],...changes};
  return ductTapsStudy.calculate(ductTapsStudy.input.parse(item));
}
const swap=([x,y,z]:number[])=>[y,x,z];
test("a broad underside works when the assigned side is too shallow along either main direction",()=>{
  for(const transpose of [false,true])for(const reverse of [false,true])for(const sign of [-1,1]){
    const frame=(a:number[])=>transpose?swap(a):a;
    const d={...port,at:frame([16.625,2+11*sign,10])};
    const m={...main,a:frame(reverse?main.b:main.a),b:frame(reverse?main.a:main.b)};
    const result=study({},d,m),r=result.rows[0];
    assert.equal(r.status,"sketch");
    assert.ok("waypointsFt" in r&&r.tapFit);
    const prior=r.waypointsFt.at(-2)!,end=r.waypointsFt.at(-1)!;
    assert.deepEqual(prior.slice(0,2),end.slice(0,2));
    assert.ok(prior[2]<end[2]-main.heightIn/24);
    assert.equal(r.tapFit.face,"bottom");
    assert.equal(r.tapFit.spanIn,m.widthIn);
    assert.equal(r.tapFit.edgeIn,3);
    assert.equal(r.tapFit.endIn,157.5);
    assert.equal(r.tapFt,reverse?16.375:13.625);
    assert.equal(r.elbows,2);
    assert.match(result.limits,/No size, connection or clearance proof/);
  }
});

test("prefer a viable upper approach when the lower route is blocked and respect the band",()=>{
  const blocked=[[75,1,-1,1,8,37,3,16],body(port)];
  const r=study({boxes:blocked}).rows[0];
  assert.ok("waypointsFt" in r&&r.tapFit);
  assert.equal(r.tapFit.face,"top");
  assert.ok(r.waypointsFt.at(-2)![2]>17+main.heightIn/24);
  assert.equal(r.hitCount,0);
  const narrow=study({bandFt:[8,17.5],boxes:blocked}).rows[0];
  assert.equal(narrow.status,"hold");
  assert.ok(!("waypointsFt" in narrow)&&"nearestScreen" in narrow);
  assert.deepEqual(narrow.nearestScreen?.hits,[[75,1]]);
});

test("hold an overhang on every face without reserving space or assuming a free end",()=>{
  const m={...main,widthIn:11};
  const held=study({},port,m);
  assert.equal(held.planned,0);
  assert.equal(held.next,undefined);
  assert.equal(held.rows[0].status,"hold");
  assert.ok(!("rigidExample" in held.rows[0])&&"check" in held.rows[0]);
  assert.match(held.rows[0].check??"",/whether a free trunk end/);
  const small={...port,id:102,at:[24,13,10],widthIn:6,heightIn:6};
  const partial=study({devices:[port,small],boxes:[body(port),body(small)]},port,m);
  assert.equal(partial.planned,1);
  const assigned=partial.rows.find(r=>r.id===small.id);
  assert.ok(assigned&&"tapFit" in assigned&&assigned.tapFit?.face==="side");
  assert.equal(study({bandFt:[8,17.5]}, {...port,at:[16.625,13,15]}).planned,0);
});

test("transport an oblong upward collar through the actual elbows",()=>{
  const m={...main,widthIn:9};
  const direct={...port,profile:"rectangular",widthIn:14,heightIn:7};
  const turned={...direct,widthIn:7,heightIn:14};
  for(const [d,turns] of [[direct,1],[turned,2]] as const){
    const r=study({},d,m).rows[0];
    assert.equal(r.status,"sketch");
    assert.ok("tapFit" in r&&r.tapFit);
    assert.equal(r.elbows,turns);
    assert.equal(r.tapFit.face,"side");
    assert.equal(r.tapFit.alongIn,14);
    assert.equal(r.tapFit.acrossIn,7);
    assert.equal(r.tapFit.edgeIn,1.5);
    assert.equal(r.tapFt===13.625,turns===1);
  }
});

test("test both finite ends after any shift or approach change and retain occupied stations",()=>{
  for(const x of [3.25,32.75]){
    const d={...port,at:[x,13,10]};
    const m={...main,occupiedFt:[x-3,2,28]};
    const r=study({},d,m).rows[0];
    assert.ok("tapFit" in r&&r.tapFit);
    assert.ok(r.tapFit.endIn>=4);
    assert.ok(m.occupiedFt.every(s=>Math.abs(r.tapFt!-s)>=1.25));
    assert.equal(r.tapFit.endIn,12*Math.min(r.tapFt,30-r.tapFt)-6);
  }
  const tiny={...main,a:[16,2,17],b:[17,2,17]};
  assert.equal(study({},port,tiny).planned,0);
});

test("zero nominal edge is coordination work, and equal dimensions do not establish the profile",()=>{
  const round={...main,profile:"round",widthIn:12,heightIn:12};
  const same=study({},port,round).rows[0];
  assert.equal(same.status,"coordinate");
  assert.ok("tapFit" in same);
  assert.equal(same.tapFit?.edgeIn,0);
  assert.match(same.check??"",/nominal edge/);
  assert.equal(study({},port,{...round,widthIn:10,heightIn:10}).planned,0);
  const old=study({main:{...main,profile:undefined},devices:[{...port,profile:undefined,widthIn:6,heightIn:6}]});
  assert.equal(old.scope.main.profile,null);
  assert.equal(old.rows[0].collar.profile,null);
  assert.ok("tapFit" in old.rows[0]);
  assert.equal(old.rows[0].tapFit,null);
  assert.equal(old.rows[0].status,"sketch");
});

test("account for the elbow and main face, and mark insufficient rigid straight as coordination",()=>{
  const m={...main,widthIn:24,heightIn:14};
  const near={...port,at:[16.625,5,10]};
  const tight=study({},near,m).rows[0];
  assert.ok("straightCheck" in tight);
  assert.equal(tight.status,"coordinate");
  assert.equal(tight.elbows,1);
  assert.deepEqual(tight.straightCheck,{radiiIn:[18],straightIn:[66,6],short:1});
  const farther=study({}, {...near,at:[16.625,5.5,10]},m).rows[0];
  assert.ok("straightCheck" in farther);
  assert.equal(farther.status,"sketch");
  assert.deepEqual(farther.straightCheck.straightIn,[66,12]);
});
test("reserve one and a half times the bending dimension, not always the larger side",()=>{
  const m={...main,widthIn:12};
  const d={...port,profile:"rectangular",widthIn:14,heightIn:7};
  const r=study({},d,m).rows[0];
  assert.ok("straightCheck" in r);
  assert.deepEqual(r.straightCheck.radiiIn,[10.5]);
  assert.equal(r.straightCheck.short,0);
  assert.equal(r.straightCheck.straightIn[1],115.5);
});

test("measured tap reach beyond the face reduces the last piece even when the collar fits",()=>{
  const m={...main,widthIn:24,heightIn:14};
  const r=study({tapProjectionIn:5},{...port,at:[16.625,5.5,10]},m);
  const d=r.rows[0];
  assert.equal(r.scope.tapProjectionIn,5);
  assert.ok("straightCheck" in d);
  assert.deepEqual(d.straightCheck.straightIn,[66,7]);
  assert.equal(d.status,"coordinate");
  assert.throws(()=>study({tapProjectionIn:-1}));
});
