import test from "node:test";
import assert from "node:assert/strict";
import {guidance,studies} from "../src/thermal/index.js";
import {shape,clearance,overlapArea} from "../src/thermal/geometry.js";
import {purpose} from "../src/thermal/use.js";
import type {RoomInput} from "../src/thermal/schema.js";

const {zone_layout,zone_tags,zone_split,zone_sensor}=studies;
const layout=(x:unknown)=>zone_layout.calculate(zone_layout.input.parse(x));
const tags=(x:unknown)=>zone_tags.calculate(zone_tags.input.parse(x));
const split=(x:unknown)=>zone_split.calculate(zone_split.input.parse(x));
const sensor=(x:unknown)=>zone_sensor.calculate(zone_sensor.input.parse(x));
const rect=(x:number,y:number,w=10,h=10)=>[x,y,x+w,y,x+w,y+h,x,y+h];
function member(i:number,extra:Partial<RoomInput>={}):RoomInput {
  return {id:String(i),name:"Exam",loops:[rect(i*10.5,0)],exposure:[],...extra};
}
function groups(p:ReturnType<typeof layout>){
  return p.rows.filter(row=>"rooms" in row);
}

test("thermal studies require bounded data, unique room identity and explicit method intent",()=>{
  assert.throws(()=>layout({floor:"1",rooms:[member(1),member(1)]}),/Duplicate/);
  assert.throws(()=>layout({floor:"1",rooms:[member(1)],open:[["1","2"]]}),/different/);
  assert.throws(()=>layout({floor:"1",rooms:[member(1)],completeEnvelope:true}),/facade/);
  assert.throws(()=>layout({floor:"1",rooms:[member(1)],envelope:[[0,0,0,0]]}),/Zero/);
  for(const x of [{execute:"now"},{rooms:[{...member(1),extra:true}]},{rooms:[member(1,{name:"x\nrun"})]},{first:0}])
    assert.equal(zone_layout.input.safeParse({floor:"1",rooms:[member(1)],...x}).success,false);
  assert.match(guidance("Prepare a preliminary thermal zoning exhibit"),/zone_layout/);
  assert.match(guidance("Lay out thermostats and VAVs"),/zone_sensor/);
  assert.match(guidance("Sync TT labels with terminal units"),/zone_tags/);
  for(const q of ["Rename one room","Change one thermostat mark","Count VAVs", "Define smoke zones","List HVAC zones","Explain thermal zoning"])
    assert.equal(guidance(q),"");
});

test("function outranks department qualifiers and dedicated clinical uses do not merge",()=>{
  for(const [label,use] of [
    ["ICU", "sleep"],["M/S Patient Rm","sleep"],["Med Surg","sleep"],["Patient Toilet","toilet"],
    ["Clinic / Exam 2","exam"],["AII Exam Room","isolation"],["OR-04","surgery"],
    ["OR Storage","storage"],["ICU Clean Supply","clean"],["Negative pressure anteroom","ante"],
    ["Hazardous compounding","compound"],["Sterile Processing","sterile"],["SPD Decon","decon"],
    ["Cath Lab","procedure"],["Exam nurse station","nursing"],["Exterior Chase","void"],
    ["ICU Family Waiting","waiting"],["Surgery Office","office"],["Procedure corridor","circulation"]
  ])assert.equal(purpose(label),use,label);
  for(const name of ["Patient room","O.R.","Procedure","Pharmacy Clean","Anteroom","Decontam","Sterile Processing","AII exam"]){
    const p=layout({floor:"4",rooms:[member(1,{name}),member(2,{name})]});
    assert.equal(p.stats.zones,2,name);
    assert(groups(p).every(g=>g.basis==="independent control"));
  }
  assert.equal(layout({floor:"4",rooms:[member(1,{name:"Unclear",use:"exam"}),member(2)]}).stats.zones,1);
});

