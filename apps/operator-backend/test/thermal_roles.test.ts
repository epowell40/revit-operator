import test from "node:test";
import assert from "node:assert/strict";
import { layout } from "../src/thermal/layout.js";
import { layoutSchema } from "../src/thermal/schema.js";
import { patient, purpose } from "../src/thermal/use.js";
import { reviewInput, reviewZones } from "../src/thermal/review.js";

const scope="architecture DD";
const room=(id:string,name:string,x:number,extra:object={})=>
  ({id,name,loops:[[x,0,x+10,0,x+10,10,x,10]],exposure:[],...extra});
const plan=(rooms:object[],patch:object={})=>layout(layoutSchema.parse({floor:"T",rooms,review:{scope},...patch}));
const audit=(rooms:object[],zones:object[]=[])=>reviewZones(reviewInput.parse({rooms,zones,controlRange:[1,3]}));
const group=(q:ReturnType<typeof plan>,id:string)=>{
  const g=q.rows.find(r=>"rooms" in r&&r.rooms.includes(id));
  assert(g&&"rooms" in g);
  return g;
};

test("maternity labels protect patient functions and separately flag newborn isolation",()=>{
  const names=["Post-partum (ACC)","L.D.R.P.","Labour, Delivery, Recovery","LDR 2","Mother/Baby room",
    "C-Section","Caesarean section OR","newborn nursery","Infant care station ISO","Isolation newborn care stn"];
  const trial=plan(names.map((s,i)=>room(String(i),s,10.5*i)));
  assert.deepEqual(trial.review!.stats.priority,{required:names.length,independent:names.length});
  assert.deepEqual(names.map((_,i)=>group(trial,String(i)).use),
    ["sleep","sleep","sleep","sleep","sleep","surgery","surgery","nursery","isolation","isolation"]);
  assert.match(group(trial,"7").review!.join(" "),/confirm nursery/i);
});

test("clinical unit labels do not change the function of support rooms",()=>{
  for(const [name,role] of [
    ["LDR T/SH","toilet"],["Postpartum waiting","waiting"],["C section scrub","other"],
    ["Nursery clean supply","clean"],["L&D","other"],["Post-Partum Nurse Station","nursing"],
    ["Newborn nursery meds","medication"],["Med conf.","conference"],["Conf. room","conference"],
    ["Conf storage","storage"],["Medication Room","medication"],["Med Surg","sleep"],
    ["OB triage","other"],["C section equipment","storage"],["Postpartum office","office"],
    ["Ante-partum","sleep"],["Ante-partum waiting","waiting"],["Patient sleep","sleep"]
  ])assert.equal(purpose(name),role,name);
  for(const label of ["Sleep","Sleeping room","Staff sleeping room","On-call sleep"]){
    const q=plan([room("a",label,0),room("b","Patient toilet",10.5)],{doors:[["a","b"]]});
    assert.equal(q.review!.stats.priority.independent,1);
    assert(!patient(group(q,"a").use));
    assert.equal(q.rows.some(r=>"adjacent" in r),false);
    assert.match(group(q,"a").review!.join(" "),/occupants/);
  }
});

test("a shell program is unresolved even with a plausible use, unless service is explicit",()=>{
  const rooms=[room("a","LDR",0,{department:"Shell"}),room("b","Storage",11,{department:"FUTURE"}),
    room("c","Future OR",22),room("d","Exam",33,{existing:["T-D"]})];
  const q=plan(rooms);
  assert.equal(q.stats.zones,0);
  assert.equal(q.stats.held,3);
  assert.equal(q.review!.stats.heldReservations?.priority,2);
  assert.equal(q.review!.stats.excluded,1);
  const open=plan([{...rooms[0],disposition:"serve"},...rooms.slice(1)]);
  assert.equal(open.stats.zones,1);
  assert.match(group(open,"a").review!.join(" "),/confirm phase/);
  assert.equal(open.review!.stats.priority.independent,1);
});

