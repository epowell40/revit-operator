import test from "node:test";
import assert from "node:assert/strict";
import {analyzeDesignStudy,designStudyGuidance} from "../src/design/study.js";
import {straightRoundRaw} from "../src/air_layout/runout.js";

const root={root:"base",startFt:[0,0,10],source:"routed sketch",pressure:"medium",duty:"supply"};
const a={parent:"base",id:"a",endFt:[2,0,10],sizeIn:[12,10]};
const b={parent:"a",id:"b",endFt:[2,5,10],sizeIn:[8],load:{id:"x",cfm:400}};
const c={parent:"a",id:"c",endFt:[6,0,10],sizeIn:[6],load:{id:"y",cfm:110}};
function run(sections:object[],options:object={}){
  return (analyzeDesignStudy({method:"duct_tree",items:[{...root,sections,...options}]})as any).rows[0];
}
test("roll up verified loads once by station, accounting for each individual leg",()=>{
  for(const duty of ["supply","return","exhaust"]){
    const r=run([b,c,a],{duty});
    assert.equal(r.connectedCfm,510);
    assert.equal(r.totalFt,11);
    assert.equal(r.loads,2);
    const [p,q,t]=r.sections;
    assert.equal(p.ft,2);
    assert.equal(p.cfm,510);
    assert.equal(p.fpm,612);
    assert.equal(q.cfm,400);
    assert.equal(q.pathFt,7);
    assert.ok(q.checks.includes("friction")&&!q.checks.includes("velocity"));
    assert.equal(t.cfm,110);
    assert.equal(t.pathFt,6);
    const loss=straightRoundRaw(400,8).frictionInWgPer100Ft!;
    assert.ok(Math.abs(q.rate-loss)<1e-5);
    assert.ok(Math.abs(q.straightLoss-(q.rate*5+p.rate*2)/100)<1e-5);
  }
});
test("recognize a downstream increase and return leg, exclude rises, siblings and section rotation",()=>{
  const turn={...b,load:undefined};
  const up={parent:"b",id:"up",endFt:[2,5,12],sizeIn:[8]};
  const back={...c,parent:"up",endFt:[0,5,12],sizeIn:[10]};
  const sibling={...c,id:"other",endFt:[2,-6,10],load:{id:"other",cfm:95}};
  const r=run([a,turn,up,back,sibling]);
  const last=r.sections.at(-1);
  assert.equal(last.opposes,"a");
  assert.ok(last.checks.includes("larger_downstream"));
  assert.ok(last.checks.includes("opposing_plan_leg"));
  assert.equal(last.planFt,9);
  assert.equal(last.pathFt,11);
  assert.ok(!r.sections.find((x:any)=>x.id==="other").opposes);
  assert.ok(!r.sections.find((x:any)=>x.id==="up").opposes);
  assert.deepEqual(run([a,{...b,sizeIn:[10,12]}]).sections[1].checks,[]);
});
test("hold ambiguous trees and duplicated loads before giving totals",()=>{
  for(const items of [[a],[a,b,b],[a,b,{...c,load:b.load}],[a,{...c,parent:"c"}],
    [{...a,connection:"outlet"},b],[a,{...b,endFt:a.endFt}],[b,c],[a,{...b,load:{id:"x",cfm:0}}]])
    assert.throws(()=>run(items));
  assert.equal(run([a,{...b,load:{id:"x",cfm:1}}]).sections.at(-1).straightLoss,null);
});
test("report connection exceptions separately and keep topology guidance specific",()=>{
  const r=run([a,{...b,connection:"terminal_inlet"}],{maxFpm:900,pressure:"low"});
  assert.equal(r.maxFriction,.1);
  assert.ok(r.sections[1].checks.includes("velocity"));
  assert.ok(r.sections[1].checks.includes("check_local_exception"));
  assert.match(designStudyGuidance("Size the return duct branches.",true),/duct_tree/);
  assert.doesNotMatch(designStudyGuidance("Route the hydronic branches.",false),/duct_tree/);
});

