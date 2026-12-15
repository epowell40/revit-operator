import assert from "node:assert/strict";
import test from "node:test";
import { DESIGN_STUDY_TOOL as tool, analyzeDesignStudy, designStudyGuidance } from "../src/design/study.js";
import { analyzeDesignInput } from "../src/assignments/design_read_input.js";
import { desktopNativeModelTools } from "../src/assignments/desktop_native_tools.js";

const station={room:"critical",name:"ICU",setting:"hospital",anchors:[{id:"position",at:"bed"}]};
const triage={endpoint:"display",observations:[{ref:"owner",source:"owner",label:"wall TV",service:"wired"}]};
const zones={floor:"1",rooms:[{id:"working",name:"Office",exposure:[],loops:[[0,0,9,0,9,11,0,11]]}]};

test("a measured assembly checks occupied side, returns, span and every sampled opening",()=>{
  const face=(id:string,y=0)=>({id,normal:[0,1],slices:[18,42,78].map(affIn=>({affIn,spansFt:[[[1,y],[5,y]]]}))});
  const panel={id:"suite",roomId:"exam",frame:"link B / level 1 / new",ringsFt:[[[0,0],[8,0],[8,8],[0,8]]],
    facing:[0,-1],insertionFt:[4,0],missingOwners:["unresolved edge"],faces:[face("long"),
      {id:"return",normal:[1,0],slices:[18,42,78].map(affIn=>({affIn,spansFt:[[[4,-0.25],[4,.25]]]}))}]};
  const run=(overrides:object={})=>(analyzeDesignStudy({method:"call_backing",items:[{...panel,...overrides}]}) as any).rows[0];
  const r=run();
  assert.equal(r.reference.id,"long");
  assert.equal(r.status,"provisional");
  assert.deepEqual(r.reference.availableIn,[12,36]);
  assert.deepEqual(r.missingOwners,panel.missingOwners);
  assert.equal(r.spanIn,null);
  assert.equal(r.rejected.angle,1);
  const recessed=run({insertionFt:[4,-2/12]});
  assert.equal(recessed.reference.id,"long");
  assert.deepEqual(recessed.negative,["edge","inside","inside"]);
  assert.equal(run({insertionFt:[4,-2.1/12]}).status,"hold");
  assert.equal(run({insertionFt:[4,-2/12],ringsFt:[...panel.ringsFt,[[3,.08],[5,.08],[5,.12],[3,.12]]]}).status,"hold");
  assert.equal(run({spanIn:[11,35],facing:[0,1]}).reference.id,"long");
  const opening=face("cut");
  opening.slices[1].spansFt=[[[1,0],[3,0]],[[4.05,0],[5,0]]];
  for(const patch of [
    {spanIn:[14,6]}, {spanIn:[10,36]}, {insertionFt:[.5,0]}, {insertionFt:[4,3]},
    {faces:[face("a"),face("b",.0003)]},{faces:[face("a",-2)]},{faces:[opening]},{faces:[]},
    {ringsFt:[...panel.ringsFt,[[3,.3],[5,.3],[5,.4],[3,.4]]]}
  ]) assert.equal(run(patch).status,"hold",JSON.stringify(patch));
  const bad=face("bad");bad.slices[1].spansFt[0][1][1]=.04;
  for(const patch of [{facing:[0,0]}, {faces:[face("a"),face("a")]}, {faces:[bad]},
    {faces:[face("a"),{...face("b"),slices:face("b").slices.slice(1)}]},
    {faces:[{...face("b"),slices:face("b").slices.reverse()}]}, {spanIn:[-1,2]}]) assert.throws(()=>run(patch));
  assert.match(designStudyGuidance("Coordinate nurse call at patient headwalls",true),/call_backing/);
});

test("registered design methods are self describing and separate demand, endpoint and control studies",()=>{
  for (const method of tool.inputSchema.properties.method.enum) {
    const doc=analyzeDesignStudy({method});
    assert.ok("itemSchema" in doc);
    assert.equal(doc.itemSchema.additionalProperties,false);
    assert.ok(doc.note.length>30);
    assert.ok(Buffer.byteLength(JSON.stringify(doc)) <= 24*1024);
    assert.throws(()=>analyzeDesignStudy({method,items:[{edit:true}]}));
  }
  for (const [method,item,expected] of [
    ["call_plan",station,/patient_call/],
    ["data_inventory",triage,/requested/],
    ["zone_layout",zones,/working/]
  ] as const) {
    const input={method,items:[item]};
    const original=structuredClone(input);
    const answer=analyzeDesignInput(input,()=>{throw Error("No model access expected");});
    assert.ok("rows" in answer);
    assert.match(JSON.stringify(answer.rows),expected);
    assert.deepEqual(input,original);
    assert.match(answer.scope,/Preliminary/);
  }
});

