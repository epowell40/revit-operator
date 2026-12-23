import test from "node:test";
import assert from "node:assert/strict";
import { ductSketchStudy as plan } from "../src/air_layout/duct_sketch.js";
import { DESIGN_SURVEY_TOOL, expandDesignSurvey } from "../src/design/survey.js";
import { DESIGN_STUDY_TOOL, analyzeDesignStudy, designStudyGuidance } from "../src/design/study.js";
import { analyzeDesignInput } from "../src/assignments/design_read_input.js";
import { snapshotFor } from "./support/project_reads.js";

import { ductRuns } from "../src/air_layout/rectangular_runs.js";

import { wallCheck } from "../src/air_layout/wall_pass.js";

const method="duct_sketch";
const guidesFt=[[0,0,20,0],[10,0,10,20]];
const shared={totalCfm:360,source:"One service, same mode",guidesFt,root:"start"};
const pickups=[
  {id:"1",cfm:100,xy:[4,5],neckIn:[8,8]},
  {id:"2",cfm:140,xy:[18,4],neckIn:[8,8]},
  {id:"3",cfm:120,xy:[14,18],neckIn:[8,8]}
];
const item={...shared,duty:"return",pickups};
const run=(more:object={})=>plan.calculate(plan.input.parse({...item,...more}));

type Tree=ReturnType<typeof run>;
function audit(tree:Tree,expected:typeof pickups){
  const rows=tree.rows;
  const totals=Array(rows.length).fill(0);
  assert.equal(rows[0][0],-1);
  assert.equal(tree.pickups.length,expected.length);
  assert.deepEqual(tree.held,[]);
  for(const p of expected){
    const hits=tree.pickups.filter(v=>v[0]===p.id);
    assert.equal(hits.length,1);
    const [id,cfm,i]=hits[0];
    assert.equal(cfm,p.cfm);
    assert.ok(Number(i)>0,id+" has no station");
    assert.deepEqual(rows[Number(i)].slice(1,3),p.xy);
    totals[Number(i)]+=p.cfm;
  }
  let length=0;
  for(let i=rows.length-1;i>=1;i--){
    const [j,x,y,flow,,w,h,fpm,rate]=rows[i];
    assert.ok(j>=0&&j<i);
    const parent=rows[j];
    assert.equal(flow,totals[i]);
    totals[j]+=flow;
    assert.notEqual(x===parent[1],y===parent[2]);
    length+=Math.abs(x-parent[1])+Math.abs(y-parent[2]);
    assert.ok(Math.abs(fpm-144*flow/(w*h))<=.00001);
    assert.ok(rate>0&&rate<=tree.sizing.maxFriction+.00001);
    if(j)assert.ok(parent[5]*parent[6]>=w*h);
  }
  assert.ok(Math.abs(length-tree.planFt)<.00001);
  assert.equal(totals[0],tree.designCfm);
  assert.equal(totals[0],tree.routedCfm);
}
test("split guides, trim dead ends and trace each load to the correct source before sizing",()=>{
  for(const pattern of ["individual","shared"]){
    const r=run({pattern});
    assert.equal(r.state,"sketch");
    audit(r,pickups);
    assert.deepEqual(r.rows,run({pattern,pickups:[...pickups].reverse()}).rows);
    assert.ok(!r.rows.some(v=>v[1]===10&&v[2]===20));
    assert.ok(r.flags.every(([,k])=>k!=="neck"));
  }
});
test("a whole small floor fits one calculation and repeated inline reductions can be suppressed",()=>{
  const loads=Array.from({length:64},(_,i)=>({id:"t"+i,cfm:75,xy:[6+4*i,i%2?5:-5],neckIn:[8,8]}));
  const opts={totalCfm:4800,pickups:loads,guidesFt:[[0,0,270,0]],pattern:"individual"};
  const raw=run({...opts,transitionFt:0}),grouped=run({...opts,transitionFt:6});
  for(const r of [raw,grouped])audit(r,loads);
  assert.ok(grouped.changes!<raw.changes!);
  assert.equal(grouped.planFt,raw.planFt);
  assert.ok(grouped.surfaceSf!>=raw.surfaceSf!);
  assert.ok(JSON.stringify(grouped).length<23000);
});
test("compare sharing to separate branches with the same root, plan and peak",()=>{
  const outlets=[1,2,3].map(i=>({id:String(i),cfm:120,xy:[10+i,20],neckIn:[8,8]}));
  const base={guidesFt:[[0,0,30,0]],pickups:outlets};
  const a=run({...base,pattern:"individual"}),b=run({...base,pattern:"shared"});
  audit(a,outlets);audit(b,outlets);
  assert.ok(b.planFt<a.planFt);
});
test("a missing load holds sizing without dropping independent routes or inflating the connected load",()=>{
  for(const more of [{totalCfm:420},{unmeasured:["another"]},{avoidFt:[[3,4,5,6]]}]){
    const r=run(more);
    assert.equal(r.state,"reconcile");
    assert.equal(r.surfaceSf,null);
    assert.ok(r.rows.every(v=>v.length<=5));
    assert.ok(r.routedCfm>=260);
  }
  const blocked=run({avoidFt:[[3,4,5,6]]});
  assert.deepEqual(blocked.held,["1"]);
  assert.equal(blocked.missingCfm,100);
  assert.equal(blocked.pickups[0][2],-1);
  const over=run({totalCfm:250});
  assert.equal(over.missingCfm,-110);
});
test("limits override a small connector and an insufficient size schedule cannot yield a spurious selection",()=>{
  const bad=run({profilesIn:[[2,2]],maxFpm:500});
  assert.equal(bad.state,"check_profiles");
  assert.ok(bad.flags.some(([,k])=>k==="fit"));
  assert.equal(bad.surfaceSf,null);
  const heavy=[{id:"large",cfm:600,xy:[10,15],neckIn:[6,6]}];
  const good=run({totalCfm:600,pickups:heavy,guidesFt:[[0,0,10,0]],maxFpm:900});
  audit(good,heavy);
  assert.ok(good.flags.some(([,k])=>k==="neck"));
  assert.ok(good.rows.slice(1).every(v=>v[7]<=900&&v[5]*v[6]>36));
});
test("reject disconnected, cyclic, retraced, diagonal and obstructed guides and repeated IDs",()=>{
  for(const more of [{guidesFt:[[0,0,2,0],[0,0,0,2]]},{guidesFt:[[0,0,1,1]]},{guidesFt:[[0,0,0,0]]},{guidesFt:[...guidesFt,[10,10,10,15]]},
    {guidesFt:[...guidesFt,[20,0,20,10],[20,10,5,10]]},{guidesFt:[...guidesFt,[12,4,12,9]]},
    {pickups:[...pickups,pickups[0]]},{unmeasured:["2"]},{root:"1"},{avoidFt:[[9,5,11,7]]},
    {avoidFt:[[10,4,9,2]]},{duty:"unknown"},{totalCfm:0},{pickups:[{id:"g",xy:[2,9],cfm:-1}]}])
    assert.throws(()=>run(more));
});

