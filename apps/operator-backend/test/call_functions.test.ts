import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { callFunctionsStudy as study, callFunctionsGuidance } from "../src/clinical_call/functions.js";

type Item = z.infer<typeof study.input>;
type Device = Item["evidence"][number];
type Line = Item["rows"][number]["stations"][number];
function need(id:string, functions:Device["functions"], state:Line["state"]="required"):Line {
  return {id,functions,state};
}
function device(id:string, functions:Device["functions"], overrides:Partial<Device>={}):Device {
  return {id,ref:"equipment",at:"bed",location:"point",kind:"device",functions,...overrides};
}
function item(stations:Line[],evidence:Device[]=[]):Item {
  return {
    scope:{setting:"hospital",group:"north",revision:"current",complete:true},
    refs:[{id:"criteria",source:"Checked scope and service specification",basis:"verified"},
      {id:"equipment",source:"Type schedule and associated instance",basis:"verified"}],
    locations:[{id:"point",room:"room",at:"bed",row:"criteria-row",confirmed:true}],
    rows:[{id:"criteria-row",at:"bed",ref:"criteria",stations,notes:[]}],
    evidence,
  };
}
const run=(p:unknown)=>study.calculate(study.input.parse(p));
const call=()=>item([need("call",["patient_call"])],[device("unit",["patient_call"])]);

test("call_functions separates status, actual proof and unresolved provenance",()=>{
  const p=call();
  p.rows[0].stations.push(need("extra",["staff_assist"],"optional"),need("silent",[],"unmarked"));
  const original=structuredClone(p);
  const r=run(p);
  assert.deepEqual(p,original);
  assert.equal(r.state,"compared");
  assert.deepEqual(r.summary,{required:1,supported:1,provisional:0,partial:0,unmatched:0,optional:1,
    disputed:0,unmarked:1,evidenceUsed:1});
  for(const basis of ["historical","manager_supplied","unknown"] as const) {
    const x=structuredClone(p);
    x.refs[0].basis=basis;
    const rr=run(x);
    assert.equal(rr.state,"hold");
    assert.equal(rr.summary.supported,0);
    assert.ok(rr.locations[0].holds.includes(basis));
  }
  p.rows[0].stations.push(need("open",[],"disputed"));
  assert.equal(run(p).summary.disputed,1);
  assert.equal(run(p).summary.supported,0);
  p.rows[0].holds=["review_correction"];
  assert.ok(run(p).locations[0].holds.includes("review_correction"));
});

test("call_functions never substitutes alarms or general voice in either direction",()=>{
  for(const [requested,provided] of [
    ["code_blue","emergency_station"],["emergency_station","code_blue"],["emergency_station","staff_emergency"],
    ["two_way_voice_to_control","voice"],["emergency_station","emergency_pull"],
  ]as const){
    const r=run(item([need("s",[requested])],[device("d",[provided])]));
    assert.equal(r.summary.unmatched,1);
    assert.deepEqual(r.locations[0].checks[0].missing,[requested]);
    assert.deepEqual(r.locations[0].unused,["d"]);
  }
});

test("call_functions requires explicit notes and does not pool capabilities across boxes",()=>{
  const p=call();
  p.rows[0].notes=undefined;
  assert.ok(run(p).locations[0].holds.includes("verify_footnotes"));
  p.rows[0].notes=["voice"];
  assert.ok(run(p).locations[0].holds.includes("missing_note"));
  p.notes=[{id:"voice",ref:"criteria",add:[{station:"call",functions:["two_way_voice_to_control"]}]}];
  p.evidence.push(device("voice-only",["two_way_voice_to_control"]));
  assert.equal(run(p).summary.partial,1);
  p.evidence[0].functions.push("two_way_voice_to_control");
  assert.equal(run(p).summary.supported,1);
  p.notes[0].ref="missing";
  assert.ok(run(p).locations[0].holds.includes("missing_reference"));
});

test("call_functions checks combination authority and prevents duplicate physical credit",()=>{
  const p=item([need("a",["patient_call"]),need("b",["staff_assist"])],
    [device("station",["patient_call","staff_assist"])]);
  const separate=run(p);
  assert.equal(separate.summary.supported,1);
  assert.ok(separate.locations[0].holds.includes("confirm_combination_or_separate_station"));
  p.rows[0].notes=["combo"];
  p.notes=[{id:"combo",ref:"criteria",combine:[["a","b"]]}];
  const together=run(p);
  assert.equal(together.summary.supported,2);
  assert.equal(together.summary.evidenceUsed,1);
  assert.ok(together.locations[0].checks.every(s=>s.sharedDevice));
  p.rows[0].stations[1].functions=["patient_call"];
  assert.equal(run(p).summary.supported,1);
  p.evidence.push(device("station",["staff_assist"]));
  assert.throws(()=>run(p));
});

