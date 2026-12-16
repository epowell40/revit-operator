import {test} from "node:test";
import assert from "node:assert/strict";
import {z} from "zod";
import {officeStudy} from "../src/project/office_study.js";
import type {Office,Box,Point,Side} from "../src/project/office.js";
import {officeProposal} from "../src/project/office_review.js";
type P=z.infer<typeof officeProposal>;
const office=():Office=>({
 room:[-12,-9,156,135],
 door:{wall:"bottom",hinge:[94,-9],closedTip:[128,-9],openTip:[94,25],height:82,reserveFloor:[94,-9,128,25]},
 ceiling:{height:109,module:[24,24],gridOrigin:[-12,-9],reservedAccessTile:[60,39,84,63]},
 sites:{Work:[-12,32,14,110],Printer:[58,113,98,135]},
 exclusions:{overhead:[[12,111,36,135]],walls:[{side:"left",box:[62,2,70,26]}]}
});
const proposed=():P=>({
 ceiling:[["light",12,15,36,39],["light",108,15,132,39],["light",12,87,36,111],["light",108,87,132,111],
  ["supply",60,15,84,39],["return",60,87,84,111],["sensor",84,63,108,87]],
 wall:[["power","Printer",72,135,18],["switch","ENTRY",134,-9,44],["power","Work",-12,47,18],
  ["data","Work",-12,55,18],["data","Printer",80,135,18]]
});
const input=(o:Office,p?:P,settings={})=>({use:"dry_office",units:"in",...o,
  basis:{grid:"assumed",backing:"unverified"},...settings,...(p?{proposal:p}:{})});
const run=(o=office(),p?:P,settings={})=>officeStudy.calculate(officeStudy.input.parse(input(o,p,settings)));
function assess(p=proposed(),o=office(),settings={}){
 const result=run(o,p,settings);
 assert.ok("proposalCheck" in result&&result.proposalCheck.checked);
 return result.proposalCheck;
}
function mutate(fn:(p:P)=>void){
 const p=proposed();fn(p);return p;
}

