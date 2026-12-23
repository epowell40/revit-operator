import assert from "node:assert/strict";
import test from "node:test";
import Ajv from "ajv";
import {DESIGN_SURVEY_TOOL,expandDesignSurvey} from "../src/design/survey.js";
import {routeContactsSurvey} from "../src/design/route_contacts.js";

const base={target_revit_year:"2024",step:"route_contacts",source:0,phase:3,owner_pairs:[[91,76],[76,45]]};
test("route_contacts is a focused read for the submitted owner pairs, preserving order and repeated owners",()=>{
  const advertised=new Ajv({strict:false}).compile(DESIGN_SURVEY_TOOL.inputSchema);
  assert.match(DESIGN_SURVEY_TOOL.description,/route_contacts.*route_envelope.*phase.*owner_pairs/);
  for(const target_revit_year of ["2023","2024","2025","2026","2027"]){
    const q={...base,target_revit_year};
    assert.ok(advertised(q),JSON.stringify(advertised.errors));
    const r=expandDesignSurvey(q);
    assert.deepEqual(r,routeContactsSurvey(q));
    assert.equal(r.mode,"read");
    assert.equal(r.target_revit_year,target_revit_year);
    assert.deepEqual(r.native_program,{entry_type:"OperatorDesignSurvey",deadline_ms:10000});
    const s=r.source;
    assert.ok(s.includes("new long[]{91L,76L},new long[]{76L,45L}"));
    assert.ok(s.includes(target_revit_year==="2023"?"id.IntegerValue":"id.Value"));
    assert.match(s,/Id\(3L\)/);
    assert.ok(Buffer.byteLength(s)<16000);
    assert.doesNotMatch(s,/FilteredElementCollector|GetLinkDocument|AllRefs|LookupParameter|Transaction|\.Set\(|\.Regenerate\(|System\.(?:IO|Net|Reflection)/);
  }
});

test("pre-dispatch validation rejects duplicate unordered pairs, foreign scope, mixed fields and unsafe IDs",()=>{
  const full=Array.from({length:8},(_,i)=>[20,100+i]);
  assert.doesNotThrow(()=>expandDesignSurvey({...base,owner_pairs:full}));
  assert.doesNotThrow(()=>expandDesignSurvey({...base,owner_pairs:[[20,2147483648]]}));
  for(const patch of [
    {owner_pairs:[]},{owner_pairs:[...full,[20,109]]},{owner_pairs:[[20,20]]},{owner_pairs:[[20,3]]},
    {owner_pairs:[[30,22],[30,22]]},{owner_pairs:[[30,22],[22,30]]},{owner_pairs:[[1,0]]},
    {owner_pairs:[[1,-22]]},{owner_pairs:[[1,2.25]]},{owner_pairs:[[1,"2L"]]},
    {owner_pairs:[[1,Number.MAX_SAFE_INTEGER+1]]},{owner_pairs:[[11]]},{owner_pairs:[[11,12,13]]},
    {owner_pairs:undefined},{phase:undefined},{phase:0},{phase:1.25},{source:1},{source:undefined},
    {target_revit_year:"2023",phase:2147483648},{target_revit_year:"2023",owner_pairs:[[11,2147483648]]},
    {element_ids:[11,12]},{pad_in:3},{level:9},{limit:1},{view:10},{include_hidden:true}
  ])assert.throws(()=>expandDesignSurvey({...base,...patch}),/route_contacts.*owner_pairs/,JSON.stringify(patch));
  assert.throws(()=>expandDesignSurvey({step:"sources",target_revit_year:"2024",owner_pairs:[[1,2]]}));
  assert.throws(()=>expandDesignSurvey({...base,step:"route_envelope",segments_ft:[[1,0,8,1,8,8]],pad_in:9}));
});

test("read requires physical host scope and separates reciprocal connector evidence from solid measurement",()=>{
  const s=routeContactsSurvey(base).source;
  for(const token of ["e is ElementType","CategoryType.Model","e.DesignOption","IsPlaceholder","e.HasPhases()",
    "ElementOnPhaseStatus.Existing","ElementOnPhaseStatus.New","doc.GetElement(phase) is Phase",
    "OST_DuctFitting","OST_PipeCurves","OST_PipeInsulations","cache.ContainsKey","DuctSystemType","PipeSystemType",
    "p.IsConnectedTo(q)","q.IsConnectedTo(p)","ConnectorType.Logical","BooleanOperationsType.Intersect"])
    assert.ok(s.includes(token),token);
  assert.match(s,/direct=Direct\(a,b\);[\s\S]*ExecuteBooleanOperation/);
  assert.doesNotMatch(s,/if\s*\(direct|get_BoundingBox|BoundingBoxIntersectsFilter/);
});

test("unsupported or incomplete geometry, budget cuts and failed Booleans retain uncertainty",()=>{
  const s=routeContactsSurvey(base).source;
  for(const token of ["DetailLevel=ViewDetailLevel.Fine","GetInstanceGeometry()","depth>=4","objects>48","solids.Count>=8",
    "solids.Count==0","count>384-faces","incomplete_geometry","solids.Count*b.solids.Count>16","comparison_limit",
    "hit==null?double.NaN:hit.Volume*1728d","double.IsInfinity(v)","Math.Max(peak,v)",
    'if(failed>0)reason="boolean_failure"','reason!=null?"unknown":peak>0?"positive":"none_measured"',
    "if(!ReadFailure(ex))throw","largestIn3","No clearance proof"])assert.ok(s.includes(token),token);
  assert.doesNotMatch(s,/peak\s*\+=|catch\s*\{|IncludeNonVisibleObjects/);
});
