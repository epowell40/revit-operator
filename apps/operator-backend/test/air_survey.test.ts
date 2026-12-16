import assert from "node:assert/strict";
import test from "node:test";
import { airFromReads } from "../src/design/air_input.js";
import { expandDesignSurvey } from "../src/design/survey.js";
import { analyzeDesignStudy,designStudyGuidance } from "../src/design/study.js";

test("runout reads actual native flow, reciprocal ports and round geometry on a bounded current page",()=>{
  const q={step:"air_runouts",target_revit_year:"2024",source:0,level:5,phase:2};
  const {source}=expandDesignSurvey(q);
  for(const field of ["RBS_DUCT_FLOW_PARAM","UnitTypeId.CubicFeetPerMinute","SpecTypeId.AirFlow",
    "ConnectorProfileType.Round","24*port.Radius","b.IsConnectedTo(c)","Current(b.Owner,ph)",
    "Transition","unlocatedInSource","Limit=20","operator.air-runouts.v1"])assert.ok(source.includes(field),field);
  assert.match(expandDesignSurvey({...q,limit:4,offset:8,band_ft:[30,44]}).source,/Offset=8, Limit=4/);
  for(const patch of [{limit:21},{page:1},{element_ids:[23]},{band_ft:[44,30]}])
    assert.throws(()=>expandDesignSurvey({...q,...patch}));
  assert.match((analyzeDesignStudy({method:"air_runout"}) as any).retainedSurvey,/air_runouts/);
});