function transform(turns:number,reflect:boolean,p=proposed()){
 const o=office(),d=o.door,c=o.ceiling;
 const xy=([x,y]:Point):Point=>{
   if(reflect)x=-x;
   for(let i=0;i<turns;i++)[x,y]=[-y,x];
   return [x+1.25,y-3.5];
 };
 const box=([x,y,r,t]:Box):Box=>{
   const [l,b]=xy([x,y]),[u,v]=xy([r,t]);
   return [Math.min(l,u),Math.min(b,v),Math.max(l,u),Math.max(b,v)];
 };
 const room=box(o.room);
 const side=([x,y]:Point):Side=>x===room[0]?"left":x===room[2]?"right":y===room[1]?"bottom":"top";
 const low=xy([-12,62]),high=xy([-12,70]),offset=low[0]===high[0]?1:0;
 const a=low[offset],b=high[offset];
 const result:Office={room,door:{...d,wall:side(xy(d.hinge)),hinge:xy(d.hinge),openTip:xy(d.openTip),
    closedTip:xy(d.closedTip),reserveFloor:box(d.reserveFloor)},
   ceiling:{...c,gridOrigin:xy(c.gridOrigin),reservedAccessTile:box(c.reservedAccessTile!)},
   sites:Object.fromEntries(Object.entries(o.sites).map(([k,v])=>[k,box(v)])),
   exclusions:{overhead:o.exclusions!.overhead!.map(box),walls:[{side:side(low),box:[Math.min(a,b),2,Math.max(a,b),26]}]}};
 const goal:P={ceiling:p.ceiling.map(([k,...b])=>[k,...box(b)]),
   wall:p.wall.map(([k,s,x,y,z])=>[k,s,...xy([x,y]),z])};
 return {goal,result};
}
test("fresh mirrored and rotated offices preserve both clear spans, variable order and hidden support",()=>{
 for(const turn of [0,1,2,3])for(const flip of [false,true]){
   const transformCheck=(p:P)=>{const {goal,result}=transform(turn,flip,p);return assess(goal,result);};
   const ok=transformCheck(proposed());
   assert.deepEqual(ok.defects,[]);
   assert.equal(ok.stations.filter(s=>s.pair).length,2);
   assert.deepEqual(transformCheck(mutate(p=>{p.wall[2][3]=89;p.wall[3][3]=80;})).defects,[]);
   const split=transformCheck(mutate(p=>{p.wall[3][3]=79}));
   assert.equal(split.stations[0].viable,true);assert.equal(split.stations[0].pair,false);
   assert.equal(split.defects[0].code,"interrupted_span");
   assert.ok(transformCheck(mutate(p=>{p.wall[3][3]=61})).defects.some(s=>s.code==="backing_overlap"));
   assert.ok(transformCheck(mutate(p=>{p.wall[1][2]=83})).defects.some(s=>s.code==="switch_not_latch_side"));
 }
});
test("non-binding proposal comparisons, no exposed answers or exact-location scoring",()=>{
 const baseline=run();
 assert.ok(baseline.answer);
 assert.equal("proposalCheck"in baseline,false);
 const {ceiling,wall}=baseline.answer;
 const r=assess({ceiling:ceiling.slice().reverse(),wall:wall.slice().reverse()});
 assert.deepEqual(r.changes,{ceiling:{added:[],removed:[]},wall:{added:[],removed:[]}});
 const moved=mutate(v=>{v.wall[2][3]=89;v.wall[3][3]=80;v.ceiling[0]=["light",36,15,60,39]});
 const out=run(office(),moved);assert.equal(out.answer,null);
 assert.equal(out.state,"REVIEW");assert.equal(out.authority,"none");assert.equal(out.placementVerified,false);
 const changed=assess(moved);
 assert.ok(changed.changes.wall.added.length>0);
 assert.deepEqual(changed.defects,[]);
 const flat=JSON.stringify(changed);
 assert.ok(!flat.includes("Printer")&&!flat.includes("Work"));
});
test("missing, misplaced, conflicting and unsupported geometry are reported with row evidence",()=>{
 const cases:Array<[string,(p:P)=>void]>=[
   ["outside_wall",p=>p.wall[0][2]=-12+1],
   ["off_service_span",p=>p.wall[4][2]=100],
   ["no_unique_wall",p=>p.wall[2][2]=-11],
   ["backing_overlap",p=>p.wall[3][3]=61],
   ["door_opening",p=>p.wall[1][2]=127],
   ["switch_not_latch_side",p=>p.wall[1][2]=78],
   ["height_assumption",p=>p.wall[2][4]=15],
   ["unknown_station_or_role",p=>p.wall[0][1]="Unlisted"],
   ["unknown_station_or_role",p=>p.wall[1][1]="Printer"],
   ["missing_switch",p=>{p.wall.splice(1,1)}],
   ["extra_switch",p=>{p.wall.push(["switch","ENTRY",144,-9,44])}],
   ["missing_data",p=>{p.wall.pop()}],
   ["duplicate_data",p=>{p.wall.push(["data","Printer",90,135,18])}],
   ["plate_overlap",p=>p.wall[3][3]=48],
   ["pair_gap",p=>p.wall[3][3]=54],
   ["missing_sensor",p=>{p.ceiling.pop()}],
   ["missing_supply",p=>{p.ceiling.splice(4,1)}],
   ["missing_return",p=>{p.ceiling.splice(5,1)}],
   ["missing_light",p=>{p.ceiling.splice(0,4)}],
   ["access_tile",p=>p.ceiling[2]=["light",60,39,84,63]],
   ["overhead_exclusion",p=>p.ceiling[3]=["light",12,111,36,135]],
   ["off_grid",p=>p.ceiling[1][3]+=1],
   ["invalid_extent",p=>p.ceiling[3]=["light",108,87,108,111]],
   ["invalid_extent",p=>p.ceiling[3]=["light",132,87,180,111]],
   ["overlap",p=>p.ceiling[3]=["light",60,87,108,111]]
 ];
 for(const [code,fn] of cases){
   const p=mutate(fn);
   assert.equal(run(office(),p).state,"HOLD",code);
   assert.ok(assess(p).defects.some(x=>x.code===code),code);
 }
});
test("proposals respect custom heights, rectangular grid modules, unequal room origin and plate assumptions",()=>{
 const q=office();
 q.ceiling.module=[12,24];
 q.ceiling.gridOrigin=[0,-9];
 const p=mutate(p=>{for(const row of p.wall)row[4]=row[0]==="switch"?46:21;});
 const v=assess(p,q,{assumptions:{outletHeight:21,switchHeight:46,plateSize:5,pairClearance:3}});
 assert.deepEqual(v.defects,[]);
 assert.ok(assess(p,q,{assumptions:{outletHeight:21,switchHeight:46,plateSize:5,pairClearance:4}}).defects.some(x=>x.code==="pair_gap"));
 const corner=office();corner.sites.Printer=[44,100,156,135];
 const around=assess(mutate(p=>p.wall[0]=["power","Printer",156,117,18]),corner);
 assert.equal(around.stations[1].viable,true);assert.equal(around.stations[1].pair,false);
 assert.ok(around.defects.some(s=>s.code==="pair_on_different_walls"));
});
test("counts, change evidence and distribution remain separate from claims",()=>{
 const fewer=assess(mutate(p=>p.ceiling.splice(1,1)));
 assert.deepEqual(fewer.defects,[]);
 assert.ok(fewer.checks.some(f=>f.code==="count_changed_light"));
 assert.ok(fewer.checks.some(f=>f.code==="review_light_distribution"));
 const air=assess(mutate(p=>p.ceiling[5]=["return",84,-9,108,15]));
 assert.ok(air.checks.some(f=>f.code==="review_air_distribution"));
 const more=assess(mutate(p=>p.ceiling.push(["supply",36,39,60,63])));
 assert.ok(more.checks.some(f=>f.code==="different_air_counts"));
 assert.ok(assess(mutate(p=>p.ceiling[4]=["supply",-12,39,12,63])).checks.some(s=>s.code==="supply_over_service"));
 assert.ok(assess(mutate(p=>p.wall[1][2]=148)).checks.some(s=>s.code==="switch_reach"));
 const edge=assess(mutate(p=>p.wall[3][3]=60));
 assert.ok(edge.checks.some(f=>f.code==="narrow_backing_margin"));
 assert.deepEqual(edge.defects,[]);
 const low=assess();
 assert.ok(low.checks.some(s=>s.code==="swing_projection_check_height"));
 const q=office();q.door.closedTip=[121,-9];q.door.openTip=[94,18];q.door.reserveFloor=[94,-9,121,18];
 const corner=assess(proposed(),q);
 assert.ok(corner.checks.some(s=>s.code==="swing_reserve_only"));
});
test("reject malformed proposals, preserve invalid context and limit large output",()=>{
 const p=proposed();
 for(const proposal of [{...p,authority:"yes"},{...p,wall:[["switch","ENTRY",NaN,0,0]]},
   {...p,ceiling:[["fan",0,0,10,10]]},{...p,ceiling:[["light",0,0,'1',10]]},
   {...p,wall:Array(49).fill(p.wall[0])},{...p,ceiling:Array(61).fill(p.ceiling[0])},
   {...p,wall:[["power","a".repeat(41),1,2,3]]},{...p,wall:[["plug","A",0,0,3]]},{wall:[]}]){
   assert.throws(()=>officeStudy.input.parse({...input(office()),proposal}));
 }
 const invalid=office();invalid.door.openTip=[80,120];
 const unavailable=run(invalid,p);assert.equal(unavailable.state,"HOLD");
 assert.ok("proposalCheck"in unavailable&&!unavailable.proposalCheck.checked);
 const spam:P={wall:Array(48).fill(p.wall[0]),ceiling:Array(60).fill(p.ceiling[1])};
 const noisy=assess(spam);
 assert.ok(noisy.defects.every(f=>f.examples.length<=8));
 assert.equal(noisy.defects.find(f=>f.code==="overlap")?.affected,60);
 const size=(x:unknown)=>Buffer.byteLength(JSON.stringify(x));
 assert.ok(size(run(office(),spam))<16*1024);
 assert.ok(size({note:officeStudy.note,itemSchema:z.toJSONSchema(officeStudy.input,{io:"input",target:"draft-7"})})<23*1024);
});