test("reserve executive offices, let an owner choice override a supervisor tie",()=>{
  const pair=(name:string,other:object={},self:object={})=>plan([room("a","Office",0,other),room("b",name,10.5,self)]);
  for(const name of ["Exec OFC","President's Office","C.E.O. office"]){
    const q=pair(name,{priority:10});
    assert.equal(q.stats.zones,2);
    assert.equal(q.review!.stats.priority.independent,1);
  }
  for(const name of ["Supervisor office","SPVSR OFC","Dir. Office","Clinic leader office"]){
    const tied=pair(name);
    assert.equal(tied.stats.zones,1);
    assert.equal(group(tied,"a").ttRoom,"b");
    assert.equal(group(pair(name,{priority:2}),"b").ttRoom,"a");
    assert.equal(pair(name,{dedicated:true}).stats.zones,2);
  }
  assert.equal(pair("Executive assistant office").stats.zones,1);
  const shared=audit([{id:"a",name:"Exec office",areaSqFt:100},{id:"b",name:"Office",areaSqFt:90}],
    [{id:"ab",rooms:["a","b"]}]);
  assert.equal(shared.stats.violationsByZone.priority_shared,1);
});

test("shared office labels need comparable work positions, explicit control limits still apply",()=>{
  const pair=(a:object={},b:object={})=>plan([room("a","Shared office",0,a),room("b","Office",11,b)]);
  assert.equal(pair().stats.zones,2);
  assert.equal(pair({taskSeats:["q"]},{taskSeats:["x"]}).stats.zones,2);
  const left={taskSeats:["p","q"]},right={taskSeats:["r","s"]};
  assert.equal(pair(left,{taskSeats:["r","s","t"]}).stats.zones,2);
  const q=pair(left,right);
  assert.equal(q.stats.zones,1);
  assert.equal(q.review!.stats.unknownByZone.ahu,1);
  assert.equal(q.review!.stats.unknownByZone.smoke,1);
  assert.equal(pair(left,{...right,smoke:"B"}).stats.zones,2);
  assert.equal(pair(left,{...right,department:"other"}).stats.zones,2);
  assert.equal(pair(left,{...right,exposure:[90]}).stats.zones,2);
});

test("a narrow overlap cannot clear the priority check, a documented sensitivity remains visible",()=>{
  const rooms=[room("x","ICU",0,{exposure:[0,90]}),room("t","Patient toilet",9.9998),room("y","Patient rm",25)];
  const q=plan(rooms),r=q.review!;
  assert.equal(r.decision,"revise");
  assert.equal(r.overlappingRooms,2);
  assert.deepEqual(r.stats.heldReservations,{rooms:1,priority:1,corners:1,ids:["x"],more:0});
  assert.deepEqual(r.stats.priority,{required:2,independent:1});
  assert.deepEqual(r.stats.corners,{required:1,independent:0});
  assert.equal(r.stats.planningOnly.minimumDedicatedUnits,1);
  const alternate=plan(rooms,{sliverSqFt:.003});
  assert.equal(alternate.stats.boundaryChecks,1);
  assert.equal(alternate.review!.stats.priority.independent,2);
  assert.match(group(alternate,"x").review!.join(" "),/overlap/);
});

test("independent review separates held duties from active totals and pages the full queue",()=>{
  const rooms=Array.from({length:12},(_,i)=>({id:"r"+i,name:"Postpartum",use:"other",areaSqFt:150,scope:"hold"}));
  const q=audit([...rooms,{id:"off",name:"ICU",areaSqFt:140,scope:"excluded"},
    {id:"in",name:"Exam",areaSqFt:90,exposure:[]}],[{id:"g",rooms:["in"],ttRoom:"in",sensors:1,terminals:1}]);
  assert.equal(q.decision,"review");
  assert.equal(q.stats.planningOnly.comparison,"scope_incomplete");
  assert.equal(q.stats.surveyedControlSqFt,90);
  assert.equal(q.stats.priority.required,12);
  assert.equal(q.stats.heldReservations?.more,4);
  assert.equal(q.rows.filter(r=>r.unknown.includes("priority_on_hold")).length,12);
});
