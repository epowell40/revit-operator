import assert from "node:assert/strict";
import test from "node:test";
import { airFromReads } from "../src/design/air_input.js";
import { expandDesignSurvey } from "../src/design/survey.js";
import { analyzeDesignStudy,designStudyGuidance } from "../src/design/study.js";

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
