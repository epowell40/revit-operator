import assert from "node:assert/strict";
import test from "node:test";
import {analyzeDesignStudy} from "../src/design/study.js";

function room(id:string,name:string,x:number,y:number,u:number,v:number){
  return {id,name,ringsFt:[[[x,y],[u,y],[u,v],[x,v]]]};
}
const p=room("p","Patient room",0,0,12,12);
const hall=room("c","Corridor",-5,-8,30,-.5);
const door=(id:string,x:number,y:number,a:string,b:string)=>({id,xyFt:[x,y],doorNormal:[0,1],joins:[a,b]});
const d=door("d",5,-.25,"p","c");
const target={roomId:"p",entryIds:["d"]};
const base={rooms:[p,hall],doors:[d],targets:[target],complete:true};
function check(patch={}):any{
  const answer:any=analyzeDesignStudy({method:"call_entry",items:[{...base,...patch}]});
  return answer.rows[0].entries;
}
const first=(patch={})=>check(patch)[0];
test("an entry location uses both joined polygons through rotations and mirrored or reversed normals",()=>{
  for(const deg of [0,27,90,162,231,302])for(const mirror of [-1,1])for(const sign of [-1,1]){
    const a=deg*Math.PI/180,s=Math.sin(a),c=Math.cos(a);
    const pt=([x,y]:number[])=>[100+mirror*x*c-y*s,40+mirror*x*s+y*c];
    const answer=first({rooms:base.rooms.map(r=>({...r,ringsFt:r.ringsFt.map(t=>t.map(pt).reverse())})),
      doors:[{...d,xyFt:pt(d.xyFt),doorNormal:[-sign*s,sign*c],joins:["c","p"]}]});
    assert.equal(answer.state,"candidate");
    const [x,y]=pt([5,-2.5]);
    const [i,j]=answer.proposal.pointFt;
    assert.ok(Math.hypot(i-x,j-y)<1e-5);
    assert.equal(answer.proposal.to,"c");
  }
  assert.equal(first({complete:false}).state,"review");
  assert.deepEqual(first({setbackFt:1}).proposal.pointFt,[5,-1.5]);
});
test("a thin corridor strip cannot be replaced by a distant region past a void",()=>{
  const hole=room("h","opening",2,-4,9,-1).ringsFt[0];
  const split={...hall,ringsFt:[...hall.ringsFt,hole]};
  for(const patch of [
    {rooms:[p,split]},{rooms:[p,{...hall,ringsFt:[]}]},{rooms:[p,{...hall,name:"Unknown"}]},
    {rooms:[p,hall,room("q","Storage",4,-4,6,-1)]},
    {targets:[{roomId:p.id,entryIds:[]}]},{doors:[]},
    {doors:[{...d,doorNormal:[.7,.7]}]},{doors:[{...d,doorNormal:[0,0]}]},
    {doors:[{...d,xyFt:[5,6]}]},{doors:[d,door("d2",8,-.25,"c","p")]}
  ]){
    const result=first(patch);
    assert.equal(result.state,"hold");
    assert.ok(!result.proposal);
  }
  for(const patch of [{doors:[d,d]},{rooms:[p,p]},{doors:[door("x",1,2,"c","c")]},
    {doors:[door("x",1,2,"c","z")]},{targets:[target,target]},{setbackFt:-1}])assert.throws(()=>check(patch));
});
test("one direct entry and an anteroom keep both routes, only a provisional choice and no extra light",()=>{
  const ante=room("a","Ante Room",12.5,0,22,10);
  const inDoor={...door("in",12.25,6,"p","a"),doorNormal:[1,0]};
  const out=door("out",17,-.25,"a","c");
  const rooms=[p,hall,ante];
  const both=first({rooms,doors:[out,d,inDoor]});
  assert.equal(both.state,"review");
  assert.deepEqual(both.proposal.path,["d"]);
  assert.deepEqual(both.alternatives.map((a:any)=>a.path),[["in","out"]]);
  const via={rooms,doors:[inDoor,out],targets:[{roomId:"p",entryIds:["in"]}]};
  assert.deepEqual(first(via).proposal.path,["in","out"]);
  assert.equal(first({...via,doors:[inDoor]}).state,"hold");
  const second=room("q","Patient room",22.5,0,32,10);
  const other={...door("other",22.25,5,"a","q"),doorNormal:[1,0]};
  const shared=check({rooms:[...rooms,second],doors:[inDoor,out,other],targets:[...via.targets,{roomId:"q",entryIds:["other"]}]});
  for(const r of shared)assert.ok(r.warnings.includes("confirm_shared_signal"));
});

test("a ceiling return can shift an entry along its door normal without crossing a hall or a hole",()=>{
  const face=(zFt:number,...boxes:ReturnType<typeof room>[])=>({zFt,ringsFt:boxes.map(r=>r.ringsFt[0])});
  const a=room("a","",0,-2.5,20,0),b=room("b","",0,-10,20,-2.45);
  const near={ceiling:"near",faces:[face(8.5,a)]};
  const far={ceiling:"far",faces:[face(9,b)]};
  const overhead={radiusIn:4.5,floorFt:0,corridors:["c"],surfaces:[near,far]};
  const pos=first({overhead});
  assert.equal(pos.state,"candidate");
  assert.deepEqual(pos.proposal.pointFt,[5,-2]);
  assert.equal(pos.proposal.support.ceiling,"near");
  assert.equal(pos.proposal.support.shiftIn,-6);
  assert.deepEqual(pos.proposal.support.initialFt,[5,-2.5]);
  assert.equal(first({overhead:{...overhead,surfaces:[far]}}).proposal.support.shiftIn,6);
  assert.equal(first({overhead:{...overhead,surfaces:[{ceiling:"ok",faces:[face(9,hall)]}]}}).proposal.support.shiftIn,0);
  const refit=(...surfaces:any[])=>first({overhead:{...overhead,surfaces}});
  const blocker=room("lower","",5.2,-5,7,0);
  const gap=room("void","",4.8,-5,5.2,-1);
  const south=room("south","",0,-8,20,-4.26);
  for(const item of [
    refit(),refit({ceiling:"out",faces:[face(9,south)]}),
    refit({ceiling:"upper",faces:[face(10,hall)]},{ceiling:"low",faces:[face(8.5,blocker)]}),
    refit({ceiling:"opening",faces:[face(10,hall,gap)]}),
    refit(near,far,{ceiling:"inclined",faces:[],blocked:[4,-4,6,-1]}),
    refit(near,far,{ceiling:"unknown",faces:[],blocked:null}),
    refit({ceiling:"lower",faces:[face(3,hall)]}),
    refit({ceiling:"dup1",faces:[face(9,hall)]},{ceiling:"dup2",faces:[face(9,hall)]})
  ]){
    assert.equal(item.state,"hold");
    assert.equal(item.proposal,null);
    assert(item.warnings.includes("verify_ceiling_support"));
  }
  assert.equal(refit(near,far,{ceiling:"slope",faces:[],blocked:[55,10,60,20]}).state,"candidate");
  assert.throws(()=>refit(near,near));
  assert.throws(()=>first({overhead:{...overhead,radiusIn:0}}));
  assert.throws(()=>first({overhead:{...overhead,radiusIn:19}}));
  assert.equal(first({overhead:{...overhead,corridors:["else"]}}).state,"hold");
});
