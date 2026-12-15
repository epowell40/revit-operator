import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { zoneEconomy as tool } from "../src/thermal/economy.js";
import type { LayoutInput, RoomInput } from "../src/thermal/schema.js";

type Request=z.output<typeof tool.input>;
type Study=NonNullable<Request["study"]>;
type Contact=Study["interfaces"][number];
type Fact=NonNullable<Study["facts"]>[number];
const run=(item:unknown)=>tool.calculate(tool.input.parse(item));
const scope="one revision";
const room=(id:string,x:number,y:number,w:number,h:number,patch:Partial<RoomInput>={}):RoomInput=>({
  id,name:"Hall",exposure:[],department:"Clinic",ahu:"East",smoke:"A",pressure:"neutral",
  hours:"day",flow:"variable",loadClass:"ordinary",loops:[[x,y,x+w,y,x+w,y+h,x,y+h]],...patch
});
const floor=(rooms:RoomInput[],patch:Partial<LayoutInput>={}):LayoutInput=>({
  floor:"2",shareMode:"individual",rooms,...patch
});
const edge=(from:string,to:string,x:number,y:number,kind:Contact["kind"]="aisle"):Contact=>({
  from,to,kind,confidence:"high",observation:"Checked facing edges at plan cut",witnessFt:[x,y]
});
function trial(layout:LayoutInput,interfaces:Contact[],extra:Partial<Study>={}):Request{
  const {basis}=run({scope,layout});
  return {scope,layout,study:{basis,interfaces,...extra}};
}
const two=(patch:Partial<RoomInput>={})=>floor([room("a",0,0,10,7),room("b",11,0,10,7,patch)]);
const ab=edge("a","b",10.5,3);
const proposals=(item:Request)=>run(item).rows.filter(r=>r.status==="proposal");

test("opt in on a frozen layout, preserve every unaffected area and distinguish plans from installed counts",()=>{
  const layout=two();
  layout.rooms.push(room("sealed",30,1,9,7,{existing:["old"]}),room("pending",42,1,7,7,{disposition:"hold"}),
    room("solo",55,1,9,7,{dedicated:true,terminals:2}),room("cut",68,1,9,7,{disposition:"exclude"}));
  const before=structuredClone(layout);
  const base=run({scope,layout});
  assert.equal(base.alternative,null);
  assert.equal(base.proposals,0);
  assert.equal(base.baseline.stats.zones,3);
  assert.equal(base.baseline.stats.terminals,4);
  assert.equal(base.baseline.stats.excluded,2);
  assert.equal(base.preservedRooms,1);
  const item=trial(layout,[ab,edge("sealed","pending",40,3)]);
  const result=run(item),after=result.alternative!;
  assert.deepEqual(result.baseline,base.baseline);
  assert.equal(after.stats.zones,2);
  assert.equal(after.stats.terminals,3);
  assert.equal(after.stats.transmitters,null);
  assert.equal(after.stats.held,1);
  assert.equal(after.stats.unassigned,0);
  assert.equal(after.stats.priority.independent,1);
  assert.equal(after.stats.assignedSqFt,base.baseline.stats.assignedSqFt);
  assert.equal(after.decision,"review");
  assert.match(result.nextStep,/zone_review/);
  const [c]=proposals(item);
  assert.deepEqual(c.proposal.rooms,["a","b"]);
  assert.equal(c.former.length,2);
  assert(c.former.every(q=>q.mark&&q.rooms.length===1));
  assert.equal(c.nearbyParallelFt,7);
  assert.equal(c.pending.length,0);
  assert.deepEqual(layout,before);
});