test("do not size a common header from only the connected fraction",()=>{
  const r=run([a,b,c],{sizing:{totalCfm:920,profilesIn:[[12,10],[16,14]]}});
  assert.deepEqual(r.sizing,{state:"reconcile_demand",statedCfm:920,unallocatedCfm:410,rows:[]});
  const negative=run([a,b,c],{sizing:{totalCfm:420,profilesIn:[[12,10]]}});
  assert.equal(negative.sizing.unallocatedCfm,-90);
});
test("propose consistent profiles from fan to load and call out space constraints",()=>{
  const sizing={totalCfm:510,profilesIn:[[6],[8],[10],[12],[14],[8,8],[14,10],[18,12]]};
  const ask={pressure:"low",duty:"return",sizing};
  const r=run([a,b,c],ask);
  assert.equal(r.sizing.state,"options");
  assert.deepEqual(r.sizing.rows[0].sizeIn,[14,10]);
  const chosen=r.sizing.rows.map((row:any)=>row.sizeIn);
  assert.equal(chosen[1].length,1);
  for(const row of r.sizing.rows)assert.ok(row.rate<=.1);
  const limited=run([{...a,spaceIn:[16,8]},b,c],ask);
  assert.equal(limited.sizing.rows[0].hold,"check_space_or_split");
  const failed=run([a,{...b,spaceIn:[24,5]},c],ask);
  assert.equal(failed.sizing.rows[0].hold,"resolve_child_sections");
  const local=run([a,{...b,connection:"outlet"},c],ask);
  assert.equal(local.sizing.rows[1].check,"confirm_short_connection");
});
test("recognize ordinary instructions for trunk work without conflating piping or captions",async()=>{
  const {observationHints}=await import("../src/assignments/observation_hints.js");
  for(const s of ["Work out how the returns get back to the risers and pick up those grilles.",
    "Extend the return mains to the grilles, staying clear of the chilled water pipes.",
    "Finish the supply branches. Keep process gas fixed. Pick up the diffusers.",
    "The VAV coils are in place. Connect the supply duct mains and branches.",
    "The exhaust here is unfinished. Please connect all grilles.","Finish the supply branches to the diffusers."]){
    assert.match(designStudyGuidance(s,false),/duct_tree/);
    const instructions=observationHints(s,"apply").join(" ");
    assert.match(instructions,/duct_taps/);
    assert.match(instructions,/reciprocal physical references.*origin-distance.*route_envelope/);
    assert.match(instructions,/both coil legs/);
    assert.match(instructions,/Autodesk\.Revit\.DB\.Mechanical/);
    assert.match(instructions,/BuiltInCategory\.OST_DuctTerminal\b/);
    assert.match(instructions,/DomainHvac.*ConnectorType\.End.*c\.DuctSystemType/);
    assert.match(instructions,/c\.Shape.*Radius for round.*Width and Height/);
    assert.match(instructions,/path tracing.*obstacle scans.*MEPModel or ConnectorManager/);
    assert.match(instructions,/shifted along the duct.*projected station.*whole branch.*end joints/);
    assert.match(instructions,/immediate joins first.*short separate pass/);
    assert.match(instructions,/elbows.*major offsets.*duct_offsets.*section/);
    assert.match(instructions,/RBS_DUCT_SYSTEM_TYPE_PARAM.*c\.Shape.*rectangular or oval only.*Skip other profiles/);
  }
  for(const s of ["Finish the heating water supply and return mains to the VAVs.",
    "Extend the heating water supply branches. Leave the diffusers in place.",
    "Connect the supply branches to the coils. Avoid the return grilles.",
    "Extend the gas mains. Check the supply branches by the air devices.",
    "Connect the HHW return main to all VAVs.", "Size the chilled-water pipes serving the air handler.",
    "Finish the heating-water supply branches for the air terminals.", "Extend the risers on the plumbing return.", "Count the return grilles.", "Finish the shop drawing for the entry grilles.",
    "Resize electrical branches to the AHU.", "Review HVAC exhaust fan schedule only."]){
    assert.doesNotMatch(designStudyGuidance(s,true),/duct_tree/);
    assert.doesNotMatch(observationHints(s,"apply").join(" "),/duct_taps/);
  }
});

test("water mains to terminal units use pipe duties and preserve mixed air requests",()=>{
  for(const request of ["Finish the heating water supply and return mains to the VAVs.",
    "Connect the HHW return main to all VAVs.", "The boxes moved. Hook up the heating water connections."]){
    const hints=designStudyGuidance(request,true);
    assert.match(hints,/hydronic_plan.*scheduled coil GPM/);
    assert.doesNotMatch(hints,/Plan each main takeoff, terminal|duct_tree/);
  }
  const both=designStudyGuidance("Move the VAVs and connect the duct mains and heating water pipes.",true);
  assert.match(both,/Plan each main takeoff/);
  assert.match(both,/hydronic_plan/);
  assert.match(both,/duct_tree/);
});

test("return studies compare demand before suggesting a change to the pickup station",()=>{
  const method="return_tree";
  for(const request of ["Extend the return mains and pick up the grilles.", "The exhaust here is unfinished. Please connect all grilles."]){
    assert.match(designStudyGuidance(request,true),/return_tree.*Separate the two services/);
  }
  for(const request of ["Finish the heating-water supply and return mains to the VAVs.", "Count the return grilles.", "Connect the supply duct mains and branches."])
    assert.doesNotMatch(designStudyGuidance(request,true),/return_tree/);
  const item={...root,pressure:"low",duty:"return",totalCfm:650,
    sections:[{...a,sizeIn:[12,12]}, {...b,load:{...b.load,duty:"return"}}],
    pending:[{id:"extra",cfm:250,duty:"return",at:"a"}]};
  const output=analyzeDesignStudy({method,items:[item]})as any;
  assert.equal(output.method,method);
  assert.equal(output.rows[0].state,"comparison");
  assert.equal(output.rows[0].attributedCfm,650);
  const mismatch=analyzeDesignStudy({method,items:[{...item,totalCfm:800}]}) as any;
  assert.equal(mismatch.rows[0].unallocatedCfm,150);
  assert(mismatch.rows[0].sections.every((s:any)=>s.testSplitAt===undefined&&s.option===undefined));
});

