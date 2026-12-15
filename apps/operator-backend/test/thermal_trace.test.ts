import test from "node:test";
import assert from "node:assert/strict";
import { guidance, studies } from "../src/thermal/index.js";
import type { TraceInput } from "../src/thermal/schema.js";

const method=studies.zone_trace;
type Node=TraceInput["nodes"][number];
type Port=Node["ports"][number];
const inlet=(id:string|null):Port=>["supply","in",id];
const out=(id:string|null):Port=>["supply","out",id];
const branch=(id:string,...ports:Port[]):Node=>({id,kind:"path",ports});
const box=(id:string,p:string):Node=>({id,kind:"unit",ports:[inlet("main"),out(p)],mark:"Unit "+id,cfm:300});
const diffuser=(id:string,p:string,cfm=150):Node=>({id,kind:"outlet",room:id,ports:[inlet(p)],cfm});
const call=(nodes:Node[],other:Partial<TraceInput>={})=>method.calculate(method.input.parse({nodes,...other}));
const base:Node[]=[
  branch("main",out("V1"),out("V2")),
  {...box("V1","t"),controlRoom:"station"},
  box("V2","E"),
  branch("t",inlet("V1"),out("B"),out("C")),
  diffuser("B","t"),diffuser("C","t"),diffuser("E","V2",300)
];
function unit(result:ReturnType<typeof call>,id="V1"){
  const row=result.rows.find(q=>"unit" in q && q.unit===id && !("outlet" in q));
  assert(row && "outlets" in row);
  return row;
}
function device(result:ReturnType<typeof call>,id="B"){
  const row=result.rows.find(q=>"outlet" in q && q.outlet===id);
  assert(row && "outlet" in row);
  return row;
}
const edit=(id:string,values:Partial<Node>)=>base.map(q=>q.id===id?{...q,...values}:q);

test("reciprocal supply paths stop at the discharge and do not cross a common main",()=>{
  const result=call(base);
  assert.equal(result.stats.outletPaths,3);
  assert.equal(result.stats.tracedUnits,2);
  assert.equal(result.stats.matchedFlows,2);
  assert.deepEqual(unit(result).rooms,["B","C"]);
  assert.equal(unit(result).outletInControlRoom,false);
  assert.equal(unit(result).inlet,"linked");
  assert.equal(unit(result,"V2").outlets,1);
  assert.equal(device(result,"E").unit,"V2");
  const focus=call(base,{focusOutlet:"C"});
  assert.equal(focus.rows.length,1);
  assert.deepEqual(device(focus,"C").path,["V1","t","C"]);
  assert.deepEqual(call([...base].reverse()),result);
  assert.equal(call(base,{limit:2}).next,2);
  assert.deepEqual(call(base,{offset:2}).rows,result.rows.slice(2));
});

test("open, one-sided and omitted ports preserve a verified sibling as partial",()=>{
  for(const nodes of [
    edit("C",{ports:[inlet(null)]}),
    base.filter(n=>n.id!=="C"),
    edit("C",{ports:[inlet("missing")]}),
    edit("t",{ports:[inlet("V1"),out("B"),out("C"),out(null)]}),
    edit("t",{incomplete:true}),
    edit("C",{ports:[inlet("t"),inlet("t")]})
  ]){
    const result=call(nodes);
    assert.equal(device(result).unit,"V1");
    assert.equal(device(result).status,"partial");
    assert.equal(unit(result).status,"partial");
    assert.equal(unit(result).flow,"incomplete");
    assert.equal(unit(result,"V2").status,"traced");
  }
  const gap=call(edit("C",{ports:[inlet(null)]}));
  assert.equal(gap.stats.oneWayRefs,1);
  assert.equal(gap.stats.openPorts,1);
  assert.equal(unit(gap).outletCfm,150);
  assert.equal(unit(gap).differenceCfm,-150);
  assert.equal(device(gap,"C").status,"unresolved");
  const noFeed=call(base.filter(q=>q.id!=="main"));
  assert.equal(unit(noFeed).inlet,"unverified");
  assert.equal(unit(noFeed).status,"traced");
  assert.equal(noFeed.stats.missingPeers,2);
});

test("mixed channels, conflicting directions and inaccessible sides cannot create supply paths",()=>{
  for(const change of [
    {ports:[out("t")]}, {ports:[["supply","both","t"] as Port]},
    {ports:[["other","in","t"] as Port]}, {ports:[["unknown","in","t"] as Port]}
  ]){
    const result=call(edit("B",change));
    assert.equal(device(result).unit,undefined);
    assert.equal(unit(result).outlets,1);
    assert.equal(unit(result).status,"partial");
  }
  for(const nodes of [
    edit("t",{kind:"boundary"}),
    edit("t",{ports:[inlet("V1"),out("B"),out("C"),["other","in","second"]]}),
    edit("V1",{ports:[inlet("main"),inlet("t")]}),
    edit("t",{ports:[out("B"),out("C")]}),
    edit("V1",{ports:[]})
  ]){
    const result=call(nodes);
    assert.equal(device(result).unit,undefined);
    assert.equal(unit(result).status,"unresolved");
    assert.equal(unit(result,"V2").status,"traced");
  }
});

test("multiple feeds and closed loops leave every affected outlet unresolved",()=>{
  const shared=call([...edit("t",{ports:[inlet("V1"),inlet("A"),out("B"),out("C")]}),
                     {id:"A",kind:"unit",ports:[out("t")]}]);
  assert.equal(device(shared).reason,"multiple unit connections");
  assert.equal(shared.stats.unresolvedOutlets,2);
  const cycle=call([...edit("t",{ports:[inlet("V1"),out("B"),out("C"),out("a"),inlet("b")]}),
    branch("a",inlet("t"),out("b")),branch("b",inlet("a"),out("t"))]);
  assert.equal(device(cycle).reason,"looped path");
  assert.equal(unit(cycle).outlets,0);
});

test("flow comparison never treats absent readings, negative values or partial branches as zero",()=>{
  const result=call(edit("C",{cfm:155}));
  assert.equal(unit(result).status,"traced");
  assert.equal(unit(result).flow,"mismatch");
  assert.equal(unit(result).differenceCfm,5);
  assert.equal(result.stats.mismatchedFlows,1);
  assert.equal(unit(call(edit("C",{cfm:155}),{toleranceCfm:5})).flow,"match");
  for(const cfm of [undefined,-20]){
    assert.equal(unit(call(edit("V1",{cfm}))).flow,"unknown");
    const trial=unit(call(edit("B",{cfm,room:undefined})));
    assert.equal(trial.flow,"unknown");
    assert.equal(trial.outletCfm,undefined);
    assert.equal(trial.outletInControlRoom,null);
  }
});

test("network input is strict, bounded, and independent of small editing requests",()=>{
  assert.throws(()=>call([...base,base[0]]),/Duplicate/);
  assert.throws(()=>call(base,{focusOutlet:"t"}),/measured outlet/);
  assert.equal(method.input.safeParse({nodes:[{...base[0],command:"read"}]}).success,false);
  assert.equal(method.input.safeParse({nodes:[{...base[0],ports:[["return","in","t"]]}]}).success,false);
  const many=call(Array.from({length:500},(_,i)=>diffuser(String(i),"missing",100)));
  assert(many.next!==null);
  assert(Buffer.byteLength(JSON.stringify(many))<23000);
  assert.match(guidance("Trace the supply diffusers served by these terminal units"),/zone_trace/);
  assert.match(guidance("Sync TT labels with serving terminal units"),/zone_tags/);
  assert.equal(guidance("Rename this VAV to 2-10"),"");
});
