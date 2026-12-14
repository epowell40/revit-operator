import test from "node:test";
import assert from "node:assert/strict";
import { balanceAccess, type RoomAccess } from "../src/equipment/room_access.js";
import { analyzePower } from "../src/equipment/analyze_power.js";

const current={samples:80,reached:80,worstFt:14,meanFt:8,farDoorFt:11};
const q={...current,clear:true,worstFt:10,meanFt:6,farDoorFt:8};
const room:RoomAccess={
  allowance:"provisional", onlyService:true, doors:[[0,1],[0,-1]], current,
  options:[{...q,clear:false,worstFt:9},q,{...q,meanFt:7}]
};
test("convenience wall minimizes the worst routed reach without sacrificing the entrances",()=>{
  const chosen=balanceAccess(room)!;
  assert.equal(chosen.index,1);
  assert.equal(chosen.shorterFt,4);
  assert.equal(chosen.doorGainFt,3);
  const result=analyzePower({method:"room_access",items:[room]});
  assert.ok("rows" in result);
  assert.deepEqual(result.rows,[chosen]);
  for (const p of [{clear:false},{reached:79},{meanFt:8.1},{worstFt:13.1},{farDoorFt:10.1,worstFt:11}])
    assert.equal(balanceAccess({...room,options:[{...q,...p}]}),null);
});

test("retain explicit requests, dedicated points and uncertain entrances",()=>{
  for(const allowance of ["requested","dedicated"] as const)assert.equal(balanceAccess({...room,allowance}),null);
  assert.equal(balanceAccess({...room,onlyService:false}),null);
  assert.equal(balanceAccess({...room,current:{...current,reached:79}}),null);
  assert.equal(balanceAccess({...room,doors:[[1,0],[0,1]]}),null);
  assert.equal(balanceAccess({...room,doors:[[0,-1],[0,-1]]}),null);
  assert.equal(balanceAccess({...room,doors:[[0,-1],[0,1],[1,0]]}),null);
  assert.equal(balanceAccess({...room,doors:[[0,1]]}),null);
  assert.equal(balanceAccess({...room,doors:[[.8,.6],[-.8,-.6]]})?.index,1);
});
test("incompatible grids or malformed measurements cannot produce a suggestion",()=>{
  assert.throws(()=>balanceAccess({...room,doors:[[2,0],[-1,0]]}));
  assert.throws(()=>balanceAccess({...room,doors:[[0,0],[1,0]]}));
  for (const p of [{samples:81},{reached:81},{meanFt:11},{farDoorFt:12},{meanFt:-1},{worstFt:NaN}])
    assert.throws(()=>balanceAccess({...room,options:[{...q,...p}]}));
});
