import { endpointsFromReads } from "../src/design/coil_input.js";
import { analyzeDesignStudy } from "../src/design/study.js";
import assert from "node:assert/strict";
import test from "node:test";
import { evaluatePipeEndpoints, pipeEndpointsInput, pipeEndpointsStudy, endpointGuidance, type PipeEndpointsInput } from "../src/isolation/endpoints.js";
import type { Circuit, PipeNode, PipePort } from "../src/isolation/index.js";

function sample(count=1,domestic=false):PipeEndpointsInput {
  function port(id:number,side:number,x:number,demand=false):PipePort {
    return {id,refs:[],x,y:0,z:demand?14:15,
      system:domestic ? side ? "DomesticHotWater" : "DomesticColdWater" : side ? "ReturnHydronic" : "SupplyHydronic",
      direction:demand ? side && !domestic ? "Out" : "In" : "Bidirectional"};
  }
  function run(side:number):Circuit {
    const id=side?101:1;
    const outlet=port(1,side,0);
    const root:PipeNode={id,level:10,kind:"fitting",ports:[outlet]};
    const stem:PipeNode={id:id+1,level:10,kind:"pipe",ports:[port(1,side,0),port(2,side,1)]};
    const split:PipeNode={id:id+2,level:10,kind:"fitting",ports:[port(1,side,1)]};
    const nodes=[root,stem,split];
    function link(a:PipeNode,b:PipeNode) {
      const p=a.ports.at(-1)!,q=b.ports[0];
      p.refs.push({id:b.id,port:q.id});
      q.refs.push({id:a.id,port:p.id});
    }
    link(root,stem);
    link(stem,split);
    for (let i=1;i<=count;i++) {
      const n:PipeNode={id:id+2+i,level:10,kind:"pipe",ports:[port(1,side,1),port(2,side,10*i+side)]};
      split.ports.push(port(1+i,side,1));
      link(split,n);
      nodes.push(n);
    }
    return {service:domestic ? side ? "hot" : "cold" : side ? "heating_return" : "heating_supply",
      feed:{id,port:1},nodes};
  }
  return {
    systems:[run(0),run(1)],
    endpoints:Array.from({length:count},(_,i)=>({
      id:500+i,level:10,kind:domestic?"fixture":"equipment",family:domestic?"Sink":"VAV box",
      ports:[port(3,0,(i+1)*10,true),port(4,1,(i+1)*10+1,true)]
    })),
    scope:{source:0,level:10,phase:2,bandFt:[10,20],complete:true,ref:"Branch inventory and competition read"},
    tolerance:{planFt:2,verticalFt:1,ref:"Study tolerances"}
  };
}
const study=(q:PipeEndpointsInput)=>evaluatePipeEndpoints(pipeEndpointsInput.parse(q));

test("two exact open ports on one unit support a hypothesis only, with separate forks",()=>{
  const a=sample(3),r=study(a);
  assert.equal(pipeEndpointsStudy.single,true);
  assert.equal(r.summary.provisionalPairs,3);
  assert.equal(r.summary.editsAuthorized,false);
  assert.equal(r.summary.quantity,null);
  assert.equal(r.summary.selectedOpenEnds,6);
  assert.equal(r.groups.count,1);
  assert.equal(r.groups.examples[0].reason,"vav_group");
  assert.deepEqual(r.groups.examples[0].ownerIds,[500,501,502]);
  assert.deepEqual(r.positions[0].sides.map(s=>s.pipeId),[4,104]);
  assert.deepEqual(r.positions[0].sides.map(s=>s.fork?.id),[3,103]);
  assert.equal(study(sample(2)).groups.count,0);
  a.systems[0].nodes[1].kind="accessory";
  a.systems[0].nodes[1].family="Gate valve";
  assert.deepEqual(study(a).groups.examples[0].legs[0].observedIsolationIds,[2]);
});

