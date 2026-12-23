import test from "node:test";
import assert from "node:assert/strict";
import { analyzeDesignStudy, designStudyGuidance, DESIGN_STUDY_TOOL } from "../src/design/study.js";
import { analyzeDesignInput } from "../src/assignments/design_read_input.js";
import { snapshotFor } from "./support/project_reads.js";

const method="supply_sketch";
const box={id:"unit",xy:[0,0],out:[1,0]};
const terminals=[
  {id:"a",xy:[10,2],cfm:60},
  {id:"b",xy:[15,2],cfm:90},
  {id:"c",xy:[20,2],cfm:135}
];
const group={box,terminals};
const study=(more:object={})=>analyzeDesignStudy({method,items:[{...group,...more}]}) as any;

test("discover the single-group sketch separately from a measured supply path",()=>{
  assert.ok(DESIGN_STUDY_TOOL.inputSchema.properties.method.enum.includes(method));
  const info=analyzeDesignStudy({method}) as any;
  assert.equal(info.limits.maxItems,1);
  assert.equal(info.itemSchema.additionalProperties,false);
  assert.equal(info.itemSchema.properties.terminals.maxItems,24);
  assert.match(info.note,/duct_tree/);
  for(const desktop of [true,false]){
    for(const task of ["Route the supply branches to the diffusers.","Connect the air devices to the VAV boxes."])
      assert.match(designStudyGuidance(task,desktop),/supply_sketch/);
    for(const task of ["Size the VAV inlet ducts.","Lay out supply diffusers.","Route the return and exhaust grilles.","Route reheat piping to the VAVs.","Check which supply branches are connected."])
      assert.doesNotMatch(designStudyGuidance(task,desktop),/supply_sketch/);
  }
});

test("only leaves become duct_tree loads after independent elevations, profiles and full demand",()=>{
  const row=study().rows[0];
  assert.equal(row.status,"proposed");
  assert.deepEqual(row.startFt,box.xy);
  assert.equal(row.runs[0].cfm,285);
  assert.match(row.scope,/No connection or clearance proof/);
  assert.deepEqual(row.issues,[]);
  const sections=row.runs.map((r:any,i:number)=>{
    assert.ok(Number.isInteger(r.parent)&&r.parent>=0&&r.parent<=i);
    assert.equal(r.sizeIn,undefined);
    return {parent:String(r.parent),id:String(i+1),endFt:[...r.toFt,9],sizeIn:[12],
      ...(r.terminal?{load:{id:r.terminal,cfm:r.cfm}}:{})};
  });
  const check=(totalCfm:number)=>(analyzeDesignStudy({method:"duct_tree",items:[{
    source:"synthetic illustration",duty:"supply",pressure:"low",root:"0",startFt:[...row.startFt,9],
    sections,maxFriction:0.1,maxFpm:1000,sizing:{totalCfm,profilesIn:[[8],[10],[12],[14],[16]]}
  }]}) as any).rows[0];
  const sized=check(285);
  assert.equal(sized.loads,3);
  assert.equal(sized.connectedCfm,285);
  for(const cut of sized.sections)assert.equal(cut.cfm,row.runs[Number(cut.id)-1].cfm);
  assert.equal(sized.sizing.state,"options");
  assert.equal(check(365).sizing.state,"reconcile_demand");
});

test("required spine, advisory plan conflicts and geometry holds are distinct",()=>{
  const one=[{id:"outlet",xy:[14,2],cfm:85}];
  const proposed=study({terminals:one,spine:[[0,0],[12,0]],obstacles:[[3,-1,6,1]]}).rows[0];
  assert.deepEqual(proposed.runs[0].toFt,[12,0]);
  assert.match(proposed.issues.join(" "),/obstacle/);
  const reverse=study({terminals:[{...one[0],xy:[-7,0]}]}).rows[0];
  assert.match(reverse.issues.join(" "),/reversal/);
  for(const more of [{spine:[[0,0],[4,1]]},{box:{...box,out:[0,0]}},
      {terminals:[terminals[0],terminals[0]]},{terminals:[terminals[0],{...terminals[0],id:"distinct"}]}]){
    const held=study(more).rows[0];
    assert.equal(held.status,"hold");
    assert.ok(held.issues.length && !("runs" in held));
  }
});

