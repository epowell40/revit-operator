import assert from "node:assert/strict";
import test from "node:test";
import {
  evaluateIsolation, guidance, isolationInput, isolationStudy,
  type Circuit, type IsolationInput, type PipeNode, type Service
} from "../src/isolation/index.js";

function pipe(service: Service, ...chains:number[][]) {
  const map=new Map<number,PipeNode>();
  function node(id:number,kind?:PipeNode["kind"],family?:string) {
    const n:PipeNode=map.get(id) ?? {id,kind:"pipe",ports:[]};
    if (kind) n.kind=kind;
    if (family) n.family=family;
    map.set(id,n);
    return n;
  }
  for (const chain of chains) {
    for (let k=1;k<chain.length;k++) {
      const a=node(chain[k-1]),b=node(chain[k]);
      const i=a.ports.length,j=b.ports.length;
      a.ports.push({id:i,refs:[{id:b.id,port:j}]});
      b.ports.push({id:j,refs:[{id:a.id,port:i}]});
    }
  }
  function port(id:number,to:number) {
    return node(id).ports.find(p=>p.refs[0]?.id===to)!;
  }
  function outlet(id:number,to:number) {
    return {service,id,port:port(id,to).id};
  }
  function fixture(id:number,room:string,level=1) {
    Object.assign(node(id,"fixture"),{room,level});
  }
  const first=chains[0][0];
  function circuit():Circuit {
    return { service,nodes:[...map.values()],feed:{id:first,port:0} };
  }
  function run(extra:Partial<IsolationInput>={}) {
    return study([circuit()],extra);
  }
  return {map,node,port,fixture,outlet,circuit,run,one:(extra?:Partial<IsolationInput>)=>run(extra).branches[0]};
}
function study(systems:Circuit[],extra:Partial<IsolationInput>={}) {
  return evaluateIsolation(isolationInput.parse({systems,...extra}));
}
function double() {
  const g=pipe("cold",[1,2,3,4,5],[3,6]);
  g.node(3,"fitting","Tee");
  g.fixture(5,"A");
  g.fixture(6,"B");
  return g;
}

test("one valve on a dedicated two-fixture branch, with separate room and access evidence",()=>{
  const g=double();
  assert.equal(g.one().purpose,"multi_room");
  assert.equal(g.one().served?.fixtures,2);
  assert.equal(g.one().served?.rooms,2);
  assert.equal(g.one().quantity,1);
  g.node(2,"accessory","Ball valve");
  assert.equal(g.one().status,"existing");
  assert.equal(g.one().access,"unknown");
  assert.equal(g.one().quantity,0);
  const blocked=g.run({access:[{id:2,state:"blocked",ref:"Measured enclosure"}]});
  assert.equal(blocked.summary.inaccessible,1);
  assert.equal(blocked.summary.proposedQuantity,0);
  assert.equal(g.one({access:[{id:2,state:"clear",ref:"Measured opening"}]}).access,"clear");
  g.fixture(6,"A");
  assert.equal(g.one().purpose,"fixtures");
  g.fixture(6,"A",2);
  assert.equal(g.one().purpose,"multi_room");
});

test("no credit from the shared inlet, a neighbor or a valve beyond the first split",()=>{
  const g=pipe("hot",[1,2,3,4,5,6,7],[5,8],[3,9,10,11],[10,12]);
  for (const id of [7,8,11,12]) g.fixture(id,String(id));
  for (const id of [2,6,9]) g.node(id,"accessory","Gate Valve");
  const out=g.run();
  assert.equal(out.summary.candidates,2);
  assert.equal(out.summary.missing,1);
  assert.equal(out.summary.existing,1);
  const first=out.branches.find(b=>b.port===g.port(3,4).id)!;
  assert.equal(first.purpose,"major");
  assert.equal(first.splitId,5);
  assert.deepEqual(first.valveIds,[]);
  assert.equal(first.suggestion?.segmentId,4);
  assert.deepEqual(out.branches.find(b=>b.port===g.port(3,9).id)?.valveIds,[9]);
});

