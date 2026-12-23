import assert from "node:assert/strict";
import test from "node:test";
import { expandDesignSurvey, DESIGN_SURVEY_TOOL } from "../src/design/survey.js";
import { analyzeDesignStudy, designStudyGuidance, DESIGN_STUDY_TOOL } from "../src/design/study.js";
import { analyzeDesignInput } from "../src/assignments/design_read_input.js";
import { snapshotFor } from "./support/project_reads.js";

const method="duct_band";
const band={axis:"X",extentFt:[9,1],lateralFt:[10,15],elevationFt:[8,9],widthIn:24,heightIn:12,clearanceIn:3};
const query={step:method,target_revit_year:"2024",source:0,level:32,phase:66,route_bands:[band]};

test("a measured straight duct search is available through both host tools",()=>{
  for(const desktop of [true,false]){
    assert.match(designStudyGuidance("Lay out and connect the returns and exhaust.",desktop),/duct_band.*readOperationId.*duct_band/);
    assert.doesNotMatch(designStudyGuidance("Adjust the return fan schedule only.",desktop),/duct_band/);
  }
  assert.ok(DESIGN_STUDY_TOOL.inputSchema.properties.method.enum.includes(method));
  assert.ok((DESIGN_SURVEY_TOOL.inputSchema as any).properties.step.enum.includes(method));
  const doc=analyzeDesignStudy({method}) as any;
  assert.equal(doc.limits.maxItems,4);
  assert.equal(doc.itemSchema.properties.boxes.maxItems,512);
  assert.match(doc.note,/duct_band/);
  assert.throws(()=>expandDesignSurvey({...query,step:"rooms"}));
});

