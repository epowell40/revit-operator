import assert from "node:assert/strict";
import test from "node:test";
import {expandDesignSurvey} from "../src/design/survey.js";
import {analyzeDesignStudy} from "../src/design/study.js";
import {layoutFromReads} from "../src/air_layout/reads.js";
import {readTypes} from "../src/air_layout/catalog.js";

const ring=[[0,0],[20,0],[20,12],[0,12]];
const scope={source:4,level:14,phase:24,floorFt:30};
const data={...scope,maxHeightFt:12};
const r={id:10,name:"Office",areaSqFt:240,number:"W2",department:"Admin",ringsFt:[ring],edgeOwners:[[511,512,513,514]]};
const layer={source:4,phase:24,screened:0,unbounded:0,excluded:0};
const space={...data,schema:"operator.air-context.v1",rooms:[r],separators:[],
  layers:[layer,{...layer,source:0,phase:3}],bodies:[
    {source:4,id:1,kind:"door",boxFt:[[2,-.25,30],[5,.25,37]],door:{at:[3.5,0,30],widthFt:3,facing:[0,1],rooms:[10]}},
    {source:0,id:1,kind:"light",boxFt:[[8,3,38],[12,9,40]]},
    {source:4,id:3,kind:"workstation",boxFt:[[16,5,32],[18,6,33]]}
  ]};
const ceiling={...data,schema:"operator.ceiling-survey.v1",roomIds:[10],excluded:0,
  ceilings:[{id:20,level:14,partial:false,boundsFt:[0,0,20,12],faces:[{zFt:39,ringsFt:[ring]}]}]};
const row={id:50,family:"Supply Air_Ceiling Diffuser",type:"Square diffuser",held:0,
  fields:[["Service","Supply"],["DESIG.","X1"],["DESCRIPTION","Louvered ceiling diffuser"],
    ["Inlet/Neck Size (Inches)",'10"Ø'],["Nominal Size",'18"x18"'],["Min Flow","75 CFM"],
    ["Max Flow","280 CFM"],["Modular Size Width","24 in"],["Modular Size","24 in"],["MAX N.C. LEVEL","20"]]};
const host={level:15,phase:3};
const page={schema:"operator.air-catalog.v1",source:0,...host,offset:0,total:1,next:null,types:[row]};
const loads={supplyCfm:230,exhaustCfm:0,returnCfm:195,basis:"Issued room air balance"};
const opts={host,roomSettings:[{id:10,loads}],finishes:[{id:20,kind:"act",ref:"RCP notes",grid:{
  originFt:[1,1],pitchIn:[24,24],angleDeg:0,ref:"checked ceiling pattern"}}]};
function dispatch(inputs:unknown[],options:unknown){
  const {input,context}=layoutFromReads(inputs,options);
  const report:any=analyzeDesignStudy(input);
  return {context,rows:report.rows,input};
}

