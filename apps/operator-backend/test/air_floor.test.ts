import assert from "node:assert/strict";
import test from "node:test";
import { floorFromReads } from "../src/balancing/floor.js";
import { expandDesignSurvey } from "../src/design/survey.js";
import { analyzeDesignStudy,designStudyGuidance } from "../src/design/study.js";

const steps={step:"air_floor",target_revit_year:"2024",source:0,level:5,phase:3};
const known=[{source:0,typeId:201,role:"manual",ref:"Reviewed balancing schedule"}];

function example(remark=""){
  const records:any[][]=[
    ["terminal",101,"Supply","6","","",remark],
    ["terminal",105,"Return","10","","","OBD"],
    ["accessory",201,"Part","6","","",""],
    ["equipment",301,"VAV terminal unit","6","","",""],
    ["equipment",302,"Air handling unit","HVAC","","",""],
    ["In","SupplyAir",0],["Out","SupplyAir",0],
    [10,0,"",0,[[0,0,20,0]]],
    [11,0,"",0,[[0,0,30,0]]],
    [12,1,"",0,[[0,0]]],
    [13,0,"",0,[[0,0,32,0]]],
    [14,0,"",0,[[0,0]]],
    [20,2,"",0,[[0,1,10,0],[1,0,31,0]]],
    [30,3,"",0,[[0,1,11,0],[1,0,99,2]]],
    [31,4,"",0,[[0,1,20,1]]],
    [32,4,"",0,[[0,1,13,0]]]
  ];
  let stamp=1;
  for(const row of records){
    const wire=JSON.stringify(row);
    for(let i=0;i<wire.length;i++)stamp=(stamp*131+wire.charCodeAt(i))%2147483647;
  }
  return [records.slice(0,8),records.slice(8)].map((records,i)=>({
    schema:"operator.air-floor.v1",source:0,level:5,phase:3,bandFt:null,
    total:20,selected:5,unlocated:2,offset:10,count:9,types:5,codes:2,
    cut:false,stamp,page:i+1,pages:2,records
  }));
}
function run(pages=example(),shared:Record<string,unknown>={confirmedTypes:known,readFaceRemarks:true}){
  const {input}=floorFromReads(pages,shared);
  return (analyzeDesignStudy(input) as any).rows[0];
}
test("one floor series preserves the proven one-device rule, local provision and open paths separately",()=>{
  const result=run();
  const {local,oneDevice,proposed,unresolved,incompleteRoutes}=result.summary;
  assert.deepEqual([local,oneDevice,proposed,unresolved,incompleteRoutes],[2,1,1,1,2]);
  assert.deepEqual(result.missingIds,[13]);
  assert.deepEqual(result.heldIds,[14]);
  assert.deepEqual(result.summary.localBasis,{manual:1,face:1});
  assert.equal(result.nextOffset,15);
  assert.deepEqual(result.cases.map((v:any)=>v.terminal),[13,14]);
  const connections=run(example(),{confirmedTypes:known,readFaceRemarks:true,report:"connections"});
  assert.deepEqual(connections.summary,result.summary);
  assert.equal(connections.cases.length,5);
  assert.equal(connections.connections.routes.unresolved,2);
  assert.ok(connections.cases.every((x:any)=>x.route&&!x.flexPosition));
  const strict=run(example(),{confirmedTypes:known,singleUnitPolicy:"require_damper",report:"all"});
  assert.equal(strict.summary.oneDevice,0);
  assert.deepEqual(strict.missingIds,[11,13]);
  assert.deepEqual(strict.heldIds,[12,14]);
  assert.equal(strict.cases.length,5);
  assert.equal(strict.cases[0].manualCount,1);
});
test("reject splicing, truncated, altered and mis-scoped catalogs and notes",()=>{
  assert.throws(()=>run([example()[0]]));
  assert.throws(()=>run(example().reverse()));
  for(const change of [{level:6},{phase:4},{offset:0},{source:1},{stamp:28},{cut:true}]){
    const q=example();
    Object.assign(q[1],change);
    assert.throws(()=>run(q));
  }
  const q=example();
  q[0].records[0][6]="OBD";
  assert.throws(()=>run(q));
  for(const options of [{confirmedTypes:[{...known[0],source:2}]},{confirmedTypes:[{...known[0],typeId:101}]},
      {notes:[{terminalIds:[98],ref:"schedule",text:"OBD"}]},{start:30},{packets:[]},{confirmedTypes:[...known,...known]}])
    assert.throws(()=>run(example(),options));
});
test("floor-wide design reads keep physical connector IDs, count all candidates, paginate and avoid edits",()=>{
  const query=expandDesignSurvey(steps);
  assert.equal(query.mode,"read");
  assert.match(query.source,/Limit=320/);
  assert.match(query.source,/IsConnectedTo/);
  assert.match(query.source,/selected.Count/);
  assert.match(query.source,/unlocated/);
  assert.doesNotMatch(query.source,/Transaction|\.ConnectTo\(|\.Set\(/);
  assert.match(expandDesignSurvey({...steps,offset:20,limit:38,page:2}).source,/Offset=20, Limit=38/);
  assert.throws(()=>expandDesignSurvey({...steps,element_ids:[1]}));
  assert.match(designStudyGuidance("check all the manual balancing dampers on the floor",true),/air_floor/);
  assert.match(JSON.stringify(analyzeDesignStudy({method:"air_floor"})),/readFaceRemarks/);
});

test("an unresolved integral adjustment holds a bare proposal but never earns balancing credit by name",()=>{
  for(const remark of ["Volume adjustable combination fire damper","Link damper with adjustible volume","Flow regulating blades","OBD, verify options"]){
    const report=run(example(remark));
    assert.equal(report.summary.local,2);
    assert.deepEqual(report.missingIds,[]);
    assert.ok(report.heldIds.includes(13));
    assert.equal(report.cases.find((t:any)=>t.terminal===13).typeRemarks,remark);
    assert.equal(report.summary.oneDevice,1);
  }
  for(const remark of ["Fire damper","Integral adapter","Adjustable pattern diffuser","Fire rated terminal"])
    assert.deepEqual(run(example(remark)).missingIds,[13]);
});

test("a floor review identifies local overlap and prioritizes decisions that branch detail can change",()=>{
  const r=run(example("Volume adjustable combination fire damper"));
  assert.deepEqual(r.upstream,{alreadyLocal:1,held:1,repeatedBoundaries:0,mostFrequent:[]});
  assert.equal(r.summary.incompleteRoutes,r.upstream.alreadyLocal+r.upstream.held);
  assert.deepEqual(r.otherHolds,[13]);
  assert.deepEqual(r.heldIds,[13,14]);
  assert.deepEqual(r.cases.map((q:any)=>q.terminal),[13,14]);
  assert.deepEqual(r.missingIds,[]);
  const normal=run();
  assert.deepEqual(normal.otherHolds,[]);
  assert.equal(normal.upstream.held,1);
  assert.equal(normal.cases.find((q:any)=>q.terminal===14).nextCheck,"upstream");
  assert.equal(normal.next,null);
  assert.equal(normal.nextOffset,15);
  const guidance=designStudyGuidance("Check all diffusers for balancing",true);
  assert.match(guidance,/nextOffset/);
  assert.match(guidance,/missingIds/);
  assert.match(guidance,/truncated trace/);
});

test("a scheduled combination option stays inside holds alongside an independent break",()=>{
  const text="Volume adjustable link fire damper";
  const ctx={confirmedTypes:known,readFaceRemarks:true,notes:[{terminalIds:[13],ref:"Specific schedule row",text}]};
  const report=run(example(text),ctx);
  assert.deepEqual(report.volumeOptions.ids,[13,14]);
  assert.equal(report.volumeOptions.fromScopedNote,1);
  assert.equal(report.volumeOptions.total,2);
  assert.equal(report.volumeOptions.incompleteRoutes,1);
  assert.deepEqual(report.missingIds,[]);
  assert.deepEqual(report.otherHolds,[13]);
  assert.deepEqual(report.heldIds,[13,14]);
  assert.equal(report.summary.oneDevice,1);
  assert.equal(report.summary.local,2);
  assert.equal(report.summary.unresolved,2);
  assert.equal(report.summary.incompleteRoutes,2);
  assert.deepEqual(report.cases.map((t:any)=>[t.terminal,t.volumeOption,t.nextCheck]),
    [[13,"scoped_note","device_or_note"],[14,"type_remark","upstream"]]);
  const raw=run(example("Fire rated device with fusible link"));
  assert.equal(raw.volumeOptions,undefined);
  assert.deepEqual(raw.missingIds,[13]);
});

test("the selection checklist keeps priority page order when a later hold has option evidence",()=>{
  const report=run(example(),{confirmedTypes:known,notes:[{
    terminalIds:[14],ref:"Terminal-specific row",text:"Fusible volume adjustment control"
  }]});
  assert.deepEqual(report.heldIds,[14,12]);
  assert.deepEqual(report.cases.map((t:any)=>t.terminal),[...report.missingIds,...report.heldIds]);
  assert.equal(new Set(report.heldIds).size,report.summary.unresolved);
});

test("level gaps call for a fresh geometric selection and never inflate the floor total",()=>{
  const incomplete=run();
  assert.equal(incomplete.total,20);
  assert.equal(incomplete.unlocatedInSource,2);
  assert.match(incomplete.selectionCheck,/level assignments.*verified host band_ft.*Do not sum/);
  const withBand=example().map(p=>({...p,bandFt:[10,24] as any}));
  assert.match(run(withBand).selectionCheck,/locations across the source/);
  assert.equal(run(withBand.map(p=>({...p,unlocated:0}))).selectionCheck,undefined);
  assert.match(expandDesignSurvey(steps).source,/active devices lack levels.*air_devices/);
  assert.match(designStudyGuidance("Review each air device for manual balancing dampers",true),/verified host band_ft/);
});

test("level boundaries, transformed origins and water ports use the same host coordinate precision",()=>{
  const sources=expandDesignSurvey({step:"sources",target_revit_year:"2024"}).source;
  assert.match(sources,/e\.ProjectElevation\)\)\.Z\.ToString\("0\.######"/);
  const band={...steps,band_ft:[-5.25,10.75]};
  for(const step of ["air_floor","air_devices","air_branch","light_instances","pipe_devices","pipe_coils","pipe_fixtures","pipe_drops"]){
    const query=expandDesignSurvey({...band,step,...(step==="air_branch"?{element_ids:[32]}:{})});
    assert.match(query.source,/SurveyHeight\(XYZ p\).*Parse\(N\(p\.Z\),CultureInfo.InvariantCulture\)/);
    assert.match(query.source,/double height=SurveyHeight\(map.OfPoint\(location\)\);/);
    assert.match(query.source,/height>=-5.25d&&height<10.75d/);
    if(["pipe_coils","pipe_fixtures","pipe_drops"].includes(step))
      assert.match(query.source,/SurveyHeight\(pt\);\s*if\(height<lo\|\|height>=hi\)/);
    if(step==="pipe_drops")assert.match(query.source,/SurveyHeight\(p\);/);
  }
});