test("a defective extra light cannot improve the nearest-center evidence and blocked spans depend on height",()=>{
 const original=assess();
 const x=assess(mutate(p=>p.ceiling.push(["light",-12,48,12,72])));
 assert.deepEqual(x.counts.invalidTileRows,[7]);
 assert.deepEqual(x.stations[0].nearestLightCenterIn,original.stations[0].nearestLightCenterIn);
 const high=office();high.exclusions!.walls![0].box=[62,30,70,90];
 const centered=assess(mutate(p=>p.wall[3][3]=79),high);
 assert.equal(centered.stations[0].pair,true);
});
test("a long rectangular office and a square office do not share a mandatory airflow axis",()=>{
 const square=office();square.room[2]=132;
 const p=proposed();
 p.wall[1][2]=130;
 p.ceiling[4]=["supply",36,39,60,63];
 p.ceiling[5]=["return",84,39,108,63];
 const check=assess(p,square);
 assert.deepEqual(check.defects,[]);
 assert.equal(check.checks.some(x=>x.code==="review_air_distribution"),false);
});
test("site-specific single services, proposed pairs and unknown heights retain separate intent",()=>{
 const q=office();
 q.requirements={
  Work:{service:"both",basis:"proposed",height:24,wall:"left"},
  Printer:{service:"power",basis:"specified",height:54,wall:"top"}
 };
 const result=run(q);
 assert.equal(result.state,"SKETCH");
 assert.deepEqual(result.answer!.wall.filter(x=>x[1]==="Printer"),[["power","Printer",78,135,54]]);
 assert.equal(result.answer!.wall.filter(x=>x[1]==="Work"&&x[4]===24).length,2);
 assert.ok(result.review.some(x=>x.includes("Work")&&!x.includes("Printer")));
 const layout={ceiling:result.answer!.ceiling,wall:result.answer!.wall};
 assert.deepEqual(assess(layout,q).defects,[]);
 const extra:P={...layout,wall:[...layout.wall,["data","Printer",89,135,54]]};
 assert.ok(assess(extra,q).defects.some(x=>x.code==="unrequested_service"));
 q.requirements.Printer.height=null;
 assert.equal(run(q).state,"HOLD");
 assert.equal(run(q).answer!.wall.some(x=>x[1]==="Printer"),false);
 assert.ok(assess(layout,q).defects.some(x=>x.code==="unresolved_requirement"));
 q.requirements.Printer={service:"data",basis:"specified",height:92};
 const line=run(q).answer!.wall.filter(x=>x[1]==="Printer");
 assert.deepEqual(line,[["data","Printer",78,135,92]]);
 q.requirements.Work={service:"unknown",basis:"specified",height:null};
 const held=run(q);
 assert.equal(held.state,"HOLD");
 assert.equal(held.answer!.wall.some(x=>x[1]==="Work"),false);
 assert.ok(held.answer!.ceiling.length);
 assert.throws(()=>run(q,undefined,{requirements:{Work:q.requirements!.Work}}),/per site/);
 assert.throws(()=>run(q,undefined,{requirements:{...q.requirements,Other:q.requirements!.Work}}),/per site/);
});
test("check the requested wall and actual z interval of a high service pair",()=>{
 const q=office();q.sites.Printer=[44,100,156,135];
 q.requirements={Work:{service:"both",height:18,basis:"specified"},
   Printer:{service:"both",height:74,basis:"specified",wall:"top"}};
 q.exclusions!.walls!.push({side:"top",box:[72,14,96,20]});
 const p=mutate(p=>{p.wall[0][4]=p.wall[4][4]=74;});
 assert.deepEqual(assess(p,q).defects,[]);
 q.exclusions!.walls!.push({side:"top",box:[75,72,77,78]});
 assert.ok(assess(p,q).defects.some(f=>f.code==="interrupted_span"));
 q.requirements.Printer.wall="right";
 assert.ok(assess(p,q).defects.some(f=>f.code==="wrong_wall"));
 assert.deepEqual(run(q).answer!.wall.filter(x=>x[1]==="Printer").map(x=>x[2]),[156,156]);
});
test("a supplied air gap uses the stated datum, all pairs and a real candidate or a hold",()=>{
 const q=office();const proposedLayout=proposed();
 q.airGap={inches:56,measure:"centers"};
 assert.deepEqual(assess(proposedLayout,q).defects,[]);
 q.airGap.measure="edges";
 assert.ok(assess(proposedLayout,q).defects.some(x=>x.code==="air_spacing"));
 const alternate=run(q);
 assert.ok(alternate.answer!.ceiling.length>0);
 assert.deepEqual(assess({wall:alternate.answer!.wall,ceiling:alternate.answer!.ceiling},q).defects,[]);
 q.airGap={inches:24,measure:"centers"};
 proposedLayout.ceiling.push(["supply",84,87,108,111]);
 assert.ok(!assess(proposedLayout,q).defects.some(x=>x.code==="air_spacing"));
 q.airGap.inches=25;
 assert.ok(assess(proposedLayout,q).defects.some(x=>x.code==="air_spacing"));
 q.airGap.inches=360;
 assert.equal(run(q).state,"HOLD");
 assert.ok(run(q).gaps.some(x=>x.includes("air spacing")));
 assert.equal(run(q).answer!.ceiling.length,0);
 assert.ok(run(q).answer!.wall.length);
});
test("edited reservations preserve the supplied count and full long axis",()=>{
 const q=office();
 q.luminaire={footprint:[24,48],count:2};
 const result=run(q);
 assert.equal(result.state,"SKETCH");
 const p:P={wall:result.answer!.wall,ceiling:result.answer!.ceiling};
 const check=assess(p,q);
 assert.deepEqual(check.defects,[]);
 assert.equal(check.checks.some(x=>x.code==="verify_multi_tile_footprint"||x.code==="review_light_distribution"),false);
 const i=p.ceiling.findIndex(r=>r[0]==="light");
 assert.ok(i>=0);
 const short=structuredClone(p);short.ceiling[i][4]-=24;
 const small=assess(short,q);
 assert.ok(small.defects.some(x=>x.code==="fixture_footprint"));
 assert.ok(small.counts.invalidTileRows.includes(i));
 const lost=structuredClone(p);lost.ceiling.splice(i,1);
 assert.ok(assess(lost,q).defects.some(x=>x.code==="fixture_count"));
 const across=structuredClone(q);
 across.luminaire={footprint:[48,24],count:2};
 assert.ok(assess(p,across).defects.some(x=>x.code==="fixture_footprint"));
 across.luminaire.rotate=true;
 assert.deepEqual(assess(p,across).defects,[]);
 for(const spec of [{footprint:[24,24],count:0},{footprint:[24,24],count:1.5},{footprint:[24,24],count:58},
     {footprint:[24,0]},{footprint:[24,48],rotate:"no"},{footprint:[24]},{footprint:[24,48],verified:true}]){
   assert.throws(()=>run(q,undefined,{luminaire:spec}));
 }
 q.luminaire={footprint:[24,36],count:2};
 assert.equal(run(q).state,"HOLD");
 assert.ok(assess(p,q).defects.some(x=>x.code==="fixture_footprint"));
});
test("unresolved elevations keep the horizontal and grid checks without claiming physical overlap",()=>{
 const p=proposed(),q=office();
 q.requirements={Work:{service:"both",height:18,basis:"specified"},
   Printer:{service:"power",height:null,basis:"specified"}};
 p.wall.pop();
 p.wall[0][4]=null;
 p.ceiling[0][1]+=12;p.ceiling[0][3]+=12;
 q.exclusions!.walls!.push({side:"top",box:[70,36,90,61]});
 const r=assess(p,q);
 assert.equal(run(q,p).state,"HOLD");
 assert.ok(r.defects.some(f=>f.code==="off_grid")&&r.defects.some(f=>f.code==="unknown_height"));
 assert.ok(r.defects.some(f=>f.code==="unresolved_requirement"));
 assert.ok(r.checks.some(f=>f.code==="backing_height_unresolved"));
 assert.equal(r.defects.some(f=>f.code==="backing_overlap"),false);
 assert.equal(r.stations[1].viable,false);
 assert.equal(r.stations[0].pair,true);
 p.wall[0][2]=120;
 assert.ok(assess(p,q).defects.some(f=>f.code==="off_service_span"));
 p.wall[0]=["power","Printer",94,-9,null];
 assert.ok(assess(p,q).defects.some(f=>f.code==="door_opening"));
 const other=proposed();
 other.wall[3][4]=null;other.wall[3][3]=other.wall[2][3];
 const check=assess(other);
 assert.ok(check.checks.some(f=>f.code==="plate_height_unresolved"));
 assert.equal(check.defects.some(f=>f.code==="plate_overlap"),false);
 assert.equal(check.stations[0].pair,false);
});