const req={target_revit_year:"2024",step:method,source:0,level:11,phase:12,
  band_ft:[3,14],pressure_service:"ReturnAir",element_ids:[1,2,3]};
test("one selected host group reads current flow and open ports without a floor scan",()=>{
  assert.ok(DESIGN_STUDY_TOOL.inputSchema.properties.method.enum.includes(method));
  assert.ok((DESIGN_SURVEY_TOOL.inputSchema as any).properties.step.enum.includes(method));
  for(const desktop of [true,false])
    assert.match(designStudyGuidance("Connect the returns and exhaust.",desktop),/survey duct_sketch/);
  const info=analyzeDesignStudy({method}) as any;
  assert.equal(info.limits.maxItems,1);
  for(const year of ["2023","2024","2025","2026","2027"])for(const service of ["ReturnAir","ExhaustAir","SupplyAir"]){
    const p=expandDesignSurvey({...req,pressure_service:service,target_revit_year:year});
    assert.equal(p.mode,"read");
    assert.doesNotMatch(p.source,/FilteredElementCollector|Transaction|\.Set\(/);
    for(const text of ["RBS_DUCT_FLOW_PARAM","UnitTypeId.CubicFeetPerMinute","DuctSystemType."+service,
      "IsConnected","SCHEDULE_LEVEL_PARAM","GetPhaseStatus","OST_DuctTerminal","BasisZ.Z","held.Add",
      year==="2023"?"x.IntegerValue":"x.Value","operator.duct-pickups.v1"])assert.ok(p.source.includes(text),text);
  }
  for(const more of [{element_ids:[1,1]},{element_ids:[12]},{source:42},{band_ft:[3,3]},
    {pressure_service:"SupplyHydronic"},{target_revit_year:"2023",element_ids:[2147483648]}])
    assert.throws(()=>expandDesignSurvey({...req,...more}));
});
test("a single retained survey supports alternate guides without editing or replacing typed measurements",()=>{
  const op="measured-pickups";
  const page={schema:"operator.duct-pickups.v1",level:11,phase:12,duty:"return",pickups,unmeasured:[]};
  const read=(overrides:object={},delta:object={})=>analyzeDesignInput({method,readOperationId:op,shared,...overrides},()=>snapshotFor({
    host:{documentFingerprint:"sha256:"+"b".repeat(64)},queries:[{operationId:op}],
    programs:new Map([[op,{source:expandDesignSurvey(req).source,mode:"read",target_revit_year:"2024"}]]),
    pages:[{...page,...delta}]})) as any;
  assert.deepEqual(read().rows[0],run());
  assert.equal(read({shared:{...shared,pattern:"individual"}}).rows[0].pattern,"individual");
  assert.equal(read({}, {unmeasured:["4"]}).rows[0].state,"reconcile");
  for(const key of ["pickups","duty","unmeasured"])assert.throws(()=>read({shared:{...shared,[key]:page[key as keyof typeof page]}}));
  for(const bad of [{method:"air_floor"},{readOperationId:"old"},{items:[{}]},{shared:null}])assert.throws(()=>read(bad));
  for(const bad of [{schema:"other"},{phase:11},{pickups:[]},{duty:"unknown"},{unmeasured:["2"]}])assert.throws(()=>read({},bad));
});

test("the rectangular preference spans taps but stops at changes, round has only the straight minimum",()=>{
  const a=[0,0,0],b=[3,0,0],c=[5,0,0],d=[7,0,0],e=[3,-2,0];
  const f=ductRuns([
    {id:1,parent:0,a,b,size:[12,10]},
    {id:2,parent:1,a:b,b:c,size:[12,10]},
    {id:3,parent:2,a:c,b:d,size:[10,8]},
    {id:4,parent:1,a:b,b:e,size:[8]},
    {id:5,parent:3,a:d,b:[7.9,0,0],size:[6]}
  ]);
  assert.deepEqual(f.rectangular?.short,[[3,3,2,"transition"]]);
  assert.equal(f.rectangular?.count,2);
  assert.deepEqual(f.fabrication.tight,[[5,5,.9]]);
  assert.equal(f.fabrication.junctions,1);
});
test("deduct both 1.5W radius elbows before checking the straight minimum",()=>{
  for(const w of [8,12]){
    const a=[0,0],b=[3,0],c=[3,3],d=[6,3];
    for(const size of [[w],[w,6]]){
      const {fabrication:f}=ductRuns([{id:1,parent:0,a,b,size},{id:2,parent:1,a:b,b:c,size},{id:3,parent:2,a:c,b:d,size}]);
      assert.deepEqual(f.elbows,[[1,2,1.5*w],[2,3,1.5*w]]);
      assert.deepEqual(f.tight,w===8?[]:[[2,2,0]]);
    }
  }
});
test("a vertical bend uses height, and resizing a turn needs a fitting check",()=>{
  const f=ductRuns([
    {id:1,parent:0,a:[0,0,0],b:[3,0,0],size:[16,8]},
    {id:2,parent:1,a:[3,0,0],b:[3,0,3],size:[16,8]},
    {id:3,parent:2,a:[3,0,3],b:[3,3,3],size:[10,8]}
  ]).fabrication;
  assert.deepEqual(f.elbows,[[1,2,12]]);
  assert.deepEqual(f.review,[2]);
  assert.deepEqual(f.tight,[]);
});

test("screen partial height walls through the story, and reserve straight crossings clear of stations",()=>{
  const leg={id:1,parent:0,a:[0,0,12],b:[10,0,12],size:[18,6]};
  const r=wallCheck([
    ["low",3,-3,3,3,5],["skew",2,-4,6,4,6],["along",1,.9,8,.9,6],
    ["clear",1,1.2,7,1.2,6],["turn",8,-4,8,4,6],["edge",5,-3,5,.1,6]
  ],[leg],[[1,2,27]]);
  assert.ok(r);
  assert.equal(r.square,1);
  assert.deepEqual(r.exceptions,[[1,"skew","skew"],[1,"along","parallel"],[1,"turn","station"],[1,"edge","edge"]]);
  assert.equal(wallCheck([["vert",0,-3,0,4,6]],[{...leg,b:[0,0,28]}],[])?.exceptions[0][2],"rise");
  assert.throws(()=>wallCheck([["zero",0,0,0,0,6]],[leg],[]));
});
test("offset trials keep the root and pickups fixed, stay bounded and reduce tight straight pieces",()=>{
  const fixed={guidesFt:[[0,0,40,0],[10,0,10,22]],pickups:[{id:"11",xy:[10.1,16],cfm:360,neckIn:[14,12]}]};
  const a=run(fixed),b=run({...fixed,adjustFt:5});
  assert.ok(a.fabrication?.tight.length);
  assert.equal(b.fabrication?.tight.length,0);
  assert.ok("comparison" in b&&b.comparison.changed&&b.comparison.tries<=400);
  assert.deepEqual(b.comparison.guidesFt[0].slice(0,2),[0,0]);
  b.comparison.guidesFt.forEach((l,i)=>l.forEach((x,j)=>assert.ok(Math.abs(x-fixed.guidesFt[i][j])<=5)));
  audit(b,fixed.pickups);
  assert.throws(()=>run({...fixed,wallAreaFt:[0,0,16,25],wallsFt:[["w",2,1,2,3,6]]}));
  assert.throws(()=>run({...fixed,adjustFt:11}));
});
test("one linked wall survey and one grille survey require the same revision and carry their scope",()=>{
  const w={step:"duct_walls",source:100,phase:30,level:88,wall_area_ft:[-5,-5,50,50],band_ft:[0,14]};
  for(const target_revit_year of ["2023","2024"])for(const source of [0,100]){
    const src=expandDesignSurvey({...w,target_revit_year,source}).source;
    assert.ok(src.includes("BoundingBoxIntersectsFilter")&&src.includes("GetPhaseStatus"));
    assert.equal(src.includes("GetTotalTransform"),source!==0);
    assert.doesNotMatch(src,/\.Set\(|Transaction|GetEndPoint\(2/);
  }
  const ids=["pickup","wall"];
  const read=(revision=false,changes:object={},opts:object={})=>analyzeDesignInput({method,readOperationIds:ids,shared:{...shared,...opts}},()=>snapshotFor({
    host:{documentFingerprint:"sha256:"+"c".repeat(64)},queries:ids.map(operationId=>({operationId})),
    programs:new Map(ids.map((id,i)=>[id,{source:expandDesignSurvey(i?{...w,target_revit_year:"2024"}:req).source,mode:"read",target_revit_year:"2024"}])),
    pages:[{schema:"operator.duct-pickups.v1",level:11,phase:12,duty:"return",pickups,unmeasured:[]},
      {schema:"operator.wall-axes.v1",source:100,level:w.level,phase:w.phase,area:w.wall_area_ft,band:w.band_ft,held:[22],
        walls:[["a",2,-5,2,5,6]],...changes}]} ,{revision})) as any;
  const r=read();
  assert.deepEqual(r.wallScope.held,[22]);
  assert.equal(r.rows[0].walls.square,1);
  assert.throws(()=>read(true));
  assert.throws(()=>read(false,{source:0}));
  assert.throws(()=>read(false,{area:[0,0,5,5]}));
  assert.throws(()=>read(false,{}, {wallsFt:[]}));
  assert.throws(()=>expandDesignSurvey({...w,target_revit_year:"2024",band_ft:[5,6]}));
  assert.throws(()=>expandDesignSurvey({...req,wall_area_ft:[1,2,3,4]}));
});

test("a measured tap allowance reaches the study and stays scoped to taps",()=>{
  const {pressure_service,...other}=req;
  const p=expandDesignSurvey({...other,step:"duct_taps",main_ids:[4],tap_projection_in:5});
  assert.ok(p.source.includes(String.raw`\"tapProjectionIn\":5`));
  assert.throws(()=>expandDesignSurvey({...req,tap_projection_in:4}));
});

test("a floor sketch combines overlapping wall reads without inventing coverage",()=>{
  const survey={schema:"operator.wall-axes.v1",source:100,level:88,phase:30,
    band:[0,14],held:[22],walls:[["7",2,-5,2,5,6]],area:[-1,-8,11,22]};
  const parts=[survey,{...survey,area:[9,-8,21,22],held:[22,23],
    walls:[...survey.walls,["8",17,-4,17,4,6]]}];
  const read=(s:object={},revision=false)=>{
    const pages=[{schema:"operator.duct-pickups.v1",level:11,phase:12,duty:"return",pickups,unmeasured:[]},
      parts[0],{...parts[1],...s}];
    const ids=["ports","west","east"];
    const base={step:"duct_walls",target_revit_year:"2024",source:100,phase:30,level:88,band_ft:[0,14]};
    return analyzeDesignInput({method,readOperationIds:ids,shared},()=>snapshotFor({
      host:{documentFingerprint:"sha256:"+"d".repeat(64)},queries:ids.map(operationId=>({operationId})),
      programs:new Map(ids.map((id,i)=>[id,expandDesignSurvey(i?{...base,wall_area_ft:parts[i-1].area}:req)])),
      pages},{revision}))as any;
  };
  const z=read();
  assert.equal(z.wallScope.regions,2);
  assert.deepEqual(z.wallScope.held,[22,23]);
  assert.deepEqual(z.wallScope.area,[-1,-8,21,22]);
  assert.equal(z.rows[0].walls.walls,2);
  assert.equal(read({walls:[]}).rows[0].walls.walls,1);
  for(const invalid of [{source:101},{phase:31},{level:89},{band:[.1,14]},
    {area:[11.01,-8,21,22]},{area:[9,-7,21,22]},{area:[9,-8,21,21]},
    {area:[9,-8,311,22]},{held:[7]},{walls:[["7",3,-5,3,5,6]]},{walls:[...survey.walls,...survey.walls]}])
    assert.throws(()=>read(invalid));
  assert.throws(()=>read({},true));
});
test("a straight continuation beats turning twice at the end of a guide",()=>{
  const flex={guidesFt:[[0,0,12,0]],pickups:[{id:"one",xy:[18,2],cfm:360,neckIn:[14,12]}]};
  const r=run(flex);
  assert.equal(r.turns,1);
  assert.deepEqual(r.rows.at(-2)?.slice(1,3),[18,0]);
  audit(r,flex.pickups);
});
test("bound the guide search and count every along-wall conflict beyond the detail limit",()=>{
  const wallsFt=Array.from({length:45},(_,i)=>["wall-"+i,0,0,20,0,3]);
  const a=run({wallsFt});
  assert.ok(a.walls&&a.walls.more>0&&a.walls.alongOrSkew>=45);
  const b=run({adjustFt:10,wallsFt});
  assert.ok("comparison"in b&&b.comparison.tries<=400);
  assert.throws(()=>run({adjustFt:10.01}));
  audit(b,pickups);
});

test("a higher main cannot clear supports over a partial-height wall",()=>{
  const band={source:"host_bounds",axis:"X",extentFt:[10,24],lateralFt:[-2,2],elevationFt:[10,14],
    widthIn:12,heightIn:8,clearanceIn:0,stepIn:12,limit:5,boxes:[],held:[],complete:true};
  const run=(changes:object)=>(analyzeDesignStudy({method:"duct_band",items:[{...band,...changes}]})as any).rows[0];
  const wall=[7,3,12,-.2,0,22,.2,4];
  assert.ok(run({boxes:[wall],lateralFt:[0,0]}).options.every((r:any)=>r.walls===1&&r.status==="coordinate"));
  const wallsFt=[["parallel",10,0,23,0,5],["across",15,-5,15,5,6]];
  const r=run({wallsFt});
  assert.ok(r.options.every((p:any)=>p.aFt[1]!==0&&p.wallPlan.square===1&&p.wallPlan.issues===0));
  const low=run({wallsFt,lateralFt:[0,0]});
  assert.ok(low.options.every((p:any)=>p.wallPlan.alongOrSkew===1));
  assert.throws(()=>run({wallsFt,wallAreaFt:[7,-2,26,2]}));
  assert.throws(()=>run({wallsFt,wallBandFt:[10,13]}));
  assert.throws(()=>run({wallHeld:false}));
});
test("an assigned branch can slide its tap to clear an along-wall conflict",()=>{
  const main={id:9,a:[0,0,12],b:[26,0,12],widthIn:20,heightIn:14,occupiedFt:[]};
  const device={id:10,port:4,at:[12,14,8],widthIn:6,heightIn:6};
  const base={source:"host_bounds",service:"return",bandFt:[5,16],main,devices:[device],boxes:[[10,0,11,13,7,13,15,8]],held:[]};
  const row=(changes:object)=>(analyzeDesignStudy({method:"duct_taps",items:[{...base,...changes}]})as any).rows[0].rows[0];
  const normal=row({});
  assert.equal(normal.tapFt,12);
  const shift=row({wallsFt:[["low",12,3,12,10,6]]});
  assert.notEqual(shift.tapFt,12);
  assert.equal(shift.wallPlan.issues,0);
  const straight=row({wallsFt:[["low",0,7,25,7,6]]});
  assert.equal(straight.wallPlan.square,1);
  assert.equal(straight.status,"coordinate");
  assert.equal(straight.tapFt,12);
  assert.throws(()=>row({wallsFt:[["low",0,7,25,7,6]],wallBandFt:[8,14]}));
});
test("reuse verified wall and straight main observations without replacing measured inputs",()=>{
  const ids=["main","partition"];
  const band={axis:"Y",extentFt:[2,18],lateralFt:[0,0],elevationFt:[10,10],widthIn:12,heightIn:8,clearanceIn:0};
  const main={step:"duct_band",source:0,phase:2,level:3,route_bands:[band]};
  const w={step:"duct_walls",source:0,level:3,phase:2,wall_area_ft:[-10,-10,22,22],band_ft:[0,18]};
  const send=(extra:object={},revision=false)=>analyzeDesignInput({method:main.step,readOperationIds:ids},()=>snapshotFor({
    host:{documentFingerprint:"sha256:"+"f".repeat(64)},queries:ids.map(operationId=>({operationId})),
    programs:new Map(ids.map((id,i)=>[id,expandDesignSurvey({...(i?w:main),target_revit_year:"2024"})])),
    pages:[{schema:"operator.design-input.v1",method:main.step,items:[{...band,source:"host_bounds",levelId:3,phaseId:2,boxes:[],held:[],complete:true,...extra}]},
      {schema:"operator.wall-axes.v1",source:0,level:3,phase:2,area:w.wall_area_ft,band:w.band_ft,held:[],walls:[["1",-5,7,6,7,6]]}]},{revision}))as any;
  const r=send();
  assert.equal(r.rows[0].options[0].wallPlan.square,1);
  assert.equal(r.wallScope.count,1);
  assert.throws(()=>send({levelId:12}));
  assert.throws(()=>send({wallsFt:[]}));
  assert.throws(()=>send({},true));
});

test("straight length starts outside the main and stops before a plan drop",()=>{
  const m=[0,0],tap=[0,3];
  const branch=(run:number,w=8,h=6)=>[
    {id:1,parent:0,a:m,b:tap,size:[18,10]},
    {id:2,parent:1,a:tap,b:[0,8],size:[18,10]},
    {id:3,parent:1,a:tap,b:[run,3],size:[w,h],pickup:true}
  ];
  const a=ductRuns(branch(2.5),{endDrops:true});
  assert.deepEqual(a.fabrication.tight,[]);
  assert.equal(a.fabrication.sideTaps,1);
  assert.equal(a.fabrication.dropTurns,1);
  assert.equal(a.fabrication.tapProjectionIn,null);
  assert.deepEqual(ductRuns(branch(1),{endDrops:true}).fabrication.tight,[[3,3,-.5]]);
  const b=ductRuns(branch(2.5),{endDrops:true,tapProjectionIn:3});
  assert.deepEqual(b.fabrication.tight,[[3,3,.75]]);
  assert.equal(b.rectangular?.count,2);
  assert.equal(ductRuns(branch(3,8,12),{endDrops:true}).fabrication.tight[0][2],.75);
  const walls=wallCheck([["drop",2,-1,2,9,2]],branch(2.5),[],b.reserves);
  assert.deepEqual(walls?.exceptions,[[3,"drop","station"]]);
});
test("an explicit vertical side tap counts half-height and its own reach without inventing another elbow",()=>{
  const run=ductRuns([
    {id:1,parent:0,a:[0,0,9],b:[0,7,9],size:[20,12]},
    {id:2,parent:1,a:[0,7,9],b:[0,16,9],size:[20,12]},
    {id:3,parent:1,a:[0,7,9],b:[0,7,7.5],size:[8],pickup:true}
  ],{endDrops:true,tapProjectionIn:4});
  assert.deepEqual(run.fabrication.tight,[[3,3,.66667]]);
  assert.equal(run.fabrication.dropTurns,0);
  assert.equal(run.rectangular?.count,1);
});

test("the center alone cannot certify a wall survey across the sized duct",()=>{
  const request={source:"layout",duty:"return",root:"root",totalCfm:1800,guidesFt:[[0,0,20,0]],
    pickups:[{id:"one",xy:[20,0],cfm:1800}],profilesIn:[[32,20]],wallsFt:[["low",6,-5,6,5,6]]};
  const sketch=(wallAreaFt:number[])=>analyzeDesignStudy({method:"duct_sketch",items:[{...request,wallAreaFt}]}) as any;
  assert.throws(()=>sketch([-2,-.1,22,.1]),/full width/);
  assert.equal(sketch([-2,-2,22,2]).rows[0].walls.square,1);
});

test("join duct_fit and full-height walls only on the same revision",()=>{
  const ids=["main","partition"];
  const main={step:"duct_fit",source:0,phase:2,level:3,element_ids:[71]};
  const w={step:"duct_walls",source:0,level:3,phase:2,wall_area_ft:[-10,-10,22,22],band_ft:[0,18]};
  const send=(extra:object={},revision=false)=>analyzeDesignInput({method:main.step,readOperationIds:ids},()=>snapshotFor({
    host:{documentFingerprint:"sha256:"+"f".repeat(64)},queries:ids.map(operationId=>({operationId})),
    programs:new Map(ids.map((id,i)=>[id,expandDesignSurvey({...(i?w:main),target_revit_year:"2024"})])),
    pages:[{schema:"operator.design-input.v1",method:main.step,items:[{source:"duct_ends",levelId:3,phaseId:2,cuts:[[71,0,6.75,13,5,6.75,13,8,0,8,0]],turns:[],held:[],uncertain:[],other:0,...extra}]},
      {schema:"operator.wall-axes.v1",source:0,level:3,phase:2,area:w.wall_area_ft,band:w.band_ft,held:[],walls:[["1",-5,7,6,7,6]]}]},{revision}))as any;
  const r=send();
  assert.deepEqual(r.rows[0].wall.exceptions,[[71,"1","parallel"]]);
  assert.equal(r.wallScope.count,1);
  assert.throws(()=>send({levelId:12}));
  assert.throws(()=>send({wallsFt:[]}));
  assert.throws(()=>send({},true));
});

test("join tag_fit and full-height walls only on the same revision",()=>{
  const ids=["main","partition"];
  const main={step:"tag_fit",view_id:11,source:0,phase:2,level:3,element_ids:[71]};
  const w={step:"duct_walls",source:0,level:3,phase:2,wall_area_ft:[-10,-10,22,22],band_ft:[0,18]};
  const send=(extra:object={},revision=false)=>analyzeDesignInput({method:main.step,readOperationIds:ids},()=>snapshotFor({
    host:{documentFingerprint:"sha256:"+"f".repeat(64)},queries:ids.map(operationId=>({operationId})),
    programs:new Map(ids.map((id,i)=>[id,expandDesignSurvey({...(i?w:main),target_revit_year:"2024"})])),
    pages:[{schema:"operator.design-input.v1",method:main.step,items:[{source:"device_tags",viewId:11,levelId:3,phaseId:2,
      scale:96,right:[1,0],up:[0,1],total:1,offset:0,labels:[[71,72,[3,7],[2,6,5,8],[2,4,4,5]]],
      nearby:[],fixed:[],held:[],missing:0,...extra}]},
      {schema:"operator.wall-axes.v1",source:0,level:3,phase:2,area:w.wall_area_ft,band:w.band_ft,held:[],walls:[["1",-5,7,6,7,6]]}]},{revision}))as any;
  const r=send();
  assert.equal(r.rows[0].wallOverlap,1);
  assert.equal(r.wallScope.count,1);
  assert.throws(()=>send({levelId:12}));
  assert.throws(()=>send({wallsFt:[]}));
  assert.throws(()=>send({},true));
});

test("join duct_shift and full-height walls only on the same revision",()=>{
  const ids=["main","partition"];
  const main={step:"duct_shift",source:0,phase:2,level:3,element_ids:[71]};
  const w={step:"duct_walls",source:0,level:3,phase:2,wall_area_ft:[-10,-10,22,22],band_ft:[0,18]};
  const send=(extra:object={},revision=false)=>analyzeDesignInput({method:main.step,readOperationIds:ids,shared:{trials:[{axis:"Y",carry:[71],offsetsIn:[-18]}]}},()=>snapshotFor({
    host:{documentFingerprint:"sha256:"+"f".repeat(64)},queries:ids.map(operationId=>({operationId})),
    programs:new Map(ids.map((id,i)=>[id,expandDesignSurvey({...(i?w:main),target_revit_year:"2024"})])),
    pages:[{schema:"operator.design-input.v1",method:main.step,items:[{source:"duct_group",levelId:3,phaseId:2,
      boxes:[[71,1,0,6.25,12.5,5,7.25,13.5]],members:[[71,"D",false,12,[[0,"E",0,6.75,13],[0,"E",5,6.75,13]]]],...extra}]},
      {schema:"operator.wall-axes.v1",source:0,level:3,phase:2,area:w.wall_area_ft,band:w.band_ft,held:[],walls:[["1",-5,7,6,7,6]]}]},{revision}))as any;
  const r=send();
  assert.deepEqual(r.rows[0].baseline.walls,["71:1"]);
  assert.equal(r.rows[0].options.length,1);
  assert.equal(r.wallScope.count,1);
  assert.throws(()=>send({levelId:12}));
  assert.throws(()=>send({wallsFt:[]}));
  assert.throws(()=>send({},true));
});

test("join duct_fit and ceiling policy only on the same revision",()=>{
  const ids=["main","partition"];
  const main={step:"duct_fit",source:0,phase:2,level:3,element_ids:[71]};
  const w={step:"duct_walls",source:0,level:3,phase:2,wall_area_ft:[-10,-10,22,22],band_ft:[0,18]};
  const send=(extra:object={},revision=false,shared:object={flexPolicy:{ref:"review",services:["S"]}})=>analyzeDesignInput({method:main.step,readOperationIds:ids,shared},()=>snapshotFor({
    host:{documentFingerprint:"sha256:"+"f".repeat(64)},queries:ids.map(operationId=>({operationId})),
    programs:new Map(ids.map((id,i)=>[id,expandDesignSurvey({...(i?w:main),target_revit_year:"2024"})])),
    pages:[{schema:"operator.design-input.v1",method:main.step,items:[{source:"duct_ends",levelId:3,phaseId:2,cuts:[[71,0,6.75,13,5,6.75,13,8,0,8,0]],turns:[],held:[],uncertain:[],other:0,devices:[[85,"E",0,1,12,8,"open",0,0,24,25,"tile"]],...extra}]},
      {schema:"operator.wall-axes.v1",source:0,level:3,phase:2,area:w.wall_area_ft,band:w.band_ft,held:[],walls:[["1",-5,7,6,7,6]]}]},{revision}))as any;
  const r=send();
  assert.deepEqual(r.rows[0].wall.exceptions,[[71,"1","parallel"]]);
  assert.equal(r.rows[0].outlets.rigid,1);
  assert.throws(()=>send({},false,{devices:[]}));
  assert.throws(()=>send({},false,{flexPolicy:{ref:"review",services:["S"]},flex:[]}));
  assert.throws(()=>send({levelId:12}));
  assert.throws(()=>send({wallsFt:[]}));
  assert.throws(()=>send({},true));
});
