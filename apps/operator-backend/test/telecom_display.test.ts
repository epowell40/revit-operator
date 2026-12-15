import assert from "node:assert/strict";
import test from "node:test";
import { analyzeDesignStudy } from "../src/design/study.js";

function frame(){
  const display={id:74,type:8,category:"Specialty equipment",label:"Wall TV",description:"",
    position:[6,0,105],center:[6,0.2,106],parent:-1,joins:null,facing:[0,-1]};
  const room={id:10,number:"11",department:"",name:"Lounge",areaSqFt:96,
    ringsFt:[[[0,0],[12,0],[12,8],[0,8]]],edgeOwners:[[14,15,16,17]]};
  const packet={schema:"operator.space-survey.v1",source:5,phase:4,level:2,floorFt:100,
    focus:"data",excluded:0,screened:3,outside:4,restricted:false,
    adjacent:[],rooms:[room],instances:[display]};
  const profile={type:8,basis:"Wall display detail and equipment order",offsetIn:8,affIn:72,
    widthIn:40,heightIn:24,bottomFromInsertionIn:0,height:"prefer"};
  const shared={profiles:[profile],plateIn:[4,4.5],source:5,reachIn:8};
  return {display,room,packet,profile,shared};
}
const run=(surveys:unknown[],shared:unknown=frame().shared):any=>{
  const reply:any=analyzeDesignStudy({method:"data_display",items:[{surveys}],shared});
  return reply.rows[0];
};
test("display center stays on the room side after rotation, reflection and reversed facing",()=>{
  const {packet,display}=frame();
  const frozen=structuredClone(packet);
  const move=([x,y,...rest]:number[],a:number,b:number,m:number,dx=0,dy=0)=>
    [dx+a*x-b*m*y,dy+b*x+a*m*y,...rest];
  for(const deg of [0,15,90,180,237])for(const mirror of [-1,1])for(const sign of [-1,1]){
    const a=Math.cos(deg*Math.PI/180),b=Math.sin(deg*Math.PI/180);
    const map=(p:number[])=>move(p,a,b,mirror,41,-12);
    const r=packet.rooms[0];
    const result=run([{...packet,rooms:[{...r,ringsFt:r.ringsFt.map(q=>q.map(map))}],
      instances:[{...display,position:map(display.position),center:map(display.center),
        facing:move([0,sign],a,b,mirror)}]}]);
    assert.equal(result.candidates,1);
    const [v]=result.rows;
    assert.equal(v.edgeOwner,14);
    assert.deepEqual([v.room,v.number,v.endpoint],["5:10","11","5:74"]);
    const axis=move([0,1],a,b,mirror);
    const goal=map([6-mirror*8/12,0,106]);
    for(let i=0;i<3;i++)assert.ok(Math.abs(v.originFt[i]-goal[i])<.00001);
    for(let i=0;i<2;i++)assert.ok(Math.abs(v.inward[i]-axis[i])<.00001);
  }
  assert.deepEqual(packet,frozen);
});
test("a preferred AFF can move into the visible screen while a fixed height holds",()=>{
  const {packet,room,profile,shared}=frame();
  const check=(patch:unknown)=>run([packet],{...shared,profiles:[Object.assign({},profile,patch)]}).rows[0];
  const q=check({affIn:48});
  assert.equal(q.heightReview,true);
  assert.equal(q.affIn,72);
  assert.equal(check({bottomFromInsertionIn:-12,height:"center",affIn:undefined}).affIn,60);
  assert.equal(check({height:"fixed",affIn:48}).state,"hold");
  assert.equal(check({offsetIn:-19}).state,"hold");
  assert.equal(check({heightIn:4}).state,"hold");
  assert.throws(()=>check({height:"center"}));
  const p={...packet,excluded:2,rooms:[{...room,footprintSource:"closed_shell",edgeOwners:[[-1,-1,-1,-1]]}]};
  const sample=run([p]);
  assert.equal(sample.excluded,2);
  assert.equal(sample.rows[0].edgeOwner,null);
});
test("screening preserves incomplete scopes, duplicate centers and conflicting serving sides",()=>{
  const {packet,display,room,shared}=frame();
  const one=(patch:object)=>run([{...packet,...patch}]);
  for(const change of [{center:null},{center:[6,-1,106]},{parent:22},{label:"Future screen"},
      {facing:[1,0]},{position:null},{position:[6,3,105],center:[6,3.1,106]}]){
    assert.equal(one({instances:[{...display,...change}]}).rows[0].state,"hold");
  }
  assert.equal(one({rooms:[room,{...room,id:11}]}).rows[0].state,"hold");
  assert.equal(one({rooms:[{...room,areaSqFt:240}]}).rows[0].state,"hold");
  const pair=one({instances:[display,{...display,id:75}]});
  assert.equal(pair.candidates,0);
  assert.equal(pair.rows.length,2);
  assert.deepEqual(one({instances:[{...display,type:14}]}).missingTypes,[8]);
  const next={...packet,rooms:[{...room,id:11,ringsFt:[[[12,0],[24,0],[24,8],[12,8]]]}]};
  assert.equal(run([packet,next]).rows.length,1);
  for(const patch of [{focus:"all",restricted:true,screened:0,outside:0},{focus:"call"},{floorFt:7},
    {phase:2},{level:3},{source:55},{instances:[{...display,center:[5,.3,106]}]}])
    assert.throws(()=>run([packet,{...next,...patch}]));
  assert.throws(()=>run([packet,packet]));
  assert.throws(()=>run([packet],{...shared,profiles:[...shared.profiles,...shared.profiles]}));
});