test("a basis binds source, revision, assignments and geometry, even when zone counts stay equal",()=>{
  const item=trial(two(),[ab]);
  assert.throws(()=>run({...item,scope:"another revision"}),/stale/i);
  assert.throws(()=>run({...item,layout:two({hours:"night"})}),/stale/i);
  assert.throws(()=>run({...item,layout:{...item.layout,first:2}}),/stale/i);
  assert.throws(()=>run({...item,layout:{...item.layout,limit:1}}));
  assert.throws(()=>run({...item,study:{...item.study,apply:true}}));
  assert.throws(()=>run({...item,layout:{...item.layout,shareMode:"like_use"}}),/baseline/);
  assert.throws(()=>run(trial(two(),[ab,edge("b","a",10.5,3)])),/Duplicate/);
  assert.throws(()=>run(trial(two(),[edge("a","missing",10.5,3)])),/roster/);
  assert.throws(()=>run(trial(two(),[ab],{proxies:[{room:"a"},{room:"a"}]})),/Duplicate/);
});

test("boundaries, unknowns, supervisory duties and service commitments outrank economy",()=>{
  const patches:Partial<RoomInput>[]=[
    {dedicated:true},{use:"isolation"},{name:"Director hall"},{name:"Operating room",use:"circulation"},
    {name:"Dirty decon"},{name:"Patient room",use:"circulation"},{exposure:undefined},
    {exposure:[0,90]},{exposure:[180]},{preliminaryCfm:210},{terminals:1},{existing:["S"]},
    {department:"Research"},{department:undefined},{pressure:"Positive"},{hours:"night"},
    {smoke:"S"},{smoke:undefined},{ahu:"South"},{flow:"constant"},{loadClass:"Equipment"}
  ];
  for(const patch of patches){
    const res=run(trial(two(patch),[ab],{allowConditional:true}));
    assert.equal(res.proposals,0,JSON.stringify(patch));
    assert.equal(res.rows[0].status,"retained");
  }
  const layout=two();
  for(const r of layout.rooms){delete r.department;delete r.hours;delete r.flow}
  assert.equal(run(trial(layout,[ab])).proposals,0);
  const item=trial(layout,[ab],{allowConditional:true});
  assert.deepEqual(proposals(item)[0].pending,["department","hours","flow"]);
  assert.equal(run(item).alternative!.stats.unknownByZone.department,1);
  for(const patch of [{smoke:"TBD"},{ahu:"unknown"},{pressure:"negative"},{exposure:[90]}]){
    const floor={...layout,rooms:layout.rooms.map(r=>({...r,...patch}))};
    assert.equal(run(trial(floor,[ab],{allowConditional:true})).proposals,0);
  }
  for(const prop of ["program","paging","sourceRoom"] as const){
    const proxies=[{room:"a",[prop]:"alpha"},{room:"b",[prop]:prop==="sourceRoom"?"alpha":"beta"}];
    assert.equal(run(trial(two(),[ab],{proxies})).proposals,0);
  }
});

test("plan contact requires a finite opposed edge, local witness and an unblocked direct interface",()=>{
  const short=floor([room("a",0,0,10,7),room("b",11,4,10,7)]);
  assert.equal(run(trial(short,[edge("a","b",10.5,5)])).proposals,0);
  for(const bad of [edge("a","b",300,300),edge("a","b",-50,3),edge("a","b",10.5,10)])
    assert.equal(run(trial(two(),[bad])).proposals,0);
  for(const field of ["doors","separate"] as const){
    const layout=two();
    layout[field]=[["b","a"]];
    assert.equal(run(trial(layout,[ab])).proposals,0);
  }
  const layout=two();
  layout.rooms.push(room("chase",10.1,0,.8,7,{disposition:"exclude"}));
  assert.equal(run(trial(layout,[ab])).proposals,0);
  const rotated=two();
  for(const r of rotated.rooms)r.loops=r.loops.map(loop=>loop.map((_,i)=>i%2?30-loop[i-1]:40+loop[i+1]));
  assert.equal(run(trial(rotated,[edge("a","b",43,19.5)])).proposals,1);
});

