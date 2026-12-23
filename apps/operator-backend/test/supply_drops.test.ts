import assert from "node:assert/strict";
import test from "node:test";
import {expandDesignSurvey, DESIGN_SURVEY_TOOL} from "../src/design/survey.js";
import {designScope} from "../src/design/study.js";
import {dropAdvice} from "../src/design/supply_drops.js";
const request={step:"supply_drops",source:0,target_revit_year:"2024",pressure_tag:"WEST-4"};
test("read a single existing supply discharge with reciprocal links and explicit holds",()=>{
  assert.match(DESIGN_SURVEY_TOOL.description,/supply_drops/);
  for(const year of ["2023","2024","2025","2026","2027"]){
    const a=expandDesignSurvey({...request,target_revit_year:year});
    assert.equal(a.mode,"read");
    assert.equal(a.target_revit_year,year);
    assert.equal(a.native_program.deadline_ms,10000);
    assert.match(a.source,/WEST-4/);
    for(const k of ["other.IsConnectedTo(port)","port.IsConnectedTo(other)","hold_space","spacePinned","Id(space.GroupId)!=-1","check_space","ambiguous","traceIssues","connectedCfm","alignedOpenCfm","hold_element","Protected(box)","lastHop","curveTaps","reciprocalLinks","closedTrace","openEnds","joinedDevices","outletCfm","issues.Count==0&&ends.Count==0&&joined.Count>0","ps.Count<2","PartType.Cap","endCapIds","ps.Single().Id==other.Id"])assert.ok(a.source.includes(k),k);
    assert.doesNotMatch(a.source,/\.ConnectTo\(|\.DisconnectFrom\(|\.Pinned\s*=|\.Set\(|\.Delete\(|Transaction/);
  }
  const b=expandDesignSurvey({...request,pressure_tag:undefined,main_ids:[123],phase:7,level:2});
  assert.match(b.source,/123L/);
  assert.ok(!b.source.includes("Protected(space)"));
  assert.match(dropAdvice("Connect supply diffusers")??"",/Leave the space pinned/);
  const many=expandDesignSurvey({...request,pressure_tag:undefined,main_ids:[2,4,6,8]});
  assert.match(many.source,/2L,4L,6L,8L/);
  for(const key of ["ambiguousTag","inActiveView","traceUnavailable","activeViewId","units.Count==ids.Length"])assert.ok(many.source.includes(key));
  for(const ids of [[3,3],[],[1,2,3,4,5],[12,2147483648]])assert.throws(()=>expandDesignSurvey({...request,pressure_tag:undefined,main_ids:ids,target_revit_year:"2023"}));
});
test("reject incomplete, mixed, out of range and untrusted selectors",()=>{
  for(const change of [{pressure_tag:undefined},{main_ids:[12]},{source:5},{pressure_tag:'A"\\'},{pressure_tag:'===;'},{pressure_tag:"A\nB"},{pressure_tag:"  "},{element_ids:[14]},{level:-1},{source:undefined},{phase:1.1},{pressure_tag:undefined,main_ids:[2147483648],target_revit_year:"2023"}]){
    assert.throws(()=>expandDesignSurvey({...request,...change}));
  }
});
test("loose supply ends get targeted discovery without confusing other disciplines",()=>{
  for(const s of ["Hook up the remaining supplies on the box.","Reconnect supply diffusers.","Trace open ends at a VAV."])assert.match(designScope(s)??"",/supply_drops/);
  assert.match(dropAdvice("Hook up the remaining supplies")??"",/does not prove room coverage/);
  for(const s of ["Connect water supplies","Connect VAV reheat piping","Wire the supply devices","Add supply diffusers"])assert.equal(dropAdvice(s),undefined);
});