test("shared control needs compatible measured neighbors and checks constraints across the whole group",()=>{
  const zoning=(q:Partial<RoomInput>)=>layout({floor:"1",rooms:[member(1),member(2,q)]}).stats.zones;
  assert.equal(zoning({}),1);
  for(const q of [
    {exposure:[180]}, {exposure:undefined}, {department:"other"}, {hours:"extended"},
    {ahu:"b"}, {smoke:"s1"}, {pressure:"positive"}, {loadClass:"high"}, {flow:"constant" as const},
    {dedicated:true}, {terminals:1}, {use:"office" as const}, {loops:[rect(28,0)]},
    {loops:[rect(20.5,10)]}
  ])assert.equal(zoning(q),2);
  const triple=[member(1),member(2),member(3)];
  assert.equal(layout({floor:"1",rooms:triple}).stats.zones,1);
  assert.equal(layout({floor:"1",rooms:triple,separate:[["1","3"]]}).stats.zones,2);
  assert.equal(layout({floor:"1",rooms:triple,ahu:"a",smoke:"b"}).stats.missing.ahu,undefined);
  assert.equal(layout({floor:"1",rooms:triple,targetSqFt:100}).stats.zones,3);
  const p=layout({floor:"1",rooms:[member(1,{exposure:[0]}),member(2,{exposure:[15]}),member(3,{exposure:[28]})]});
  assert.equal(p.stats.zones,2);
});

test("office and infusion limits, exam groups, priorities and spatial order survive room reorder",()=>{
  for(const name of ["Office","Infusion"]){
    const rooms=[1,2,3,4].map(i=>member(i,{name,priority:i===2?10:0}));
    const p=layout({floor:"2",rooms,first:2,reserved:["2-03"]});
    assert.equal(p.stats.zones,2);
    assert.deepEqual(groups(p).map(g=>g.units[0].mark),["2-02","2-04"]);
    assert.equal(groups(p)[0].ttRoom,"2");
    assert.notEqual(groups(p)[0].tint,groups(p)[1].tint);
    assert.deepEqual(p,layout({floor:"2",rooms:rooms.reverse(),first:2,reserved:["2-03"]}));
  }
  const large=layout({floor:"1",rooms:[1,2,3,4,5,6].map(i=>member(i))});
  assert.equal(large.stats.zones,2);
  assert(groups(large).every(g=>g.rooms.length<=5));
});

test("facade normals come from room loops even when shell winding, rotation or origin changes",()=>{
  for(const radians of [0,Math.PI/2,.37]){
    const x=Math.cos(radians),y=Math.sin(radians);
    const transform=(a:number[])=>a.map((n,i)=>i%2?x*n+y*a[i-1]-520000:x*n-y*a[i+1]+220000);
    const rooms=[0,1,2,3].map((i)=>member(i,{loops:[transform(rect(i*10.5,0))],exposure:undefined}));
    const envelope=[[31,10.2,0,10.2],[0,10.2,31,10.2],[-.5,-1,-.5,10]].map(transform);
    const p=layout({floor:"B",rooms,envelope,completeEnvelope:true});
    assert.equal(p.stats.zones,3);
    assert.equal(p.stats.unknownExposure,0);
    const corner=groups(p).find(g=>g.rooms.includes("0"))!;
    assert.equal(corner.faces?.length,2);
    const exterior=groups(p).find(g=>g.rooms.includes("2"))!;
    assert.deepEqual(exterior.rooms,["1","2"]);
    assert.deepEqual(exterior.faces,[Math.round((360-radians*180/Math.PI)%360)]);
    assert.deepEqual(groups(p).find(g=>g.rooms.includes("3"))!.faces,[]);
    const unknown=layout({floor:"B",rooms,envelope});
    assert.equal(unknown.stats.zones,4);
    assert.equal(unknown.stats.unknownExposure,4);
  }
});

test("shape validation holds malformed, overlapping and doubled back rooms, handles contact and voids",()=>{
  for(const loops of [[[0,0,0,9,9,0,9,9]], [rect(0,0),rect(20,0)], [[0,0,10,0,9,0,9,10,0,10]],
    [rect(0,0),rect(1,1,6,6),rect(2,2,2,2)],[[0,0,1,1,2,2,3]]]){
    assert.equal(layout({floor:"1",rooms:[member(1,{loops})]}).stats.held,1);
  }
  assert.equal(layout({floor:"1",rooms:[member(0),member(1,{loops:[rect(9,0)]})]}).stats.held,2);
  assert.equal(layout({floor:"1",rooms:[member(0),member(1,{loops:[rect(10,0)]})]}).stats.held,0);
  const loops=[[0,0,0,20,20,20,20,0,0,0],rect(4,4,12,12)];
  const p=layout({floor:"1",rooms:[member(0,{loops,name:"Waiting",terminals:4}),
    member(1,{loops:[rect(4,4,12,12)],name:"Shaft"})]});
  assert.equal(p.stats.excluded,1);
  assert.equal(p.stats.proposedSqFt,256);
  assert.equal(p.stats.placeholders,4);
  for(const t of groups(p)[0].units)assert(clearance(shape(loops),t.xy)>0);
});

