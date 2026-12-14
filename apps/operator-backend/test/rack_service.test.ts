import assert from "node:assert/strict";
import {test} from "node:test";
import {generalPowerGuidance} from "../src/equipment/general_power.js";
import {studyRackRows, type RackBody, type RackDuty} from "../src/equipment/rack_service.js";
const rect=(x:number,y:number,X:number,Y:number)=>[{x,y},{x:X,y},{x:X,y:Y},{x,y:Y}];
const boundary=[rect(0,0,16,12)];
const body=(id:string,x:number,y=3):RackBody=>({id,center:{x,y},face:{x:0,y:1},width:2,depth:3,top:352.5});
const first:RackDuty={kind:"special",designation:"per owner",channel:"A"};
const second:RackDuty={kind:"ordinary",designation:"per standard",channel:"B"};
const example={evidence:"equipment study",slots:[[first,second],[second]]};
const examples=[example];

test("Only an explicit row matches, even with more racks in the room",()=>{
  const r=studyRackRows({boundary,examples,racks:[body("b",5),body("c",2,9),body("a",2)]});
  assert.deepEqual(r.map(d=>d.members),[["a","b"],["c"]]);
  assert.equal(r[0].evidence,example.evidence);
  assert.deepEqual(r[0].candidates.map(d=>[d.rack,d.ordinal,d.channel]),[["a",1,"A"],["a",2,"B"],["b",1,"B"]]);
  assert.ok(r[0].candidates.every(q=>q.above===352.5 && !("z" in q)));
  assert.deepEqual(r[1].candidates,[]);
  assert.match(r[1].reason!,/size/);
});

test("Resolve the wall end by geometry after mirroring and rotation",()=>{
  for (const dir of [1,-1]) for (const a of [0,1.12,Math.PI/2]) {
    const c=Math.cos(a),s=Math.sin(a);
    const vector=({x,y}:{x:number;y:number})=>({x:dir*x*c-y*s,y:dir*x*s+y*c});
    const racks=[body("2",5),body("1",2)].map((b,i)=>({
      ...b,center:vector(b.center),face:vector({x:0,y:i===0?1:-1})
    }));
    const r=studyRackRows({boundary:boundary.map(l=>l.map(vector)),racks,examples});
    assert.deepEqual(r[0].members,["1","2"]);
    assert.equal(r[0].candidates.length,3);
  }
});

test("Do not invent the lead rack of a symmetric row",()=>{
  const [r]=studyRackRows({boundary,examples,racks:[body("a",6.5),body("b",9.5)]});
  assert.match(r.reason!,/wall end/);
  assert.deepEqual(r.candidates,[]);
});

test("No service through a return or an internal shaft",()=>{
  const racks=[body("a",2),body("b",5)];
  const r=studyRackRows({boundary:[...boundary,rect(3.3,2,3.7,6)],racks,examples});
  assert.equal(r.length,2);
  assert.ok(r.every(x=>!x.candidates.length));
  for(const shaft of [rect(2.3,3.1,2.6,3.3),rect(2.2,1,2.5,6)]) {
    assert.throws(()=>studyRackRows({boundary:[...boundary,shaft],racks,examples}),/opening|boundary/);
  }
});

test("A short, contradictory or invalid schedule cannot set quantities",()=>{
  const racks=[body("a",2),body("b",5),body("c",8)];
  assert.equal(studyRackRows({boundary,racks,examples})[0].candidates.length,0);
  for (const bad of [[example,example],[{...example,slots:[[]]}],[{...example,evidence:" "}]]){
    assert.throws(()=>studyRackRows({boundary,racks,examples:bad}),/examples/);
  }
});

test("Fail closed on inconsistent room, duplicate, dimension or body",()=>{
  const b=body("b",5);
  for(const other of [body("a",5),body("b",3),body("b",.15),{...b,depth:NaN},{...b,top:Infinity},{...b,face:{x:1,y:1}}]){
    assert.throws(()=>studyRackRows({boundary,examples,racks:[body("a",2),other]}));
  }
});

test("Rack studies and floor assignments get specific service guidance",()=>{
  for(const q of ["Design rack power", "Plan the power for the network racks","Review clinical power on Level 4"]) {
    assert.match(generalPowerGuidance(q),/rack rows/);
  }
  assert.equal(generalPowerGuidance("Review the rack elevations"),"");
});
