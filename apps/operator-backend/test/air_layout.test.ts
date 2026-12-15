import assert from "node:assert/strict";
import test from "node:test";
import { analyzeDesignStudy, designStudyGuidance, DESIGN_STUDY_TOOL } from "../src/design/study.js";
import { axes, fits, footprint, overlap, rectangle } from "../src/air_layout/geometry.js";
import type { XY } from "../src/air_layout/schema.js";

const ring=(x:number,y:number,w:number,h:number):XY[]=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const shell=ring(0,0,20,12);
const office={frame:"link-a level-2 new",id:"r1",name:"Office",floorFt:20,ringsFt:[shell],
  ceilings:[{id:"c",kind:"act",ringsFt:[shell],zFt:29}],ceilingStatus:"observed",
  doors:[{id:"door",basis:"opening",spanFt:[[2,0],[5,0]]}],obstaclesComplete:true};
const supplied=(supplyCfm:number,returnCfm:number,exhaustCfm=0)=>({basis:"issued balance",supplyCfm,returnCfm,exhaustCfm});
const candidate={typeId:"a",mark:"Typical",product:"Square diffuser",role:"supply",mount:"ceiling",
  style:"louvered",ref:"checked type",neckIn:[10],faceIn:[18,18],moduleIn:[24,24],maxCfm:330,ncLimit:20,
  performance:{ref:"example data",points:[{cfm:200,nc:17},{cfm:260,nc:20},{cfm:300,nc:24}]}};
function batch(items:unknown[],shared:unknown={}):any[]{
  return (analyzeDesignStudy({method:"air_layout",items,shared}) as any).rows;
}
const trial=(mod:Record<string,unknown>={})=>batch([{...office,...mod}])[0];

test("air design is discoverable without attaching layout advice to unrelated requests",()=>{
  assert.ok(DESIGN_STUDY_TOOL.inputSchema.properties.method.enum.includes("air_layout"));
  assert.match(designStudyGuidance("Lay out supply diffusers and returns for level two",true),/air_layout/);
  assert.match(designStudyGuidance("size these air devices",false),/air_layout/);
  assert.doesNotMatch(designStudyGuidance("place manual balancing dampers for these diffusers",true),/air_layout/);
  assert.doesNotMatch(designStudyGuidance("place these receptacles",true),/air_layout/);
  const info=analyzeDesignStudy({method:"air_layout"});
  assert.ok(Buffer.byteLength(JSON.stringify(info))<24576);
});

test("estimates stay visible and return allowances do not create a fictitious balance",()=>{
  const r=trial();
  const [s,t]=r.devices;
  assert.equal(s.cfm,240);assert.equal(t.cfm,null);
  assert.equal(s.basis,"area_estimate");assert.equal(t.basis,"quantity_only");
  assert.equal(s.positionFt[2],29);assert.ok(Math.abs(s.positionFt[0]-10)<.1);
  assert.ok(t.positionFt[1]<=2.5&&t.positionFt[0]<6);
  assert.ok(s.checks.includes("align_grid")&&r.holds.includes("room_balance_required"));
  assert.equal(trial({policy:{estimateCfmFt2:1.5}}).devices[0].cfm,360);
});