test("unsized provisional centers stay inside concave areas and never assert design flows",()=>{
  const loops=[[0,0,35,0,35,9,12,9,12,30,0,30]];
  const p=layout({floor:"1",rooms:[member(0,{loops,name:"SPD",preliminaryCfm:7000})],terminalLimitCfm:2600});
  const [g]=groups(p);
  assert.equal(p.stats.zones,1);
  assert.equal(g.needed,3);
  assert.equal(g.units.length,3);
  assert.equal(new Set(g.units.map(t=>String(t.xy))).size,3);
  assert(g.units.every(t=>clearance(shape(loops),t.xy)>0&&!("cfm" in t)));
  const cue=layout({floor:"1",rooms:[member(0,{preliminaryCfm:2300})]});
  assert(groups(cue)[0].review?.includes("check terminal capacity"));
  const impossible=layout({floor:"1",rooms:[member(0,{preliminaryCfm:96000})],terminalLimitCfm:500});
  assert(impossible.stats.unplaced>=176);
});

test("preserved equipment, ambiguous support, unknown services and exclusions remain separate",()=>{
  const rooms=[member(0,{name:"Patient rm",exposure:[0]}), member(1,{name:"Toilet"}),member(2,{name:"Patient rm"}),
    member(3,{existing:["B-01","B-03"]}),member(4,{name:"Mechanical"}),member(5,{name:"Shaft"}),member(6,{name:"Unknown"})];
  const p=layout({floor:"B",rooms,doors:[["0","1"]]});
  assert.deepEqual(groups(p).map(g=>g.units[0].mark),["B-02","B-04"]);
  assert.equal(p.stats.preservedRooms,1);
  assert.equal(p.stats.existingMarks,2);
  assert.equal(p.stats.held,3);
  assert.equal(p.stats.excluded,1);
  assert(p.rows.some(r=>"adjacent" in r&&r.adjacent==="0"));
  const ambiguous=layout({floor:"B",rooms,doors:[["0","1"],["1","2"]]});
  assert(!ambiguous.rows.some(r=>"adjacent" in r));
});

test("large floors reassemble without duplicate marks or truncated identifiers",()=>{
  const rooms=Array.from({length:164},(_,i)=>member(i,{name:"Procedure",id:String(i)+"X".repeat(67)}));
  let offset:number|null=0;
  const marks:string[]=[];
  while(offset!==null){
    const p:ReturnType<typeof layout>=layout({floor:"2",rooms,offset,limit:100});
    assert(Buffer.byteLength(JSON.stringify(p))<22528);
    marks.push(...groups(p).map(g=>g.units[0].mark));
    assert(p.next===null || p.next>offset);
    offset=p.next;
  }
  assert.equal(new Set(marks).size,rooms.length);
  assert.equal(marks[99],"2-100");
});

test("explicit perimeter split conserves area, honors holes, rejects disconnected or ambiguous cuts",()=>{
  const input={loops:[rect(0,0,40,60),rect(1,30,5,5)],face:[40,0,0,0],depthFt:15};
  const p=split(input);
  assert.deepEqual(p.areaSqFt,[600,1775]);
  assert.equal(p.remainder.length,2);
  assert.throws(()=>split({...input,depthFt:34}),/void/);
  assert.throws(()=>split({...input,depthFt:64}),/split/);
  assert.throws(()=>split({...input,face:[0,0,2,0]}),/edge/);
  assert.throws(()=>split({...input,loops:[[0,0,40,0,40,30,25,30,25,10,15,10,15,30,0,30]]}),/disconnected/);
});

const station={room:"R",loops:[rect(0,0,20,20)],walls:[{id:"face",span:[18,0,2,0]}],
  entries:[[5,0]],blocked:[[2,0,8,5],[12,0,18,4]]};

test("control screen uses measured same-face spans, swing and heat blockers plus inward access",()=>{
  const a=sensor(station);
  assert.equal(a.status,"provisional");
  assert("xy" in a && a.xy[0]>9 && a.xy[0]<11 && a.xy[1]===0);
  assert.deepEqual(a.inward,[0,1]);
  const reverse=sensor({...station,verified:true,loops:[[0,0,0,20,20,20,20,0]]});
  assert("xy" in reverse);
  assert.deepEqual(reverse.xy,a.xy);
  assert.equal(reverse.status,"screened");
  assert.equal(sensor({...station,blocked:[...station.blocked,[9,1,11,2]]}).status,"hold");
  assert.equal(sensor({...station,loops:[...station.loops,rect(9,.5,2,1)]}).status,"hold");
  assert.equal(sensor({...station,walls:[{id:"wrong room",span:[2,1,18,1]}]}).status,"hold");
  assert.throws(()=>sensor({...station,blocked:[[10,1,0,1]]}),/minimum/);
});

