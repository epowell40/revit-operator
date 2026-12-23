import assert from "node:assert/strict";
import test from "node:test";
import {ductTapsSurvey} from "../src/design/duct_taps.js";
import {expandDesignSurvey} from "../src/design/survey.js";

const request={step:"duct_taps",target_revit_year:"2024",source:0,level:3,phase:4,
  band_ft:[-2.125,8.5],main_ids:[6],element_ids:[8,9]};

test("the assigned tap survey is a bounded native read on each ID representation",()=>{
  for(const year of ["2023","2024","2025","2026","2027"]){
    const largest=year==="2023"?2147483647:Number.MAX_SAFE_INTEGER;
    const q={...request,target_revit_year:year,main_ids:[largest],element_ids:[21,22,23,24,25,26]};
    const r=expandDesignSurvey(q);
    assert.deepEqual(r,ductTapsSurvey(q));
    assert.equal(r.mode,"read");
    assert.equal(r.target_revit_year,year);
    assert.deepEqual(r.native_program,{entry_type:"OperatorDesignSurvey",deadline_ms:10000});
    assert.ok(Buffer.byteLength(r.source)<64000);
    assert.ok(r.source.includes(year==="2023"?"i.IntegerValue":"i.Value"));
    assert.ok(r.source.includes("RunId="+largest+"L"));
    assert.ok(r.source.includes("new long[]{21L,22L,23L,24L,25L,26L}"));
    assert.ok(r.source.includes(String.raw`\"bandFt\":[-2.125,8.5]`));
    assert.doesNotMatch(r.source,/Transaction|System\.IO|System\.Net|GetLinkDocument|GetTransform\(|\.MEPSystem\b|\.(Set|MoveElement|RotateElement|Delete|Regenerate|ConnectTo|DisconnectFrom)\(/);
  }
});

test("no inferred main, mixed scopes, repeated owners or extra solver controls",()=>{
  for(const change of [{source:2},{target_revit_year:"2022"},{level:0},{phase:3},{phase:6},
    {band_ft:[9,9]},{band_ft:[8,7]},{band_ft:[0,101]},{band_ft:[0,NaN]},
    {main_ids:undefined},{main_ids:[]},{main_ids:[6,10]},{main_ids:[8]},{main_ids:[0]},
    {element_ids:[]},{element_ids:[8,8]},{element_ids:[3]},{element_ids:[8,9,10,11,12,13,14]},
    {target_revit_year:"2023",element_ids:[2147483648]},{element_ids:[Number.MAX_SAFE_INTEGER+1]},
    {limit:2},{page:1},{service_points:[]},{service:"supply"}]){
    const q={...request,...change};
    assert.throws(()=>ductTapsSurvey(q));
    assert.throws(()=>expandDesignSurvey(q));
  }
});

test("check the level, phase and true open collar independently of the assigned run",()=>{
  const s=ductTapsSurvey(request).source;
  for(const item of ["duct.IsPlaceholder","Key(duct.ReferenceLevel.Id)!=LevelId","Curve is Line",
    "ends.Length!=2","Math.Abs(a.Z-b.Z)","Station(b)","occupied.Add(s)","c.DuctSystemType!=d",
    "DuctSystemType.ReturnAir","DuctSystemType.ExhaustAir","ConnectorProfileType.Rectangular",
    "ConnectorProfileType.Round","e.GetPhaseStatus","OST_DuctTerminal","SCHEDULE_LEVEL_PARAM",
    "ports.Count!=1","p.IsConnected","!InBand(p.Origin)","p.CoordinateSystem.BasisZ.Z",
    "p.AllRefs","p.AssignedFlowDirection","p.Direction","FlowDirectionType.Out","FlowDirectionType.In",
    "Math.Max(size.w,size.h)>44","held.Add(id)","devices.Count==0"])
    assert.ok(s.includes(item),item);
});

test("one collector checks full-height walls and covers station travel and envelope and refuses partial packets",()=>{
  const s=ductTapsSurvey(request).source;
  assert.equal(s.match(/new FilteredElementCollector\(/g)?.length,1);
  assert.equal(s.match(/new BoundingBoxIntersectsFilter\(/g)?.length,2);
    assert.ok(s.includes("new LogicalAndFilter(wallCategory,below)")&&s.includes("new LogicalOrFilter(volume,partitions)")&&
      s.includes("story.ProjectElevation")&&s.includes("new Outline(low,high)")&&s.includes("new ElementCategoryFilter(BuiltInCategory.OST_Walls)"));
  assert.doesNotMatch(s,/\.ToElements\(|\.ToElementIds\(|\.get_Geometry\(|\.Take\(/);
  for(const item of ["at-8","at+8","Math.Max(d.size.w,d.size.h)/24","1d/12","Low-2","High+2",
    "WherePasses(kinds).WherePasses(area)","id==RunId","seen.Contains(d.id)","!body.Transform.IsIdentity",
    "body==null","Math.Floor","cell/s>x:cell/s<x","OST_Ceilings","OST_StructuralFraming","OST_Walls","OST_LightingFixtures",
    "SmallPipe","line.GetEndPoint(0).Z","c.Radius*24<=2","ends==2","SupplyHydronic","DomesticHotWater",
    "count>2048","boxes.Count>=512","result.Length>32768","throw new Hold(Narrow)",
    "operator.design-input.v1","host_bounds","occupiedFt","links, solids, insulation"])
    assert.ok(s.includes(item),item);
});

test("mapped air profiles and host evidence survive the native survey",()=>{
  const s=ductTapsSurvey(request).source;
  for(const key of ['profile="round"','profile="rectangular"','\\"profile\\"','\\"levelId\\"','\\"phaseId\\"',
    'I(Key(phase))','I(LevelId)','size.Json()','new Size(p,true)','new Size(first,false)'])
    assert.ok(s.includes(key),key);
});