test("pre-design survey reads loaded unplaced types and registered source overlays",()=>{
  for(const year of ["2023","2024","2025","2026","2027"]){
    const base={target_revit_year:year,source:0,level:15,phase:3,step:"air_catalog"};
    const c=expandDesignSurvey(base);
    assert.equal(c.mode,"read");
    assert.match(c.source,/WhereElementIsElementType/);
    assert.match(c.source,/UnitTypeId.CubicFeetPerMinute/);
    assert.doesNotMatch(c.source,/Transaction\(|\bStart\(/);
    const a={...base,step:"air_context",source:4,room_ids:[10],overlays:[[0,3],[8,63]]};
    const native=expandDesignSurvey(a);
    assert.match(native.source,/OST_RoomSeparationLines/);
    assert.match(native.source,/GetTotalTransform/);
    assert.match(native.source,/new long\[\]\{8L,63L\}/);
    for(const invalid of [{...base,source:4},{...base,limit:13},{...base,overlays:[[0,2]]},{...a,overlays:[[4,20]]},
      {...a,room_ids:[]},{...a,room_ids:[10,11,12,13,14]},{...a,overlays:[[0,3],[0,4]]},{...a,overlays:[[1,-1]]}])
      assert.throws(()=>expandDesignSurvey(invalid));
  }
});

test("registered layout uses actual host type, source doors, measured ceiling and conflict screen",()=>{
  const {input,context,rows}=dispatch([space,ceiling,page],opts);
  assert.equal(input.items[0].doors[0].id,"4:1");
  assert.equal(context.inventory.loaded,1);
  assert.equal(rows[0].coverage.occupiedAnchors,1);
  const [s,t]=rows[0].devices;
  assert.equal(s.typeId,"50");
  assert.equal(s.mark,"X1");
  assert.equal(s.cfm,230);
  assert.deepEqual(s.neckIn,[10]);
  assert.equal(s.runout.diameterIn,10);
  assert.deepEqual(s.moduleIn,[24,24]);
  assert.equal(s.acoustic.limit,20);
  assert.equal(s.acoustic.status,"missing");
  assert.equal(s.ceilingId,"4:20#0");
  assert.equal(s.positionFt[2],39);
  assert.ok(s.positionFt[0]>=13&&s.positionFt[0]%2===1);
  assert.ok(t.positionFt[1]<=3);assert.equal(t.typeId,null);
  assert.ok(rows[0].holds.includes("verify_ceiling_conflicts"));
  assert.equal(dispatch([space],{}).rows[0].unknownHeight,2);
});
test("reject stale host, ceiling, room, crossing and cut catalog identities",()=>{
  for(const patch of [{source:5},{phase:3},{floorFt:30.5},{roomIds:[9]},{level:15},{maxHeightFt:15},
      {ceilings:ceiling.ceilings.concat(ceiling.ceilings)}])
    assert.throws(()=>dispatch([space,{...ceiling,...patch},page],opts));
  for(const patch of [{level:14},{phase:24},{source:4},{offset:1},{total:2,next:1},{next:1}])
    assert.throws(()=>dispatch([space,ceiling,{...page,...patch}],opts));
  for(const patch of [{host:undefined},{finishes:[{id:15}]},{roomSettings:[{id:12}]},
      {roomSettings:[{id:10},{id:10}]},{roomSettings:[{id:10,openRef:"assume"}]}])
    assert.throws(()=>dispatch([space,ceiling,page],{...opts,...patch}));
  assert.throws(()=>dispatch([space,page,ceiling],opts));
  assert.throws(()=>dispatch([{...space,bodies:space.bodies.concat(space.bodies[0])}],{}));
  assert.throws(()=>dispatch([{...space,layers:[layer]}],{}));
});
test("a partial ceiling must block unmeasurable limits and never supply guessed heights",()=>{
  const uncertain={...ceiling.ceilings[0],partial:true};
  const p=dispatch([space,{...ceiling,ceilings:[uncertain]}],{});
  assert.equal(p.rows[0].proposed,0);
  assert.deepEqual(p.context.blockedCeilings,[20]);
  assert.throws(()=>dispatch([space,{...ceiling,ceilings:[{...uncertain,boundsFt:null}]}],{}));
  const open=dispatch([space],{roomSettings:[{id:10,openRef:"Exposed structure"}]});
  assert.ok(open.rows[0].holds.includes("confirm_open_mount"));
});
test("type identity survives paging. Ambiguous, truncated or dimensionally incompatible types cannot be auto-bound",()=>{
  const sequence=[{...page,total:2,next:1},{...page,offset:1,total:2,types:[{...row,id:51}]}];
  const result=readTypes(sequence,undefined,scope,host);
  assert.equal(result.choices?.length,2);
  assert.ok(result.choices?.every(x=>x.flags?.includes("multiple_types")));
  assert.throws(()=>readTypes([...sequence].reverse(),undefined,scope,host));
  assert.throws(()=>readTypes(sequence,[{...result.choices![0],role:"exhaust"}],scope,host));
  assert.throws(()=>readTypes(sequence,[{...result.choices![0],neckIn:[6]}],scope,host));
  assert.equal(readTypes(sequence,[{...result.choices![0],maxCfm:310}],scope,host).choices![0].maxCfm,280);
  const cut={...row,held:1};
  const collision={...row,fields:[...row.fields,["Service","Exhaust"]]};
  for(const item of [cut,collision]){
    assert.equal(readTypes([{...page,types:[item]}],undefined,scope,host).choices?.length,0);
    assert.throws(()=>readTypes([{...page,types:[item]}],[result.choices![0]],scope,host));
  }
  const metric={...row,fields:row.fields.map(a=>a[0]==="Max Flow"?["Max Flow","110 L/s"]:a)};
  assert.equal(readTypes([{...page,types:[metric]}],undefined,scope,host).choices![0].maxCfm,undefined);
});
test("room-specific connection details keep other services and cannot relax the common restrictions",()=>{
  const permitted={flex:"permitted",ref:"Plan"};
  const design=(settings:unknown)=>dispatch([space,ceiling,page],{...opts,policy:{finalConnections:{
    supply:{flex:"rigid_required",ref:"Common detail"},return:{...permitted,maxFlexFt:4}}},
    roomSettings:[{id:10,loads:{...loads,supplyCfm:145,returnCfm:120,exhaustCfm:0},
      policy:{finalConnections:settings}}]});
  const result=design({return:{...permitted,maxFlexFt:3}});
  assert.deepEqual(result.rows[0].finalConnections.map((x:any)=>x.maxFlexFt),[0,3]);
  assert.throws(()=>design({supply:permitted}),/common limit/);
  assert.throws(()=>design({return:{...permitted,maxFlexFt:5}}),/common limit/);
});

test("a supplied range cannot relax either host limit, including disjoint and conflicting evidence",()=>{
  const g=readTypes([page],undefined,scope,host).choices![0];
  const broad={...g,minCfm:50,maxCfm:350,ncLimit:25};
  const narrow={...g,minCfm:90,maxCfm:250,ncLimit:18};
  for(const [input,expected] of [[broad,g],[narrow,narrow]]){
    const choice=readTypes([page],[input],scope,host).choices![0];
    assert.deepEqual([choice.minCfm,choice.maxCfm,choice.ncLimit],
      [expected.minCfm,expected.maxCfm,expected.ncLimit]);
    assert.ok(choice.flags?.includes("verify_performance_limits"));
  }
  const small={...page,types:[{...row,fields:row.fields.map(f=>f[0].startsWith("Inlet/Neck")?[f[0],'6"Ø']:f)}]};
  const smallRoom={...opts,roomSettings:[{id:10,loads:{...loads,supplyCfm:65,returnCfm:0}}]};
  const mismatched=dispatch([space,ceiling,page],{...smallRoom,catalog:[broad]}).rows[0].devices[0];
  assert.equal(mismatched.typeId,null);
  assert.ok(mismatched.checks.includes("match_runout_neck"));
  const result=dispatch([space,ceiling,small],{...smallRoom,catalog:[{...broad,neckIn:[6]}]});
  assert.ok(result.rows[0].devices[0].checks.includes("below_family_range"));
  assert.equal(result.rows[0].devices[0].typeId,null);
  assert.ok(result.rows[0].holds.includes("below_supply_minimum"));
  for(const outside of [{minCfm:281,maxCfm:300},{minCfm:50,maxCfm:74}])
    assert.throws(()=>readTypes([page],[{...g,...outside}],scope,host),/overlapping flow range/);
  for(const extra of [["Min CFM","55"],["Max CFM","310"]]){
    const bad={...page,types:[{...row,fields:[...row.fields,extra]}]};
    assert.equal(readTypes([bad],undefined,scope,host).choices?.length,0);
    assert.throws(()=>readTypes([bad],[g],scope,host));
  }
});
test("only the selected model can inherit the supplied curve, even with identical marks and sizes",()=>{
  const types=["Unit-A","Unit-B"].map((model,i)=>({...row,id:50+i,fields:[...row.fields,["Model",model]]}));
  const sheet={...page,total:2,types};
  const g=readTypes([sheet],undefined,scope,host).choices![0];
  const performance={ref:"Unit-A",points:[{cfm:230,nc:17,pressureInWg:.06}]};
  const select=(typeId:string|null)=>({...g,product:"unit-a",performance,typeId,flags:[]});
  const report=(id:string|null)=>dispatch([space,ceiling,sheet],{...opts,catalog:[select(id)]}).rows[0].devices[0];
  const same=report("50"),different=report("51"),unbound=report(null);
  assert.equal(same.acoustic.status,"exact");
  assert.equal(same.samplePressureInWg,.06);
  assert.ok(same.selectionNotes.includes("multiple_types"));
  assert.equal(different.product,"Unit-B");
  assert.equal(different.acoustic.status,"missing");
  assert.equal(different.samplePressureInWg,null);
  assert.ok(different.selectionNotes.includes("verify_product_model"));
  assert.equal(unbound.typeId,null);
  assert.equal(unbound.acoustic.status,"exact");
  assert.ok(unbound.checks.includes("bind_loaded_type"));
  const unverified=readTypes([page],[select("50")],scope,host).choices![0];
  assert.deepEqual(unverified.performance,performance);
  assert.ok(unverified.flags?.includes("check_host_fields"));
  const unrated={...types[1],fields:types[1].fields.filter(([k])=>!k.endsWith("Flow"))};
  const conflict=readTypes([{...page,types:[unrated]}],[select("51")],scope,host).choices![0];
  assert.equal(conflict.maxCfm,undefined);
  assert.equal(conflict.minCfm,undefined);
  assert.equal(conflict.performance,undefined);
});
test("measured panel dimensions constrain both catalog imports and occupied ceiling area",()=>{
  const g=readTypes([page],undefined,scope,host).choices![0];
  for(const extra of [["Face Width","24 in"],["Face Length","24 in"],["Module Size",'18"x18"']]){
    const bad={...page,types:[{...row,fields:[...row.fields,extra]}]};
    assert.equal(readTypes([bad],undefined,scope,host).choices?.length,0);
    assert.throws(()=>readTypes([bad],[g],scope,host));
  }
  const split={...page,types:[{...row,fields:[...row.fields.filter(a=>a[0]!=="Nominal Size"),
    ["Face Width","18 in"],["Face Length","18 in"]]}]};
  assert.deepEqual(readTypes([split],undefined,scope,host).choices![0].faceIn,[18,18]);
  assert.throws(()=>readTypes([split],[{...g,faceIn:[16,16]}],scope,host));
  assert.deepEqual(readTypes([page],[{...g,moduleIn:[18,30]}],scope,host).choices![0].moduleIn,[24,30]);
  const light={source:0,id:1,kind:"light",boxFt:[[10.9,5,38.8],[12,7,39.5]]};
  const result=dispatch([{...space,bodies:[light]},ceiling,page],{host,catalog:[{...g,moduleIn:[18,18]}],
    roomSettings:[{id:10,loads:{...loads,returnCfm:0}}]});
  const d=result.rows[0].devices[0];
  assert.deepEqual(d.moduleIn,[24,24]);
  assert.ok(d.selectionNotes.includes("verify_module_change"));
  const [x,y]=d.positionFt;
  assert.ok(x+1<=10.9||x-1>=12||y+1<=5||y-1>=7);
});
test("room separators must coincide on the same owner. Common wall IDs alone never transfer loads",()=>{
  const hall={...r,name:"Hall",areaSqFt:176,ringsFt:[[[0,0],[20,0],[20,10],[14,10],[14,7],[6,7],[6,10],[0,10]]],
    edgeOwners:[[1,2,3,501,502,503,4,5]]};
  const staff={...r,id:11,name:"Staff station",areaSqFt:24,ringsFt:[[[6,7],[14,7],[14,10],[6,10]]],edgeOwners:[[502,501,6,503]]};
  const base={...space,bodies:[],rooms:[hall,staff]};
  const trial=(separators:number[])=>dispatch([{...base,separators}],{}).rows;
  assert.equal(trial([501,502,503])[1].status,"shared");
  assert.equal(trial([501,502,503])[0].devices[0].cfm,200);
  assert.equal(trial([])[1].devices.length,2);
  assert.equal(trial([502])[1].devices.length,1);
});
test("inconsistent name dimensions block automatic selection, unmarked mounts remain provisional",()=>{
  const bad={...row,type:'Square - 9"x9" - 8" inlet'};
  const grille={...row,id:51,family:"Return air",type:"8x8",
    fields:[["Service","Return"],["DESIG.","R"],["DESCRIPTION","Fixed blade return grille"],
      ["Inlet/Neck Size (Inches)","8x8"],["Nominal Size",'8"x8"'],["Max Flow","220 CFM"]]};
  const list=readTypes([{...page,total:2,types:[bad,grille]}],undefined,scope,host);
  assert.equal(list.choices?.length,1);
  assert.deepEqual(list.choices![0].neckIn,[8,8]);
  assert.ok(list.choices![0].flags?.includes("unconfirmed_ceiling_mount"));
  assert.ok("needsFieldReview" in list.info);
  assert.deepEqual(list.info.needsFieldReview,[50]);
});
test("the family neck label and actual dimensional parameters must agree",()=>{
  const unequal={...row,fields:[...row.fields,["Inlet Diameter","6 in"]]};
  const result=readTypes([{...page,types:[unequal]}],undefined,scope,host);
  assert.equal(result.choices?.length,0);
  assert.ok("conflicts" in result.info);
  assert.deepEqual(result.info.conflicts,[[50,["inlet_parameters"]]]);
});
test("in-room fixture body supports wet-room review without relying on the insertion point",()=>{
  const room={...space,rooms:[{...r,name:"Support B"}],bodies:[{
    kind:"toilet",source:4,id:80,boxFt:[[1,1,30],[3,4,33]]}]};
  const x=dispatch([room],{}).rows[0];
  assert.equal(x.devices[0].role,"exhaust");
  assert.ok(x.holds.includes("confirm_fixture_inferred_wet_room"));
  assert.equal(dispatch([{...room,bodies:[]}],{}).rows[0].status,"held");
  assert.equal(dispatch([{...room,bodies:[{...room.bodies[0],boxFt:[[22,0,30],[23,2,33]]}]}],{}).rows[0].status,"held");
});
test("a retained overlay with existing service requires reconciliation, and host phases must match",()=>{
  const surveyed={...space,bodies:[{source:0,id:15,kind:"existing_air",boxFt:[[6,4,29],[8,6,41]]}]};
  const report=dispatch([surveyed,ceiling,page],opts);
  assert.deepEqual(report.context.existingDevices,["0:15"]);
  assert.ok(report.rows[0].holds.includes("check_existing_air_terminals"));
  assert.throws(()=>dispatch([surveyed,ceiling,{...page,phase:6}],{...opts,host:{...host,phase:6}}));
});
test("a low return grille requires room reconciliation without blocking the ceiling",()=>{
  const grille={source:0,id:15,kind:"existing_air",boxFt:[[1,.1,31],[3,.6,32]]};
  const {input,context,rows}=dispatch([{...space,bodies:[grille]},ceiling,page],opts);
  assert.deepEqual(context.existingDevices,["0:15"]);
  assert.deepEqual(input.items[0].existingAirIds,["0:15"]);
  assert.deepEqual(input.items[0].obstacles,[]);
  assert.deepEqual(rows[0].existingAirIds,["0:15"]);
  assert.ok(rows[0].holds.includes("check_existing_air_terminals"));
});