test("label preview uses stable links, protects orphans and supports explicit reassignment and renames",()=>{
  const terminals=[{id:"a",mark:"3-12"},{id:"b",mark:"3-13"}];
  const s={id:"s",text:"3-10",links:["a"]};
  const row=(changes:object)=>tags({terminals,sensors:[{...s,...changes}]}).rows[0];
  assert.equal(row({}).status,"rename");
  assert.equal(row({text:"3-12"}).status,"current");
  assert.equal(row({links:["deleted"],text:"3-13"}).status,"hold");
  assert.equal(row({links:[]}).status,"hold");
  assert.equal(row({links:["a","a"]}).status,"hold");
  assert.equal(row({reassign:["b"]}).status,"reassign");
  assert.equal(row({reassign:["b","a"]}).text,"3-13 / 3-12");
  assert.equal(tags({terminals:[...terminals,{id:"c",mark:"3-12"}],sensors:[s]}).held,1);
  assert.throws(()=>tags({terminals:[...terminals,terminals[0]],sensors:[s]}),/Duplicate/);
});

test("untrusted exterior-function walls and partial shell checks do not silently become interior",()=>{
  const rooms=[member(0,{exposure:undefined}),member(1,{exposure:undefined})];
  const x={floor:"4",rooms,envelope:[[10.25,0,10.25,10]],completeEnvelope:true};
  const p=layout(x);
  assert.equal(p.stats.disputedFacades,1);
  assert.equal(p.stats.unknownExposure,2);
  assert.equal(p.stats.zones,2);
  assert.equal(layout({...x,rooms:rooms.map(r=>({...r,exposure:[]}))}).stats.zones,1);
  const partial={floor:"4",rooms:rooms.map(r=>({...r,checkedEnvelope:true}))};
  assert.equal(layout(partial).stats.zones,1);
  assert.equal(layout({...partial,rooms:[rooms[0],partial.rooms[1]]}).stats.zones,2);
});

test("small measured open pockets stay visible for assignment, never auto-zoned across departments",()=>{
  const parent=member(1,{name:"Waiting",department:"Public",loops:[rect(10,0,25,15)]});
  const station=member(0,{name:"Nurse Station",department:"Clinical"});
  const x={floor:"2",rooms:[station,parent]};
  assert.equal(layout({...x,doors:[["0","1"]]}).stats.zones,2);
  const open=[["0","1"]],p=layout({...x,open});
  assert.equal(p.stats.zones,1);
  assert.equal(p.stats.proposedRooms,1);
  assert.equal(p.stats.held,1);
  assert(p.rows.some(r=>"adjacent" in r && r.adjacent==="1"));
  for(const override of [{dedicated:true},{disposition:"serve" as const},{loadClass:"high"},{terminals:2},{pressure:"positive"}])
    assert.equal(layout({...x,open,rooms:[{...station,...override},parent]}).stats.zones,2);
  assert.equal(layout({...x,open,separate:open}).stats.zones,2);
});

test("measured intersections distinguish a small survey return from a phase overlap",()=>{
  const diamond=shape([[0,5,5,0,10,5,5,10]]);
  const band=shape([rect(0,3,10,4)]);
  assert.equal(overlapArea(diamond,band),32);
  const courtyard=shape([rect(0,0),rect(3,3,4,4)]);
  assert.equal(overlapArea(courtyard,band),24);
  assert.equal(overlapArea(courtyard,courtyard),84);
  const rooms=[member(0,{loops:[rect(0,0,10,15)]}),member(1,{loops:[rect(9.99,0,10,15)]})];
  const input={floor:"A",rooms};
  assert.equal(layout(input).stats.held,2);
  const review=layout({...input,sliverSqFt:.2});
  assert.equal(review.stats.boundaryChecks,1);
  assert.equal(review.stats.zones,2);
  assert(groups(review).every(r=>r.review?.includes("review small boundary overlap")));
  const tiny=[member(0,{loops:[rect(0,0,1,1)]}),member(1,{loops:[rect(.86,0,1,1)]})];
  assert.equal(layout({...input,rooms:tiny,sliverSqFt:.25}).stats.held,2);
});

