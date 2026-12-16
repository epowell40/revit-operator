import assert from "node:assert/strict";
import test from "node:test";
import { callPlan } from "../src/clinical_call/plan.js";
import { prepareCallRooms } from "../src/design/space_input.js";

const legend=[
  {type:"Patient",at:["bed"],provides:["patient_call","staff_assist"],source:"Project legend"},
  {type:"Dome",at:["entry"],provides:["door_light"],source:"Project legend"}
];
const marks=[
  {symbol:"Patient",uses:["inpatient"],at:"bed",form:"station",source:"Typical detail"},
  {symbol:"Dome",uses:["inpatient"],at:"entry",form:"station",source:"Typical detail"},
];
const anchors=[{id:"bed",at:"bed"},{id:"door",at:"entry"}];
const plan=(name:string,patch:object={})=>callPlan.calculate(callPlan.input.parse({
  room:"A",name,setting:"hospital",anchors,marks,legend,...patch
}));
test("a clinical isolation label, one bed and one entry may support a project example without deciding use",()=>{
  for(const name of ["Accessible Acute Care Isolation","A.I.I.R. Step-down","Med/Surg ISO","Observation Isolation Room",
    "Intermediate Care Isolation","Isolation - Medical Surgical"]){
    const r=plan(name);
    assert.equal(r.use,"unknown");
    assert.equal(r.exampleUse,"inpatient");
    assert.deepEqual(r.stations.flatMap(s=>s.propose),["Patient","Dome"]);
    assert.ok(r.stations.every(s=>s.basis==="example"&&!s.rows.length));
    assert.ok(r.open.some(t=>t.includes("unit type")));
    assert.ok(r.open.some(t=>t.includes("authority")));
  }
});
test("a measured entry can be sketched separately when no door symbol appears on the bedside example",()=>{
  const r=plan("AII Progressive Care",{marks:[marks[0]]});
  assert.equal(r.use,"unknown");
  assert.equal(r.exampleUse,"inpatient");
  const door=r.stations.find(s=>s.at==="entry");
  assert.deepEqual(door?.propose,["Dome"]);
  assert.equal(door?.basis,"sketch");
  assert.deepEqual(r.serviceList?.map(m=>m.symbol),["Patient"]);
});
test("domain, missing physical evidence, conflicting criteria and other clinical uses cannot borrow the pattern",()=>{
  const name="med/surg isolation";
  for(const v of ["Isolation","AII","ACC","Negative pressure","Intermediate Care","Isolation procedure",
    "Med/Surg Isolation Ante Room","Med Surg isolation supply","Observation isolation office",
    "Acute care isolation training","Med Surg ISO STAFF","Med Surg isolation storage","Observation isolation exam",
    "NICU Isolation","Isolation treatment","Behavioral isolation","Observation Isolation equipment bay"]){
    const r=plan(v);
    assert.ok(!r.exampleUse);
    assert.ok(!r.stations.some(s=>s.propose.includes("Patient")));
  }
  for(const patch of [{setting:"unknown"},{setting:"outpatient"},{use:"unknown"},{use:"exam"},{anchors:[]},
    {anchors:anchors.slice(0,1)},{anchors:anchors.slice(1)},{anchors:[...anchors,{id:"b",at:"bed"}]},
    {anchors:[...anchors,{id:"e",at:"entry"}]},{marks:[]},{legend:[legend[1]]},
    {legend:[{...legend[0],provides:["staff_assist"]}]},
    {marks:[{...marks[0],form:"future"}]},
    ...["adopted","project"].map(basis=>({rows:[
      {uses:["inpatient"],at:"bed",needs:["patient_call"],basis,source:"Service row"}]}))
  ]){
    const r=plan(name,patch);
    assert.equal(r.exampleUse,undefined);
    assert.deepEqual(r.stations,[]);
    assert.equal(r.serviceList,undefined);
  }
});
test("a measured room can retain entry and headwall evidence while uncertainty remains explicit",()=>{
  const point=(id:number,label:string,x:number)=>({id,label,type:85,category:"Medical equipment",description:"",
    position:[x,4,0],parent:-1,joins:null,center:[x,4,3],facing:[1,0]});
  const packet={schema:"operator.space-survey.v1",source:8,level:4,phase:2,floorFt:0,
    focus:"call",excluded:0,screened:4,outside:15,restricted:false,
    rooms:[{id:10,number:"A",department:"",name:"Observation isolation",areaSqFt:128,
      ringsFt:[[[0,0],[16,0],[16,8],[0,8]]],edgeOwners:[[12,13,14,15]]}],
    adjacent:[{id:11,name:"Hall"}],instances:[point(34,"Headwall",1),
      {...point(35,"Door",16),category:"Doors",joins:[10,11]}]};
  const study=prepareCallRooms(packet,{setting:"hospital",legend,marks});
  const r=callPlan.calculate(callPlan.input.parse({...study.input.shared,...study.input.items[0]}));
  assert.equal(r.exampleUse,"inpatient");
  assert.equal(r.use,"unknown");
  assert.ok(study.context.review.some(f=>f.reason==="verify_patient_use"));
  assert.ok(study.context.review.some(f=>f.reason==="headwall_proxy"));
  const empty=prepareCallRooms({...packet,instances:packet.instances.slice(1)},{setting:"hospital",legend,marks});
  assert.equal(empty.input.items[0].anchors.length,0);
});
