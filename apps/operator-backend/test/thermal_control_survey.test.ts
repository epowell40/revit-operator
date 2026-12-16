import assert from "node:assert/strict";
import test from "node:test";
import { controlInput } from "../src/design/control_input.js";
import { expandDesignSurvey } from "../src/design/survey.js";
import { analyzeDesignStudy, boundedStudy } from "../src/design/study.js";

const args={target_revit_year:"2024",step:"zone_controls",source:2,level:5,phase:6,room_ids:[11]};
const room={number:"A-B",room:{id:"2:11",name:"Office",loops:[[0,0,14,0,14,12,0,12]]}};
const face=[42,-2,0,18,0,0,1];
const door=[38,"door","Cased opening",-.5,3,1,6,0,8,[0,4],[11,"A-B","Office"],[12,"C","Workroom"]];
const fridge=[50,"heat","Refrigerator",0,0,7,2,.1,4,[2,1],null,null];
const packet={schema:"operator.control-survey.v1",source:2,level:5,phase:6,floorFt:0,heightFt:4,skipped:0,
  rooms:[room],faces:[face],obstacles:[door,fridge]};
const run=(overrides={})=>{
  const {input,context}=controlInput({...packet,...overrides});
  const study=analyzeDesignStudy(input);
  assert.ok("rows" in study);
  const result:any=study.rows[0];
  return {context,result};
};

test("thermal survey accepts only measured control context or exact short room lists",()=>{
  const code=expandDesignSurvey({...args,control_height_in:46}).source;
  for(const term of ["HostObjectUtils.GetSideFaces","FaceNormal","ClosedShell","GetEdgesAsCurveLoops","get_FromRoom","Height=46d"])
    assert.ok(code.includes(term));
  for(const q of [{room_ids:[]},{room_ids:[1,2,3,4,5]},{control_height_in:90},{element_ids:[1]}])
    assert.throws(()=>expandDesignSurvey({...args,...q}));
  const list={target_revit_year:"2024",step:"rooms",source:2,level:5,phase:6};
  const read=expandDesignSurvey({...list,room_numbers:["East.7-4a"]});
  assert.ok(read.source.includes("OrdinalIgnoreCase"));
  assert.ok(!read.source.includes("East.7-4a"));
  for(const room_numbers of [[],["a","A"],["a'"],["??"],["*/"],["x\n y"],[5]])
    assert.throws(()=>expandDesignSurvey({...list,room_numbers}));
});
test("control studies clip to the serving face, account for heat and preserve connection evidence",()=>{
  const {context,result}=run();
  assert.equal(context.rooms[0].number,"A-B");
  assert.equal(context.rooms[0].heatCount,1);
  assert.equal(context.doors[0].type,"Cased opening");
  assert.equal(result.wall,"2:42");
  assert.equal(result.status,"provisional");
  assert.ok(result.xy[0]>8.49 && result.xy[1]===0);
  assert.deepEqual(result.inward,[0,1]);
  assert.equal(run({faces:[[42,12,0,1,0,0,-1]]}).result.status,"hold");
  assert.equal(run({faces:[[42,1,0,4,0,0,1]]}).result.status,"hold");
  assert.equal(run({faces:[[42,1,-1,11,-1,0,1]]}).result.status,"hold");
});
test("ambiguous controls and displaced identity cannot silently certify usable walls",()=>{
  const bad=door.slice();bad[10]=[11,"B","Other"];
  for(const patch of [{obstacles:[door,door]},{rooms:[room,room]},{verified:true},
    {source:0},{obstacles:[bad]},{faces:[[42,0,0,10,0,1,0]]},{faces:[[42,0,0,10,0,0,.5]]},
    {faces:[[42,0,0,10,0,0,1,1]]},{obstacles:[fridge.slice(0,-1)]}])
    assert.throws(()=>run(patch));
});

test("a control summary keeps late appliances, doors and all held section conflicts",()=>{
  const heat=Array.from({length:9},(_,i)=>[100+i,...fridge.slice(1)]);
  const doors=Array.from({length:13},(_,i)=>[200+i,...door.slice(1)]);
  const {context}=run({obstacles:[...doors,...heat]});
  assert.equal(context.surveyedObstacles,22);
  assert.equal(context.rooms[0].heat.at(-1)?.id,"2:108");
  assert.equal(context.doors.at(-1)?.id,"2:212");
  const counters=Array.from({length:8},(_,i)=>[300+i,"casework","Low cabinet",0,0,14,8,0,2.8,null,null,null]);
  const hit=run({obstacles:counters,floorFt:74}).context.rooms[0].section!;
  assert.equal(hit.originFt.length,3);
  assert.equal(hit.originFt[2],74);
  assert.equal(hit.check.length,hit.intersections);
  assert.equal(hit.check.at(-1)?.id,"2:307");
  assert.equal(hit.check.at(-1)?.kind,"casework");
  assert.doesNotThrow(()=>boundedStudy({context}));
  const crowded=Array.from({length:192},(_,i)=>[500+i,"heat","X".repeat(95),...fridge.slice(3)]);
  assert.throws(()=>boundedStudy(run({obstacles:crowded})),/24 KiB/);
});

test("a low counter can permit a plate study without passing the standing check",()=>{
  const counter=[64,"casework","L-shaped top",0,0,14,8,2.6,2.8,null,null,null];
  const q=run({obstacles:[counter]});
  assert.equal(q.result.status,"hold");
  const hit=q.context.rooms[0].section!;
  assert.equal(hit.wall,"2:42");
  assert.match(hit.study,/Wall band only/);
  assert.equal(hit.intersections,1);
  assert.equal(hit.check[0].id,"2:64");
  const tall=counter.slice();tall[8]=6;
  const repeat=run({obstacles:[tall]});
  assert.match(repeat.context.rooms[0].section!.study,/Plate and approach unresolved/);
  assert.equal(repeat.result.status,"hold");
  const hot=tall.slice();hot[1]="heat";
  assert.equal(run({obstacles:[hot]}).context.rooms[0].section,undefined);
  const noLocation:unknown[]=door.slice();noLocation[9]=null;
  assert.throws(()=>run({obstacles:[noLocation]}));
});
