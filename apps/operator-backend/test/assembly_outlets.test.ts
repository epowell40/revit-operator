import assert from "node:assert/strict";
import test from "node:test";
import { analyzePower, powerStudyGuidance } from "../src/equipment/analyze_power.js";
import { assemblyOutlets, type AssemblyOutlets } from "../src/equipment/assembly_outlets.js";

type P = AssemblyOutlets["parts"][number];
const part=(key:string,x:number,z:number,options:Partial<P>={}):P=>({
  key,room:"bed",side:"front",kind:"duplex",source:"unknown",x,depth:3,z,...options
});
const contact=(key:string,x:number,z:number,options:Partial<P>={})=>
  part(key,x,z,{kind:"contact",pattern:"measured",...options});
const study=(parts:P[],options:Partial<AssemblyOutlets>={})=>assemblyOutlets({
  parts,room:"bed",patterns:[{key:"measured",spacing:2,tolerance:.12,axis:"vertical"}], ...options
});

test("supply evidence and front or reverse service are distinct from plug count",()=>{
  const a=study([
    part("a",3,45,{source:"emergency",kind:"quad"}),part("b",10,42,{source:"normal",kind:"single"}),
    part("c",3,45,{source:"critical",side:"back",room:"other",depth:-3}),
    contact("d",4,24),contact("e",4,26),
    part("f",1,47,{room:"other"}),part("g",2,40,{side:"back"}),part("h",3,84,{room:null}),
    part("unreadable",4,32,{kind:"unresolved"})
  ],{selectedType:"isolation",requestedType:"standard"});
  assert.deepEqual(a.front,{plates:3,positions:7,inferred:1,sources:{emergency:1,critical:0,normal:1,unknown:1}});
  assert.equal(a.typeReview,"different");
  assert.equal(a.plates.find(p=>p.side==="back")?.room,"other");
  assert.deepEqual(a.plates.find(p=>p.inferred)?.center,[4,3,25]);
  assert.deepEqual(a.held.map(h=>h.reason),["wrong-room","wrong-room","unlocated","unidentified"]);
});

test("parent plus nested contacts count once, reverse side never adds to bedside supply",()=>{
  const child=(key:string,parent:string,z:number,options:Partial<P>={})=>part(key,0,z,{kind:"contact",parent,...options});
  const packet=[child("a","plate",33),child("b","plate",35),part("plate",0,34,{source:"normal"})];
  const front=study(packet);
  assert.equal(front.front.plates,1);
  assert.equal(front.front.inferred,0);
  assert.equal(front.plates[0]!.source,"normal");
  assert.equal(study(packet.map(p=>({...p,side:"back",room:"next"}))).front.plates,0);
  for (const change of [{source:"critical"},{room:"next"},{side:"back"}] as const) {
    const b=study([{...packet[0]!,...change},...packet.slice(1)]);
    assert.equal(b.held.length,packet.length);
    assert.equal(b.plates.length,0);
  }
  assert.equal(study(packet.slice(1)).held[0]!.reason,"inconsistent-children");
  assert.throws(()=>study(packet.slice(0,2)),/enclosing/);
  assert.throws(()=>study([part("p",1,2,{parent:"p"})]),/enclosing/);
});

test("a pitch requires a complete isolated pair on one face, plane and source",()=>{
  const a=contact("a",1,10), b=contact("b",1,12);
  for(const p of [{x:1.18},{depth:3.2},{z:12.3},{side:"back"},{room:"other"},{pattern:undefined}] as const) {
    const q=study([a,{...b,...p}]);
    assert.equal(q.plates.length,0);
    assert.equal(q.held.length,2);
  }
  const bad=study([{...a,source:"critical"},{...b,source:"emergency"}]);
  assert.equal(bad.front.plates,0);
  assert.equal(bad.held[0]!.reason,"conflicting-source");
  for(const rows of [[a,b,contact("c",1,14)],[a,contact("c",1,10),b]]) {
    assert.deepEqual(study(rows).held.map(m=>m.reason),["ambiguous","ambiguous","ambiguous"]);
    assert.equal(study(rows.reverse()).plates.length,0);
  }
  assert.equal(study([a,b,part("over",1,11)]).held.length,3);
  assert.throws(()=>study([a,a]),/distinct/);
  assert.throws(()=>study([a],{patterns:[]}),/Patterns/);
  assert.throws(()=>study([a],{patterns:[{axis:"vertical",key:"measured",spacing:1,tolerance:.5}]}),/pitch/);
});

test("layout result survives reflection and input reorder and accounts for every member",()=>{
  for(let run=0;run<90;run++) {
    const axis=run%2?"vertical":"horizontal";
    const spacing=1.15+(run%11)/10;
    const v=run%3?1:-1;
    const parts=Array.from({length:12},(_,i)=>{
      const x=v*(50+Math.floor(i/2)*8+(axis==="horizontal" ? i%2*spacing:0));
      return contact(String(i),x,32+(axis==="vertical"?i%2*spacing:0));
    });
    if(run%5)parts.reverse();
    const a=study(parts,{patterns:[{axis,key:"measured",spacing,tolerance:.03}]});
    assert.equal(a.front.plates,6);
    assert.equal(a.front.inferred,6);
    assert.equal(a.held.length,0);
    assert.equal(new Set(a.plates.flatMap(q=>q.indices)).size,12);
  }
});

test("available through the bounded Operator method with service priority guidance",()=>{
  const item={room:"bed",parts:[part("1",0,12)],patterns:[]};
  const out=analyzePower({method:"assembly_outlets",items:[item]});
  assert.ok("rows" in out);
  assert.deepEqual(out.rows,[assemblyOutlets(item)]);
  for(const row of [{...item,patient:"unused"},{...item,parts:[{...item.parts[0],source:"color"}]}])
    assert.throws(()=>analyzePower({method:"assembly_outlets",items:[row]}));
  for(const desktop of [true,false]) {
    const g=powerStudyGuidance("Design clinical power for the whole floor",desktop);
    assert.match(g,/assembly_outlets/);
    assert.match(g,/required|requirements/);
    assert.match(g,/unless asked/);
  }
});