test("serial takeoffs are grouped while exact nested branch questions remain answerable",()=>{
  const g=pipe("cold",[1,2,3,4,5,6,7,8,9],[3,11],[5,12],[7,13]);
  for (const id of [9,11,12,13]) g.fixture(id,"A");
  const out=g.run();
  assert.equal(out.summary.candidates,1);
  assert.equal(out.summary.suppressedGroups,2);
  assert.equal(out.branches[0].id,3);
  assert.equal(out.branches[0].served?.fixtures,3);
  const nested=g.one({focus:[g.outlet(5,6)]});
  assert.equal(nested.served?.fixtures,2);
  assert.equal(nested.quantity,1);
  assert.equal(g.one({focus:[g.outlet(3,11)]}).status,"below_preference");
  const single=g.one({targets:[{...g.outlet(3,11),reason:"detail",ref:"Single fixture shutoff detail"}]});
  assert.equal(single.purpose,"detail");
  assert.deepEqual(single.served?.loadIds,[11]);
  assert.equal(single.quantity,1);
  assert.equal(g.one({targets:[{...g.outlet(3,11),reason:"riser",ref:"Riser diagram"}]}).purpose,"riser");
});

test("a fully capped tee collapses, while an unconnected end or second path holds the recommendation",()=>{
  const g=pipe("hot",[1,2,3,4,5,6],[3,7,8],[5,9]);
  g.node(3,"fitting","Tee");
  g.node(7,"accessory","Ball valve");
  g.node(8,"fitting","End cap");
  g.fixture(6,"A");
  g.fixture(9,"A");
  assert.equal(g.one().quantity,1);
  assert.equal(g.one().splitId,5);
  g.node(4,"accessory","Manual butterfly valve");
  assert.deepEqual(g.one().valveIds,[4]);
  g.node(8,"pipe");
  assert.ok(g.run().systems[0].issue);
  const ring=pipe("hot",[1,2,3,4,5,6],[3,7,5],[3,8]);
  ring.fixture(6,"A");
  ring.fixture(8,"B");
  const out=ring.run({focus:[ring.outlet(1,2)]});
  assert.equal(out.summary.proposedQuantity,0);
  assert.equal(out.branches[0].status,"uncertain");
  assert.match(out.branches[0].reason,/Loop/);
});

test("outward port binds the source. Ignore the root's other systems and reject missing or contradictory direction",()=>{
  const g=double();
  const root=g.node(1,"equipment","Domestic water source");
  root.ports.push({id:2,refs:[{id:555,port:0}],system:"Sanitary",direction:"In"});
  assert.equal(g.one().quantity,1);
  const raw=g.circuit();
  delete raw.feed;
  assert.ok(study([raw]).systems[0].issue);
  root.role="source";
  assert.ok(study([raw]).systems[0].issue);
  root.ports.pop();
  assert.equal(study([raw]).summary.missing,1);
  root.ports[0].direction="In";
  assert.ok(g.run().systems[0].issue);
  root.ports[0].direction="Out";
  g.port(2,1).system="DomesticHotWater";
  assert.ok(g.run().systems[0].issue);
  g.port(2,1).system="DomesticColdWater";
  g.port(2,1).refs[0].port=3;
  assert.match(g.run().systems[0].issue!.reason,/Nonreciprocal/);
});

test("hot, cold and domestic recirculation stay independent at the same physical loads",()=>{
  const a=double(), b=pipe("hot",[21,22,23,5],[23,6]), c=pipe("recirc",[31,32,33,5],[33,6]);
  for (const g of [b,c]) {
    g.fixture(5,"A");
    g.fixture(6,"B");
    for (const n of g.map.values()) for (const p of n.ports) p.system="DomesticHotWater";
  }
  a.node(2,"accessory","Ball valve");
  c.node(32).system="Domestic hot water recirculation";
  c.port(31,32).direction="In";
  c.port(32,31).direction="Out";
  const out=study([a.circuit(),b.circuit(),c.circuit()]);
  assert.equal(out.summary.candidates,3);
  assert.equal(out.summary.existing,1);
  assert.equal(out.summary.proposedQuantity,2);
  b.node(22).system="Domestic hot water recirculation";
  assert.ok(b.run().systems[0].issue);
  c.port(31,32).direction="Out";
  assert.ok(c.run().systems[0].issue);
});