test("enumerate terminals by level then trace only explicitly selected physical HVAC ports",()=>{
  const q={step:"air_devices",target_revit_year:"2024",source:0,level:5,phase:2};
  const inventory=expandDesignSurvey(q);
  assert.match(inventory.source,/OST_DuctTerminal/);
  assert.match(inventory.source,/noLevelInSource/);
  assert.match(inventory.source,/Limit=32/);
  assert.match(inventory.source,/Current\(e,phase\)/);
  const band=expandDesignSurvey({...q,band_ft:[-4,9]});
  assert.match(band.source,/height>=-4d&&height<9d/);
  assert.match(band.source,/INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM/);
  assert.match(band.source,/typeRemarks/);
  const walk={...q,step:"air_branch",element_ids:[562,21]};
  for(const year of ["2023","2024","2025","2026","2027"]){
    const r=expandDesignSurvey({...walk,target_revit_year:year});
    assert.equal(r.mode,"read");
    assert.match(r.source,/long\[\] targets=\{562L,21L\}/);
    assert.match(r.source,/DomainHvac/);
    assert.match(r.source,/IsConnectedTo/);
    assert.match(r.source,/ConnectorType.Curve/);
    assert.doesNotMatch(r.source,/Transaction|\.ConnectTo\(|\.Set\(/);
    assert.match(r.source,year==="2023"?/id.IntegerValue/:/id.Value/);
  }
  for(const input of [{...q,element_ids:[1]},{...q,limit:49},{...q,band_ft:[4,1]},{...q,band_ft:[1,102]},{...walk,element_ids:undefined},
    {...walk,element_ids:[3,3]},{...walk,element_ids:[1,2,3,4,5,6,7]},{...walk,page:9},{...walk,offset:1},
    {...walk,source:undefined},{...walk,phase:0},{...walk,element_ids:[2**32],target_revit_year:"2023"}])
    assert.throws(()=>expandDesignSurvey(input));
  const doc:any=analyzeDesignStudy({method:"air_balance"});
  assert.match(doc.retainedSurvey,/air_branch/);
  assert.match(designStudyGuidance("Check all supply diffusers for manual balancing dampers",true),/air_balance/);
});

test("only complete HVAC flex spans report the model length, never the connector chord",()=>{
  for(const target_revit_year of ["2023","2024","2025","2026","2027"]){
    const q={target_revit_year,source:0,level:5,phase:2};
    const air=expandDesignSurvey({...q,step:"air_branch",element_ids:[1]}).source;
    assert.match(air,/kind=="duct"&&curve!=null&&curve\.Curve is Line\)length=N\(curve\.Curve\.Length\)/);
    assert.match(air,/portGap\|=incomplete/);
    const flex=air.slice(air.indexOf('if(kind=="flex"'),air.indexOf('return "["+Key(e.Id)'));
    assert.match(flex,/!incomplete&&!portGap&&ports\.Count==2&&e is Autodesk\.Revit\.DB\.Mechanical\.FlexDuct/);
    assert.match(flex,/get_Parameter\(BuiltInParameter\.CURVE_ELEM_LENGTH\)/);
    assert.match(flex,/p!=null&&p\.HasValue&&p\.StorageType==StorageType\.Double/);
    assert.match(flex,/p\.Definition\.GetDataType\(\)==SpecTypeId\.Length/);
    assert.match(flex,/feet=p\.AsDouble\(\);\s*if\(feet>0&&feet<=1000000\)length=/);
    assert.match(flex,/catch\{length="null";\}/);
    assert.doesNotMatch(flex,/DistanceTo|Origin|\.Curve|AsValueString/);
    const pipe=expandDesignSurvey({...q,step:"pipe_branch",anchor_id:11,port_id:0,service:"cold"}).source;
    assert.doesNotMatch(pipe,/CURVE_ELEM_LENGTH|portGap|Mechanical\.FlexDuct/);
  }
  const port=(id:number,peer:number,x:number)=>[id,[[peer,1]],[x,0,0],"","SupplyAir",0];
  for(const length of [5.25,null]){
    const packet={schema:"operator.air-branch.v1",source:0,level:5,phase:2,bandFt:null,terminalIds:[1],
      count:3,page:1,pages:1,stamp:1,cut:false,nodes:[
        [1,"terminal",11,"Diffuser","A","","","",null,0,[port(1,2,0)],""],
        [2,"flex",12,"Flex","B","","","",length,0,[port(1,1,0),port(2,3,3)],""],
        [3,"equipment",13,"Fan","C","","","",null,0,[[1,[[2,2]],[3,0,0],"","SupplyAir",0]],""]
      ]};
    const node=airFromReads([packet],{}).input.items[0].nodes[1];
    assert.equal(node.kind,"flex");
    assert.equal(node.lengthFt,length);
  }
});

test("luminaire survey checks type identity without following a named file or assuming a photometric center",()=>{
  const q={step:"light_types",target_revit_year:"2024",source:0,level:5,phase:2};
  const types=expandDesignSurvey(q);
  assert.match(types.source,/PhotometricWebLightDistribution/);
  assert.match(types.source,/FBX_LIGHT_PHOTOMETRIC_FILE_CACHE/);
  assert.doesNotMatch(types.source,/System.IO|File\.Read|Transaction|\.GetType\(/);
  assert.match(types.source,/basis is Autodesk\.Revit\.DB\.Lighting\.InitialFluxIntensity/);
  const list=expandDesignSurvey({...q,step:"light_instances",band_ft:[10,23],offset:7,limit:32});
  assert.match(list.source,/Offset=7, Limit=32/);
  assert.match(list.source,/insertionFt/);
  assert.match(list.source,/height>=10d&&height<23d/);
  for(const patch of [{limit:13},{step:"light_instances",limit:49},{element_ids:[1]},{band_ft:[16,14]},{page:1}])
    assert.throws(()=>expandDesignSurvey({...q,...patch}));
});

test("bind reviewed damper families to source and actual type IDs in the current branch read",()=>{
  const port=(p:number,id:number,peer:number)=>[p,[[id,peer]],null,"","",0];
  const data={schema:"operator.air-branch.v1",source:7,level:3,phase:5,bandFt:null,terminalIds:[1],count:3,page:1,pages:1,stamp:2,cut:false,
    nodes:[
      [1,"terminal",11,"Diffuser","A","","","",null,0,[port(1,2,1)],"OBD"],
      [2,"fitting",12,"Round volume damper","VD","","","Union",null,0,[port(1,1,1),port(2,3,4)],""],
      [3,"equipment",13,"Fan","A","","","",null,0,[port(4,2,2)],""]
    ]};
  const approved={source:7,typeId:12,role:"manual",ref:"Verified manual fitting"};
  const execute=(values:unknown[])=>{
    const answer=analyzeDesignStudy(airFromReads([data],{confirmedTypes:values,readFaceRemarks:true}).input);
    assert.ok("rows" in answer);
    return answer.rows[0] as ReturnType<typeof import("../src/balancing/index.js").evaluateBalancing>;
  };
  const result=execute([approved]);
  assert.equal(result.summary.localProvision,1);
  assert.equal(result.summary.bothManualAndFace,1);
  assert.equal(result.terminals[0].status,"manual");
  for(const change of [{typeId:11},{typeId:100},{source:0},{role:"guess"},{ref:"  "}]){
    assert.throws(()=>execute([{...approved,...change}]));
  }
  assert.throws(()=>execute([approved,approved]));
  data.nodes[1][9]=1;
  assert.throws(()=>execute([approved]));
});
