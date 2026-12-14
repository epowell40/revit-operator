import test from "node:test";
import assert from "node:assert/strict";
import { analyzePower } from "../src/equipment/analyze_power.js";
import { corridorGrid } from "../src/equipment/corridor_grid.js";
import { corridorLayout } from "../src/equipment/corridor_layout.js";

const rect=(a:number,b:number,c:number,d:number):[number,number][]=>[[a,b],[c,b],[c,d],[a,d]];
const point=(x:number,use:"fixed"|"clear"|"review"="clear",y=0)=>
  ({id:"wall-"+x+"-"+y,x,y,nx:0,ny:1,aff:18,use});
const base={floor:"Any",cordFt:50,convenience:true,allowReview:true};
const longHall={...base,loops:[rect(0,0,88,8)],sites:[point(44,"fixed"),point(8),point(80,"review")]};

test("a compact isolated foyer needs only one wall point even with many options",()=>{
  const v=corridorLayout({...base,loops:[rect(0,0,18,9)],sites:[point(1),point(9),point(17)]});
  assert.equal(v.primary.length,1);
  assert.equal(v.before.nominal,0);
  assert.equal(v.base.short,162);
  assert.deepEqual(v.optional,[]);
  assert.equal(v.after.alternative,0);
  assert.equal(v.missingSamples,0);
});

test("an 88 ft hall can meet nominal reach before shorter runs, mark review separately",()=>{
  const v=corridorLayout(longHall);
  assert.equal(v.before.nominal,704);
  assert.deepEqual(v.primary,[]);
  assert.equal(v.optional.length,2);
  assert.deepEqual(v.review,[point(80).id]);
  assert.equal(v.after.short,704);
  assert.equal(v.after.points,3);
  assert.equal(v.after.short-v.before.short,v.optional.reduce((t,r)=>t+r.shortened,0));
  const clear=corridorLayout({...longHall,allowReview:false});
  assert.equal(clear.withheld,1);
  assert.equal(clear.optional.length,1);
  assert.equal(clear.review.length,0);
  assert.ok(clear.after.short<v.after.short);
  const bare=corridorLayout({...longHall,convenience:false});
  assert.deepEqual(bare.after,bare.before);
});

test("a thin gap between adjacent sample rows cannot be crossed by the graph or by the wall lead",()=>{
  const loops=[rect(0,0,15,4.99),rect(0,5.01,15,10)];
  const v=corridorLayout({...base,loops,sites:[point(7)]});
  assert.equal(v.after.nominal,75);
  assert.equal(v.missingSamples,75);
  assert.ok(v.missingExamples.every(q=>q[1]>5));
  // An apparent face on a 0.02 ft cut is not a mountable wall.
  const edge=corridorLayout({...base,loops,sites:[point(12,"clear",5.01)]});
  assert.equal(edge.skippedCount,1);
  const both=corridorLayout({...base,loops,sites:[point(7),{...point(12,"clear",10),ny:-1}]});
  assert.equal(both.after.nominal,150);
  assert.equal(both.after.alternative,0);
  assert.equal(both.primary.length,2);
});

test("walls meeting only at a vertex stay separated even on a diagonal",()=>{
  const v=corridorLayout({...base,loops:[rect(0,0,4,4),rect(4,4,8,8)],sites:[point(2)]});
  assert.ok(v.touches>0);
  assert.equal(v.missingSamples,16);
  assert.equal(v.after.nominal,16);
});

test("a hole forces a detour and opposite ends of a return are not adjacent",()=>{
  const a=rect(0,0,12,12),hole=rect(4,.1,8,10);
  const g=corridorGrid([a,hole]);
  const j=g.nodes.findIndex(q=>q.x===8.5&&q.y===.5);
  const walk=g.evaluate(g.launch(point(2))!);
  assert.ok(walk[j]>24);
  assert.equal(g.evaluate(g.launch(point(2))!,15)[j],Infinity);
  assert.equal(g.nodes.length,104);
});