test("ordinary controls and flow devices do not establish manual shutoff. Unclassified valves stay on hold",()=>{
  const g=double();
  for (const name of ["Check valve","Pressure reducing valve","Balancing valve","PICV","Control valve",
    "Thermostatic mixing valve","Ball valve drain","Motorized ball valve","Strainer","Pressure relief valve"]) {
    g.node(2,"accessory",name);
    assert.equal(g.one().status,"missing",name);
  }
  for (const name of ["Globe valve","BV","Pressure gauge w/ ball valve and snubber","Combination balancing / shut-off valve"]) {
    g.node(2,"accessory",name);
    assert.equal(g.one().status,"uncertain",name);
    assert.equal(g.one().quantity,null);
  }
  const evidence=[{id:2,role:"isolation" as const,ref:"Manual combined shutoff detail"}];
  assert.equal(g.one({evidence}).status,"existing");
  g.node(2,"accessory","Check valve");
  assert.equal(g.one({evidence}).status,"uncertain");
});

function heating() {
  const supply=pipe("heating_supply",[101,102,103,104,900],[103,105,901]);
  const ret=pipe("heating_return",[201,202,203,204,900],[203,205,901]);
  for (const g of [supply,ret]) {
    g.node(900,"equipment","AHU");
    g.node(901,"equipment","Air handling unit");
  }
  supply.node(102,"accessory","Ball valve");
  ret.node(202,"accessory","Gate valve");
  supply.node(104,"accessory","Manual butterfly valve");
  ret.node(204,"accessory","Isolation valve");
  supply.node(105,"accessory","Check valve");
  return {supply,ret};
}

test("heating checks the exact coil from both sides, independently of a shared valve or access",()=>{
  const {supply,ret}=heating();
  ret.port(201,202).direction="In";
  ret.port(202,201).direction="Out";
  const out=study([supply.circuit(),ret.circuit()],{
    access:[{id:104,state:"clear",ref:"Access check"},{id:204,state:"blocked",ref:"Access check"}]
  });
  assert.equal(out.summary.candidates,4);
  assert.equal(out.summary.matchedHeatingGroups,2);
  assert.equal(out.summary.bothValvedGroups,1);
  assert.equal(out.summary.proposedQuantity,2);
  assert.equal(out.summary.inaccessible,1);
  const hasBoth=out.branches.find(b=>b.valveIds.includes(104))!;
  assert.equal(hasBoth.pair?.state,"both_observed");
  assert.equal(hasBoth.pair?.bothAccessible,false);
  assert.deepEqual(hasBoth.pair?.otherValveIds,[204]);
  assert.equal(supply.one().pair?.state,"unread");
  assert.equal(supply.run().summary.proposedQuantity,1);
  ret.port(202,201).direction="In";
  assert.ok(ret.run().systems[0].issue);
});

test("three VAVs warrant a branch. Similar room names and equal counts do not pair different load sets",()=>{
  const a=pipe("heating_supply",[1,2,3,101],[3,102],[3,103]);
  const b=pipe("heating_return",[11,12,13,101],[13,102],[13,104]);
  const c=pipe("heating_supply",[21,22,23,101],[23,102]);
  for (const g of [a,b,c]) {
    for (const n of g.map.values()) if (n.id>=100) g.node(n.id,"equipment","Air terminal unit").room="A";
  }
  assert.equal(a.one().purpose,"vav_group");
  assert.equal(c.run().summary.candidates,0);
  const out=study([a.circuit(),b.circuit()]);
  assert.equal(out.summary.unmatchedHeatingSides,2);
  assert.equal(out.summary.matchedHeatingGroups,0);
  assert.equal(out.summary.proposedQuantity,2);
  a.node(103,"equipment","Unclassified equipment");
  assert.equal(a.run().summary.unresolvedSystems,1);
  const verified=a.one({evidence:[{id:103,role:"vav",ref:"Terminal schedule"}]});
  assert.equal(verified.served?.vavs,3);
});

test("one physical valve cannot count on two different systems",()=>{
  const a=pipe("heating_supply",[1,9,101]);
  const b=pipe("heating_return",[2,9,101]);
  for (const g of [a,b]) {
    g.node(9,"accessory","Ball valve");
    g.node(101,"equipment","AHU");
  }
  const out=study([a.circuit(),b.circuit()]);
  assert.equal(out.summary.uncertain,2);
  assert.equal(out.summary.proposedQuantity,0);
  assert.equal(out.summary.bothValvedGroups,0);
});