test("wall-section tools reach the desktop study handler for difficult wet-room and TT proposals",()=>{
  const source="Coordinated section";
  const wet={id:"pull",source,faceIn:[-36,36],centerSpanIn:[-6,6],edgeIn:1,plateIn:[4,4],
    mountIn:[39,45],projection:"projecting",hardwareSource:"Housing",aboveIn:11,
    runs:[{id:"rail",kind:"bar",source,alongIn:[-22,22],topIn:34,endClearIn:1}]};
  const sensor={room:"studio",wall:"south",loops:[[0,0,16,0,16,14,0,14]],
    section:{originFt:[8,0,41],inward:[0,1],along:[1,0],offset:0,next:null,bodies:0,geometryGaps:0,obstacles:[]},
    spanIn:[-32,32],faceAffIn:[0,94],windowIn:[110,78,54],plateIn:[3,4,1],centerIn:45,
    gapIn:1.5,approachIn:[24,30,3],heatGapIn:24,complete:true,
    travel:{entry:"door",xy:[8,14],widthIn:36,complete:true,barriers:[]}};
  for(const [method,item,prompt,outcome] of [
    ["call_wet_limit",wet,"Lay out nurse call in the new ward.",/"shortByIn":2/],
    ["zone_landing",sensor,"Propose thermal zoning on level 4.",/"status":"provisional"/],
  ] as const){
    assert.ok(designStudyGuidance(prompt,true).includes(method));
    const result=analyzeDesignInput({method,items:[item]},()=>null);
    assert.ok("rows" in result);
    assert.match(JSON.stringify(result.rows),outcome);
  }
});

test("one worktop can serve several seats without counting endpoints or positions twice",()=>{
  const at=(station:string,endpoint:string,room="A")=>({room,station,kind:"desk",verified:true,evidence:"Owner plan",
    services:[{endpoint,duty:"requested",role:"computer"}]});
  const pair=(item:unknown)=>analyzeDesignStudy({method:"data_station",items:[at("1","pc1"),item]});
  assert.ok("rows" in pair(at("2","pc2")));
  assert.ok("rows" in pair(at("1","pc1","B")));
  assert.throws(()=>pair(at("2"," pc1 ")),/each endpoint once/);
  assert.throws(()=>pair(at("1","pc2")),/each station once/);
});

test("batches are bounded before evaluation, preserve order and reject speculative or merged fields",()=>{
  const q={method:"data_inventory",items:[triage,{...triage,endpoint:"second"}]};
  const a=analyzeDesignStudy(q);
  assert.ok("rows" in a);
  assert.match(JSON.stringify(a.rows[1]),/second/);
  for (const args of [
    null, {}, [], {method:"constructor"}, {method:"__proto__"}, {method:"call_plan",shared:{}},
    {...q,shared:{endpoint:"dup"}}, {...q,items:new Array(65).fill(triage)}, {...q,items:[]},
    {...q,items:[{...triage,endpoint:NaN}]}, {...q,shared:{label:"a".repeat(135000)}},
    {...q,mode:"apply"}, {...q,readOperationId:"x"}, {...q,shared:JSON.parse('{"__proto__":{"edit":true}}')},
    {method:"zone_layout",items:[zones,zones]}, {method:"data_inventory",items:[station]}
  ]) assert.throws(()=>analyzeDesignStudy(args),JSON.stringify(args)?.slice(0,96));
});