test("no nearest-wins for multiple owners, competing stubs or duplicated ports",()=>{
  const a=sample();
  a.endpoints.push({...a.endpoints[0],id:999});
  assert.equal(study(a).summary.endsWithMultiplePorts,2);
  assert.equal(study(a).summary.provisionalPairs,0);
  assert.equal(study(a).unresolvedEnds[0].candidatePorts,2);
  a.endpoints[1].incomplete=true;
  const partial=study(a);
  assert.equal(partial.summary.complete,false);
  assert.equal(partial.summary.provisionalPairs,0);
  assert.equal(partial.unresolvedEnds[0].ownerExamples.length,2);
  a.endpoints.pop();
  a.endpoints[0].ports.push({...a.endpoints[0].ports[1],id:9});
  assert.equal(study(a).summary.provisionalPairs,0);
  a.endpoints[0].ports.pop();
  a.outside=[{service:"heating_supply",id:800,port:2,level:10,pointFt:[11.9,0,15]}];
  const conflict=study(a);
  assert.equal(conflict.summary.portsWithMultipleEnds,1);
  assert.equal(conflict.summary.provisionalPairs,0);
  a.outside[0].level=11;
  assert.equal(study(a).summary.provisionalPairs,1);
});

test("an outside stub, another unit or a port with a physical peer cannot complete a pair",()=>{
  const a=sample(2);
  a.endpoints[0].ports[1].x=35;
  a.outside=[{service:"heating_return",id:800,port:7,level:10,pointFt:[35,0,15]}];
  assert.equal(study(a).summary.provisionalPairs,1);
  a.endpoints[1].ports[0].refs=[{id:950,port:1}];
  assert.equal(study(a).summary.provisionalPairs,0);
  a.endpoints[1].ports[0].refs=[];
  a.endpoints[1].ports[0].direction="Out";
  assert.equal(study(a).summary.provisionalPairs,0);
  a.endpoints[1].ports[0].direction="In";
  a.endpoints[1].ports[1].x=36;
  assert.equal(study(a).summary.provisionalPairs,0);
});

test("require complete scope, reciprocal evidence, open rigid ends and verified service",()=>{
  const changes:((a:PipeEndpointsInput)=>void)[]=[
    a=>{a.scope.complete=false;},
    a=>{a.systems[1].incomplete=true;},
    a=>{a.systems[0].nodes[1].ports[0].refs=[];},
    a=>{a.systems[0].nodes[2].ports[0].refs.push({id:909,port:88});},
    a=>{a.systems[0].nodes[2].system="Chilled water supply";},
    a=>{a.systems[1].nodes[3].kind="flex";},
    a=>{a.systems[1].nodes[3].ports[1].system="SupplyHydronic";},
    a=>{a.systems[0].nodes[3].ports[1].incomplete=true;},
    a=>{a.systems[1].nodes[3].ports[1].direction="Out";},
    a=>{a.endpoints[0].family="Unclassified unit";},
    a=>{a.systems[0].nodes[3].ports[1].x=undefined;}
  ];
  for(const change of changes) {
    const a=sample();
    change(a);
    const r=study(a);
    assert.equal(r.summary.provisionalPairs,0);
    assert.equal(r.groups.count,0);
    assert.equal(r.summary.editsAuthorized,false);
  }
});

test("true level, elevation band and independent plan and vertical tolerances apply on both sides",()=>{
  const a=sample();
  const end=a.systems[0].nodes[3];
  end.level=8;
  assert.equal(study(a).summary.provisionalPairs,0);
  end.level=10;
  a.endpoints[0].level=11;
  assert.equal(study(a).summary.provisionalPairs,0);
  a.endpoints[0].level=10;
  a.scope.bandFt=[14.5,20];
  assert.equal(study(a).summary.provisionalPairs,0);
  a.scope.bandFt=[10,20];
  a.tolerance.verticalFt=.9;
  assert.equal(study(a).summary.provisionalPairs,0);
  a.tolerance.verticalFt=1;
  end.ports[1].x=12;
  assert.equal(study(a).summary.provisionalPairs,1);
  end.ports[1].y=.1;
  const shifted=study(a);
  assert.equal(shifted.summary.provisionalPairs,0);
  assert.equal(shifted.unresolvedEnds[0].id,end.id);
  assert.equal(shifted.unresolvedEnds[0].port,end.ports[1].id);
  assert.equal(shifted.unresolvedEnds[0].candidatePorts,0);
});