test("a horizontal floor takeoff on a continuing riser warrants its own isolation, even with one load",()=>{
  const g=pipe("cold",[1,2,3,4],[2,5,6]);
  g.node(2,"fitting","Reducing tee");
  Object.assign(g.port(2,1),{x:0,y:0,z:0});
  Object.assign(g.port(2,3),{x:0,y:0,z:1});
  Object.assign(g.port(2,5),{x:.25,y:0,z:.5});
  Object.assign(g.port(5,2),{x:.25,y:0,z:.5});
  Object.assign(g.port(5,6),{x:4,y:0,z:.5});
  g.fixture(4,"Upper",2);
  g.fixture(6,"Lower",1);
  assert.equal(g.run().summary.candidates,1);
  assert.equal(g.one().purpose,"riser");
  assert.equal(g.one().suggestion?.segmentId,5);
  assert.deepEqual(g.one().served?.loadIds,[6]);
  g.port(2,3).x=1;
  assert.equal(g.run().branches.some(b=>b.purpose==="riser"),false);
});

test("suggest a center only on a measured, straight, sufficiently long and complete run",()=>{
  const g=double();
  const criteria={upstreamClearanceIn:8,downstreamClearanceIn:6,valveLengthIn:8};
  g.node(2).lengthFt=4;
  Object.assign(g.port(2,1),{x:0,y:0,z:10});
  Object.assign(g.port(2,3),{x:4,y:0,z:10});
  assert.equal(g.one().suggestion?.pointFt,undefined);
  assert.deepEqual(g.one({criteria}).suggestion?.pointFt,[1,0,10]);
  g.node(2).lengthFt=5;
  assert.equal(g.one({criteria}).suggestion?.pointFt,undefined);
  g.node(2).lengthFt=1;
  assert.equal(g.one({criteria}).suggestion,undefined);
  g.node(2).kind="flex";
  assert.equal(g.one({criteria}).suggestion,undefined);
  const cut=study([{...g.circuit(),incomplete:true}]);
  assert.equal(cut.summary.proposedQuantity,0);
  assert.equal(cut.summary.unresolvedSystems,1);
  assert.equal(cut.branches[0].status,"uncertain");
});

test("unknown, open and ambiguous branches stay explicit even if the survey cannot count loads",()=>{
  const g=double();
  g.node(3,"accessory","Three-way control valve");
  assert.equal(g.run().summary.unresolvedSystems,1);
  assert.equal(g.run().summary.proposedQuantity,0);
  g.node(3,"fitting","Tee");
  g.node(4).incomplete=true;
  assert.ok(g.run().systems[0].issue);
  assert.equal(g.one({focus:[g.outlet(1,2)]}).status,"uncertain");
  g.node(4).incomplete=false;
  g.port(1,2).refs.push({id:99,port:2});
  assert.match(g.run().systems[0].issue!.reason,/Several/);
  assert.equal(g.run().summary.proposedQuantity,0);
});

test("one compact ranked page at a time with stable totals and no repeated decisions",()=>{
  const paths=[[1,2]];
  for (let i=0;i<12;i++) {
    const n=10+4*i;
    paths.push([2,n,n+1,n+2],[n+1,n+3]);
  }
  const g=pipe("hot",...paths);
  for (let i=0;i<12;i++) {
    g.fixture(12+4*i,"A");
    g.fixture(13+4*i,"A");
  }
  const a=g.run(),b=g.run({offset:a.nextOffset});
  assert.equal(a.summary.candidates,12);
  assert.equal(a.nextOffset,10);
  assert.equal(b.nextOffset,undefined);
  assert.deepEqual(a.summary,b.summary);
  assert.equal(new Set([...a.branches,...b.branches].map(r=>r.port)).size,12);
  assert.ok(Buffer.byteLength(JSON.stringify(a))<24000);
});

test("strict, scoped inputs and focused guidance",()=>{
  const g=double(), input=g.circuit();
  assert.equal(isolationStudy.single,true);
  assert.throws(()=>study([input,input]));
  assert.throws(()=>study([{...input,nodes:[...input.nodes,input.nodes[0]]}]));
  assert.throws(()=>g.run({focus:[g.outlet(1,2),g.outlet(1,2)]}));
  assert.throws(()=>g.run({evidence:[{id:5,role:"ahu",ref:"Unrelated reference"}]}));
  assert.throws(()=>isolationInput.parse({systems:[{...input,extra:1}]}));
  assert.equal(g.one({focus:[{id:123,port:1,service:"cold"}]}).status,"uncertain");
  for (const q of ["Check every AHU for isolation valves","Add isolation valves to domestic water",
    "Which VAV branches need shut-off valves?","Verify the risers have isolation valves"]) {
    assert.match(guidance(q),/pipe_branch.*pipe_isolation/);
  }
  for (const q of ["Rename this valve","Check medical gas zone valves","Show me the isolation valve schedule",
    "Check hydronic control valves","Find shutoff valves on the sprinkler riser","Size these pipes"]) {
    assert.equal(guidance(q),"");
  }
});