test("reject malformed, oversized or mixed-method inputs without reading a host",()=>{
  for(const more of [{terminals:[]},{terminals:Array(25).fill(terminals[0])},
      {terminals:[{...terminals[0],cfm:0}]},{terminals:[{...terminals[0],cfm:Infinity}]},
      {terminals:[{...terminals[0],unknown:true}]},{box:{...box,xy:[0,0,5]}},
      {box:{...box,effect:"apply"}},{obstacles:[[1,2,3]]},{spine:[[0,0]]},{sizes:[12]}])
    assert.throws(()=>study(more));
  assert.throws(()=>analyzeDesignStudy({method,items:[group,group]}));
  assert.throws(()=>analyzeDesignStudy({method,items:[group],shared:{box}}));
  assert.deepEqual(analyzeDesignInput({method,items:[group]},()=>{throw Error("unexpected lookup");}),study());
});

test("the existing read binder requires a matching retained packet and rejects caller overrides",()=>{
  const op="group-points";
  const snapshot=snapshotFor({host:{documentFingerprint:"sha256:"+"b".repeat(64)},queries:[{operationId:op}],
    programs:new Map([[op,{source:"synthetic group lookup",mode:"read",target_revit_year:"2024"}]]),
    pages:[{schema:"operator.design-input.v1",method,items:[group]}]});
  const read=(extra:object={})=>analyzeDesignInput({method,readOperationId:op,...extra},()=>snapshot) as any;
  assert.deepEqual(read().rows,study().rows);
  for(const extra of [{readOperationId:"unknown"},{method:"duct_tree"},{resultOffset:0},{items:[group]},{shared:{box}}])
    assert.throws(()=>read(extra));
});

test("the registered sketch accepts a shared service area before sizing separate runs",()=>{
  const split={ref:"Both units operate at the same peak",areaCfm:200,fixed:[],
    boxes:["a","b"].map((id,i)=>({id,xy:[12*i,0],out:[0,1],designCfm:100,maxCfm:120,otherCfm:0}))};
  const terminals=["one","two"].map((id,i)=>({id,xy:[12*i,6],cfm:100}));
  const doc=analyzeDesignStudy({method}) as any;
  assert.ok(doc.itemSchema.properties.split);
  const result=analyzeDesignStudy({method,items:[{terminals,split}]}) as any;
  assert.equal(result.rows[0].status,"comparison");
  assert.deepEqual(result.rows[0].groups.map((g:any)=>[g.box,g.terminals[0].id]),[["a","one"],["b","two"]]);
  assert.throws(()=>analyzeDesignStudy({method,items:[{terminals,box,split}]}));
});

import { sketchSupplyGroup } from "../src/air_layout/supply_group.js";

test("nearby taps consider the cut length on both sides while retaining the full load",()=>{
  const tree=sketchSupplyGroup({box:{id:"box",xy:[0,0],out:[1,0]},terminals:[
    {id:"north",xy:[10,5],cfm:110},{id:"south",xy:[10.4,-6],cfm:130}
  ]});
  assert.equal(tree.status,"ok");
  assert.equal(tree.runs[0]?.cfm,240);
  assert.ok(tree.runs.every(({from:a,to:b})=>Math.hypot(a[0]-b[0],a[1]-b[1])>=1-1e-7));
  assert.deepEqual(tree.runs.filter(r=>r.to[1]!==0 && r.to[0]>=10).map(r=>r.cfm).sort(),[110,130]);
});

test("retain and flag an explicitly drawn short straight rather than dropping its terminal",()=>{
  const tree=sketchSupplyGroup({box:{id:"box",xy:[0,0],out:[1,0]},
    spine:[[0,0],[9,0],[9,0.3]],terminals:[{id:"near",xy:[9,0.3],cfm:75}]});
  assert.equal(tree.status,"ok");
  assert.deepEqual(tree.runs.map(r=>r.cfm),[75,75]);
  assert.match(tree.issues.join(" "),/under 12 inches/);
});

test("wall bands discourage following a partition but allow orthogonal crossings",()=>{
  const terminals=[{id:"device",xy:[15,5],cfm:100}];
  const walls=[[4,0,14,0,0.75]];
  const routed=study({terminals,walls}).rows[0];
  assert.equal(routed.status,"proposed");
  assert.ok(routed.runs[0].toFt[0]<4);
  assert.doesNotMatch(routed.issues.join(" "),/wall bands/);
  const fixed=study({terminals,walls,spine:[[0,0],[15,0]]}).rows[0];
  assert.match(fixed.issues.join(" "),/wall bands/);
  const crossing=study({terminals,walls:[[8,-5,8,5,1]]}).rows[0];
  assert.deepEqual(crossing.runs[0].toFt,[15,0]);
  assert.doesNotMatch(crossing.issues.join(" "),/wall bands/);
});