test("domestic pairing preserves site identities and never substitutes a recirculation line",()=>{
  const a=sample(2,true);
  assert.equal(study(a).groups.examples[0].reason,"fixtures");
  a.rooms=[{id:500,level:10,room:"A",ref:"Measured A"},{id:501,level:10,room:"B",ref:"Measured B"}];
  assert.equal(study(a).groups.examples[0].reason,"multi_room");
  a.systems[1].nodes[1].system="Domestic Hot Water Recirc";
  assert.equal(study(a).summary.provisionalPairs,0);
  a.systems[1].service="recirc";
  assert.throws(()=>study(a));
});

test("strict inputs, bounded output, stable paging and evidence guidance",()=>{
  const q=sample(18);
  const first=study(q),next=study({...q,offset:first.nextOffset});
  assert.equal(first.nextOffset,8);
  assert.equal(next.positions[0].id,508);
  assert.deepEqual(next.summary,first.summary);
  assert.ok(Buffer.byteLength(JSON.stringify(first))<24000);
  assert.throws(()=>pipeEndpointsInput.parse({...q,tolerance:undefined}));
  assert.throws(()=>pipeEndpointsInput.parse({...q,extra:true}));
  assert.throws(()=>study({...q,endpoints:[q.endpoints[0],q.endpoints[0]]}));
  assert.match(endpointGuidance("Infer likely VAVs from unconnected heating water pipes"),/pipe_endpoints.*scope.complete/);
  assert.equal(endpointGuidance("Rename these VAVs"),"");
});

function drops(n=3){
  const data=sample(n);
  data.pairedDrops={ref:"Documented diagrammatic coil drops",maxSeparationFt:1.5,breakWithinIn:2};
  for(const circuit of data.systems){
    for(const node of circuit.nodes.slice(3)){
      const [near,tip]=node.ports;
      near.x=tip.x;near.z=16;tip.z=14;
      circuit.nodes[2].ports.find(p=>p.refs[0].id===node.id)!.x=tip.x;
      circuit.nodes[2].ports.find(p=>p.refs[0].id===node.id)!.z=16;
      node.lengthFt=2;
    }
    circuit.nodes[1].lengthFt=1;
  }
  return data;
}
test("documented paired drops count design intent only and inspect the branches before the next split",()=>{
  const a=drops(),r=study(a);
  assert.equal(r.intent?.pairedOwners,3);
  assert.equal(r.intent?.branches.count,1);
  assert.deepEqual(r.intent?.branches.examples[0].legs.map(s=>s.inspectRunIds),[[2],[102]]);
  assert.equal(r.summary.quantity,null);
  assert.equal(r.summary.editsAuthorized,false);
  assert.equal(r.traces[0].connectedLoads,0);
  assert.equal(r.traces[1].connectedLoads,0);
  assert.equal(study(sample(3)).intent,undefined);
});

test("pair spacing, level, vertical direction and possible breaks guard the diagrammatic reading",()=>{
  const a=drops();
  a.pairedDrops!.maxSeparationFt=.75;
  assert.equal(study(a).intent?.pairedOwners,0);
  const b=drops();
  b.systems[1].nodes[3].ports[0].z=12;
  const r=study(b);
  assert.equal(r.summary.provisionalPairs,3);
  assert.equal(r.intent?.pairedOwners,2);
  assert.equal(r.intent?.branches.count,0);
  const c=drops();
  c.outside=[{level:10,service:"heating_return",id:201,port:3,pointFt:[11.01,0,14]}];
  const critical=study(c);
  assert.equal(critical.intent?.possibleBreaks,1);
  assert.equal(critical.intent?.branches.count,0);
  const d=drops();
  d.scope.complete=false;
  assert.equal(study(d).intent?.pairedOwners,0);
  assert.throws(()=>study({...sample(3,true),pairedDrops:c.pairedDrops}));
});