test("flow splitting prioritizes the actual balance and conserves hundredths",()=>{
  const a=trial({loads:supplied(675.01,200,80)});
  assert.deepEqual(a.devices.map((d:any)=>d.cfm),[337.51,337.5,200,80]);
  const pair=a.devices.slice(0,2).map((d:any)=>d.positionFt).sort((x:XY,y:XY)=>x[0]-y[0]);
  assert.ok(Math.abs(pair[0][0]-5)<.5&&Math.abs(pair[1][0]-15)<.5);
  assert.equal(a.estimatedRate,null);
  const zero=trial({loads:supplied(0,0)});
  assert.equal(zero.devices.length,0);assert.equal(zero.status,"no_positive_duty");
  const partial=trial({loads:{basis:"partial sheet",exhaustCfm:100}});
  assert.equal(partial.devices.length,1);assert.ok(partial.holds.includes("balance_incomplete"));
  assert.equal(trial({loads:supplied(400,0)}).devices.length,1);
  assert.equal(trial({loads:supplied(401,0)}).devices.length,2);
});
test("point values, brackets, adverse noise, capacity and project-specific type identity stay separate",()=>{
  const run=(flow:number,types:any[]=[candidate])=>trial({catalog:types,loads:supplied(flow,0)});
  assert.equal(run(260).devices[0].acoustic.status,"exact");
  assert.equal(run(250).devices[0].acoustic.status,"upper_sample");
  const q=run(279);
  assert.equal(q.devices[0].acoustic.status,"straddles_target");
  assert.ok(q.holds.includes("confirm_supply_noise_at_flow"));
  const underspecified=run(300);
  assert.ok(underspecified.holds.includes("resolve_supply_selection"));
  assert.equal(underspecified.devices[0].typeId,null);
  const small={...candidate,typeId:"b8",neckIn:[8],maxCfm:200};
  const unproven=run(300,[candidate,small]);
  assert.equal(unproven.devices.length,1);
  assert.equal(unproven.devices[0].typeId,null);
  assert.equal(unproven.devices[0].runout.splitReview.outlets,2);
  assert.equal(unproven.devices[0].runout.acousticConflict.sampleNc,24);
  assert.ok(unproven.holds.includes("verify_noise_before_adding_supplies"));
  const split=run(300,[candidate,{...small,performance:{ref:"size-specific",points:[{cfm:150,nc:17}]}}]);
  assert.equal(split.devices.length,2);
  assert.ok(split.devices.every((d:any)=>d.typeId==="b8"&&d.runout.diameterIn===8));
  const bigger={...candidate,typeId:"b",maxCfm:410,performance:{ref:"other",points:[{cfm:300,nc:19}]}};
  assert.equal(run(300,[candidate,bigger]).devices[0].typeId,"b");
  const sheet={...candidate,typeId:null,maxCfm:undefined};
  assert.equal(run(260,[sheet]).devices[0].typeId,null);
  assert.equal(run(260,[sheet]).devices[0].mark,candidate.mark);
  const foreign={...candidate,role:"exhaust",style:"fixed_blade"};
  assert.equal(run(260,[foreign]).devices[0].mark,null);
  assert.throws(()=>run(260,[candidate,candidate]));
});
test("the complete ceiling module clears holes, concavities, rotated obstructions and voids",()=>{
  const tiny=ring(9.7,6.1,.1,.1);
  const body=rectangle([10,6],[24,24],axes(0));
  assert.equal(fits(body,footprint([tiny,shell])),false);
  assert.equal(fits(body,footprint([[[0,0],[20,0],[20,12],[10,12],[10,6.4],[9.75,6.4],[9.75,12],[0,12]]])),false);
  assert.ok(overlap(body,rectangle([11.8,6],[24,24],axes(45))));
  assert.ok(!overlap(body,rectangle([12.6,6],[24,24],axes(45))));
  const q=trial({ceilings:[{...office.ceilings[0],ringsFt:[shell,tiny]}]});
  assert.ok(Math.abs(q.devices[0].positionFt[0]-10)>.5||Math.abs(q.devices[0].positionFt[1]-6)>.5);
  const grid={originFt:[1,1],pitchIn:[24,24],angleDeg:0,ref:"RCP"};
  const gridded=trial({ceilings:[{...office.ceilings[0],grid}],
    obstacles:[{id:"ob",kind:"light",boxFt:[[8,3,28.95],[12,9,29.2]]}]});
  for(const d of gridded.devices){
    const [x,y]=d.positionFt;
    assert.deepEqual([x%2,y%2],[1,1]);
    assert.ok(x<=7||x>=13||y<=2||y>=10);
    assert.ok(!d.checks.includes("align_grid"));
  }
});
test("a lower soffit vetoes the upper ceiling even when its center misses",()=>{
  const result=trial({ceilings:[...office.ceilings,{id:"soffit",kind:"hard",zFt:28,ringsFt:[ring(9.9,6.3,1,1)]}]});
  assert.ok(result.devices[0].positionFt[0]<8.91||result.devices[0].positionFt[1]<5.31||
    result.devices[0].positionFt[0]>11.89||result.devices[0].positionFt[1]>8.29);
});
test("unknown ceiling gets no invented elevation and open rooms need measured supports",()=>{
  const no={ceilingStatus:"unknown",ceilings:undefined};
  assert.equal(trial(no).devices[0].positionFt[2],null);
  const open={...no,ceilingStatus:"open"};
  assert.equal(trial(open).proposed,0);
  const face={id:"d1",mount:"sidewall",faceFt:[0,5,28],inwardDeg:0,clearIn:[30,30],roles:["supply"],ref:"confirmed"};
  const placed=trial({...open,supports:[face]});
  assert.equal(placed.proposed,1);assert.equal(placed.devices[0].supportId,"d1");
  assert.equal(trial({...open,supports:[{...face,inwardDeg:180}]}).proposed,0);
  assert.throws(()=>trial({ceilingStatus:"open"}));
});
test("do not apply ordinary dilution assumptions to controlled or unrecognized rooms",()=>{
  for(const name of ["OR","TRAUMA","Class II procedure","AII patient room","Sterile compounding","CESAREAN DELIVERY"]){
    const x=trial({name,loads:supplied(745,630)});
    assert.equal(x.status,"held");assert.equal(x.devices.length,0);
    assert.equal(x.loads.supplyCfm,745);
  }
  assert.equal(trial({name:"Travel hub R2"}).status,"held");
  assert.equal(trial({name:"Toilet"}).devices[0].role,"exhaust");
  assert.equal(trial({name:"Clean supply"}).devices.length,2);
  assert.equal(trial({name:"Soiled utility"}).devices[1].role,"exhaust");
});
test("a shared desk keeps its area, needs a real measured neighbor and cannot override explicit local flow",()=>{
  const hall={...office,id:"h",name:"Hall",ceilingStatus:"unknown",ceilings:undefined,doors:[]};
  const bay={...hall,id:"w",name:"Staff station",ringsFt:[[[0,0],[0,-3],[13,-3],[13,0]]],
    connection:{id:"h",peerName:"Hall",openLengthFt:13,kind:"possible_open",ref:"candidate"}};
  const [a,b]=batch([hall,bay]);
  assert.equal(b.devices.length,1);assert.equal(b.devices[0].role,"supply");
  assert.ok(b.holds.includes("confirm_shared_return"));assert.equal(a.servedFt2,undefined);
  assert.ok(batch([bay])[0].holds.includes("check_adjoining_volume"));
  assert.equal(batch([hall,{...bay,loads:supplied(75,75)}])[1].devices.length,2);
  assert.throws(()=>batch([bay,bay]));
});
test("only the unsurveyed portion of a partial RCP can carry an unmounted XY sketch",()=>{
  const frag={...office.ceilings[0],ringsFt:[ring(0,0,1,5)]};
  const x=trial({ceilings:[frag]});
  assert.ok(x.ceilingFraction>0&&x.ceilingFraction<.05);
  assert.ok(x.devices.every((d:any)=>d.positionFt&&d.positionFt[2]===null&&d.ceilingId===null));
  assert.ok(x.holds.includes("unverified_plan_points"));
  const blocked=trial({obstacles:[{id:"all",kind:"ceiling module",boxFt:[[0,0,28],[20,12,31]]}]});
  assert.equal(blocked.proposed,0);
  assert.equal(blocked.unknownHeight,0);
  assert.throws(()=>trial({ceilings:[frag,frag]}));
});