test("height is charged before the lead and the first sample is on the correct side",()=>{
  const loops=[rect(0,0,2,11)];
  const high={...point(.5),aff:36};
  const a=corridorGrid(loops), d=a.evaluate(a.launch(high)!);
  assert.equal(d[0],3.5);
  const low=corridorLayout({...base,loops,cordFt:12,sites:[point(.5)]});
  const tall=corridorLayout({...base,loops,cordFt:12,sites:[high]});
  assert.ok(tall.after.nominal<low.after.nominal);
  assert.equal(corridorGrid(loops).launch({...high,ny:-1}),null);
});

test("unverified fixed points are held and block competing candidates",()=>{
  const v=corridorLayout({...longHall,sites:[...longHall.sites,{...point(25,"fixed"),ny:-1}]});
  assert.equal(v.skippedCount,1);
  assert.equal(v.heldFixed,1);
  assert.equal(v.skipped[0].why,"check face or side");
  assert.deepEqual(v.optional,[]);
  assert.deepEqual(v.primary,[]);
  assert.deepEqual(v.after,v.before);
});

test("an extra duplex at the same station is not an alternate location",()=>{
  const a=corridorLayout({...base,loops:[rect(0,0,16,8)],sites:[point(1,"fixed"),point(8,"fixed")]});
  const b=corridorLayout({...base,loops:[rect(0,0,16,8)],sites:[point(1,"fixed"),point(9,"fixed")]});
  assert.equal(a.after.alternative,0);
  assert.equal(b.after.alternative,128);
});

test("one pre-existing site, explicit review, missing and unconnected areas remain visible",()=>{
  const loops=[rect(0,0,120,7),rect(200,0,204,8)];
  const v=corridorLayout({...base,loops,sites:[point(6,"fixed"),point(55),point(107,"review")]});
  assert.ok(v.primary.includes(point(107).id));
  assert.ok(v.review.includes(point(107).id));
  assert.equal(v.missingSamples,32);
  assert.equal(v.after.points,3);
  assert.ok(v.after.nominal>v.before.nominal);
  const w=corridorLayout({...base,loops,sites:[point(6,"fixed"),point(55),point(107,"review")],allowReview:false});
  assert.ok(w.missingSamples>v.missingSamples);
  assert.deepEqual(w.review,[]);
});

test("changing the room label, order, IDs, origin or orientation cannot supply an answer",()=>{
  const loops=[rect(0,0,152,9)];
  const sites=Array.from({length:15},(_,i)=>point(10*i+4));
  const a=corridorLayout({...base,loops,sites});
  const b=corridorLayout({...base,loops:[loops[0].slice().reverse()],floor:"unrelated",sites:sites.slice().reverse()});
  assert.deepEqual(a.after,b.after);
  assert.deepEqual(a.primary,b.primary);
  assert.deepEqual(a.optional,b.optional);
  const c=corridorLayout({...base,loops:[rect(110,55,262,64)],sites:sites.map((p,i)=>({...p,x:p.x+110,y:55,id:"u"+i}))});
  assert.deepEqual(a.after,c.after);
});

test("a routing request must be finite, bounded, complete and consistent",()=>{
  const call=(item:unknown)=>analyzePower({method:"corridor_layout",items:[item]});
  const x=call(longHall);
  assert.ok("rows" in x);
  assert.deepEqual(x.rows,[corridorLayout(longHall)]);
  const fail=(item:object)=>assert.throws(()=>call({...longHall,...item}));
  fail({sites:[point(5),point(5)]});
  fail({sites:[{...point(1),ny:2}]});
  fail({sites:[{...point(1),use:"dedicated"}]});
  fail({sites:[{...point(1),aff:-1}]});
  fail({referenceCount:2});
  fail({offset:[-1,0]});
  fail({loops:[rect(0,0,1000,1000)]});
  fail({loops:[rect(0,0,220,100)]});
  fail({loops:[rect(0,0,20,5),rect(10,0,12,5)]});
  fail({loops:[rect(0,0,20,5),rect(10,-1,12,7)]});
  fail({loops:[[[0,0],[1,1],[0,1],[1,0]]]});
  fail({loops:[[[0,0],[0,1],[0,1],[1,0]]]});
  assert.throws(()=>analyzePower({method:"corridor_layout",items:[longHall,longHall]}),/one corridor/);
});