test("call_functions uses global matching before optional or example records",()=>{
  const p=item([need("a",["patient_call"]),need("b",["staff_assist"]),need("c",["duty"],"optional")],
    [device("a",["patient_call","staff_assist","duty"]),device("b",["patient_call"]),
     device("c",["staff_assist"],{kind:"example"})]);
  const r=run(p);
  assert.equal(r.summary.supported,2);
  assert.deepEqual(r.locations[0].checks.map(s=>s.evidenceId),["b","a",undefined]);
  assert.deepEqual(r.locations[0].unused,["c"]);
  assert.deepEqual(run({...p,evidence:[...p.evidence].reverse()}),r);
});

test("call_functions retains distinct local pulls, wet evidence and one shared review per scope",()=>{
  const p=item([need("pull",["emergency_pull"])]);
  p.rows[0].at="toilet";
  p.rows[0].notes=["notify"];
  p.notes=[{id:"notify",ref:"criteria",review:["confirm_receiving_path"]}];
  p.rows.push({...p.rows[0],id:"wet",at:"shower"});
  p.locations[0].at="toilet";
  p.locations.push({id:"sh1",room:"room",at:"shower",row:"wet",confirmed:true},
    {id:"sh2",room:"room",at:"shower",row:"wet",confirmed:true});
  p.evidence=[device("toilet",["emergency_pull","voice"],{at:"toilet"}),
    device("shower",["emergency_pull"],{at:"shower",location:"sh1"})];
  const r=run(p);
  assert.deepEqual(r.shared,[{review:"confirm_receiving_path",locations:["point","sh1","sh2"]}]);
  assert.equal(r.summary.supported,1);
  assert.equal(r.summary.unmatched,1);
  assert.ok(r.locations[1].holds.includes("verify_wet_enclosure"));
  assert.ok(r.locations[1].holds.includes("verify_wet_rating"));
  p.locations[1].wet={inside:true,ref:"equipment"};
  p.evidence[1].functions.push("wet_location");
  assert.equal(run(p).summary.supported,2);
  p.evidence[1].at="toilet";
  assert.ok(run(p).locations[1].holds.includes("check_station_location"));
});

test("call_functions keeps unresolved inputs and examples out of verified counts",()=>{
  const x=call();
  for(const kind of ["annotation","example","schedule","provision","unknown"] as const) {
    const r=run({...x,evidence:[device("unit",["patient_call"],{kind})]});
    assert.equal(r.summary.supported,0);
    assert.equal(r.state,"hold");
  }
  x.scope.complete=false;
  assert.equal(run(x).summary.supported,0);
  x.scope.complete=true;
  x.locations[0].confirmed=false;
  assert.equal(run(x).summary.supported,0);
  x.locations[0].confirmed=true;
  x.evidence[0].ref="absent";
  assert.equal(run(x).summary.unmatched,1);
  x.locations[0].row=undefined;
  assert.ok(run(x).locations[0].holds.includes("resolve_row"));
  x.locations[0].row=x.rows[0].id;
  x.rows[0].at="staff";
  assert.ok(run(x).locations[0].holds.includes("wrong_row_location"));
});

test("call_functions enforces bounded schemas and relevant guidance",()=>{
  assert.equal(study.single,true);
  assert.doesNotThrow(()=>z.toJSONSchema(study.input,{io:"input",target:"draft-7"}));
  assert.throws(()=>run({...call(),secret:"extra"}));
  assert.throws(()=>run(item([need("a",[])])));
  assert.throws(()=>run(item([need("a",["duty","duty"])])));
  const many=Array.from({length:9},(_,i)=>device(String(i),["voice"]));
  assert.throws(()=>run({...call(),evidence:many}));
  assert.throws(()=>run({...call(),evidence:[device("x",["duty"],{location:"missing"})]}));
  assert.match(callFunctionsGuidance("Review nurse-call station functions"),/call_functions/);
  assert.equal(callFunctionsGuidance("Select the nurse call plate"),"");
  assert.equal(callFunctionsGuidance("Design water piping"),"");
});

test("an ordinary annotation on a plan does not request a station function review",()=>{
  for(const action of ["Move the nurse-call tag on the plan", "Count nurse call stations on the level plan",
    "Select the patient call symbol in this plan"])assert.equal(callFunctionsGuidance(action),"");
  assert.match(callFunctionsGuidance("List the required nurse call station functions"),/call_functions/);
});

test("printed numerical footnotes preserve reference identity and still reject duplicates",()=>{
  const c=call();
  const rows=[{...c.rows[0],notes:[2]}];
  const note={id:"2",ref:"criteria",review:["verify receiver"]};
  const numeric={...c,rows,notes:[{...note,id:2}]};
  assert.deepEqual(run(numeric),run({...c,rows:[{...c.rows[0],notes:["2"]}],notes:[note]}));
  assert.equal(run(numeric).state,"hold");
  assert.equal(run(numeric).locations[0].state,"compared");
  assert.equal(run(numeric).shared[0].review,"verify receiver");
  assert.throws(()=>run({...numeric,notes:[note,...numeric.notes]}));
  for(const notes of [[2,"2"],[0],[1.5],[null],[true],[-1]])
    assert.throws(()=>run({...numeric,rows:[{...c.rows[0],notes}]}));
  assert.ok(z.toJSONSchema(study.input,{io:"input",target:"draft-7"}));
});