test("keep unbound open-air selections on matching supports and check the whole inward edge",()=>{
  const side={id:"s",mount:"sidewall",faceFt:[0,5,28],inwardDeg:0,clearIn:[24,24],roles:["supply"],ref:"wall field check"};
  const duct={...side,id:"d",mount:"duct",faceFt:[10,6,28]};
  const g={...candidate,typeId:null,style:"fixed_blade",mount:"sidewall"};
  const testOpen=(o:any)=>trial({loads:supplied(220,0),catalog:[g],ceilingStatus:"open",ceilings:undefined,...o});
  assert.equal(testOpen({supports:[duct,side]}).devices[0].supportId,"s");
  assert.equal(testOpen({supports:[{...side,faceFt:[0,.1,28]}]}).proposed,0);
  assert.equal(testOpen({supports:[{...side,faceFt:[0,5,20.5]}]}).proposed,0);
  assert.equal(testOpen({supports:[side],policy:{marginIn:2}}).proposed,0);
  assert.equal(testOpen({supports:[side],obstacles:[{id:"pipe",kind:"pipe",boxFt:[[-.1,5,27.2],[.1,5.2,27.3]]}]}).proposed,0);
});
test("pressure screens compare the same basis only, estimates preserve their limits",()=>{
  const type={...candidate,performance:{ref:"test",pressureBasis:"total",points:[
    {cfm:120,nc:18,pressureInWg:.06},{cfm:240,nc:20,pressureInWg:.08}
  ]}};
  const select=(pressureBasis:string)=>trial({policy:{pressureLimitInWg:.065,pressureBasis},
    catalog:[type,{...type,typeId:"b8",neckIn:[8]}],loads:supplied(240,0)});
  const u=select("static");
  assert.equal(u.devices.length,1);
  assert.ok(u.devices[0].checks.includes("verify_pressure"));
  assert.equal(u.devices[0].samplePressureBasis,"total");
  assert.equal(select("total").devices.length,2);
  assert.ok(trial({loads:{basis:"supply and return only",supplyCfm:110,returnCfm:80}}).holds.includes("balance_incomplete"));
});
test("a work point with a substantially open boundary carries its area exactly once",()=>{
  const base={...office,ceilingStatus:"unknown",ceilings:undefined,doors:[]};
  const hall={...base,id:"h",name:"Hall",ringsFt:[[[0,0],[20,0],[20,10],[14,10],[14,7],[6,7],[6,10],[0,10]]]};
  const bay={...base,id:"w",name:"Staff station",ringsFt:[ring(6,7,8,3)],
    connection:{id:"h",peerName:"Hall",openLengthFt:14,kind:"room_separator",ref:"separator"}};
  const [x,y]=batch([hall,bay]);
  assert.equal(y.status,"shared");assert.equal(y.countedIn,"h");assert.equal(y.accountedCfm,24);
  assert.equal(x.devices[0].cfm,200);assert.equal(x.sharedBays.length,1);
  assert.equal(batch([hall,{...bay,floorFt:40}])[1].devices.length,2);
  assert.equal(batch([hall,{...bay,connection:undefined}])[1].devices.length,2);
  assert.equal(batch([hall,{...bay,connection:{...bay.connection,openLengthFt:22}}])[1].devices.length,2);
});
test("air service follows individual streams with an explicit transfer review",()=>{
  const x=trial({name:"EVS",loads:{basis:"air plan",exhaustCfm:85}});
  assert.deepEqual(x.devices.map((d:any)=>d.role),["exhaust"]);
  assert.equal(x.transfer.evidence,"only_observed");
  assert.equal(x.transfer.check,"identify_incoming_path");
  const prompt={name:"Janitor closet",service:{use:"exhaust_only",ref:"consultant"},
    loads:{basis:"balance",exhaustCfm:90}};
  const y=trial(prompt);
  assert.ok(!y.holds.includes("balance_incomplete"));
  assert.equal(y.transfer.evidence,"service_brief");
  assert.equal(y.transfer.check,"identify_incoming_path");
  const split=trial({name:"Clean Supply",loads:supplied(610,0,0)});
  assert.deepEqual(split.devices.map((d:any)=>[d.role,d.cfm]),[["supply",305],["supply",305]]);
  assert.equal(split.transfer.evidence,"balance");
  assert.equal(split.transfer.check,"identify_outgoing_path");
  const clean={name:"Clean supply",ringsFt:[ring(0,0,8,8)]};
  assert.equal(trial(clean).transfer.evidence,"assumption");
  assert.equal(trial({...clean,policy:{compactCleanFt2:0}}).devices.length,2);
  assert.equal(trial({...clean,department:"Sterile compounding"}).status,"held");
  assert.deepEqual(trial({...clean,name:"EVS",loads:supplied(75,0,105)}).devices.map((d:any)=>d.role),["supply","exhaust"]);
});
test("a generic small anteroom needs specific service intent, never transfer an isolation duty by label",()=>{
  const a={name:"Ante room",ringsFt:[ring(0,0,8,8)]};
  assert.equal(trial(a).status,"held");
  const go={...a,service:{use:"supply_only",ref:"general entry, scheme notes"}};
  assert.equal(trial(go).devices.length,1);
  assert.equal(trial({...a,loads:supplied(75,0)}).transfer.evidence,"balance");
  for(const name of ["AII Ante room","Isolation ante","Sterile compounding Ante","OR 2"]){
    assert.equal(trial({...go,name,loads:supplied(75,0)}).status,"held");
  }
});
test("department names do not turn an EVS office into a janitor closet",()=>{
  assert.equal(trial({name:"EVS office"}).devices[1].role,"return");
  assert.equal(trial({name:"Housekeeping work room"}).status,"held");
  assert.equal(trial({name:"Housekeeping closet"}).devices[0].role,"exhaust");
});
test("the same hospital function vocabulary works for abbreviated spaces and unit prefixes",()=>{
  for(const name of ["Pediatric T/SH","T SH ACC","W.C. 2","Patient shower (accessible)"])
    assert.equal(trial({name}).devices[0].role,"exhaust");
  for(const name of ["CCU Corr","Workstation","Nurse stn","Multi Purpose","Chief OFC",
    "EQ STOR","Touch down"]){
    const room=trial({name});
    assert.equal(room.use,"ordinary",name);
  }
  assert.equal(trial({name:"Soiled Hold"}).use,"supply_exhaust");
  const vent=trial({name:"PAT T/SH ISO"});
  assert.ok(vent.holds.includes("verify_isolation_suite_air_balance"));
  const suite=trial({name:"CCU Patient RM",anchors:[{id:"bed",kind:"bed",xyFt:[10,6]}]});
  assert.ok(suite.holds.includes("clinical_review_bed_clearance_throw_pressure_and_ventilation"));
  const [x,y]=suite.devices[0].positionFt;
  assert.ok(Math.hypot(x-10,y-6)>3.5);
  assert.equal(trial({name:"PICU PATIENT RM (AIIR)"}).status,"held");
  assert.equal(trial({name:"ICU PATIENT RM ISO"}).status,"held");
  assert.equal(trial({name:"ICU Patient RM"}).use,"patient");
});
test("an optional gross grille velocity can reserve a schedule row but never certify an assembly",()=>{
  const options=[6,8,10].map(w=>({mark:"X"+w,typeId:null,role:"exhaust",mount:"ceiling",product:"Test fixed grille",
    style:"fixed_blade",faceIn:[w,w],moduleIn:[w,w],neckIn:[w,w],flags:["verify_module"],ref:"schedule"}));
  const values={name:"Janitor",loads:supplied(0,0,180),catalog:options};
  const unknown=trial(values).devices[0];
  assert.equal(unknown.mark,null);assert.deepEqual(unknown.moduleIn,[24,24]);
  const trialPolicy={grilleScreen:{grossFpm:500,ref:"Design screen"}};
  const est=trial({...values,policy:trialPolicy}).devices[0];
  assert.equal(est.mark,"X8");assert.equal(est.grilleScreen.grossFpm,405);
  assert.equal(est.acoustic.status,"missing");assert.equal(est.typeId,null);
  assert.deepEqual(est.moduleIn,[24,24]);
  assert.ok(est.checks.includes("geometric_allowance_only"));
  const high={...values,loads:supplied(0,0,1000)};
  const screened=trial({...high,policy:trialPolicy});
  assert.deepEqual(screened.devices.map((d:any)=>d.cfm),[500,500]);
  assert.equal(screened.devices.length,trial(high).devices.length);
  assert.ok(screened.devices.every((d:any)=>d.mark===null));
});
test("a rounded near-touch cannot overlap a measured obstacle",()=>{
  const light={id:"l",kind:"light",boxFt:[[8,7-.000005,28],[12,10,31]]};
  const xy=trial({obstacles:[light]}).devices[0].positionFt;
  assert.ok(xy[1]+1<=light.boxFt[0][1]+1e-8);
});
test("paired supply and exhaust split a clear ceiling even without a specified distance",()=>{
  const pair=(p:Record<string,unknown>)=>trial({loads:supplied(110,0,135),doors:[],...p});
  const r=pair({name:"Soiled Utility",anchors:[{id:"T",kind:"toilet",xyFt:[2,6]}]});
  const [s,e]=r.devices;
  assert.equal(r.proposed,2);
  assert.ok(Math.hypot(s.positionFt[0]-e.positionFt[0],s.positionFt[1]-e.positionFt[1])>=4);
  assert.ok(e.positionFt[0]<s.positionFt[0]);
  assert.ok(s.positionFt[2]===29&&e.positionFt[2]===29);
  // The only two free tiles touch. Keep both verified sites.
  const area=ring(0,0,4,2);
  const small=pair({ringsFt:[area],ceilings:[{id:"c",kind:"act",ringsFt:[area],zFt:29,
    grid:{originFt:[1,1],pitchIn:[24,24],angleDeg:0,ref:"RCP"}}]});
  assert.equal(small.proposed,2);
  assert.deepEqual(small.devices.map((v:any)=>v.positionFt[0]).sort(),[1,3]);
});
test("examine the second clear strip for multiple returns without exceeding an explicit margin",()=>{
  const a=ring(0,0,4.2,17.2);
  const example={ringsFt:[a],ceilings:[{id:"c",kind:"hard",ringsFt:[a],zFt:29}],
    loads:supplied(0,980),doors:[],
    obstacles:[{id:"L",kind:"light",boxFt:[[0,2.14,28],[4.2,10.2,30]]}]};
  const pair=trial(example);
  const low=pair.devices.find((v:any)=>v.positionFt[1]<2);
  assert.ok(low&&low.checks.includes("verify_edge_and_trim"));
  assert.ok(pair.devices.some((v:any)=>v.positionFt[1]>11));
  const margin=trial({...example,policy:{marginIn:2}});
  assert.ok(margin.devices.every((v:any)=>!v.positionFt||v.positionFt[1]>11));
});
test("keep room for both footprints and prefer primary exhaust if the other duty cannot fit",()=>{
  const tight=(width:number)=>trial({name:"Public toilet",ringsFt:[ring(0,0,width,2.25)],
    doors:[],ceilings:undefined,ceilingStatus:"unknown"});
  const pair=tight(4.25);
  assert.equal(pair.proposed,2);
  assert.ok(Math.abs(pair.devices[0].positionFt[0]-pair.devices[1].positionFt[0])>=2);
  const one=tight(3);
  assert.equal(one.proposed,1);
  assert.equal(one.devices.find((d:any)=>d.positionFt).role,"exhaust");
  assert.ok(one.holds.includes("no_clear_supply_footprint"));
  assert.ok(one.holds.includes("room_balance_required"));
});
test("net differences require all streams and an actual balance, not assumed zeros",()=>{
  assert.deepEqual(trial({loads:supplied(510,330,55)}).transfer,{netCfm:125,evidence:"balance",check:"identify_outgoing_path"});
  assert.equal(trial({loads:supplied(120,0,200)}).transfer.netCfm,-80);
  assert.equal(trial({loads:{basis:"partial",supplyCfm:380,returnCfm:200}}).transfer,undefined);
  assert.ok(trial({loads:supplied(900,900)}).holds.includes("confirm_high_intensity_and_special_devices"));
});
test("abbreviated isolation cannot become an ordinary room or an inferred entry allowance",()=>{
  const service={use:"supply_only",ref:"generic early estimate"};
  for(const name of ["ISO EXAM ROOM","ISO PATIENT RM","ISO ANTE","ISO 1","I.S.O. exam",
    "ISO2 exam","AIIR03","A.I.I. ANTE","PREP ISO"]){
    for(const s of [service,{...service,basis:"inferred"}]){
      const row=trial({name,service:s});
      assert.equal(row.status,"held",name);
      assert.equal(row.devices.length,0,name);
    }
  }
  assert.equal(trial({name:"ANTE",department:"ISO suite",service}).status,"held");
  assert.equal(trial({name:"PAT T/SH ISO",service}).status,"held");
  const wet=trial({name:"PAT T/SH ISO"});
  assert.deepEqual(wet.devices.map((d:any)=>d.role),["exhaust"]);
  assert.ok(wet.holds.includes("verify_isolation_suite_air_balance"));
  assert.equal(trial({name:"Visitor passageway"}).use,"ordinary");
});
test("check an explicit service brief against each supplied positive or zero",()=>{
  const conflicts=[
    ["supply_exhaust",supplied(0,0,125)],["supply_exhaust",supplied(105,0,0)],
    ["supply_exhaust",supplied(125,50,50)],["supply_only",supplied(0,0,0)],
    ["supply_only",supplied(125,50,0)],["exhaust_only",supplied(0,60,120)],
    ["exhaust_only",supplied(10,0,80)],["ordinary",supplied(150,0,150)]
  ] as const;
  for(const [use,loads]of conflicts){
    const r=trial({service:{use,ref:"project use"},loads});
    assert.ok(r.holds.includes("resolve_service_and_balance"),use);
    assert.deepEqual(r.devices.map((d:any)=>d.cfm),[loads.supplyCfm,loads.returnCfm,loads.exhaustCfm].filter(v=>v>0));
  }
  const partial=trial({service:{use:"supply_exhaust",ref:"project use"},loads:{basis:"partial",exhaustCfm:80}});
  assert.ok(partial.holds.includes("balance_incomplete"));
  assert.ok(!partial.holds.includes("resolve_service_and_balance"));
  const excluded=trial({service:{use:"exclude",ref:"earlier scheme"},loads:supplied(100,0)});
  assert.equal(excluded.status,"held");assert.ok(excluded.holds.includes("resolve_exclusion_with_positive_balance"));
});
test("bounded room-use inference never completes a partial balance or changes known service",()=>{
  const name="Observation bay";
  const service={use:"supply_only",basis:"inferred",ref:"Provisional open bay. Check partition, return and clinical brief."};
  assert.equal(trial({name}).use,"unknown");
  const r=trial({name,service});
  assert.deepEqual(r.devices.map((d:any)=>[d.role,d.cfm]),[["supply",240]]);
  assert.equal(r.transfer.evidence,"assumption");
  for(const h of ["confirm_inferred_service","verify_air_transfer_and_pressure","review_patient_bay_air_pattern_pressure_and_transfer"])
    assert.ok(r.holds.includes(h));
  const load=trial({name,service,loads:{supplyCfm:125,basis:"only S recorded"}});
  assert.equal(load.transfer.evidence,"only_observed");
  assert.ok(load.holds.includes("balance_incomplete"));
  assert.ok(load.holds.includes("inference_not_applied"));assert.equal(load.service,null);
  assert.equal(trial({name:"ANTE",service}).status,"held");
  assert.equal(trial({name:"EVS",service}).use,"exhaust_only");
  assert.throws(()=>trial({name,service:{...service,use:"exclude"}}));
  assert.match(designStudyGuidance("position air devices",true),/inferred/);
});
test("distribution limits also apply to rated grilles and preserve every fraction of flow",()=>{
  const a=trial({loads:supplied(550,2200)});
  const ret=a.devices.filter((d:any)=>d.role==="return");
  assert.deepEqual(ret.map((d:any)=>d.cfm),[550,550,550,550]);
  assert.ok(ret.every((d:any)=>d.grillePlan.limitCfm===600&&!d.typeId&&d.checks.includes("evaluate_larger_inlet")));
  const b=trial({name:"Utility",loads:supplied(0,0,1525)});
  assert.deepEqual(b.devices.map((d:any)=>d.cfm),[508.34,508.33,508.33]);
  const large={typeId:"t",mark:"Grille",product:"Selected fixed grille",role:"return",mount:"ceiling",
    style:"fixed_blade",ref:"catalog",neckIn:[20,20],faceIn:[24,24],moduleIn:[24,24],maxCfm:1600};
  const known=trial({catalog:[large],loads:supplied(0,1320)});
  assert.deepEqual(known.devices.map((d:any)=>d.cfm),[440,440,440]);
  assert.ok(known.devices.every((d:any)=>d.typeId==="t"&&d.grillePlan.limitCfm===600));
  const policy={grillePlan:{limitCfm:750,ref:"project basis"}};
  const limited=trial({catalog:[large],policy,loads:supplied(0,1320)});
  assert.deepEqual(limited.devices.map((d:any)=>d.cfm),[660,660]);
  assert.ok(limited.devices.every((d:any)=>d.grillePlan.ref==="project basis"));
  assert.throws(()=>trial({policy:{grillePlan:{limitCfm:0,ref:"test"}}}));
  assert.throws(()=>trial({policy:{grillePlan:{limitCfm:801,ref:"test"}}}));
  assert.throws(()=>trial({policy:{supplyLimitCfm:401}}));
  assert.equal(trial({loads:supplied(0,600)}).devices.length,1);
  const edge=trial({loads:supplied(0,600.01)});
  assert.deepEqual(edge.devices.map((d:any)=>d.cfm),[300.01,300]);
  const cap=trial({policy:{grillePlan:{limitCfm:800,ref:"project"}},loads:supplied(400.01,1600.01)});
  assert.deepEqual(cap.devices.map((d:any)=>d.cfm),[200.01,200,533.34,533.34,533.33]);
});
test("sizing for flow above the ordinary range prefers a larger inlet without losing acoustic evidence",()=>{
  const grille={typeId:"a",mark:"A",product:"Grille",role:"return",mount:"ceiling",
    style:"fixed_blade",ref:"catalog",neckIn:[12,12],faceIn:[24,24],moduleIn:[24,24],maxCfm:600,
    performance:{ref:"Test",points:[{cfm:400,nc:15},{cfm:550,nc:21}]}};
  const larger={...grille,typeId:"b",mark:"B",neckIn:[14,14],maxCfm:900};
  const one=(c:number,t:unknown)=>trial({catalog:[grille,t],loads:supplied(0,c)}).devices[0];
  assert.equal(one(400,larger).mark,"A");
  const d=one(550,larger);
  assert.equal(d.mark,"B");assert.equal(d.grillePlan.largerInlet,"preferred");
  assert.equal(d.acoustic.status,"exact");
  for(const t of [{...larger,performance:undefined},{...larger,minCfm:600},
    {...larger,performance:{ref:"Test",points:[{cfm:550,nc:34}]}}]){
    const a=one(550,t);assert.equal(a.mark,"A");
    assert.equal(a.grillePlan.largerInlet,"verify_alternative");
  }
});
test("a quieter sample cannot override the scheduled minimum or a missing frame allowance",()=>{
  const base={typeId:"a",mark:"A",product:"Grille",role:"return",mount:"ceiling",style:"fixed_blade",
    ref:"datasheet",neckIn:[12,12],faceIn:[24,24],moduleIn:[24,24],minCfm:410,maxCfm:540,
    performance:{ref:"sample",points:[{cfm:380,nc:13},{cfm:528,nc:19}]}};
  const valid={...base,typeId:"b",mark:"B",neckIn:[16,16],minCfm:100,maxCfm:945,performance:undefined};
  const q=(n:number,catalog:unknown[])=>trial({catalog,loads:supplied(0,n)});
  const within=q(405,[base,valid]);
  assert.equal(within.devices[0].mark,"B");
  assert.equal(within.devices[0].acoustic.status,"missing");
  const minimum=q(819.99,[base]);
  assert.ok(minimum.holds.includes("below_return_minimum"));
  assert.ok(minimum.devices.every((d:any)=>!d.typeId));
  const zeroMargin={...valid,typeId:"c",mark:"C",neckIn:[24,12],maxCfm:1000};
  assert.equal(q(510,[valid,zeroMargin]).devices[0].mark,"B");
  const unknown=q(510,[zeroMargin]);
  assert.ok(unknown.holds.includes("verify_return_frame_and_adapter"));
  assert.equal(unknown.devices[0].mark,null);
  const confirmed=q(510,[{...zeroMargin,moduleIn:[25.75,24]}]);
  assert.deepEqual(confirmed.devices[0].moduleIn,[25.75,24]);
  assert.equal(confirmed.devices[0].mark,"C");
});
test("rough paired service reserves grille quantity without inventing a balance or overriding a one-sided service",()=>{
  const large={ringsFt:[ring(0,0,40,35)],ceilingStatus:"unknown",ceilings:[]};
  const a=trial(large);
  const ret=a.devices.filter((d:any)=>d.role==="return");
  assert.equal(ret.length,3);
  assert.ok(ret.every((d:any)=>d.cfm===null&&d.grillePlan.quantityBasis==="estimated_supply"&&
    d.checks.includes("verify_grille_count")));
  const suppliedOnly=trial({...large,loads:{basis:"partial",supplyCfm:1400}});
  assert.ok(suppliedOnly.holds.includes("balance_incomplete"));
  assert.ok(suppliedOnly.devices.every((d:any)=>d.role==="supply"));
  assert.equal(trial({name:"Janitor closet"}).devices[0].cfm,null);
});
test("final connection preferences apply by service and never assert flex is allowed by default",()=>{
  const rules={return:{flex:"permitted",maxFlexFt:4,ref:"A"},exhaust:{flex:"rigid_required",ref:"B"}};
  const p=trial({policy:{finalConnections:rules},loads:supplied(350,280,70)});
  assert.deepEqual(p.finalConnections.map((d:any)=>[d.role,d.preference,d.maxFlexFt]),[
    ["supply","short_flex_if_permitted",6],["return","short_flex",4],["exhaust","rigid_per_detail",0]]);
  assert.match(designStudyGuidance("Lay out supply diffusers",true),/6 ft/);
  for(const entry of [{...rules.return,maxFlexFt:7},{...rules.exhaust,maxFlexFt:2},{...rules.return,ref:" "}])
    assert.throws(()=>trial({policy:{finalConnections:{return:entry}}}));
});
test("an unrepresented stream leaves the rest of the proposal partial",()=>{
  const r=trial({loads:supplied(6500,5900),ringsFt:[ring(0,0,100,80)],ceilingStatus:"unknown",ceilings:[]});
  assert.ok(r.holds.includes("subdivide_supply_area"));
  assert.equal(r.status,"partial");assert.equal(r.proposed,10);
  assert.equal(r.devices.reduce((n:number,d:any)=>n+Math.round(d.cfm*100),0),590000);
  assert.ok(r.devices.every((d:any)=>d.role==="return"&&d.cfm<=600));
  const held=trial({name:"ISO exam",existingAirIds:["linked:9"]});
  assert.ok(held.holds.includes("check_existing_air_terminals"));
  assert.deepEqual(held.existingAirIds,["linked:9"]);
});
