import { test } from "node:test";
import assert from "node:assert/strict";
import { checkPlan, associate, openingDistance, sampleRoom, insideRoom, fireAlarmGuidance } from "../src/equipment/fire_alarm.js";

const at = (x:number,y:number) => ({x,y});
const rect = (x:number,y:number,w:number,h:number) => [at(x,y),at(x+w,y),at(x+w,y+h),at(x,y+h)];
const d = {id:"d",x:2,y:2,shape:"square" as const,reachFt:20};
test("manual station distance uses a finite rotated segment",()=>{
  assert.equal(openingDistance(at(3,8),at(0,0),at(0,1),8),5);
  assert.equal(openingDistance(at(0,3),at(0,0),at(0,-1),8),0);
  assert.throws(()=>openingDistance(d,d,at(0,0),8));
  assert.throws(()=>openingDistance(d,d,at(0,1),NaN));
});
test("reserve candidates uniquely, never infer a shared detector",()=>{
  const a=[{id:"a",x:0,y:2},{id:"b",x:4,y:2}];
  assert.deepEqual(associate(a,[d],2).map(r=>r.match),[null,null]);
  assert.equal(associate(a,[{...d,x:1}],2)[0].match?.id,"d");
  assert.equal(associate(a,[d,{...d,id:"e"}],2)[0].match,null);
  assert.throws(()=>associate(a,[d,d],1));
  assert.throws(()=>associate(a,[d],1,()=>NaN));
});
test("two identical footprints cannot cover an uncovered return",()=>{
  const region=[[at(0,0),at(10,0),at(10,4),at(4,4),at(4,10),at(0,10)]];
  const q={...d,x:8};
  assert.ok(sampleRoom(region,[q,{...q,id:"q"}]).missedFt2>0);
  assert.equal(sampleRoom(region,[q,{...d,id:"q",y:8}]).missedFt2,0);
  assert.equal(sampleRoom(region,[d]).sampledFt2,64);
});
test("holes occlude rays and exclude devices",()=>{
  const r=[rect(0,0,10,10),rect(4,4,2,2)];
  assert.equal(insideRoom(at(5,5),r),false);
  const res=sampleRoom(r,[d,{...d,id:"hole",x:5,y:5}]);
  assert.deepEqual(res.excluded,["hole"]);
  assert.equal(res.sampledFt2,96);
  assert.ok(res.missedFt2>0);
});
test("spot radial and overhead square footprints differ at corners",()=>{
  const room=[rect(0,0,4,4)];
  assert.equal(sampleRoom(room,[{...d,reachFt:2}]).missedFt2,0);
  assert.ok(sampleRoom(room,[{...d,reachFt:2,shape:"disk"}]).missedFt2>0);
  assert.throws(()=>sampleRoom(room,[d],0));
  assert.throws(()=>sampleRoom(room,[{...d,reachFt:NaN}]));
});
test("target instructions to the requested function",()=>{
  assert.equal(fireAlarmGuidance("count lighting fixtures"),"");
  assert.match(fireAlarmGuidance("fire alarm system"),/valve supervision/);
  assert.match(fireAlarmGuidance("smoke detectors"),/fire-only/);
  assert.match(fireAlarmGuidance("speaker strobes"),/Never add candela/);
  assert.doesNotMatch(fireAlarmGuidance("pull stations"),/sprinkler/);
});

test("a successful placement can be invisible on the target construction plan",()=>{
  const phases=new Map([["a","future"],["b","new"],["c","new"]]);
  const seen=new Set(["c"]);
  assert.deepEqual(checkPlan(["a","b","c","d"],phases,"new",seen,true).map(x=>x.state),
    ["wrong-phase","absent","in-view","unknown-phase"]);
  assert.equal(checkPlan(["b"],phases,"new",seen,false)[0].state,"unknown-view");
  assert.throws(()=>checkPlan(["a","a"],phases,"new",seen,true));
  assert.match(fireAlarmGuidance("draft fire alarm devices"),/CreatedPhaseId/);
});