test("only pertinent assignments get design guidance and direct desktop exposure",()=>{
  const runtime={type:"function",name:"operator_run_dynamic_revit_program",inputSchema:{type:"object"},description:"executor"};
  const direct=(request:string)=>desktopNativeModelTools([tool,runtime] as any,request).some(t=>t.name==="native__"+tool.name);
  for (const [q,only] of [
    ["Design nurse call for this level.","call_plan"],
    ["Take a first pass at nurse call for the outpatient wing.","call_plan"],
    ["First-cut data outlets for all the printers and workstations.","data_inventory"],
    ["Take a first pass at thermal zoning for the staff suite. Keep this in chat.","zone_layout"],
    ["Which of these offices should share a thermostat?","zone_layout"],
    ["Could we put these exam rooms on the same VAV?","zone_layout"],
    ["How would you zone this clinic for HVAC?","zone_layout"],
    ["Lay out the data outlets for the consultation rooms.","data_inventory"],
    ["Propose thermal zoning and VAV boxes on the next floor.","zone_layout"]
  ]) {
    assert.ok(direct(q),q);
    const prompt=designStudyGuidance(q,false);
    assert.ok(prompt.includes(only));
    assert.match(prompt,/operator_design_study/);
    assert.match(prompt,/readOperationId/);
    assert.match(prompt,/capped query/);
    if(only==="zone_layout"){
      assert.match(prompt,/zone_controls.*zone_sensor/);
      assert.match(prompt,/Preserve actual pressure constraints.*assumed similar duties.*leave pressure unset/);
    }
    if(only==="data_inventory"){
      assert.match(prompt,/fine alignment.*separately/);
      assert.match(prompt,/data_transfer mode project.*ends, layers and openings.*Projection alone cannot confirm fit/);
    }
    for (const other of ["call_plan","data_inventory","zone_layout"])
      if (other!==only) assert.ok(!prompt.includes(other));
  }
  for (const q of [
    "", "Move this data outlet four inches.", "Select the nurse call device.",
    "Take a first pass at the lobby color scheme.", "First pass at moving this data outlet.",
    "Do these rooms currently share a thermostat?", "Show me the VAV schedule.",
    "List all nurse call device marks.", "Move this thermostat next to the door.",
    "Rename VAV 2-10 to 2-13.", "Place the low voltage lighting transformer.",
    "Find the televisions and circuit their power.", "Update the sheet numbers."
  ]) {
    assert.equal(designStudyGuidance(q,true),"",q);
    assert.equal(direct(q),false,q);
  }
});

test("preliminary service schedules and optional zoning comparisons reach the engineering workflow",()=>{
  for(const request of ["Prepare a preliminary wet-room nurse call schedule for six rooms.",
    "Develop room-by-room patient call provisions using these details."])
    assert.match(designStudyGuidance(request,true),/call_pull/);
  for(const request of ["Export the existing nurse call schedule","Format a column in the nurse call schedule",
    "Create a duplicate nurse call schedule with different columns","Count nurse call stations"])
    assert.doesNotMatch(designStudyGuidance(request,true),/call_pull/);
  assert.match(designStudyGuidance("Can we reduce the thermostat count for this thermal zoning proposal?",true),/zone_economy/);
  assert.match(JSON.stringify(analyzeDesignStudy({method:"zone_economy"})),/study.basis/);
});

test("nurse-call layout can project measured wet-room accessories through the registered dispatcher",()=>{
  assert.match(designStudyGuidance("Prepare a preliminary wet-room nurse call schedule",true),/call_wet_axes/);
  assert.match(JSON.stringify(analyzeDesignStudy({method:"call_wet_axes"})),/faceFt/);
  const q={id:"wall",source:"Survey",evidence:"measured",faceFt:[[0,0],[4,0]],floorFt:10,inward:[0,1],
    boxes:[{id:"seat",kind:"seat",source:"Schedule",evidence:"estimated",boundsFt:[[0,0,11],[1,2,12]]}]};
  const result=analyzeDesignStudy({method:"call_wet_axes",items:[q]}) as any;
  assert.equal(result.rows[0].result,"projection_only");
  assert.match(JSON.stringify(result.rows[0]),/estimated/);
});

test("an explicit nurse-call design assignment survives secondary reporting and no-edit instructions",()=>{
  for(const ask of [
    "Prepare a preliminary nurse-call schedule. List intended duties.",
    "Develop room-by-room nurse call provisions and list each conflict.",
    "Prepare a patient call matrix. Describe the next move. Do not move anything.",
    "Create a nurse-call device list. Show a count for each room."
  ])assert.match(designStudyGuidance(ask,true),/call_wet_axes/,ask);
  for(const ask of [
    "Move this nurse call tag. List the marks in this schedule.",
    "Export the nurse-call schedule, then prepare a cover page.",
    "Select an existing nurse call schedule and create a duplicate.",
    "Prepare a copy of this nurse call schedule and list its columns."
  ])assert.doesNotMatch(designStudyGuidance(ask,true),/call_wet_axes/,ask);
});

test("a zoning brief and later thermal clues stay together without routing other zoning work",()=>{
  const request="Sketch a zoning comparison from these occupied rooms. Keep control boundaries and access clear. " +
    "Use 550 square feet per terminal. Also propose a thermostat position in the central room.";
  const prompt=designStudyGuidance(request,true);
  assert.match(prompt,/zone_layout/);
  assert.match(prompt,/ttRooms/);
  assert.match(prompt,/zone_sensor/);
  for(const q of ["Prepare the zoning variance and list the thermostat positions by exposure.",
      "Draft lighting zoning on this plan. Show thermostat positions for each control group.",
      "Propose a thermostat position near the door."]){
    assert.doesNotMatch(designStudyGuidance(q,true),/zone_layout/,q);
  }
});
