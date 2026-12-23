import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import {DESIGN_SURVEY_TOOL,expandDesignSurvey} from "../src/design/survey.js";
import {ductOffsetsSurvey} from "../src/design/duct_offsets.js";

const base={target_revit_year:"2024",step:"duct_offsets",source:0,phase:3,level:55};

test("a transition survey is a host read with a bounded, paged list of geometry exceptions",()=>{
  assert.match(DESIGN_SURVEY_TOOL.description,/duct_offsets:.+phase.+band_ft.+element_ids.+offset/);
  const valid=new Ajv({strict:false}).compile(DESIGN_SURVEY_TOOL.inputSchema);
  for(const target_revit_year of ["2023","2024","2025","2026","2027"]){
    const q={...base,target_revit_year};
    assert.ok(valid(q));
    const report=expandDesignSurvey(q);
    assert.equal(report.mode,"read");
    assert.deepEqual(report.native_program,{entry_type:"OperatorDesignSurvey",deadline_ms:10000});
    assert.deepEqual(report,ductOffsetsSurvey(q));
    assert.equal(report.target_revit_year,target_revit_year);
    const s=report.source;
    assert.match(s,/Id\(3L\).+Id\(55L\)/);
    assert.match(s,/OfCategory\(BuiltInCategory\.OST_DuctFitting\)/);
    assert.match(s,/Key\(e.LevelId\)!=Key\(level\)/);
    assert.ok(s.includes(target_revit_year==="2023"?"id.IntegerValue":"id.Value"));
    assert.doesNotMatch(s,/GetLinkDocument|LookupParameter|Transaction|\.Set\(|Regenerate|System\.(?:IO|Net|Reflection)/);
    assert.ok(Buffer.byteLength(s)<16000);
    assert.match(s,/ElementOnPhaseStatus\.New.+ElementOnPhaseStatus\.Existing/);
    assert.match(s,/m\.PartType!=PartType\.Transition/);
    assert.match(s,/\.Skip\(offset\)\.Take\(32\)/);
    assert.match(s,/Nonpositive gap does not confirm overlap/);
  }
});

test("an ID filter never expands to the whole floor and a height band supersedes level membership",()=>{
  const q={...base,element_ids:[24,89,2147483648],offset:32,band_ft:[-4.5,8.125]};
  const s=expandDesignSurvey(q).source;
  assert.ok(s.includes("Id(24L),Id(89L),Id(2147483648L)"));
  assert.doesNotMatch(s,/FilteredElementCollector|Key\(e\.LevelId\)/);
  assert.match(s,/offset=32;/);
  assert.ok(s.includes("loc.Point.Z<-4.5d||loc.Point.Z>=8.125d"));
  assert.match(s,/ends\.Count!=2/);
  assert.match(s,/ConnectorType\.End/);
  assert.match(s,/Domain\.DomainHvac/);
});

test("reject wrong scopes and malformed or ambiguous transition requests before issuing a survey",()=>{
  const ids=Array.from({length:64},(_,i)=>i+101);
  assert.doesNotThrow(()=>expandDesignSurvey({...base,element_ids:ids}));
  for(const patch of [
    {source:1},{source:undefined},{level:0},{level:3},{phase:undefined},{phase:"2"},{offset:-2},{offset:1.25},
    {band_ft:[1,1]},{band_ft:[2,1]},{band_ft:[NaN,19]},{band_ft:[-1,Infinity]},
    {element_ids:[0]},{element_ids:[]},{element_ids:[1,1]},{element_ids:[55]},{element_ids:[3,7]},
    {element_ids:[...ids,4000]},{element_ids:[Number.MAX_SAFE_INTEGER+1]},
    {target_revit_year:"2023",level:2147483648},{target_revit_year:"2023",element_ids:[2147483648]},
    {owner_pairs:[[91,76]]},{focus:"all"},{main_ids:[11]},{limit:2},{room_ids:[23]},{unknown:true}
  ])assert.throws(()=>expandDesignSurvey({...base,...patch}),/duct_offsets/);
});