test("counter review requires measured top, adequate reach and a free approach, and stays conditional",()=>{
  const x={...station,verified:true,blocked:[],counters:[{box:[2,0,18,2],topFt:3}],
    counterStudy:{sensorBottomFt:3.75,topGapFt:.25,reachFt:2}};
  const a=sensor(x);
  assert.equal(a.status,"counter-review");
  assert("overCounter" in a);
  assert.deepEqual(a.overCounter,{topFt:3,reachFt:2});
  assert.equal(sensor({...x,counterStudy:undefined}).status,"hold");
  assert.equal(sensor({...x,counterStudy:{...x.counterStudy,reachFt:1.75}}).status,"hold");
  assert.equal(sensor({...x,counterStudy:{...x.counterStudy,sensorBottomFt:3.1}}).status,"hold");
  assert.equal(sensor({...x,blocked:[[2,3.9,18,5]]}).status,"hold");
  assert.equal(sensor({...x,blocked:[[2,.2,18,.6]]}).status,"hold");
  assert.equal(sensor({...x,loops:[rect(0,0,20,4)]}).status,"hold");
  assert.equal(sensor({...x,counters:[{box:[2,0,10,2],topFt:3}]}).status,"screened");
  assert.throws(()=>sensor({...x,counters:[{box:[2,0,2,2],topFt:3}]}),/bounds/);
});

test("control label can come from a different parameter than the scheduled mark",()=>{
  const sensors=[{id:"s",links:["a"],text:"2-07"}];
  const target={id:"a",mark:"Terminal 2-07",labelValue:"2-07"};
  for(const m of [target,{...target,mark:"Equipment 21"}]){
    assert.equal(tags({terminals:[m],sensors}).rows[0].status,"current");
  }
  const renamed=tags({terminals:[{...target,labelValue:"2-11"}],sensors});
  assert.equal(renamed.rows[0].text,"2-11");
  assert.equal(tags({terminals:[{...target,labelValue:null}],sensors}).held,1);
  assert.equal(tags({terminals:[target,{id:"b",mark:"Another",labelValue:"2-07"}],sensors}).held,1);
});

test("support review flags potential double counts while retaining all control areas",()=>{
  const staff=member(0,{name:"Nurse station",use:"nursing",disposition:"serve",department:"Care"});
  const corridor=member(1,{name:"Corridor",department:"Common",loops:[rect(10,0,34,12)]});
  const store=member(5,{name:"Equipment storage"});
  const opts={floor:"3",rooms:[staff,corridor,store],open:[["0","1"]]};
  const first=layout(opts), later=layout({...opts,reviewSupport:true});
  assert.equal(later.stats.supportReview,2);
  assert.equal(first.stats.supportReview,undefined);
  assert.equal(first.stats.placeholders,3);
  assert.equal(later.stats.placeholders,3);
  assert.deepEqual(groups(first).map(g=>g.units),groups(later).map(g=>g.units));
  assert(groups(later).some(g=>g.review?.some(v=>v.includes("open staffed"))));
  assert(groups(later).some(g=>g.review?.some(v=>v.includes("interior storage"))));
  for(const change of [{open:[]},{separate:opts.open},
      {rooms:[{...staff,use:undefined},corridor,store]},
      {rooms:[staff,{...corridor,smoke:"Wing"},store]},
      {rooms:[staff,corridor,{...store,exposure:[180]}]},
      {rooms:[staff,corridor,{...store,exposure:undefined}]},
      {rooms:[staff,corridor,{...store,preliminaryCfm:300}]},
      {rooms:[staff,{...corridor,flow:"constant"},store]}]){
    assert.equal(layout({...opts,...change,reviewSupport:true}).stats.supportReview,1);
  }
});

test("full assignments with labels still plan zones and a local wall study stays local",()=>{
  for(const request of ["Prepare a thermal zoning exhibit with tagged VAVs and TT labels",
      "Zone this floor for HVAC review","Design temperature zones and associate VAVs with thermostats"]){
    const hint=guidance(request);
    for(const name of ["zone_layout","zone_sensor","zone_tags","reviewSupport"])assert(hint.includes(name));
  }
  const local=guidance("Propose a thermostat location on an interior wall for this office");
  assert.match(local,/zone_sensor/);
  assert.doesNotMatch(local,/zone_layout/);
  assert.equal(guidance("Move this thermostat next to the door."),"");
  assert.equal(guidance("Find all thermostat locations in this view."),"");
  assert.doesNotMatch(guidance("Sync the TT labels with serving terminal units"),/zone_layout/);
});
