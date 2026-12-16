import { test } from "node:test";
import assert from "node:assert/strict";
import { overheadLift, liftPowerStudy, type LiftInstance, type RaisedService } from "../src/equipment/overhead_service.js";

import { generalPowerGuidance } from "../src/equipment/general_power.js";

test("Context includes overhead and casework evidence on relevant power assignments",()=>{
  assert.match(generalPowerGuidance("Design the patient lift power"),/charger connection/);
  assert.match(generalPowerGuidance("Draft power for the second floor"),/integrated strip/);
  assert.equal(generalPowerGuidance("Audit the ceiling lift inventory"),"");
  assert.doesNotMatch(generalPowerGuidance("Add receptacles to storage"),/ceiling patient/);
});

const lift = (id:string, x:number):LiftInstance => ({
  id,room:"r"+id, familyType:"host:t1", description:"PAT LIFT, CLG", floorZ:50, origin:[x,6,60],
  x:[1,0,0],y:[0,1,0],bounds:[[x-6,0,50],[x+6,12,61]]
});
const mark=(id:string,x:number,y=7):RaisedService=>({id:"p"+id,room:"r"+id,position:[x,y,60],use:"power"});
const a=lift("a",10), b=lift("b",20), c=lift("c",30);
const ma=mark("a",12), mb=mark("b",22);

test("An overhead lift requires both equipment and mounting evidence",()=>{
  for (const name of ["PAT LIFT, CLG","Patient ceiling lift","OVERHEAD PERSON TRANSFER HOIST",
    "patient lift - ceiling mounted"]) assert.equal(overheadLift(name),true);
  for (const name of ["PATIENT LIFT","CEILING HOIST","Portable patient lift CLG","FUTURE ceiling patient lift",
    "Resident ceiling fan","overhead door lift","Patient Lift Floor or Ceiling","Patient ceiling hoist NO POWER"])
    assert.equal(overheadLift(name),false);
});

test("Repeated service uses signed instance transforms and physical datum",()=>{
  const target:LiftInstance={...c, x:[0,1,0],y:[1,0,0],floorZ:63,origin:[30,6,73],bounds:[[25,0,63],[35,12,74]]};
  const study=liftPowerStudy([target,a,b],[mb,ma]);
  assert.deepEqual(study.connections.at(-1),{instance:"c",room:"rc",origin:"repeated",position:[31,8,73],
    evidence:["pa","pb"],verify:"connection at lift"});
  assert.deepEqual(study,liftPowerStudy([a,b,target],[ma,mb]));
  assert.equal(study.holds.length,0);
  assert.equal(study.unallocated.length,0);
});

test("Direct measurements win and different cardinalities never teach an extra point",()=>{
  const extra:RaisedService={...ma,id:"second",position:[8,7,60]};
  const result=liftPowerStudy([a,b,c],[ma,mb,extra]);
  assert.equal(result.connections.length,3);
  assert.deepEqual(result.holds,[{id:"c",reason:"conflicting exemplars"}]);
  const explicit=liftPowerStudy([a,b,c],[ma,mb,mark("c",29)]);
  assert.ok(explicit.connections.every(q=>q.origin==="measured"));
  assert.deepEqual(explicit.connections.at(-1)?.position,[29,7,60]);
  const pair=liftPowerStudy([a,b,c],[ma,mb,extra,{...mb,id:"pair",position:[18,7,60]}]);
  assert.equal(pair.connections.filter(q=>q.origin==="repeated").length,2);
});

test("No averaging away disagreement, ambiguous rooms or mixed services",()=>{
  const repeat=(lifts:LiftInstance[],marks:RaisedService[])=>liftPowerStudy(lifts,marks).connections.filter(x=>x.origin==="repeated");
  assert.equal(repeat([a,b,c],[ma,mark("b",22.1)]).length,0);
  assert.equal(repeat([a,b,c],[ma,mb,{...mark("c",28),use:"mixed"}]).length,0);
  assert.equal(repeat([a,b,c],[ma,mb,{...mark("c",28),position:[28,5,52]}]).length,0);
  assert.equal(repeat([a,b,c],[ma,mb,{...ma,id:"same-place"}]).length,0);
  assert.equal(repeat([a,b,{...c,familyType:"other:t1"}],[ma,mb]).length,0);
  assert.equal(repeat([a,b,c],[ma]).length,0);
  assert.equal(repeat([a,b,{...c,bounds:[[29,0,50],[31,12,61]]}],[ma,mb]).length,0);
  const overlap=liftPowerStudy([a,b,c,{...a,id:"new"}],[ma,mb]);
  assert.deepEqual(overlap.unallocated,["pa"]);
  assert.equal(overlap.connections.length,1);
  assert.equal(repeat([a,b,c,{...c,id:"near"}],[ma,mb]).length,0);
  assert.equal(repeat([a,{...b,room:a.room},c],[ma,{...mb,room:a.room}]).length,0);
});

test("Frames, points and evidence ids must be unambiguous",()=>{
  assert.throws(()=>liftPowerStudy([a,a],[ma]));
  assert.throws(()=>liftPowerStudy([a],[ma,ma]));
  assert.throws(()=>liftPowerStudy([{...a,y:[1,0,0]}],[]));
  assert.throws(()=>liftPowerStudy([{...a,y:[0,1,1]}],[]));
  assert.throws(()=>liftPowerStudy([a],[{...ma,position:[Infinity,7,60]}]));
  assert.throws(()=>liftPowerStudy([{...a,room:" "}],[]));
});