test("supply sketch sizes only a reconciled load and reports profile shortages",()=>{
  const sizing={totalCfm:285,profilesIn:[[6],[8],[10],[12],[12,8],[14,10],[16,12]]};
  const sized=study({sizing}).rows[0];
  assert.equal(sized.fit.state,"screened");
  assert.equal(sized.fit.sections.length,sized.runs.length);
  assert.equal(sized.fit.sections[0][0].length,2);
  for(const [i,[size,,rate]] of sized.fit.sections.entries()){
    assert.ok(rate<=0.10);
    if(sized.runs[i].terminal)assert.equal(size.length,1);
  }
  assert.equal(study({sizing:{...sizing,totalCfm:300}}).rows[0].fit.unallocatedCfm,15);
  assert.equal(study({sizing:{...sizing,profilesIn:[[6]]}}).rows[0].fit.state,"check_profiles");
});

test("a short fixed run reports fitting overlap after bend and drop allowances",()=>{
  const row=study({terminals:[{id:"end",xy:[10,1],cfm:75}],spine:[[0,0],[10,0],[10,1]],
    sizing:{totalCfm:75,profilesIn:[[6],[8]]}}).rows[0];
  assert.equal(row.fit.overlap,1);
  assert.equal(row.fit.tight[0][0],2);
  assert.equal(row.fit.elbows.length,1);
});

test("respect an adequate available discharge and flag measured neck differences",()=>{
  const sizing={totalCfm:285,profilesIn:[[6],[8],[10],[10,8],[14,10]],outletIn:[14,10],necks:[["a",4]]};
  const row=study({sizing}).rows[0];
  assert.deepEqual(row.fit.sections[0][0],[14,10]);
  assert.equal(row.fit.outletTransition,false);
  assert.match(row.issues.join(" "),/neck 4 in versus run/);
  assert.match(row.issues.join(" "),/Confirm neck for b/);
  const changed=study({sizing:{...sizing,outletIn:[10,14]}}).rows[0];
  assert.equal(changed.fit.outletTransition,true);
  assert.throws(()=>study({sizing:{...sizing,necks:[["unknown",8]]}}));
});

test("vertical drop screens flex reach without treating a short drop as proof of fit",()=>{
  const sizing={totalCfm:285,profilesIn:[[6],[8],[10],[12,8],[14,10]],maxFlexFt:6,
    dropsFt:[["a",7.25],["b",6],["c",0.25]]};
  const row=study({sizing}).rows[0];
  assert.equal(row.vertical.find((v:any)=>v.terminal==="a").minRigidFt,1.25);
  assert.equal(row.vertical.find((v:any)=>v.terminal==="b").minRigidFt,0);
  assert.match(row.issues.join(" "),/vertical room after the nominal turn at c/);
  assert.throws(()=>study({sizing:{...sizing,dropsFt:[["c",4],["c",6]]}}));
});

test("side openings govern rectangular height including a shallow measured discharge",()=>{
  const terminals=[{id:"one",xy:[4,9],cfm:145},{id:"two",xy:[4,-9],cfm:145}];
  const sizing={totalCfm:290,profilesIn:[[8],[14,8],[12,10]],outletIn:[14,8],dropsFt:[["one",4],["two",4]],maxFlexFt:6};
  const row=study({terminals,sizing}).rows[0];
  assert.equal(row.fit.state,"screened");
  assert.equal(row.fit.sections[0][0][1],10);
  assert.equal(row.fit.outletTransition,true);
  assert.equal(row.header.length,5);
  assert.ok(Math.abs(row.header.taps[0].stationFt-row.header.taps[1].stationFt)>=1);
  assert.deepEqual(row.header.sizeIn,[12,10]);
  assert.deepEqual(row.header.taps.map((t:any)=>t.side).sort(),[-1,1]);
  assert.equal(study({terminals,sizing:{...sizing,profilesIn:[[8],[14,8]]}}).rows[0].fit.state,"check_profiles");
});