test("one clipped collection covers all options, including the ends and the full outer section",()=>{
  for(const axis of ["X","Y"])for(const year of ["2023","2024","2025","2026","2027"]){
    const job=expandDesignSurvey({...query,target_revit_year:year,route_bands:[{...band,axis}]});
    assert.equal(job.mode,"read");
    const s=job.source;
    assert.ok(s.includes(year==="2023"?"i.IntegerValue":"i.Value"));
    assert.equal(s.match(/new FilteredElementCollector\(/g)?.length,1);
    assert.equal(s.match(/new BoundingBoxIntersectsFilter\(/g)?.length,2);
    assert.ok(s.includes("new LogicalAndFilter(wallCategory,below)")&&s.includes("new LogicalOrFilter(volume,partitions)")&&
      s.includes("story.ProjectElevation")&&s.includes("new Outline(low,high)")&&s.includes("new ElementCategoryFilter(BuiltInCategory.OST_Walls)"));
    assert.doesNotMatch(s,/\.ToElements\(|\.ToElementIds\(|Transaction|\.get_Geometry\(/);
    for(const attr of ["Check host phase and level","OST_StructuralFraming","OST_DuctInsulations","OST_PipeInsulations",
      "OST_Ceilings","GetPhaseStatus","e.DesignOption!=null","ReadBounds(doc,phase,low0,high0,0L",
      "boxes.Count>=512","count>2048","throw new Hold(Narrow)","result.Length>32768","No usable packet"])assert.ok(s.includes(attr),attr);
    const bounds=[...s.matchAll(/var (?:low|high)0=new XYZ\((.+?)\);/g)].map(m=>m[1].split(",").map(x=>parseFloat(x)));
    const k=axis==="X"?0:1;
    assert.equal(bounds.length,2);
    const [lo,hi]=bounds;
    assert.ok(lo[k]<.75&&lo[1-k]<8.75&&lo[2]<7.25);
    assert.ok(hi[k]>9.25&&hi[1-k]>16.25&&hi[2]>9.75);
    assert.ok(lo[k]>.749&&hi[1-k]<16.251);
  }
});

test("the emitted native packet binds to one measured read, with no caller overrides",()=>{
  const alt={...band,axis:"Y",extentFt:[1,5]};
  const s=expandDesignSurvey({...query,route_bands:[band,alt]}).source;
  const lines=s.split("\n").map(l=>l.trim()).filter(l=>l.startsWith("items.Add("));
  assert.equal(lines.length,2);
  const boxes=[[901,0,3,10,8,6,10.2,9],[902,2,2,11,8,7,11.2,9]];
  const items=lines.map((l,i)=>JSON.parse(JSON.parse(l.slice("items.Add(".length,l.indexOf("+ReadBounds(")))+JSON.stringify(i?[]:boxes)+"}"));
  const encoded=s.split("\n").find(l=>l.includes("var result="))!.trim().slice("var result=".length,-1).split('+String.Join(",",items)+');
  const page=JSON.parse(JSON.parse(encoded[0])+items.map(x=>JSON.stringify(x)).join(",")+JSON.parse(encoded[1]));
  assert.equal(page.items[1].axis,"Y");
  assert.equal(page.items[0].levelId,32);
  assert.equal(page.items[0].phaseId,66);
  assert.equal(page.items[0].complete,true);
  const op="measured-field";
  const snapshot=snapshotFor({host:{documentFingerprint:"sha256:"+"b".repeat(64)},queries:[{operationId:op}],
    programs:new Map([[op,{source:s,mode:"read",target_revit_year:"2024"}]]),pages:[page]});
  const read=(extra:object={})=>analyzeDesignInput({method,readOperationId:op,...extra},()=>snapshot) as any;
  const result=read();
  assert.deepEqual(result.rows.map((r:any)=>r.measured),[2,0]);
  assert.deepEqual(result.rows,(analyzeDesignStudy({method,items:page.items}) as any).rows);
  for(const extra of [{readOperationId:"missing"},{method:"duct_taps"},{items:page.items},{shared:{clearanceIn:0}}])
    assert.throws(()=>read(extra));
});

test("reject invalid, overbroad and conflicting requests before reading the model",()=>{
  for(const extra of [{phase:32},{target_revit_year:"2023",level:2147483648},{phase:0},{source:3},
      {route_bands:undefined},{route_bands:[]},{route_bands:Array(5).fill(band)},{room_ids:[4]},{band_ft:[2,7]},{main_ids:[12]}])assert.throws(()=>expandDesignSurvey({...query,...extra}));
  for(const more of [{extentFt:[1,1]},{extentFt:[0,97]},{heightIn:0},{axis:"Z"},{axis:"X\\nnew XYZ()"},
      {preferredFt:[20,9]},{lateralFt:[0,25]},{lateralFt:[2,1]},{elevationFt:[0,13]},
      {lateralFt:[0,12],elevationFt:[0,12],stepIn:.25},{boxes:[]},{retry:"split"},{held:[11]},{complete:true},
      {levelId:12},{source:"host_bounds"},{extentFt:[9999999,1e7]}])
    assert.throws(()=>expandDesignSurvey({...query,route_bands:[{...band,...more}]}));
});

test("a dense run cannot discard its neighbors or report a clear candidate",()=>{
  const s=expandDesignSurvey({...query,route_bands:[band,{...band,axis:"Y"},band]}).source;
  const retryItems=(label:string)=>{
    const row=s.split("\n").map(v=>v.trim()).find(v=>v.startsWith("var "+label+"=new string[]{"))!;
    return (JSON.parse("["+row.slice(row.indexOf("{")+1,-2)+"]") as string[]).map(t=>JSON.parse(t));
  };
  const split=retryItems("split"),solo=retryItems("alone");
  const measured={...band,source:"host_bounds",levelId:32,phaseId:66,boxes:[[301,1,4,10,8,8,14,9]],complete:true,held:[]};
  const page={schema:"operator.design-input.v1",method,items:[solo[0],measured,split[1]]};
  const op="corridor";
  const snapshot=snapshotFor({host:{documentFingerprint:"sha256:"+"d".repeat(64)},queries:[{operationId:op}],
    programs:new Map([[op,{source:s,mode:"read",target_revit_year:"2024"}]]),pages:[page]});
  const answer=analyzeDesignInput({method,readOperationId:op},()=>snapshot) as any;
  assert.deepEqual(answer.rows.map((r:any)=>[r.complete,r.measured]),[[false,0],[true,1],[false,0]]);
  assert.ok(answer.rows[1].options.length);
  for(const index of [0,2]){
    const r=answer.rows[index];
    assert.equal(r.status,"hold");
    assert.equal(r.samples,0);
    assert.deepEqual(r.options,[]);
    assert.deepEqual(r.individualRequests.map((x:any)=>x.extentFt),index?[[9,5],[5,1]]:[[9,1]]);
    for(const req of r.individualRequests){
      assert.equal(req.axis,index?"Y":"X");
      assert.equal(req.clearanceIn,band.clearanceIn);
      assert.equal(expandDesignSurvey({...query,route_bands:[req]}).mode,"read");
    }
  }
  for(const extra of [{complete:true},{boxes:measured.boxes},{held:[4]},{retry:"clear"}])
    assert.throws(()=>analyzeDesignStudy({method,items:[{...split[0],...extra}]}));
  const short=analyzeDesignStudy({method,items:[{...split[0],extentFt:[0,.012]}]}) as any;
  assert.equal(short.rows[0].individualRequests.length,0);
});
