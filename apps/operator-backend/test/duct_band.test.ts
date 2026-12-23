import assert from "node:assert/strict";
import test from "node:test";
import {z} from "zod";
import {ductBandStudy as study} from "../src/air_layout/duct_band.js";
const start={source:"host_bounds",axis:"X",extentFt:[10,20],lateralFt:[-2,2],elevationFt:[9,9],
  widthIn:12,heightIn:6,clearanceIn:0,stepIn:12,limit:5,boxes:[],held:[],complete:true};
function run(p:Record<string,unknown>={}){
  const q=study.input.parse({...start,...p});
  return study.calculate(q);
}
test("study schema has a bounded batch and fully specified sampling",()=>{
  assert.equal(study.maxBatch,4);
  const schema=z.toJSONSchema(study.input,{io:"input",target:"draft-7"});
  assert.equal(schema.additionalProperties,false);
  const r=run({extentFt:[20,10],preferredFt:[.2,9],stepIn:18});
  assert.equal(r.samples,5);
  assert.deepEqual(r.options[0].aFt,[20,.2,9]);
  assert.deepEqual(r.options[0].bFt,[10,.2,9]);
  assert.equal(r.options[0].status,"screened");
  assert.deepEqual(r.hits,[]);
});
test("a fixed contact outranks major routes, walls and any number of small pipes",()=>{
  const span=(id:number,kind:number,y:number)=>[id,kind,15,y,8,16,y,10];
  const boxes=[span(1,0,0),span(2,1,1),span(3,3,-1),span(4,1,2),...Array.from({length:50},(_,i)=>span(5+i,2,-2))];
  const r=run({boxes});
  assert.deepEqual(r.options.map(v=>v.aFt[1]),[-2,-1,1,2,0]);
  assert.deepEqual(r.options.map(v=>v.status),["coordinate","coordinate","hold","hold","hold"]);
  assert.equal(r.options[0].small,50);
  assert.deepEqual(r.hits.slice(0,4),[[1,0,5],[2,1,3],[3,3,2],[4,1,4]]);
  assert.deepEqual(run({boxes:boxes.slice().reverse()}),r);
});
test("X/Y reversal, endpoint padding, height and grazing edges",()=>{
  const boxes=[[15,0,9.5,0,9,9.5,0,9],[16,3,20.501,0,9,21,0,9],
    [17,1,11,1,9.75,12,1,9.75],[18,1,12,-1.001,9,13,-1.001,9],[19,0,15,0,8.249,16,0,8.249]];
  const p={clearanceIn:6,lateralFt:[0,0],limit:1,boxes};
  const x=run(p),y=run({...p,axis:"Y",extentFt:[20,10],boxes:boxes.map(([i,k,a,b,c,d,e,f])=>[i,k,b,a,c,e,d,f])});
  assert.deepEqual(x.hits,[[15,0,1],[17,1,1]]);
  assert.deepEqual(y.hits,x.hits);
  assert.equal(x.options[0].status,"hold");
  assert.deepEqual(y.options[0].aFt,[0,20,9]);
});
test("a small water line can justify a short shift but not losing a primary route",()=>{
  const p={lateralFt:[-4,4],boxes:[[3,2,12,-.25,9,14,.25,9]]};
  assert.equal(run(p).options[0].aFt[1],-1);
  const far=run({...p,stepIn:48}).options[0];
  assert.equal(far.aFt[1],0);
  assert.equal(far.status,"coordinate");
  assert.equal(far.small,1);
  assert.equal(run({...p,stepIn:48,boxes:[[3,1,12,-.25,9,14,.25,9]]}).options[0].aFt[1],-4);
});
test("centerline elevations and preference are included at band edges",()=>{
  const a=run({lateralFt:[1,1],elevationFt:[8.9,10.2],preferredFt:[1,9.2],stepIn:24,boxes:[[1,0,12,0,9,14,2,9.2]]});
  assert.deepEqual(a.options.map(v=>v.aFt[2]),[10.2,9.2,8.9]);
  assert.deepEqual(a.hits,[[1,0,2,3]]);
});
test("an incomplete window or unmeasured owners cannot yield a clean screen",()=>{
  for(const p of [{complete:false},{held:[90,4]}]){
    const r=run(p);
    assert.equal(r.complete,false);
    assert.ok(r.options.every(o=>o.status==="incomplete"));
  }
  const r=run({held:[90,4],boxes:[[5,2,11,-10,6,12,10,12]],limit:1});
  assert.deepEqual(r.held,[4,90]);
  assert.deepEqual(r.hits,[[5,2,1]]);
  assert.equal(r.options[0].status,"incomplete");
});
test("holds every hard conflict and bounds the worst case within the study output limit",()=>{
  const boxes=Array.from({length:512},(_,i)=>[Number.MAX_SAFE_INTEGER-i,i%4,0,-3,6,40,5,20]);
  const held=Array.from({length:128},(_,i)=>Number.MAX_SAFE_INTEGER-512-i);
  const r=run({boxes,held,levelId:88,phaseId:89});
  assert.equal(r.hits.length,512);
  assert.equal(r.held.length,128);
  assert.ok(r.hits.every(h=>h.length===7));
  assert.ok(r.options.every(v=>v.status==="hold"&&v.fixed===128&&v.major===128&&v.walls===128&&v.small===128));
  assert.ok(Buffer.byteLength(JSON.stringify({results:[r]}))<24*1024);
});
test("decline invalid scope, unbounded grids or duplicate measurements",()=>{
  const b=[1,0,0,0,0,1,1,1];
  for(const p of [{source:"link"},{levelId:4,phaseId:4},{coordination:true},{axis:"Z"},{stepIn:0},
    {extentFt:[2,2]},{elevationFt:[1,0]},{preferredFt:[-20,9]},{lateralFt:[-1e7,1e7]},
    {elevationFt:[0,100],lateralFt:[0,100],stepIn:3},{clearanceIn:-1},{heightIn:0},{widthIn:Infinity},
    {limit:6},{held:[3,3]},{boxes:[b,b]},{boxes:[b],held:[1]},{boxes:[[1,2,1,0,0,0,0,0]]},
    {boxes:[[1,4,1,0,0,1,0,0]]},{boxes:[[1,0,0,0,NaN,1,1,1]]},{boxes:Array(513).fill(b)}])assert.throws(()=>run(p));
});
