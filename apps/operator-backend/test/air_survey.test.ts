import assert from "node:assert/strict";
import test from "node:test";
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
  assert.doesNotMatch(types.source,/System.IO|File\.Read|Transaction/);
  const list=expandDesignSurvey({...q,step:"light_instances",band_ft:[10,23],offset:7,limit:32});
  assert.match(list.source,/Offset=7, Limit=32/);
  assert.match(list.source,/insertionFt/);
  assert.match(list.source,/height>=10d&&height<23d/);
  for(const patch of [{limit:13},{step:"light_instances",limit:49},{element_ids:[1]},{band_ft:[16,14]},{page:1}])
    assert.throws(()=>expandDesignSurvey({...q,...patch}));
});