test("box option keeps assigned outlets, clears the cap, and avoids a wall with its flex tail",()=>{
  const terminals=[{id:"one",xy:[4,8],cfm:80},{id:"two",xy:[4.5,-8],cfm:80}];
  const sizing={totalCfm:160,profilesIn:[[6],[10,8]],dropsFt:[["one",4],["two",4]],maxFlexFt:6};
  const row=study({terminals,sizing}).rows[0];
  assert.ok(row.header.taps.some((t:any)=>t.finish==="flex_review"));
  assert.ok(row.header.taps.every((t:any)=>t.stationFt<=row.header.length-1));
  const protectedRow=study({terminals,sizing,walls:[[4.25,-10,4.25,-7,.1]]}).rows[0];
  // The opposite run may still finish in flex. Only the south wall is protected.
  assert.ok(!protectedRow.header.taps?.some((t:any)=>t.finish==="flex_review" &&
    t.end[1]<0 && Math.min(t.elbow[0],t.end[0])<=4.35 && Math.max(t.elbow[0],t.end[0])>=4.15));
  const fixed=study({terminals,sizing,spine:[[0,0],[3,0]]}).rows[0];
  assert.equal(fixed.header,undefined);
});

test("a measured main can suggest a different discharge without changing the fixed tree",()=>{
  const terminals=[{id:"one",xy:[-4,9],cfm:90},{id:"two",xy:[-4,-9],cfm:90}];
  const sizing={totalCfm:180,profilesIn:[[6],[12,8]],dropsFt:[["one",3],["two",3]],maxFlexFt:6};
  const feed={upstream:[-14,-20],downstream:[-14,20],widthIn:18,inletIn:6,bodyFt:2};
  const row=study({terminals,sizing,feed}).rows[0];
  assert.deepEqual(row.startFt,[0,0]);
  assert.ok(row.header.inlet[0]>-14);
  assert.ok(row.header.xy[0]<-4);
  assert.equal(row.header.takeoff[0],-14);
  assert.equal(row.header.straightFt,1.5);
  assert.throws(()=>study({terminals,sizing,feed:{...feed,downstream:[1,2]}}));
});

test("short headers reserve discharge space and support a flexible offset",()=>{
  const terminals=[{id:"one",xy:[1,9],cfm:80},{id:"two",xy:[7,9],cfm:80}];
  const sizing={totalCfm:160,profilesIn:[[6],[10,8]],dropsFt:[["one",4],["two",4]],maxFlexFt:6};
  const h=study({terminals,sizing}).rows[0].header;
  assert.equal(h.length,5);
  assert.ok(h.taps.every((t:any)=>t.stationFt>=1.5 && t.finish==="flex_review" &&
    Math.hypot(t.end[0]-t.elbow[0],t.end[1]-t.elbow[1])<=4));
  assert.notEqual(study({terminals,sizing:{...sizing,maxFlexFt:3}}).rows[0].header.length,5);
});

test("straight takeoffs still get flexible finishes and a long inlet gets a reducer",()=>{
  const terminals=[{id:"one",xy:[2,7],cfm:80},{id:"two",xy:[4,-8],cfm:80}];
  const sizing={totalCfm:160,profilesIn:[[6],[8],[10,8]],dropsFt:[["one",4],["two",4]],maxFlexFt:6};
  const feed={upstream:[-10,-15],downstream:[-10,15],widthIn:18,inletIn:6,bodyFt:2};
  const h=study({terminals,sizing,feed}).rows[0].header;
  assert.equal(h.approachIn,8);
  assert.equal(h.straightFt,1.5);
  assert.ok(h.taps.every((t:any)=>t.flexStart&&t.finish==="flex_review"&&t.side!==0));
  assert.ok(h.taps.every((t:any)=>Math.abs(t.flexStart[1])>=1+5/12));
  const noFlex=study({terminals,sizing:{...sizing,maxFlexFt:undefined}}).rows[0].header;
  assert.ok(noFlex.taps.every((t:any)=>!t.flexStart));
});

test("header reports load-weighted location and a sampled flex path relative to the collar",()=>{
  const terminals=[{id:"a",xy:[2,9],cfm:75},{id:"b",xy:[4,-7],cfm:25}];
  const sizing={totalCfm:100,profilesIn:[[6],[10,8]],dropsFt:[["a",7],["b",5]],maxFlexFt:6};
  const h=study({terminals,sizing}).rows[0].header;
  assert.deepEqual(h.loadCenter,[2.5,5]);
  assert.ok(Math.abs(h.loadDistanceFt-(.75*Math.hypot(2,9)+.25*Math.hypot(4,7)))<1e-6);
  for(const t of h.taps){
    if(t.terminal==="a")assert.ok(Math.abs(t.flexLengthFt-4)<.03);
    assert.ok(t.rigidDropFt>=1+1.5*t.diameterIn/12-1e-6);
    assert.ok(t.flexLengthFt>=2&&t.flexLengthFt<=6);
    assert.deepEqual(t.flexPathFt.at(-1),[...t.end,0]);
    assert.ok(Math.abs(t.rigidDropFt+t.tailDropFt-(t.terminal==="a"?7:5))<1e-6);
  }
});

