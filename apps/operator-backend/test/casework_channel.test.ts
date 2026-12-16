import assert from "node:assert/strict";
import { test } from "node:test";
import { studyIsland, type IslandBrief, type IslandPlate } from "../src/equipment/casework_channel.js";
import { generalPowerGuidance } from "../src/equipment/general_power.js";

function example():IslandBrief {
  const plates:IslandPlate[]=[];
  for (const sign of [-1,1]) {
    for (const x of [-4,0,4,4.5]) {
      plates.push({id:String(plates.length), center:{x,y:sign/4},face:{x:0,y:sign},affIn:x===4.5?43:46,
        widthIn:3,heightIn:4.5,depthIn:2.125,service:x===4.5?"data":"power"});
    }
    for (const y of [-.25,.25]) {
      plates.push({id:String(plates.length),center:{x:6*sign,y},face:{x:sign,y:0},affIn:20,
        widthIn:4.5,heightIn:4.5,depthIn:2.125,service:y<0?"data":"power"});
    }
  }
  return {section:"Service elevation",returns:"Both returns",kind:"empty-channel",plates};
}

test("Two-sided field-fitted service preserves elevation, side and every original member",()=>{
  for (const hand of [-1,1]) for (const angle of [0,1.085,Math.PI/2,Math.PI]) {
    const d=example();
    const rotate=({x,y}:{x:number;y:number})=>({x:hand*x*Math.cos(angle)-y*Math.sin(angle),y:hand*x*Math.sin(angle)+y*Math.cos(angle)});
    d.plates=d.plates.reverse().map(p=>{
      const pos=rotate(p.center);
      return {...p,center:{x:pos.x+850,y:pos.y-200},face:rotate(p.face)};
    });
    const before=structuredClone(d);
    const result=studyIsland(d);
    assert.deepEqual(d,before);
    assert.equal(result.status,"review");
    const [bar,left,right]=result.supports;
    assert.ok(Math.abs(bar.lengthFt-12)<1e-6&&Math.abs(bar.depthFt-.5)<1e-6);
    assert.equal(bar.heightIn,8);
    assert.equal(left.heightIn,5);
    assert.equal(right.members.length,2);
    const members=result.supports.flatMap(s=>s.members);
    assert.equal(members.length,d.plates.length);
    assert.equal(members.filter(m=>m.service==="power").length,8);
    for(const source of d.plates){
      const p=members.find(m=>m.id===source.id)!;
      assert.equal(p.affIn,source.affIn);
      assert.ok(Math.hypot(p.center.x-source.center.x,p.center.y-source.center.y)<1e-6);
      assert.ok(Math.abs(source.face.x*p.face.x+source.face.y*p.face.y-1)<1e-6);
    }
  }
});

test("Only bounded depth corrections, never a slide along the cabinet",()=>{
  const d=example();
  d.plates[0].center.y+=.2/12;
  const q=studyIsland(d);
  assert.equal(q.status,"review");
  const first=q.supports[0].members.find(p=>p.id==="0")!;
  assert.equal(first.center.x,d.plates[0].center.x);
  assert.ok(Math.abs(first.shiftIn-.1)<1e-6);
  d.plates[0].center.y+=.5/12;
  assert.equal(studyIsland(d).status,"held");
});

test("Ambiguous or physically inconsistent requests produce no envelope",()=>{
  const edits:((b:IslandBrief)=>void)[]=[
    b=>b.kind="prewired", b=>b.kind="unknown", b=>b.section="", b=>delete b.returns,
    b=>b.plates.pop(), b=>b.plates.splice(3,1), b=>b.plates[1].face={x:1,y:0},
    b=>b.plates[1].center.x=b.plates[2].center.x, b=>b.plates[1].depthIn=5,
    b=>b.plates[5].center.x+=3, b=>b.plates[1].affIn=85, b=>b.plates[0].center.x=-7,
    b=>b.plates[3].center.x=4.04, b=>b.plates.forEach(p=>p.face={x:-p.face.x,y:-p.face.y})
  ];
  for (const edit of edits) {
    const d=example(); edit(d);
    const q=studyIsland(d);
    assert.equal(q.status,"held",String(edit));
    assert.equal(q.supports.length,0);
  }
});

test("Duplicate identity, invalid location and dimensions are errors",()=>{
  for(const v of [{id:"0"},{depthIn:-1},{affIn:NaN},{face:{x:1,y:1}},{widthIn:Infinity}]){
    const q=example();
    Object.assign(q.plates[1],v);
    assert.throws(()=>studyIsland(q),/dimensions/);
  }
});

test("Floor instructions distinguish empty service sections and prewired strips",()=>{
  const help=generalPowerGuidance("Design power for this hospital floor.");
  assert.match(help,/empty casework channel/);
  assert.match(help,/Never stack conventional wall plates/);
});
