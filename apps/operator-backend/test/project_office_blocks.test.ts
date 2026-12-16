import test from "node:test";
import assert from "node:assert/strict";
import {planOffice,lightZones,lightZoneIndex,type Office,type Box,type Point} from "../src/project/office.js";

function room(w=168,h=120,spec:Office['luminaire']={footprint:[24,48],count:2}):Office {
  return {room:[0,0,w,h],ceiling:{height:114,module:[24,24],gridOrigin:[0,0]},
    door:{wall:"bottom",hinge:[w-6,0],closedTip:[w-36,0],openTip:[w-6,30],height:82,reserveFloor:[w-36,0,w-6,30]},
    sites:{work:[12,h-24,60,h]},luminaire:spec};
}
const touches=(a:Box,b:Box)=>a[2]>b[0]&&b[2]>a[0]&&a[3]>b[1]&&b[3]>a[1];
function check(q:Office,n:number) {
  const r=planOffice(q);
  assert.equal(r.state,"SKETCH",r.gaps.join(" "));
  const marks=r.answer!.ceiling,lights=marks.filter(v=>v[0]==="light");
  assert.equal(lights.length,n);
  const [x,y]=q.ceiling.gridOrigin,[dx,dy]=q.ceiling.module;
  const used:Box[]=[...q.exclusions?.overhead??[]];
  if(q.ceiling.reservedAccessTile)used.push(q.ceiling.reservedAccessTile);
  for(const [kind,...b] of marks){
    const sx=b[2]-b[0],sy=b[3]-b[1];
    const [w,h]=kind==="light"?q.luminaire!.footprint:[dx,dy];
    assert.ok((w===sx&&h===sy)||(kind==="light"&&q.luminaire!.rotate&&h===sx&&w===sy));
    assert.ok(b[0]>=q.room[0]&&b[1]>=q.room[1]&&b[2]<=q.room[2]&&b[3]<=q.room[3]);
    assert.ok(b.every((v,i)=>Number.isInteger((v-(i%2?y:x))/(i%2?dy:dx))));
    assert.ok(!used.some(u=>touches(u,b)),kind);
    if(kind==="supply")assert.ok(!Object.values(q.sites).some(u=>touches(u,b)));
    used.push(b);
  }
  const regions=Math.ceil(Math.max(q.room[2]-q.room[0],q.room[3]-q.room[1])/(2*q.ceiling.height));
  for(const kind of ["supply","return","sensor"])assert.equal(marks.filter(m=>m[0]===kind).length,kind==="sensor"?1:regions);
  if(q.airGap)for(const [,a,b,c,d] of marks.filter(v=>v[0]==="supply")){
    for(const [,e,f,g,h] of marks.filter(v=>v[0]==="return")){
      const distance=q.airGap.measure==="centers"?Math.hypot((a+c-e-g)/2,(b+d-f-h)/2):
        Math.hypot(Math.max(0,e-c,a-g),Math.max(0,f-d,b-h));
      assert.ok(distance>=q.airGap.inches);
    }
  }
  return lights;
}
function held(q:Office){
  const p=planOffice(q);
  assert.equal(p.state,"HOLD");assert.ok(p.gaps.length);assert.equal(p.answer?.ceiling.length??0,0);
}

test("without a luminaire keep existing behavior, default count retains its original geometric basis",()=>{
  const q=room(168,120,{footprint:[24,48]});
  const legacy=room();delete legacy.luminaire;
  const p=planOffice(legacy);
  assert.equal(p.state,"SKETCH");
  assert.ok(p.answer!.ceiling.every(([,x,y,X,Y])=>X-x===24&&Y-y===24));
  const lights=check(q,2);
  assert.deepEqual(lights.map(([, ...b])=>lightZoneIndex(lightZones(q.room,2,1),b)),[0,1]);
  assert.doesNotMatch(planOffice(q).answer!.rationale,/each ceiling reservation uses one/i);
});

test("rotation is opt-in even with enough cells, including an obstruction inside the longer footprint",()=>{
  const q=room(120,96,{footprint:[72,24],count:2});
  q.exclusions={overhead:[[25,0,26,96],[73,0,74,96]]};
  assert.equal(planOffice(q).availableCells,12);
  held(q);
  q.luminaire!.rotate=true;
  assert.ok(check(q,2).every(([,x,y,X,Y])=>X-x===24&&Y-y===72));
});

test("a disjoint access tile and a continuous blocked stripe force a complete rotated packing",()=>{
  const q=room(96,72);
  q.ceiling.reservedAccessTile=[0,0,24,24];
  q.exclusions={overhead:[[0,24,96,48]]};
  held(q);
  q.luminaire!.rotate=true;
  assert.equal(planOffice(q).availableCells,7);
  check(q,2);
});

test("rotating a non-square grid requires exact integer spans and every requested rectangle",()=>{
  const q=room(168,120,{footprint:[36,24],count:3});
  q.ceiling.module=[24,12];
  held(q);q.luminaire!.rotate=true;
  check(q,3);
  q.luminaire!.footprint=[36,23.75];
  held(q);
});

test("translation, reflection, negative local coordinates and partial edge strips",()=>{
  const q=room(176,128,{footprint:[48,24],count:4});
  q.ceiling.gridOrigin=[4,4];
  q.exclusions={overhead:[[100,4,124,28]]};
  check(q,4);
  const reflect=([x,y]:Point):Point=>[102.5-x,y-8.25];
  const flip=([x,y,u,v]:Box):Box=>[...reflect([u,y]),...reflect([x,v])];
  q.room=flip(q.room);
  q.ceiling.gridOrigin=reflect(q.ceiling.gridOrigin);
  q.door={...q.door,hinge:reflect(q.door.hinge),closedTip:reflect(q.door.closedTip),
    openTip:reflect(q.door.openTip),reserveFloor:flip(q.door.reserveFloor)};
  q.sites.work=flip(q.sites.work);
  q.exclusions.overhead=q.exclusions.overhead!.map(flip);
  check(q,4);
});

test("center and edge air rules apply to every pair, including other regions",()=>{
  const q=room(96,72);
  q.airGap={inches:60,measure:"centers"};
  check(q,2);q.airGap.measure="edges";held(q);
  const long=room(288,120,{footprint:[48,24],count:4});
  long.airGap={inches:36,measure:"edges"};
  check(long,4);
});

test("exact prime count distributes across zones and keeps all air reservations",()=>{
  const q=room(240,144,{footprint:[48,24],count:5});
  const zones=lightZones(q.room,3,2,5),marks=check(q,5);
  assert.deepEqual(marks.map(([, ...b])=>lightZoneIndex(zones,b)),[0,1,2,3,4]);
});

test("reject malformed, undersized and oversized problems without one-cell substitutions",()=>{
  for(const count of [0,1.25,5,58,Infinity]) held(room(96,72,{footprint:[48,24],count}));
  held(room(120,96,{footprint:[0,24]}));
  held(room(120,96,{footprint:[24,NaN]}));
  held(room(960,984));
  assert.deepEqual(lightZones([0,0,100,100],1e-10,1e10),[]);
});

test("at the single-room tile limit remain deterministic and check every service pair",()=>{
  const q=room(960,960,{footprint:[48,24],count:32,rotate:true});
  q.airGap={inches:480,measure:"edges"};
  assert.equal(planOffice(q).availableCells,1600);
  assert.deepEqual(check(q,32),check(q,32));
});