test("a cold-only branch can serve a toilet and basin while the hot service is elsewhere",()=>{
  const a=sample(2,true);
  a.systems.pop();
  a.endpoints[0].ports.pop();
  for(const q of a.endpoints)q.room="A";
  const r=study(a);
  assert.equal(r.summary.singleService,"cold");
  assert.equal(r.summary.provisionalFixtures,2);
  assert.equal(r.summary.provisionalPairs,0);
  assert.equal(r.groups.examples[0].reason,"fixtures");
  assert.equal(r.groups.examples[0].legs.length,1);
  a.endpoints[1].room="B";
  assert.equal(study(a).groups.examples[0].reason,"multi_room");
  a.outside=[{id:5010,port:2,level:10,pointFt:[10,0,14],service:"unknown"}];
  assert.equal(study(a).summary.provisionalFixtures,1);
  assert.equal(study(a).groups.count,0);
  assert.throws(()=>study({...a,systems:[sample().systems[0]]}));
  a.systems[0].service="recirc";
  assert.throws(()=>study(a));
});

function retained(q:PipeEndpointsInput,heating=true){
  const node=(n:PipeNode)=>[n.id,n.kind,1,n.family??"","","","","",n.lengthFt??null,0,
    n.ports.map(p=>[p.id,p.refs.map(r=>[r.id,r.port]),[p.x,p.y,p.z],p.direction,p.system,0]),n.level,""];
  const {source,level,phase,bandFt,ref}=q.scope;
  const h={source,level,phase,bandFt,page:1,pages:1,stamp:413};
  const walks=q.systems.map(c=>({...h,root:c.feed!.id,port:c.feed!.port,service:c.service,count:c.nodes.length,
    nodes:c.nodes.map(node),cut:false,schema:"operator.pipe-branch.v1"}));
  const ends=q.systems.flatMap(s=>s.nodes.flatMap(n=>n.ports.filter(p=>!p.refs.length)
    .map(p=>["end",n.id,p.id,n.level,p.system,[p.x,p.y,p.z],n.kind])));
  const rows=[...q.endpoints.map(node),...ends];
  const inv={...h,schema:heating?"operator.pipe-coils.v1":"operator.pipe-fixtures.v1",rows,count:rows.length,errors:0};
  const settings={ref,tolerance:q.tolerance,inventoryVerified:true,...(q.pairedDrops?{pairedDrops:q.pairedDrops}:{})};
  return {walks,inv,settings};
}
test("retained heating surveys require one full competition set, matching stubs and coherent pages",()=>{
  const q=drops(),{walks,inv,settings}=retained(q);
  function parse(...pages:unknown[]){
    const {input}=endpointsFromReads([...walks,...pages],settings);
    return (analyzeDesignStudy(input) as {rows:ReturnType<typeof study>[]}).rows[0];
  }
  const a={...inv,rows:inv.rows.slice(0,1),pages:2},b={...inv,rows:inv.rows.slice(1),pages:2,page:2};
  assert.equal(parse(a,b).intent?.pairedOwners,3);
  assert.equal(parse({...inv,errors:1}).intent?.pairedOwners,0);
  const missing={...inv,count:inv.count-1,rows:inv.rows.slice(0,-1)};
  assert.equal(parse(missing).summary.complete,false);
  for(const patch of [{page:1},{phase:11},{level:12},{stamp:414},{pages:3},{count:100},{source:5},{bandFt:[10,21]}])
    assert.throws(()=>parse(a,{...b,...patch}));
  const moved=structuredClone(inv);
  moved.rows.at(-1)![5]=[1,3,14];
  assert.throws(()=>parse(moved));
  assert.throws(()=>parse({...inv,rows:[...inv.rows,inv.rows.at(-1)],count:inv.count+1}));
  assert.throws(()=>endpointsFromReads([...walks,inv],{...settings,scope:{complete:true}}));
  assert.throws(()=>endpointsFromReads([...walks,inv],{...settings,systems:[]}));
  assert.equal(parse({...inv,count:inv.count+1,rows:[...inv.rows,["end",5011,0,10,"UndefinedSystemType",[10.1,0,14],"fitting"]]}).intent?.pairedOwners,2);
});
test("retained fixtures accept only the selected domestic services",()=>{
  const q=sample(2,true);
  q.systems.pop();
  const {walks,inv,settings}=retained(q,false);
  const {input}=endpointsFromReads([...walks,inv],settings);
  assert.equal(((analyzeDesignStudy(input) as {rows:ReturnType<typeof study>[]}).rows[0]).summary.provisionalFixtures,2);
  assert.throws(()=>endpointsFromReads([...walks,{...inv,schema:"operator.pipe-coils.v1"}],settings));
  assert.throws(()=>endpointsFromReads([...walks,inv],{...settings,pairedDrops:drops().pairedDrops}));
});

