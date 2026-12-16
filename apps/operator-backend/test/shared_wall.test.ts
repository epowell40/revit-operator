import assert from "node:assert/strict";
import test from "node:test";
import {analyzeDesignStudy, designScope} from "../src/design/study.js";
import { z } from "zod";
import { wallPairStudy as study } from "../src/project/shared_wall.js";

type Input=z.infer<typeof study.input>;
type Device=Input["a"]["devices"][number];
function d(id:string,x:number,z:number|null,depth=3):Device{
  return {id,label:"Power",alongIn:x,zIn:z,box:{widthIn:4,heightIn:6,depthIn:depth}};
}
const wall=(a:Device[],b:Device[],thicknessIn:number|null=5):Input=>({
  lengthIn:120,thicknessIn,a:{originIn:0,sign:1,devices:a},b:{originIn:0,sign:1,devices:b}
});
const run=(p:Input)=>study.calculate(study.input.parse(p));

test("use the two measured origins and signs, preserving unlike labels and side-local IDs",()=>{
  const p=wall([d("i",21,18)],[{...d("i",96,19),label:"Data"}]);
  p.a.originIn=11;
  p.b.sign=-1;p.b.originIn=128;
  const y=run(p);
  assert.deepEqual([y.a[0].xIn,y.b[0].xIn],[32,32]);
  assert.deepEqual(y.exceptions,[{a:"i",b:"i",kind:"overlap",boxSpanIn:[4,5,1]}]);
  assert.deepEqual(run({...p,a:p.b,b:p.a}).exceptions,y.exceptions);
});

test("reflect, translate the local origins and shift the elevation datum",()=>{
  const p=wall([d("x",82,80)],[d("y",80,83)]);
  const q=wall([d("x",12,8)],[d("y",10,11)]);
  q.a.originIn=q.b.originIn=50;
  q.a.sign=q.b.sign=-1;
  assert.deepEqual(run(p).exceptions,run(q).exceptions);
  assert.deepEqual(run(p).exceptions[0].boxSpanIn,[2,3,1]);
});

test("a gap in any measured dimension rules out overlap, no depth-only conflict",()=>{
  for(const b of [d("offset",45,18,6),d("high",40,25,6)]){
    const y=run(wall([d("a",40,18,7)],[b]));
    assert.equal(y.counts.separated,1);
    assert.deepEqual(y.exceptions,[]);
    assert.deepEqual(y.a[0].zones,["beyond_opposite_face"]);
    assert.deepEqual(y.b[0].zones,["beyond_opposite_face"]);
  }
  assert.equal(run(wall([d("a",40,18,2)],[d("b",40,18,2)])).counts.separated,1);
});

test("wall edges and box boundary contact do not become positive overlap",()=>{
  const y=run(wall([d("a",2,14,5),d("a2",119,18)],[d("b",6,14),d("b2",118,24)]));
  assert.equal(y.counts.contact,2);
  assert.equal(y.counts.overlap,0);
  assert.deepEqual(y.a[0].zones,["touch_start","touch_opposite_face"]);
  assert.deepEqual(y.a[1].zones,["beyond_end"]);
  assert.deepEqual(y.b[1].zones,["touch_end"]);
  assert.equal(run(wall([d("a",72,14,2)],[d("b",72,14,3)])).counts.contact,1);
  const nested=run(wall([d("a",1,40,7)],[d("b",1,40,9)]));
  assert.deepEqual(nested.exceptions[0].boxSpanIn,[3,6,5]);
});

test("missing box dimensions never turn a planning rectangle into measured evidence",()=>{
  const symbol={widthIn:4,heightIn:6};
  for(const partial of [{heightIn:6,depthIn:3},{widthIn:4,depthIn:3},{widthIn:4,heightIn:6},null]){
    const q=wall([{...d("a",24,18),box:partial,projection:symbol}],[d("b",25,18)]);
    const y=run(q);
    assert.equal(y.counts.projected,1);
    assert.ok(y.exceptions[0].boxSpanIn.includes(null));
    assert.deepEqual(y.exceptions[0].kind==="projected"&&y.exceptions[0].planSpanIn,[3,6]);
    assert.equal(y.counts.overlap,0);
  }
  const q=wall([d("a",24,18)],[d("b",25,18)],null);
  assert.equal(run(q).counts.projected,1);
  const gap=wall([{...d("a",24,18),box:null,projection:symbol}],[d("b",38,18)]);
  const y=run(gap);
  assert.equal(y.counts.unresolved,1);
  assert.equal(y.counts.separated,0);
  assert.equal(y.unresolvedWithPlanGap,1);
  assert.deepEqual(y.exceptions,[]);
});

