import assert from "node:assert/strict";
import test from "node:test";
import {controlInput} from "../src/design/control_input.js";
import {analyzeDesignStudy} from "../src/design/study.js";

const a={id:"5:11",name:"Manager office",loops:[[0,0,12,0,12,10,0,10]],exposure:[]};
const b={id:"5:12",name:"Office",loops:[[12.5,0,24,0,24,10,12.5,10]],exposure:[]};
function study(left={},right={}){
  const result:any=analyzeDesignStudy({method:"zone_layout",items:[{floor:"B",rooms:[{...a,...left},{...b,...right}]}]});
  return result.rows[0];
}
const one={taskSeats:["5:13"]},privateOffice={taskSeats:["5:14"]},staffOffice={taskSeats:["5:15","5:16","5:17"]};

test("office pairs screen different work patterns without inferring loads or occupancy",()=>{
  assert.equal(study().stats.zones,1);
  const split=study(one,staffOffice);
  assert.equal(split.stats.zones,2);
  assert.equal(split.stats.missing.loadClass,2);
  for(const row of split.rows)assert.match(row.review.join(" "),/task chair/i);
  assert.equal(study(one).stats.zones,2);
  const pair=study({...one,priority:7},privateOffice);
  assert.equal(pair.stats.zones,1);
  assert.equal(pair.rows[0].ttRoom,a.id);
  assert.equal(study({...one,flow:"constant"},privateOffice).stats.zones,2);
  assert.equal(study({...one,dedicated:true},privateOffice).stats.zones,2);
  assert.equal(study({...one,exposure:[90]},privateOffice).stats.zones,2);
});

test("office task seats need distinct identities and an office use",()=>{
  for(const value of [[],["s","s"],[b.id],["5:14"]])assert.throws(()=>study({taskSeats:value},privateOffice));
  assert.throws(()=>study({...one,use:"exam"},privateOffice));
});

const chair=(id:number,label:string,x:number,y:number,role="furniture",lo=0,hi=3)=>
  [id,role,label,x-1,y-1,x+1,y+1,lo,hi,[x,y],null,null];
function read(obstacles:unknown[],name=a.name){
  const result=controlInput({schema:"operator.control-survey.v1",source:5,level:8,phase:9,
    floorFt:25,heightFt:4,skipped:0,faces:[],rooms:[{number:"B-37",room:{id:a.id,name,loops:a.loops}}],obstacles});
  return result.context.rooms[0] as any;
}
test("retained furniture associates a physical chair once and excludes guest, unrelated and off-floor instances",()=>{
  const obs=[
    chair(61,"M21/Chair - task",3,2),chair(62,"Task_Chair with arms",3.02,2),chair(63,"Workstation chair",7,5),
    chair(64,"Spare desk chair",3,5),chair(65,"Guest chair / Task chair collection",9,6),
    chair(66,"Visitor chair",10,9),chair(67,"Desk chair",6,19),chair(68,"Task chair",3,8,"heat"),
    chair(69,"Desk chair",9,3,"furniture",5,8),chair(70,"Conference chair",3,9),
    chair(71,"Stacking desk chair",9,7),chair(72,"Wireless monitor",6,3)
  ];
  assert.deepEqual(read(obs).taskSeats,["5:61","5:63"]);
  assert.deepEqual(read([...obs].reverse()).taskSeats,["5:61","5:63"]);
  assert.equal(read(obs,"Patient room").taskSeats,undefined);
  assert.equal(read([chair(61,"Chair",1,2)]).taskSeats,undefined);
});