test("whole measured groups retain their staffed control and all nonlocal vetoes",()=>{
  const rooms=[...two().rooms,room("n",1,7.5,7,7,{name:"Care station",use:"nursing",priority:2,disposition:"serve"})];
  for(const r of rooms){delete r.pressure;delete r.department}
  const layout=floor(rooms,{shareMode:"measured",contacts:{links:[["n","a","front"]],studyUnknownDepartment:true}});
  const opts={allowConditional:true};
  const item=trial(layout,[ab],opts);
  const [change]=proposals(item);
  assert.deepEqual(change.proposal.rooms,["a","b","n"]);
  assert.equal(change.proposal.ttRoom,"n");
  assert.equal(run(trial({...layout,separate:[["n","b"]]},[ab],opts)).proposals,0);
  assert.equal(run(trial(layout,[ab],{...opts,maxNewAreaSqFt:120})).proposals,0);
  assert.equal(run(trial(layout,[ab],{...opts,maxNewAxisFt:15})).proposals,0);
  assert.throws(()=>run(trial(layout,[edge("n","a",4,7)],opts)),/Conflicting/);
  layout.contacts!.studyUnknownDepartment=false;
  assert.equal(run(trial(layout,[ab],opts)).proposals,0);
});

function peers(name="Exam"){
  const layout=floor([room("u",0,0,10,10,{name}),room("v",11,0,10,10,{name}),
    room("aisle",0,11,21,5)],{doors:[["u","aisle"],["v","aisle"]],separate:[["v","aisle"]]});
  const facts:Fact[]=["u","v"].map(room=>({room,kind:"exam",station:"task chair and sink",approach:"aisle",source:"plan"}));
  return {layout,facts,peer:edge("u","v",10.5,4,"peer")};
}
test("ordinary exams require matching equipment, use, exposure and observed entry, not a service label alone",()=>{
  const {layout,facts,peer}=peers();
  const count=()=>run(trial(layout,[peer],{facts})).proposals;
  layout.rooms[0].exposure=[1];layout.rooms[1].exposure=[359];
  assert.equal(count(),1);
  layout.rooms[1].exposure=[60];assert.equal(count(),0);
  layout.rooms[1].exposure=[359];
  layout.rooms[1].name="Isolation exam";layout.rooms[1].use="exam";assert.equal(count(),0);
  layout.rooms[1].name="Exam";
  facts[1].station="medical gases";
  assert.equal(count(),0);
  facts[1].station=facts[0].station;
  delete facts[0].approach;
  assert.equal(count(),0);
  assert.equal(run(trial(layout,[peer],{proxies:[{room:"u",program:"Outpatient"},{room:"v",program:"Outpatient"}]})).proposals,0);
});

test("a copy counter may serve one office pair only with evidence of task positions and a single parent",()=>{
  const {layout,facts,peer}=peers("Office");
  delete layout.separate;
  for(const f of facts){f.kind="office";f.taskPositions=1}
  assert.equal(proposals(trial(layout,[peer],{facts}))[0].role,"office");
  layout.rooms[0].name="Copy room";layout.rooms[0].use="office";
  facts[0].kind="copy";facts[0].taskPositions=0;
  peer.kind="dependent";
  const item=trial(layout,[peer],{facts});
  assert.equal(proposals(item)[0].proposal.ttRoom,"v");
  layout.rooms[0].taskSeats=["one"];
  assert.throws(()=>run(trial(layout,[peer],{facts})),/Conflicting/);
  delete layout.rooms[0].taskSeats;
  layout.rooms[1].name="Manager office";
  assert.equal(run(trial(layout,[peer],{facts})).proposals,0);
  layout.rooms[1].name="Office";
  layout.rooms.push(room("w",-11,0,10,10,{name:"Office"}));
  facts.push({...facts[1],room:"w"});
  assert.equal(run(trial(layout,[peer,edge("u","w",-.5,4,"dependent")],{facts})).proposals,0);
});