test("no elevation, no inferred height. Keep all identities and aligned center risks",()=>{
  const a={...d("a",24,null),box:null};
  const b={...d("b",24,18),box:null};
  const u=run(wall([a],[b]));
  assert.deepEqual(u.a[0].missing,["elevation","width","height","depth"]);
  assert.equal(u.a[0].zIn,null);
  assert.equal(u.compared,1);
  assert.equal(u.counts.unresolved,1);
  assert.equal(u.exceptions[0].b,"b");
  assert.equal(run(wall([{...a,zIn:18}],[b])).counts.projected,1);
  assert.equal(run(wall([{...a,zIn:18}],[d("b",25,20)])).counts.projected,1);
});

test("all cross-face pairings are counted and positive overlaps outrank unknowns",()=>{
  const devices=Array.from({length:12},(_,i)=>({...d("i"+i,60,i===11?20:null),label:"x".repeat(32)}));
  const y=run(wall(devices,devices));
  assert.equal(y.compared,144);
  assert.equal(y.counts.overlap,1);
  assert.equal(y.counts.unresolved,143);
  assert.equal(y.exceptions.length,20);
  assert.equal(y.omittedExceptions,124);
  assert.equal(y.exceptions[0].kind,"overlap");
  assert.equal(y.a.length+y.b.length,24);
  assert.ok(Buffer.byteLength(JSON.stringify(y))<24*1024);
  assert.ok(Buffer.byteLength(JSON.stringify(z.toJSONSchema(study.input,{io:"input",target:"draft-7"})))<24*1024);
});

test("invalid extents, missing elevations, ambiguous signs, duplicated IDs and extra claims are rejected",()=>{
  const p=wall([d("a",30,18)],[d("b",40,18)]);
  assert.throws(()=>run(wall([d("bad",-1,18)],p.b.devices)));
  assert.throws(()=>run(wall([d("bad",121,18)],p.b.devices)));
  assert.throws(()=>run(wall([d("bad",50,18,0)],p.b.devices)));
  assert.throws(()=>run(wall([d("a",50,18),d("a",54,20)],p.b.devices)));
  assert.throws(()=>run(wall(Array.from({length:13},(_,i)=>d("d"+i,60,18)),p.b.devices)));
  for(const q of [{...p,verified:true},{...p,thicknessIn:0},{...p,a:{...p.a,sign:0}},
    {...p,b:{...p.b,devices:[{...p.b.devices[0],zIn:undefined}]}}]){
    assert.equal(study.input.safeParse(q).success,false);
  }
});

test("integer solid samples agree with independent half-inch lattice points for 144 pairings",()=>{
  // Box edges lie on integral inches, so half-inch cell centers inside both
  // boxes exist exactly when they have a positive common volume.
  const side=(offset:number)=>Array.from({length:12},(_,i)=>({
    ...d("x"+i,(7*i+offset)%20,(5*i+offset)%9,(3*i+offset)%7+1),
    box:{widthIn:2+2*(i%4),heightIn:2+2*((i+1)%4),depthIn:1+(3*i+offset)%7}
  }));
  const p=wall(side(0),side(1));
  p.lengthIn=20;
  p.b.sign=-1;p.b.originIn=20;
  const interior=(v:Device,reverse:boolean,x:number,z:number,inward:number)=>
    Math.abs((reverse?20-x:x)-v.alongIn)<v.box!.widthIn!/2 &&
    Math.abs(z-v.zIn!)<v.box!.heightIn!/2 &&
    (reverse?5-inward:inward)<v.box!.depthIn!;
  let hits=0;
  for(const a of p.a.devices)for(const b of p.b.devices){
    let volume=0;
    for(let x=.5;x<20;x++)for(let z=-3.5;z<12;z++)for(let y=.5;y<5;y++)
      if(interior(a,false,x,z,y)&&interior(b,true,x,z,y))volume++;
    const one=run({...p,a:{...p.a,devices:[a]},b:{...p.b,devices:[b]}});
    assert.equal(one.counts.overlap,Number(volume>0));
    if(volume){
      hits++;
      const [along,vertical,depth]=one.exceptions[0].boxSpanIn;
      assert.equal(along!*vertical!*depth!,volume);
    }
  }
  assert.ok(hits>0&&hits<144);
  assert.equal(run(p).counts.overlap,hits);
});
test("a shared partition check can run without activating an unrelated room layout",()=>{
 const guidance=designScope("Check the back-to-back outlet boxes on the shared wall");
 assert.match(guidance,/shared_wall/);
 assert.doesNotMatch(guidance,/office_concept/);
 assert.doesNotMatch(designScope("List wall types in the building"),/shared_wall/);
 const item=wall([d("one",44,18)],[d("two",44,18)]);
 const r=analyzeDesignStudy({method:"shared_wall",items:[item]});
 assert.ok("rows" in r);
 assert.deepEqual(r.rows,[run(item)]);
 assert.ok(Buffer.byteLength(JSON.stringify(analyzeDesignStudy({method:"shared_wall"})))<12*1024);
});
