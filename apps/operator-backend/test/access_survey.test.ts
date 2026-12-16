import assert from "node:assert/strict";
import test from "node:test";
import { expandDesignSurvey } from "../src/design/survey.js";
import { accessFromReads } from "../src/design/access_input.js";
import { analyzeDesignStudy,designStudyGuidance } from "../src/design/study.js";

const q={step:"access_path",target_revit_year:"2024",source:0,level:1,phase:2,
  origin_ft:[1,2,10],floor_ft:0,element_ids:[33]};
test("transform each full service rectangle to its source, retain unknown and actual solid hits",()=>{
  const s=expandDesignSurvey(q);
  assert.equal(s.mode,"read");
  assert.match(s.source,/width=24d, depth=24d/);
  assert.match(s.source,/map.Inverse/);
  assert.match(s.source,/CreateExtrusionGeometry/);
  assert.match(s.source,/new Options\{DetailLevel=ViewDetailLevel.Fine\}/);
  assert.match(s.source,/opts.DetailLevel.ToString/);
  assert.match(s.source,/BooleanOperationsType.Intersect/);
  assert.match(s.source,/GetInstanceGeometry/);
  assert.match(s.source,/IntersectWithCurve\(center/);
  assert.match(s.source,/EndsWith\("CenterLine"/);
  assert.match(s.source,/alignment=extent.axis/);
  assert.match(s.source,/extent.unknown/);
  assert.doesNotMatch(s.source,/Transaction|\.Set\(/);
  for(const patch of [{depth_in:0},{floor_ft:10},{origin_ft:[1,1,201]},{element_ids:[1,2]},
    {width_in:130},{element_ids:[1.25]},{floor_ft:undefined},{limit:1}])
    assert.throws(()=>expandDesignSurvey({...q,...patch}));
  assert.match(JSON.stringify(analyzeDesignStudy({method:"service_access"})),/access_path/);
  assert.match(designStudyGuidance("Check service access for all dampers and valves",true),/service_access/);
});
const measure={schema:"operator.access-path.v1",pointFt:[1,2,10],floorFt:0,widthIn:24,depthIn:24,candidates:1};
const layer={source:0,level:1,phase:2,cut:false,hits:[]};
const hit={id:33,category:"Duct",family:"Rectangular",type:"branch",kind:"fixed",impact:"solid",spanFt:[8,8.5],cover:"partial"};
const host={...measure,layer,excluded:33};
const arch={...measure,layer:{...layer,source:7,hits:[hit]},excluded:-1};
const cfg={scope:{sources:[0,7],complete:true,ref:"architectural and HVAC"},
  device:{id:33,source:0,kind:"damper",ref:"control rod"},
  options:[{sideRef:"measured handle",ceiling:"open",ceilingRef:"open structure"}]};
test("ordered exact access reads keep a linked obstruction with a reused numeric ID",()=>{
  const {input,context}=accessFromReads([{...host,detailLevel:"Fine"},arch],cfg);
  assert.deepEqual(context.detailLevels,["Fine","unknown"]);
  assert.match(context.limits,/clearances/);
  const r:any=analyzeDesignStudy(input);
  assert.equal(r.rows[0].access,"blocked");
  for(const pair of [[arch,host],[host],[host,host],[host,{...arch,excluded:33}],[{...host,excluded:32},arch],
    [host,{...arch,floorFt:-1}],[host,{...arch,pointFt:[2,2,10]}],[host,{...arch,widthIn:26}],[host,{...arch,candidates:0}]])
    assert.throws(()=>accessFromReads(pair,cfg));
  for(const options of [[],[{layers:[layer]}],[{pointFt:[1,1,1]}]])
    assert.throws(()=>accessFromReads([host,arch],{...cfg,options}));
});