test("distinguish a short support recess, incomplete frontage, a closed door and unrelated storage",()=>{
  const r=room("s",0,0,7,7,{name:"Linen"});
  const layout=floor([r,room("h",0,8,16,7)]);
  const facts:Fact[]=[{room:"s",kind:"linen",approach:"h",source:"recorded alcove"}];
  const contact=edge("s","h",3,7.5,"recess");
  contact.confidence="medium";
  assert.equal(run(trial(layout,[contact],{facts})).proposals,0);
  const item=()=>trial(layout,[contact],{facts,allowConditional:true});
  assert.deepEqual(proposals(item())[0].pending,["open frontage"]);
  layout.rooms[1]=room("h",2,8,16,7);
  assert.equal(run(item()).proposals,0);
  layout.rooms[1]=room("h",0,8,16,7);
  layout.doors=[["s","h"]];
  assert.equal(run(item()).proposals,0);
  r.name="Storage";facts[0].kind="store";contact.kind="door";contact.confidence="high";
  assert.equal(proposals(item())[0].role,"store");
  r.name="Equipment storage";
  assert.equal(run(item()).proposals,0);
});

test("existing manager pairs remain untouched and visible for review",()=>{
  const offices=[room("a",0,0,10,7,{name:"Manager office"}),room("b",11,0,10,7,{name:"Office"})];
  for(const r of offices)delete r.pressure;
  const layout=floor(offices,{shareMode:"measured",contacts:{links:[["a","b","peer"]]}});
  const item=trial(layout,[edge("a","b",10.5,3,"peer")]);
  const p=run(item);
  assert.equal(p.baseline.stats.zones,1);
  assert.equal(p.inheritedSupervisoryReview?.groups,1);
  assert.equal(p.proposals,0);
  assert.deepEqual(p.baseline,p.alternative);
});

test("disjoint contacts never cascade and do not depend on input ordering",()=>{
  const layout=floor(["a","b","c","d"].map((id,i)=>room(id,i*11,0,10,6)));
  const contacts=[edge("b","c",21.5,3),edge("c","d",32.5,3),ab];
  const first=trial(layout,contacts);
  assert.deepEqual(proposals(first).map(r=>r.proposal.rooms),[["a","b"],["c","d"]]);
  assert.deepEqual(proposals(first),proposals(trial(layout,[...contacts].reverse())));
  assert.equal(run(first).comparisons,3);
  assert.equal(run(first).proposals,2);
});

test("method schema and paged UTF-8 output fit the dispatcher and bind each page to the study",()=>{
  const schema=z.toJSONSchema(tool.input,{io:"input",target:"draft-7"});
  assert(Buffer.byteLength(JSON.stringify({itemSchema:schema,note:tool.note}))<23000);
  assert.equal(tool.single,true);
  const layout=floor([]),interfaces:Contact[]=[];
  for(let i=0;i<40;i++){
    const x=i*30,from="a"+i,to="b"+i;
    layout.rooms.push(room(from,x,0,10,6),room(to,x+11,0,10,6));
    interfaces.push({...edge(from,to,x+10.5,3),observation:"室".repeat(430)});
  }
  const item=trial(layout,interfaces);
  assert(Buffer.byteLength(JSON.stringify(item))<256*1024);
  const result=run(item);
  assert(result.next);
  assert.throws(()=>run({...item,offset:result.next}),/fingerprint/);
  const changed={...item,offset:result.next,fingerprint:result.fingerprint,
    study:{...item.study,maxNewAxisFt:40}};
  assert.throws(()=>run(changed),/fingerprint/);
  let total=0,p=result;
  for(;;){
    assert(Buffer.byteLength(JSON.stringify({method:"zone_economy",rows:[p]}))<24*1024);
    total+=p.rows.length;
    if(p.next===null)break;
    assert.equal(total,p.next);
    p=run({...item,offset:p.next,fingerprint:p.fingerprint});
  }
  assert.equal(total,40);
  assert.equal(result.alternative!.stats.zones,40);
});
