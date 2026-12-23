import assert from "node:assert/strict";
import test from "node:test";
import {observationHints} from "../src/assignments/observation_hints.js";
import Ajv from "ajv";
import {DESIGN_SURVEY_TOOL,expandDesignSurvey} from "../src/design/survey.js";
import {flexGeometrySurvey} from "../src/design/flex_geometry.js";

const base={target_revit_year:"2024",step:"flex_geometry",source:0,phase:3,level:55};

test("a flex survey is a host read with a bounded, paged list of body exceptions",()=>{
  assert.match(DESIGN_SURVEY_TOOL.description,/flex_geometry:.+phase.+band_ft.+element_ids.+offset/);
  const valid=new Ajv({strict:false}).compile(DESIGN_SURVEY_TOOL.inputSchema);
  assert.ok(Buffer.byteLength(JSON.stringify(DESIGN_SURVEY_TOOL))<=24*1024);
  for(const target_revit_year of ["2023","2024","2025","2026","2027"]){
    const q={...base,target_revit_year};
    assert.ok(valid(q));
    const report=expandDesignSurvey(q);
    assert.equal(report.mode,"read");
    assert.deepEqual(report.native_program,{entry_type:"OperatorDesignSurvey",deadline_ms:10000});
    assert.deepEqual(report,flexGeometrySurvey(q));
    assert.equal(report.target_revit_year,target_revit_year);
    const s=report.source;
    assert.match(s,/Id\(3L\).+Id\(55L\)/);
    assert.ok(s.includes("BuiltInCategory.OST_FlexDuctCurves"));
    assert.ok(s.includes(target_revit_year==="2023"?"id.IntegerValue":"id.Value"));
    assert.match(s,/Key\(f\.LevelId\)!=Key\(level\)/);
    assert.match(s,/new Options\{DetailLevel=ViewDetailLevel.Fine\}/);
    assert.match(s,/get_BoundingBox\(null\)/);
    assert.match(s,/if\(body\.unsure.*unknown/);
    assert.match(s,/body\.volume<=1e-9.*no_solid/);
    assert.match(s,/Gap\(c,box,false\)>\.25.*short_body/);
    assert.match(s,/Gap\(c,box,true\)>\.25.*check_end/);
    assert.match(s,/runs\.Skip\(offset\)\.Take\(128\)/);
    assert.doesNotMatch(s,/ActiveView|GetLinkDocument|LookupParameter|Transaction|\.Set\(|Regenerate|System\.(?:IO|Net|Reflection)/);
    assert.ok(Buffer.byteLength(s)<16384);
  }
});

test("flex selection and lower-end band use actual host IDs without view filters",()=>{
  const q={...base,element_ids:[24,89,2147483648],offset:1,band_ft:[-4.5,8.125]};
  const s=expandDesignSurvey(q).source;
  assert.ok(s.includes("Id(24L),Id(89L),Id(2147483648L)"));
  assert.doesNotMatch(s,/FilteredElementCollector|Key\(f\.LevelId\)/);
  assert.ok(s.includes("Math.Min(a[0].Z,a[a.Count-1].Z)"));
  assert.ok(s.includes("z<-4.5d||z>=8.125d"));
  assert.match(s,/offset=1;/);
});

test("a missing flex body is a separate question from plan visibility and continuity",()=>{
  for(const request of ["Our flex ducts disappear from the drawing.","Check the flexible duct.","Inspect flex runouts at the grilles.","Ductwork to the supply diffusers needs to connect."]){
    assert.match(observationHints(request,"apply").join(" "),/flex_geometry/);
  }
  for(const request of ["Print only these flex ducts","Cost for a flex office","Review flexible coupling","Count only flex ducts"]){
    assert.doesNotMatch(observationHints(request,"read").join(" "),/flex_geometry/);
  }
});

test("reject wrong scopes and malformed or ambiguous flex requests before issuing a survey",()=>{
  const ids=Array.from({length:64},(_,i)=>i+101);
  assert.doesNotThrow(()=>expandDesignSurvey({...base,element_ids:ids}));
  for(const patch of [
    {source:1},{source:undefined},{level:0},{level:3},{phase:undefined},{phase:"2"},{offset:-2},{offset:1.25},
    {band_ft:[1,1]},{band_ft:[2,1]},{band_ft:[NaN,19]},{band_ft:[-1,Infinity]},
    {element_ids:[0]},{element_ids:[]},{element_ids:[1,1]},{element_ids:[55]},{element_ids:[3,7]},
    {element_ids:[...ids,4000]},{element_ids:[Number.MAX_SAFE_INTEGER+1]},
    {target_revit_year:"2023",level:2147483648},{target_revit_year:"2023",element_ids:[2147483648]},
    {owner_pairs:[[91,76]]},{focus:"all"},{main_ids:[11]},{limit:0},{limit:129},{limit:2.1},{limit:"48"},{limit:-1},{room_ids:[23]},{unknown:true}
  ])assert.throws(()=>expandDesignSurvey({...base,...patch}),/flex_geometry/);
});

test("smaller flex inspections page after stable filtering and keep the same inspection ceiling",()=>{
  const valid=new Ajv({strict:false}).compile(DESIGN_SURVEY_TOOL.inputSchema);
  for(const target_revit_year of ["2023","2024","2025","2026","2027"]){
    const request={...base,target_revit_year,band_ft:[8,16],offset:48};
    const ordinary=expandDesignSurvey(request);
    for(const limit of [1,2,48,128]){
      const paged={...request,limit};
      assert.ok(valid(paged));
      const report=expandDesignSurvey(paged);
      assert.deepEqual(report,flexGeometrySurvey(paged));
      assert.equal(report.source,ordinary.source.replace("runs.Skip(offset).Take(128)","runs.Skip(offset).Take("+limit+")"));
      assert.ok(report.source.includes("offset=48;"));
      assert.ok(report.source.includes("int next=offset+page.Count;"));
      assert.ok(report.source.includes("next<runs.Count?I(next)"));
      assert.equal(report.mode,"read");
    }
  }
  assert.match(DESIGN_SURVEY_TOOL.description,/flex_geometry:.+limit 1–128.+offset=next/);
});