test("coil connections require both upstream services, without treating graphic stubs as closed",()=>{
  for(const text of ["Get the heating water connections finished at the boxes. Check the branches.",
    "Connect these HHW mains and size the isolation branches."]){
    const guide=designStudyGuidance(text,true);
    assert.match(guide,/pipe_branch.*pipe_coils.*pipe_endpoints/);
    assert.match(guide,/disconnected group.*reciprocal joints/);
    assert.match(guide,/heatingWalks.*pressure_ports.*load-facing/);
  }
  for(const text of ["Tag the VAVs.","Lay out plumbing fixtures.","Finish all chilled water branches."])
    assert.doesNotMatch(designStudyGuidance(text,true),/coil stub can be attached/);
});

test("spoken supply and pickup requests select air tracing without confusing other feeds",async()=>{
  const {observationHints}=await import("../src/assignments/observation_hints.js");
  for(const q of ["Feed the supply outlets off the east trunk.",
    "These supply devices need air. See what can be fed from the riser.",
    "How are the VAVs fed from the main?","Which supply vents are still unfed?",
    "Get the return devices connected to the main."]){
    assert.match(designStudyGuidance(q,true),/duct_tree/,q);
    assert.match(observationHints(q).join(" "),/air_floor.*air_branch/,q);
  }
  for(const q of ["Feed the equipment from the main.","Feed the power supply outlets from the riser.",
    "Feed the cabinets next to the exhaust vents from electrical panels.",
    "What are the maximum airflows of the supply devices?",
    "Get the heating water fed to the VAVs from this riser.",
    "Fan coil pipes fed off the main run near the air outlets.","Supply device schedule only."]){
    assert.doesNotMatch(designStudyGuidance(q,true),/duct_tree/,q);
    assert.doesNotMatch(observationHints(q).join(" "),/air_floor/,q);
  }
});

test("a compact request to connect diffusers and boxes finds planning and sizing together",async()=>{
  const {observationHints}=await import("../src/assignments/observation_hints.js");
  const {deviceBoxHookup}=await import("../src/air_layout/duct_route_intent.js");
  for(const q of ["Connect the diffusers and grilles to the boxes.",
    "Hook up the air devices to the box.","Get the diffusers connected to the terminal units.",
    "Tie in the diffusers to their VAVs."]){
    assert.equal(deviceBoxHookup(q),true,q);
    const result=designStudyGuidance(q,true);
    assert.match(result,/duct_tree/,q);
    assert.match(result,/main takeoff, terminal and discharge/,q);
    assert.match(observationHints(q,"apply").join(" "),/outlet IDs.*terminal_feed.*duct_taps.*slot_approach/,q);
  }
  for(const q of ["Connect boxes.","Hook up the diffuser controls to the boxes.",
    "Connect thermostats to the boxes. Move the diffusers.","Connect the grilles to the junction boxes.",
    "Do not connect the diffusers to the boxes.","Check whether to connect diffusers to boxes.",
    "Connect the coils and pipes to boxes close to diffusers.","Connect the diffusers to the boxes, plan only.",
    "Connect the diffuser tags to the boxes.","Reconnect the heating water to the VAV beside the grille."]){
    assert.equal(deviceBoxHookup(q),false,q);
    assert.doesNotMatch(designStudyGuidance(q,true),/duct_tree/,q);
  }
});

test("show looser limits and separate one-criterion exceedances without changing checks",()=>{
  const leg=(id:string,d:number,cfm:number,x:number)=>({
    id,parent:"base",endFt:[x,1,10],sizeIn:[d],load:{id,cfm}
  });
  const legs=[leg("wide",36,12000,1),leg("small",8,400,2),leg("fast",6,400,3),leg("unknown",12,1,4)];
  const r=run(legs,{maxFpm:2100,maxFriction:2});
  assert.deepEqual(r.relaxedFrom,{maxFpm:1500,maxFriction:.18});
  assert.deepEqual(r.aboveDefaults,{velocityOnly:1,frictionOnly:1,both:1,rateUnresolved:1});
  assert.deepEqual(r.sections.map((s:any)=>s.checks),[[],[],[],["rate_unresolved"]]);
  for(const opts of [{},{maxFpm:1500,maxFriction:.18},{maxFpm:1200},{pressure:"low",maxFpm:2100}]){
    const unchanged=run(legs,opts);
    assert.ok(!("relaxedFrom" in unchanged)&&!("aboveDefaults" in unchanged));
  }
  const low=run(legs,{pressure:"low",maxFriction:.2});
  assert.deepEqual(low.relaxedFrom,{maxFriction:.1});
  assert.equal(low.aboveDefaults.velocityOnly,0);
  assert.equal(low.aboveDefaults.both,0);
  const schema=JSON.stringify(analyzeDesignStudy({method:"duct_tree"}));
  assert.match(schema,/1,500 fpm.*0\.18.*0\.10/);
});