import {crossesLimit,protectedRoom,type Limits} from "../src/air_layout/route_limits.js";
test("reject exterior detours, notches and full-width column clips",()=>{
  const l:Limits={outline:[[0,0],[10,0],[10,10],[6,10],[6,5],[4,5],[4,10],[0,10]],exclusions:[[3,3,2,2]]};
  assert.ok(crossesLimit(l,[2,7],[8,7],0));
  assert.ok(crossesLimit(l,[11,2],[11,8],0));
  assert.ok(crossesLimit(l,[1,3.4],[9,3.4],.5));
  assert.equal(crossesLimit(l,[1,4],[9,4],.5),false);
  assert.ok(crossesLimit({exclusions:l.exclusions},[2,2],[2,2],.1));
  for(const s of ["TR","TDR","TSER","IT RM","FA PANEL","ELEV MACHINE","STAIRWELL","Telephone","shaft"])assert.ok(protectedRoom(s));
  for(const s of ["TRIAGE","WAITING","OFFICE","HARD CEILING"])assert.equal(protectedRoom(s),false);
});

test("measured discharge transition clears the edge of the first branch",()=>{
  const sizing={totalCfm:160,profilesIn:[[6],[10,8]],outletIn:[8,8],transitionFt:2.5,maxFlexFt:6,dropsFt:[["a",6],["b",6]]};
  const h=study({terminals:[{id:"a",xy:[1,8],cfm:80},{id:"b",xy:[6,-8],cfm:80}],sizing}).rows[0].header;
  assert.equal(h.transitionFt,2.5);
  assert.ok(h.taps.every((t:any)=>t.stationFt>2.5+t.diameterIn/24));
});

import {horizontalTail,headerOption} from "../src/air_layout/supply_header.js";
test("shallow side connections keep a rigid stub and enter the collar vertically",()=>{
  const p=horizontalTail([0,0],[1,0],[7,1],2.5,2,6,()=>true)!;
  assert.ok(p.start[0]>=2&&p.start[0]<7);
  assert.ok(Math.abs(p.length-4)<.06);
  assert.deepEqual(p.path.at(-1),[7,1,0]);
  assert.equal(horizontalTail([0,0],[1,0],[7,1],2.5,2,6,()=>false),undefined);
  assert.equal(horizontalTail([0,0],[1,0],[1,1],2.5,2,6,()=>true),undefined);
});
test("compact eight-outlet arrays retain staggered opposite side taps",()=>{
  const terminals=Array.from({length:8},(_,i)=>({id:"t"+i,xy:[1.3+2.06*(i%4),i<4?2.2:-2.2] as [number,number],cfm:115}));
  const h=headerOption({terminals,box:{xy:[0,0],out:[1,0]},sizing:{profilesIn:[[8],[16,10]],totalCfm:920,maxFlexFt:6,tapProjectionIn:3,dropsFt:terminals.map(t=>[t.id,6.5])}},new Map(terminals.map(t=>[t.id,8])));
  assert.equal(h?.state,"concept");
  assert.ok(h && "taps" in h);
  assert.equal(h.taps.length,8);
});
test("dedicated diffuser aligns to the main and discharges directly into round",()=>{
 const item={box:{xy:[10,0] as [number,number],out:[0,-1] as [number,number]},
 terminals:[{id:"one",cfm:200,xy:[24,4] as [number,number]}],
 sizing:{totalCfm:200,profilesIn:[[8],[10]] as [number][],maxFlexFt:6,dropsFt:[["one",7]] as [string,number][]}};
 const feed={upstream:[0,-10] as [number,number],downstream:[0,10] as [number,number],widthIn:18,bodyFt:2,inletIn:6};
 const result=headerOption(item,new Map([["one",8]]),feed);
 assert.ok(result&&"directRound" in result);
 assert.equal(result.directRound.diameterIn,8);
 assert.deepEqual(result.out,[1,0]);
 assert.deepEqual(result.takeoff,[0,4]);
 assert.deepEqual(result.taps,[]);
 const shifted=headerOption({...item,limits:{exclusions:[],serviceExclusions:[[0,-10,24,10]]}},new Map([["one",8]]),feed);
 assert.ok(shifted&&"directRound" in shifted&&shifted.xy[0]>24);
 const blocked=headerOption({...item,limits:{exclusions:[],serviceExclusions:[[0,-10,40,10]]}},new Map([["one",8]]),feed);
 assert.ok(!blocked||blocked.state!=="concept");
});