test("native hydronic connector names correspond to the selected circuit. Neutral connectors never choose the feed",()=>{
  const {supply,ret}=heating();
  supply.port(101,102).system="SupplyHydronic";
  ret.port(201,202).system="ReturnHydronic";
  for (const neutral of ["Fitting","Global","UndefinedSystemType"]) {
    supply.port(103,104).system=neutral;
    ret.port(203,204).system=neutral;
    assert.equal(study([supply.circuit(),ret.circuit()]).summary.matchedHeatingGroups,2);
    const raw=supply.circuit();
    delete raw.feed;
    assert.equal(study([raw]).summary.unresolvedSystems,1);
  }
  supply.port(101,102).system="ReturnHydronic";
  ret.port(201,202).system="SupplyHydronic";
  const mismatch=study([supply.circuit(),ret.circuit()]);
  assert.equal(mismatch.summary.unresolvedSystems,2);
  assert.equal(mismatch.summary.proposedQuantity,0);
});

test("external room evidence strengthens the branch preference only for verified compatible loads",()=>{
  const g=double();
  delete g.node(5).room;
  delete g.node(6).room;
  const a={id:5,room:"link-2/unit-a",level:1,ref:"Transformed location A"};
  const b={id:6,room:"link-2/unit-b",level:1,ref:"Transformed location B"};
  assert.equal(g.one().served?.unknownRoom,2);
  assert.equal(g.one({rooms:[a]}).purpose,"fixtures");
  assert.equal(g.one({rooms:[a,b]}).purpose,"multi_room");
  assert.equal(g.one({rooms:[a,b]}).served?.roomEvidence?.[1].ref,b.ref);
  assert.equal(g.one({rooms:[a,{...b,room:a.room}]}).served?.rooms,1);
  assert.throws(()=>g.run({rooms:[a,a]}));
  assert.throws(()=>g.run({rooms:[{...a,level:2}]}));
  assert.throws(()=>g.run({rooms:[{...a,id:3}]}));
  assert.throws(()=>g.run({rooms:[{...a,id:99}]}));
  g.fixture(99,"A");
  assert.throws(()=>g.run({rooms:[{...a,id:99,room:"A"}]}));
  g.node(5).room="Different measured room";
  assert.throws(()=>g.run({rooms:[a]}));
});

test("a second connected coil supply defeats equipment-wide credit, while a known return does not",()=>{
  const g=pipe("heating_supply",[1,2,3]);
  g.node(2,"accessory","Ball valve");
  const unit=g.node(3,"equipment","AHU");
  unit.ports.push({id:7,refs:[{id:70,port:0}],system:"ReturnHydronic"});
  assert.equal(g.one().status,"existing");
  unit.ports.push({id:8,refs:[{id:80,port:0}],system:"SupplyHydronic"});
  const row=g.one({focus:[g.outlet(1,2)]});
  assert.equal(row.status,"uncertain");
  assert.match(row.reason,/additional/);
  const r=pipe("recirc",[9,10,11]);
  r.fixture(11,"A");
  r.node(10).system="Domestic hot water supply";
  assert.equal(r.run().summary.unresolvedSystems,1);
});

test("a clipped or disconnected trace explains what the zero count omits and how to inspect schematic service",()=>{
  const cold=pipe("cold",[1,2,3]);
  cold.node(3).ports.push({id:1,refs:[]});
  const initial=cold.run();
  assert.equal(initial.summary.selectedCountComplete,false);
  assert.match(JSON.stringify(initial.followUp),/pipe_fixtures/);
  const heating=pipe("heating_return",[11,13]);
  heating.node(13).ports.push({id:1,refs:[]});
  assert.match(JSON.stringify(heating.run().followUp),/pipe_drops.*pipe_endpoints/);
  assert.equal(double().run().followUp,undefined);
});
