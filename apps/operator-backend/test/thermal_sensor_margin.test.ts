import test from "node:test";
import assert from "node:assert/strict";
import {sensor} from "../src/thermal/components.js";
import {sensorSchema, type SensorInput} from "../src/thermal/schema.js";

const footprint=[0,0,14,0,14,12,0,12];
const plan:SensorInput={room:"exam",loops:[footprint],walls:[{id:"face",span:[0,0,14,0]}],
  entries:[[0,0]],blocked:[[0,0,4.54,3]]};
function screen(options:Partial<SensorInput>={}){
  const p=sensor(sensorSchema.parse({...plan,...options}));
  assert.ok("xy" in p && p.xy);
  return p;
}

test("improves spare clearance by inches on the selected face and reports revised entry distance",()=>{
  const p=screen();
  // Nearest sampled fit was 5.8 ft. Its left edge was just 0.01 ft
  // outside the buffered blocker. Keep the physical width and buffer.
  assert.ok(p.xy[0]-1>=4.54+.25+.25);
  assert.ok(p.xy[0]-5.8<=.5);
  assert.equal(p.xy[1],0);
  assert.equal(p.nearEntryFt,Math.round(10*p.xy[0])/10);
  assert.equal(p.wall,"face");
  assert.equal(p.status,"provisional");
  assert.deepEqual(p.inward,[0,1]);
  const verified=screen({verified:true});
  assert.equal(verified.status,"screened");
  assert.deepEqual(verified.xy,p.xy);
  assert.equal("site" in p,false);
});

test("works along oblique walls, in either ring or face direction, without a global XY nudge",()=>{
  const q:Partial<SensorInput>={loops:[[0,0,8.4,11.2,-1.2,18.4,-9.6,7.2]],
    walls:[{id:"diagonal",span:[1.2,1.6,7.8,10.4]}],blocked:[]};
  const a=screen(q);
  const b=screen({loops:[[0,0,-9.6,7.2,-1.2,18.4,8.4,11.2]],
    walls:[{id:"diagonal",span:[7.8,10.4,1.2,1.6]}],blocked:[]});
  assert.deepEqual(a.xy,b.xy);
  assert.deepEqual(a.inward,[-.8,.6]);
  assert.ok(Math.abs(.8*a.xy[0]-.6*a.xy[1])<.001);
  const distance=Math.hypot(...a.xy);
  assert.ok(distance>=3.249 && distance<=3.501);
  assert.equal(a.wall,"diagonal");
});

test("a tight feasible span or repeated wall identifier cannot shift the point beyond its source interval",()=>{
  const fixed=screen({setbackFt:1.5,walls:[{id:"fixed",span:[4.3,0,7.3,0]}]});
  assert.deepEqual(fixed.xy,[5.8,0]);
  const split=screen({walls:[{id:"one",span:[0,0,6.84,0]},{id:"one",span:[7.4,0,14,0]}]});
  assert.equal(split.wall,"one");
  assert.ok(split.xy[0]<=5.84 && split.xy[0]>5.79);
  const precision=screen({walls:[{id:"short",span:[1.00049,0,3.00049,0]}],blocked:[]});
  assert.ok(Math.abs(precision.xy[0]-2.00049)<1e-7);
});

test("never exchanges a nominal fit for a void, a second obstruction or a blocked centerline",()=>{
  const hole=screen({loops:[footprint,[6.90,1.9,7.50,1.9,7.50,2.1,6.9,2.1]]});
  const narrow=screen({blocked:[...plan.blocked,[7.12,1,12,5]]});
  const lead=screen({blocked:[...plan.blocked,[6.105,3.45,10,5.6]]});
  for(const p of [hole,narrow,lead])assert.deepEqual(p.xy,[5.8,0]);
  assert.doesNotMatch(lead.verify,/side access/);
  const limited=screen({blocked:[...plan.blocked,[5,3.45,10,5.6]]});
  assert.equal(limited.status,"provisional");
  assert.match(limited.verify,/side access/);
});

test("counter study, narrow plate inspection, centered nominal point and blocked face keep their decisions",()=>{
  const ctr=screen({blocked:[],counterStudy:{sensorBottomFt:4,topGapFt:.5,reachFt:3},
    counters:[{box:[0,0,14,2],topFt:3}]});
  assert.equal(ctr.status,"counter-review");
  assert.deepEqual(ctr.xy,[1.4,0]);
  assert.deepEqual(screen({widthFt:.75,depthFt:.5,setbackFt:1}).xy,[5.4,0]);
  assert.deepEqual(screen({blocked:[],entries:[]}).xy,[7,0]);
  const hold=sensor({...plan,blocked:[[0,0,14,12]]});
  assert.equal(hold.status,"hold");
  assert.ok(!("xy" in hold));
});
