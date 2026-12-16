import { test } from "node:test";
import assert from "node:assert/strict";
import { joinEnvelope } from "../src/design/envelope_input.js";
import { expandDesignSurvey } from "../src/design/survey.js";
import { screenEdges, type Run, type XY } from "../src/thermal/edge.js";

const plan={target_revit_year:"2024",step:"zone_envelope",source:2,level:3,phase:4,
  floor_number:1,series:5,shell_source:7,shell_phase:2,page:2,pages:2};
const block=(patch={})=>({...plan,...patch});
const a=[1,1,0,1,0,0,40,0,1,0,10,0], b=[1,2,0,1,40,0,40,30,1,0,10,0];
const c=[1,3,0,1,40,30,0,30,1,0,10,0], d=[1,4,0,1,0,30,0,0,1,0,10,0];
const walls=[a,b,c,d];
const room=(id:number,x:number,y:number)=>({id:"2:"+id,name:"Exam",loops:[[x,y,x+10,y,x+10,y+9,x,y+9]]});
const rooms=[room(8,0.5,0.5),room(9,18,12)];
const packet=(overrides={})=>({part:1,parts:1,shell:7,shellPhase:2,scope:[8,9],
  count:4,gaps:0,checked:true,runs:walls,...overrides});
const join=(pages:unknown[],rs:Record<string,unknown>[]=rooms)=>joinEnvelope("2:3:4:5",0,{floor:"1"},rs,pages);

test("envelope is an optional final group in a measured room series",()=>{
  for(const q of [block(),block({room_ids:[4]}),block({shell_source:0}),block({shell_phase:undefined}),block({envelope_parts:2,pages:3}),
     block({shell_source:undefined,shell_phase:undefined,envelope_complete:true})]){
    const s=expandDesignSurvey(q);
    assert.equal(s.mode,"read");
    for(const t of ["GetPhaseMap","GetTotalTransform","GetPanelIds","MatchesRoom","CrossSection","GetPhaseStatus"])
      assert.ok(s.source.includes(t),t);
  }
  const auto=expandDesignSurvey(block({shell_phase:undefined})).source;
  for(const part of ["complete=matched.SetEquals(active)","RequestedShellPhase=-1L",
                     "shellPhase<0&&complete&&options.Count==1","!options.Contains(shellPhase)"])
    assert.ok(auto.includes(part),part);
  for(const patch of [{shell_phase:0},{shell_source:undefined},{shell_source:2},{pages:1},
    {series:undefined},{floor_number:undefined},{page:1},{page:3},{room_ids:[5,5]},{envelope_parts:2},
    {target_revit_year:"2023",shell_phase:2147483648},{envelope_complete:1},{envelope_parts:5}])
    assert.throws(()=>expandDesignSurvey(block(patch)));
});

test("complete floor measures bearings from room side across two mapped sources",()=>{
  const result=join([packet()]);
  assert.deepEqual(result.rooms[0].exposure?.sort(),[180,270]);
  assert.deepEqual(result.rooms[1].exposure,[]);
  assert.equal(result.facade.closed,2);
  assert.equal(result.facade.phase,4);
  assert.equal(result.facade.shellPhase,2);
  assert.equal(result.facade.unknown,0);
  const parts=[packet({parts:2,runs:walls.slice(0,2)}),packet({parts:2,part:2,runs:walls.slice(2)})];
  assert.deepEqual(join(parts),result);
  for(const patch of [{shell:8},{scope:[8]},{shellPhase:3},{checked:false},{gaps:1},{part:1},{parts:3},
    {count:3},{scope:[9,8]},{runs:[a,c]},{runs:[d]},{runs:[c,[1,8,0,3,1,0,21,0,0.1,0,10,1]]}])
    assert.throws(()=>join([parts[0],{...parts[1],...patch}]));
  assert.throws(()=>join([packet({shell:-1,shellPhase:-1})]));
  assert.throws(()=>join([packet()],[{...rooms[0],exposure:[]}]));
  assert.throws(()=>join([packet()],[{...rooms[0],id:"2:12"}]));
  assert.throws(()=>join([packet()],[{...rooms[0],id:"7:8"}]));
  assert.throws(()=>join([packet()],[{...rooms[0],loops:[[0,0,0,0,0,0]]}]));
});

test("adjacent rooms, missing walls, unverified project context and coverage gaps stay unresolved",()=>{
  for(const patch of [{gaps:1},{checked:false},{scope:[8,9,11]},{scope:[]},{runs:[a,c,d],count:3},
                       {runs:[a,b,c,[1,4,0,1,0,30,0,0,1,0,3,0]]}]){
    const result=join([packet(patch)]);
    assert.equal(result.facade.unknown,2);
    assert.equal(result.rooms[0].exposure,undefined);
    assert.equal(result.rooms[1].checkedEnvelope,false);
    assert.ok(result.facade.possible.length);
  }
  const opposite={id:"2:10",name:"Waiting",loops:[[.5,-4,10.5,-4,10.5,-.5,.5,-.5]]};
  const result=join([packet({scope:[8,9,10]})],[...rooms,opposite]);
  assert.equal(result.rooms[0].checkedEnvelope,false);
  assert.equal(result.rooms[2].checkedEnvelope,false);
});

test("only actual panel and low sill contact can bridge an offset, including a mirrored rotated link",()=>{
  const curtain=[...a];curtain[3]=2;
  const panel=[1,6,0,3,1,0,14,0,.125,1,10,1],sill=[0,6,0,0,1,.25,14,.25,.5,0,2,0];
  const read=(extra:number[][])=>join([packet({runs:[curtain,b,c,d,...extra],count:4+extra.length})]);
  for(const extra of [[panel],[sill],[],[panel,sill.map((n,i)=>i===10?8:n)]])
    assert.equal(read(extra).rooms[0].checkedEnvelope,false);
  assert.deepEqual(read([sill,panel]).rooms[0].exposure?.sort(),[180,270]);
  const rotate=(x:number,y:number):XY=>[10+(y*4+x*3)/5,20+(x*4-y*3)/5];
  const runs:Run[]=walls.map(([,q,,,x,y,r,s,w])=>({id:"2:"+q,kind:"outer",widthFt:w,zMin:-1,zMax:8,
    start:rotate(r,s),end:rotate(x,y)}));
  const ring=[rotate(.5,.5),rotate(.5,10),rotate(10,10),rotate(10,.5)].flat();
  const v=screenEdges({runs,rooms:[{id:"a",ringsFt:[ring]}],complete:true,floorZ:0});
  assert.equal(v.rooms[0].directions.length,2);
  assert.ok(v.rooms[0].directions.some(([x,y])=>x===-.6&&y===-.8));
  assert.ok(v.rooms[0].directions.some(([x,y])=>x===-.8&&y===.6));
});

test("scoped surveys require every omitted room to be bounded and can only withdraw exposures",()=>{
  const p={scope:[8,9,11],guards:[[11,30,6,36,10]]};
  const pass=join([packet(p)]);
  assert.equal(pass.facade.fullFloor,false);
  assert.equal(pass.facade.complete,true);
  assert.deepEqual(pass.rooms[0].exposure?.sort(),[180,270]);
  const blocker=join([packet({...p,guards:[[11,0,-4,22,-.5]]})]);
  assert.equal(blocker.rooms[0].checkedEnvelope,false);
  for(const guards of [[],[[12,30,6,36,10]],[[8,30,6,36,10]],[[11,36,6,30,10]],[...p.guards,...p.guards]])
    assert.throws(()=>join([packet({...p,guards})]));
});
