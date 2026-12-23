import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import {DESIGN_SURVEY_TOOL,expandDesignSurvey} from "../src/design/survey.js";

const run=[0,0,8,12,0,8];
const base={target_revit_year:"2024",step:"route_envelope",source:0,segments_ft:[run],pad_in:12};
function boxes(source:string){
  return [...source.matchAll(/new double\[\]\{([^{}]+)\}/g)].map(m=>
    m[1].split(",").map(n=>Number(n.replace(/d$/,""))));
}

test("route_envelope is discoverable as one small host read in every supported year",()=>{
  const valid=new Ajv({strict:false}).compile(DESIGN_SURVEY_TOOL.inputSchema);
  assert.match(DESIGN_SURVEY_TOOL.description,/route_envelope.*segments_ft.*pad_in.*No clearance proof/);
  for(const year of ["2023","2024","2025","2026","2027"]){
    const q={...base,target_revit_year:year};
    assert.ok(valid(q),JSON.stringify(valid.errors));
    const r=expandDesignSurvey(q);
    assert.equal(r.mode,"read");
    assert.deepEqual(r.native_program,{entry_type:"OperatorDesignSurvey",deadline_ms:10000});
    assert.equal(r.target_revit_year,year);
    assert.ok(r.source.includes(year==="2023"?"id.IntegerValue":"id.Value"));
    assert.ok(Buffer.byteLength(r.source)<12000);
    assert.doesNotMatch(r.source,/Transaction|\.Set\(|\.Regenerate\(|\.MoveNext\(|System\.(?:IO|Net|Reflection)|get_Geometry|GetLinkDocument|\.LookupParameter|\.Name\b/);
    assert.deepEqual(boxes(r.source),[[-1,-1,7,13,1,9]]);
    assert.doesNotMatch(r.source,/LogicalOrFilter/);
  }
});

test("each run has a padded 3D window, with no single spanning box across a dogleg",()=>{
  const segments_ft=[run,[12,-9,8,12,0,8],[12,-9,5,12,-9,8],[4,-9,5,12,-9,5]];
  const q={...base,pad_in:6,segments_ft};
  const s=expandDesignSurvey(q).source;
  assert.deepEqual(boxes(s),[
    [-.5,-.5,7.5,12.5,.5,8.5],[11.5,-9.5,7.5,12.5,.5,8.5],
    [11.5,-9.5,4.5,12.5,-8.5,8.5],[3.5,-9.5,4.5,12.5,-8.5,5.5]
  ]);
  assert.equal((s.match(/new BoundingBoxIntersectsFilter/g)??[]).length,4);
  assert.match(s,/new LogicalOrFilter/);
  assert.deepEqual(boxes(expandDesignSurvey({...q,segments_ft:segments_ft.map(v=>[...v.slice(3),...v.slice(0,3)])}).source),boxes(s));
  assert.doesNotThrow(()=>expandDesignSurvey({...base,pad_in:.5,segments_ft:[[42,0,1,42.01,0,1]]}));
  assert.doesNotThrow(()=>expandDesignSurvey({...base,pad_in:36,segments_ft:[[0,0,1,24,0,1],[24,0,1,48,0,1]]}));
});

test("reject ambiguous, oversized or mixed survey fields before dispatch",()=>{
  for(const patch of [
    {source:undefined},{source:1},{level:5},{phase:6},{band_ft:[2,10]},{element_ids:[32]},{limit:20},
    {step:"route_envelope",ignore:[33]},{segments_ft:undefined},{pad_in:undefined},{pad_in:0},{pad_in:36.1},
    {pad_in:Infinity},{pad_in:"12"},{segments_ft:[]},{segments_ft:[[0,0,1,20,16,1]]},
    {segments_ft:[[1,1,1,1,1,1]]},{segments_ft:[[0,0,0,0,0,.001]]},{segments_ft:[[0,0,0,0,0,25]]},
    {segments_ft:[[0,0,0,0,0,NaN]]},{segments_ft:[[0,0,0,0,0,1e9]]},{segments_ft:[["0d",0,0,0,0,1]]},
    {segments_ft:[run,[12,0,8,0,0,8]]},{segments_ft:[run,[0,0,8,0,25,8]]},
    {segments_ft:[run,[0,0,8,24,0,8],[0,0,8,0,13,8]]},
    {segments_ft:Array.from({length:5},(_,i)=>[i,0,0,i,2,0])}
  ])assert.throws(()=>expandDesignSurvey({...base,...patch}),/route_envelope.*axis-aligned/,JSON.stringify(patch));
  for(const extra of [{pad_in:12},{segments_ft:[run]}])
    assert.throws(()=>expandDesignSurvey({target_revit_year:"2024",step:"sources",...extra}));
});

test("density is checked on quick candidate IDs before any expansion and uncertainty stays visible",()=>{
  const s=expandDesignSurvey(base).source;
  assert.equal((s.match(/new FilteredElementCollector/g)??[]).length,1);
  assert.match(s,/ElementMulticategoryFilter[\s\S]*WhereElementIsNotElementType.*WherePasses.*WherePasses.*ToElementIds/);
  assert.match(s,/if\(ids.Count>48\)return[\s\S]*Split into shorter[\s\S]*doc.GetElement\(/);
  assert.equal((s.match(/doc\.GetElement\(/g)??[]).length,1);
  assert.doesNotMatch(s,/\.ToElements\(|\.Take\(|GetPhaseStatus|\.LevelId/);
  for(const token of ["OST_DuctCurves","OST_FlexDuctCurves","OST_PipeFitting","OST_Sprinklers","OST_CableTray","OST_Conduit",
    "OST_PipeInsulations","OST_LightingFixtures","completeForFilter","unresolvedIds","partial","No links","clearance proof"])
    assert.ok(s.includes(token),token);
});

test("invalid windows give a focused correction without dispatch or weakening padding",()=>{
  for (const [segments_ft,reason] of [
    [[run,[12,0,8,12,19,8],[12,19,8,32,19,8]],/51\.00 ft at segments_ft\[2\].*first 2 run.*same pad_in/],
    [[[0,0,0,0,0,49]],/segments_ft\[0\].*3 equal stages/],
    [[run,[12,0,8,12,0,8]],/segments_ft\[1\].*coincident ends/],
    [[run,[12,0,8,0,0,8]],/repeats an earlier run/],
    [[run,[0,0,8,9,12,8],[9,12,8,9,12,31]],/50\.00 ft at segments_ft\[2\]/]
  ] as const){
    assert.throws(()=>expandDesignSurvey({...base,segments_ft}),reason);
  }
});

test("separated runs have independent windows even across a floor, including vertical legs",()=>{
  const q={...base,segments_ft:[run,[60,0,8,61,0,8],[30,-10,11,30,-10,8]]};
  const s=expandDesignSurvey(q).source;
  assert.deepEqual(boxes(s),[[-1,-1,7,13,1,9],[59,-1,7,62,1,9],[29,-11,7,31,-9,12]]);
  assert.match(s,/new LogicalOrFilter/);
  assert.doesNotMatch(s,/Sloped or diagonal legs/);
  assert.match(s,/ids.Count>48/);
});
test("diagonal windows conservatively contain the full padded line and retain the segment index",()=>{
  const rows=[[1,2,3,4,6,15],[1,6,3,4,2,15],[4,6,15,8,6,15]];
  const s=expandDesignSurvey({...base,segments_ft:rows}).source;
  assert.match(s,/Sloped or diagonal legs.*hit may lie away/);
  assert.deepEqual(boxes(s),[[0,1,2,5,7,16],[0,1,2,5,7,16],[3,5,14,9,7,16]]);
  assert.throws(()=>expandDesignSurvey({...base,segments_ft:[...rows,[4,6,15,1,2,3]]}),/repeats/);
  const v=[100,0,0,114.4,19.2,0];
  assert.doesNotThrow(()=>expandDesignSurvey({...base,segments_ft:[v,[0,0,0,0,0,24]]}));
  assert.throws(()=>expandDesignSurvey({...base,segments_ft:[[0,0,0,15,20,0]]}),/25\.00 ft.*2 equal stages/);
});
