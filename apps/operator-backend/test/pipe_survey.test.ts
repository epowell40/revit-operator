import assert from "node:assert/strict";
import test from "node:test";
import { expandDesignSurvey } from "../src/design/survey.js";
import { pipeFromReads } from "../src/design/pipe_input.js";
import { analyzeDesignStudy, designStudyGuidance } from "../src/design/study.js";

const q={target_revit_year:"2024",source:0,level:14,phase:10,band_ft:[-2,12]};
const tap={...q,step:"pipe_branch",anchor_id:11,port_id:0,service:"cold"};
test("pick a physical water feed in the design survey",()=>{
  const calls={...q,step:"pipe_devices"};
  const d=expandDesignSurvey({...calls,kind:"equipment"});
  assert.match(d.source,/Part\(e\)=="equipment"/);
  assert.match(d.source,/Limit=8/);
  for(const year of ["2023","2024","2025","2026","2027"]){
    const x=expandDesignSurvey({...tap,target_revit_year:year});
    assert.equal(x.mode,"read");
    assert.match(x.source,/DomainPiping/);
    assert.match(x.source,/IsConnectedTo/);
    assert.match(x.source,/PipeSystemType/);
    assert.match(x.source,/AtRoot/);
    assert.match(x.source,/Service="cold"/);
    assert.doesNotMatch(x.source,/DomainHvac|Transaction|\.ConnectTo\(|\.Set\(/);
  }
  for(const obj of [{...calls,limit:13},{...tap,service:"condensate"},{...tap,anchor_id:0},
      {...tap,port_id:undefined},{...tap,kind:"pipe"},{...tap,port_id:-1},{...tap,service:undefined},
      {...tap,anchor_id:2147483648,target_revit_year:"2023"},{...q,step:"air_devices",kind:"equipment"}])
    assert.throws(()=>expandDesignSurvey(obj));
  assert.match(designStudyGuidance("Check isolation valves on the domestic cold water risers",true),/pipe_isolation/);
  assert.match(JSON.stringify(analyzeDesignStudy({method:"pipe_isolation"})),/pipe_branch/);
});
const packet={source:0,level:14,phase:10,bandFt:null,port:0,root:11,service:"cold",
  schema:"operator.pipe-branch.v1",count:2,stamp:31,pages:2,cut:false};
const row=(id:number,kind:string,peer:number)=>[id,kind,33,"family","type","","","",null,0,
  [[0,[[peer,0]],[1,2,3],"In","DomesticColdWater",0]],-1,"CW"];
const a={...packet,nodes:[row(11,"fitting",12)],page:1};
const b={...packet,nodes:[row(12,"fixture",11)],page:2};
test("validate scope and ordered survey packets before expanding into one circuit per water service",()=>{
  const result=pipeFromReads([a,b],{});
  assert.equal(result.input.items[0].systems[0].nodes[1].level,undefined);
  assert.equal(result.input.items[0].systems[0].nodes[0].ports[0].x,1);
  assert.equal(result.context.feeds[0].count,2);
  assert.doesNotThrow(()=>analyzeDesignStudy(result.input));
  assert.doesNotThrow(()=>pipeFromReads([a,b,{...a,service:"hot"},{...b,service:"hot"}],{}));
  for(const bad of [[b,a],[a],[a,b,a,b],[a,{...b,stamp:1}],[a,{...b,source:1}],
     [a,{...b,level:15}],[a,{...b,nodes:a.nodes}],[{...a,root:10},{...b,root:10}],
     [a,b,{...a,service:"hot",phase:11},{...b,service:"hot",phase:11}]]){
    assert.throws(()=>pipeFromReads(bad,{}));
  }
  assert.throws(()=>pipeFromReads([a,b],{systems:[]}));
});
