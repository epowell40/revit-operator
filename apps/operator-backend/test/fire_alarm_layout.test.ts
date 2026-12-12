import {test} from "node:test";
import assert from "node:assert/strict";
import {layoutStudy,tagOffset} from "../src/equipment/fire_alarm_layout.js";
import {fireAlarmGuidance} from "../src/equipment/fire_alarm.js";
const p=(x:number,y:number)=>({x,y});
const room=[[p(0,0),p(30,0),p(30,10),p(10,10),p(10,30),p(0,30)]];
const options=[{id:"a",x:20,y:5,reachFt:30},{id:"b",x:5,y:20,reachFt:30}];
test("actual return blocks one device, greedy stops on no gain",()=>{
  const targets=[p(25,5),p(5,25)];
  assert.equal(layoutStudy(room,targets,options,"square",1,1).misses.length,1);
  assert.deepEqual(layoutStudy(room,targets,options,"square",6,1).selected,["a","b"]);
  assert.equal(layoutStudy(room,targets,[],"disk",2,1).misses.length,2);
  assert.equal(layoutStudy(room,targets,options,"disk",2,25).misses.length,1);
  assert.throws(()=>layoutStudy(room,targets,[options[0],options[0]],"disk",2,1));
});
const tag={left:4,bottom:4,right:6,top:6};
test("only translate an editable tag, stay inside room and avoid other marks",()=>{
  const offsets=[p(-12,0),p(8,8),p(6,0),p(0,3)];
  assert.deepEqual(tagOffset(room,tag,true,[tag],offsets),{state:"move",x:0,y:3});
  assert.equal(tagOffset(room,tag,false,[tag],offsets).state,"fixed");
  assert.equal(tagOffset(room,tag,true,[],offsets).state,"clear");
  assert.equal(tagOffset(room,tag,true,[tag],offsets.slice(0,2)).state,"no-fit");
  const hole=[p(4.5,7.5),p(5.5,7.5),p(5.5,8.5),p(4.5,8.5)];
  assert.equal(tagOffset([...room,hole],tag,true,[tag],[p(0,3)]).state,"no-fit");
  assert.match(fireAlarmGuidance("fire alarm layout"),/room tag/);
});