test("a loose valve alone cannot supply a coil or prove isolation. Keep short gaps for review",()=>{
  const {walks,inv,settings}=retained(drops());
  const compare=(x:number)=>{
    const rows=[...inv.rows,["end",221,1,10,"UndefinedSystemType",[x,0,14],"loose_accessory"],
      ["end",221,2,10,"UndefinedSystemType",[x,1,14],"loose_accessory"]];
    const {context,input}=endpointsFromReads([...walks,{...inv,count:rows.length,rows}],settings);
    assert.equal(context.inventory.looseAccessories,1);
    return (analyzeDesignStudy(input) as {rows:ReturnType<typeof study>[]}).rows[0];
  };
  const r=compare(9);
  assert.equal(r.intent?.pairedOwners,3);
  assert.deepEqual(r.intent?.branches.examples[0].legs[0].observedIsolationIds,[]);
  const gap=compare(10.01);
  assert.equal(gap.intent?.pairedOwners,2);
  assert.equal(gap.intent?.possibleBreaks,1);
});

test("separate hot and cold legs, common lengths and short breaks remain distinct",()=>{
  const q=sample(2,true);
  const supply=q.systems[0];
  q.systems=[supply];
  q.criteria={upstreamClearanceIn:1,downstreamClearanceIn:1,valveLengthIn:6};
  q.breakWithinIn=2;
  supply.nodes[1].lengthFt=.125;
  const result=()=>study(q).groups.examples[0]?.legs[0];
  assert.equal(result().isolationCheck,"no_common_span");
  assert.deepEqual(result().inspectRunIds,undefined);
  supply.nodes[1].lengthFt=1;
  assert.deepEqual(result().inspectRunIds,[2]);
  for(const [i,n]of supply.nodes.slice(3,5).entries()){
    const entry=n.ports[0],parent=supply.nodes[2].ports[i+1],id=50+i;
    entry.refs=[{id,port:2}];
    parent.refs=[{id,port:1}];
    supply.nodes.push({id,level:10,kind:"accessory",family:"Ball valve",ports:[
      {...entry,refs:[{id:3,port:parent.id}]},{...entry,id:2,refs:[{id:n.id,port:1}]}]});
    assert.equal(result().individuallyCovered,i+1);
  }
  assert.equal(result().isolationCheck,"separate_downstream_isolation");
  assert.deepEqual(result().observedIsolationIds,[]);
  q.outside=[{id:230,port:0,level:10,pointFt:[10.1,0,15],service:"cold"}];
  assert.equal(study(q).interruptions?.possibleBreaks,1);
  assert.equal(study(q).groups.count,0);
});
