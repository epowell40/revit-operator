import test from "node:test";
import assert from "node:assert/strict";
import { analyzePower } from "../src/equipment/analyze_power.js";
import { worktopPaths, type WorktopPaths } from "../src/equipment/worktop_paths.js";
import { planBoundary } from "../src/equipment/corridor_grid.js";

type Pair=[number,number];
const rect=(x:number,y:number,w:number,h:number):Pair[]=>[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const raw:WorktopPaths={
  topIn:32,undersideIn:30.5,riseIn:1,outline:rect(-1,-8,60,24),
  equipment:[{key:"desk",at:[20,0]}],
  openings:[{key:"slot",at:[8,0],passage:"opening"}],
  outlets:[{key:"low",at:[0,0],inward:[1,0],affIn:17}],
  blocks:[]
};
const run=(args:Partial<WorktopPaths>)=>worktopPaths({...raw,...args});
const call=(args:unknown)=>analyzePower({method:"worktop_paths", items:[args]});

test("a fixed counter path charges the rise, full vertical drop and two horizontal legs",()=>{
  const r=run({});
  assert.deepEqual(r.routes,[[0,0,0,3]]);
  assert.deepEqual(r.pending,[]);
  const s=call(raw);
  assert.ok("rows" in s);
  assert.deepEqual(s.rows,[r]);
  assert.equal(run({equipment:[{...raw.equipment[0]!,limitFt:2.99}]}).routes.length,0);
  assert.equal(run({equipment:[{...raw.equipment[0]!,limitFt:3}]}).routes.length,1);
  // Round up only after comparing the unrounded distance.
  assert.equal(run({riseIn:1.00001}).routes[0]![3],3.0001);
  const desc=analyzePower({method:"worktop_paths"});
  assert.ok("itemSchema" in desc&&/incomplete paths/.test(desc.note));
});

test("do not infer a through route from a cover over a second top or panel",()=>{
  const block=(x:number,y:number,z:number,h:number)=>({lowIn:z, highIn:z+h, outline:rect(x,y,2,3)});
  for (const b of [block(7,-1,20,1),block(2,-1,16,3),block(12,-1,32,3),block(12,0,33,1)]) {
    assert.deepEqual(run({blocks:[b]}).pending,[0]);
  }
  assert.deepEqual(run({blocks:[block(2,-1,18,3),block(12,-1,0,32)]}).routes,run({}).routes);
  assert.deepEqual(run({openings:[{...raw.openings[0]!,passage:"closed"}]}).blocked,[0]);
  assert.deepEqual(run({outlets:[{...raw.outlets[0]!,affIn:30.5}]}).blocked,[0]);
});

test("outlet side, equipment support and reentrant top edges all matter",()=>{
  assert.deepEqual(run({outlets:[{...raw.outlets[0]!,inward:[-1,0]}]}).blocked,[0]);
  assert.deepEqual(run({equipment:[{key:"opposite",at:[-.5,0]}]}).pending,[0]);
  assert.deepEqual(run({equipment:[{key:"edge",at:[20,16]}]}).outside,[0]);
  const outline:Pair[]=[[-1,-4],[30,-4],[30,5],[14,5],[14,-1],[13,-1],[13,5],[-1,5]];
  const a=run({outline});
  assert.deepEqual(a.outside,[]);
  assert.deepEqual(a.pending,[0]);
  const region=planBoundary(outline);
  assert.equal(region.intersects({x:13.1,y:3},{x:13.7,y:3}),false);
  assert.equal(region.intersects({x:13.1,y:3},{x:14,y:3}),true);
});

test("deduplicate route alternatives, favor an open passage and retain an unknown insert as provisional",()=>{
  const openings:WorktopPaths["openings"]=[
    {key:"b",at:[4,2],passage:"opening"},
    {key:"a",at:[4,-2],passage:"opening"},
    {key:"covered",at:[6,0],passage:"insert"}];
  assert.equal(run({openings}).routes[0]![2],1);
  assert.equal(run({openings:openings.slice().reverse()}).routes[0]![2],1);
  assert.equal(run({openings:[openings[2]!]}).routes.length,1);
  assert.equal(run({openings:[]}).routes.length,0);
  assert.deepEqual(run({equipment:[]}).routes,[]);
});

test("translation, rotation and mirroring leave reach unchanged",()=>{
  const route=run({});
  for(const sign of [1,-1]){
    const shift=([x,y]:Pair):Pair=>[79.6-y,91.3+sign*x];
    const q=run({
      outline:raw.outline.map(shift),
      openings:raw.openings.map(p=>({...p,at:shift(p.at)})),
      equipment:raw.equipment.map(p=>({...p,at:shift(p.at)})),
      outlets:raw.outlets.map(p=>({...p,at:shift(p.at),inward:[0,sign]}))
    });
    assert.deepEqual(q,route)
  }
});

test("reject inconsistent or ambiguous survey inputs",()=>{
  const out=raw.outlets[0]!,gap=raw.openings[0]!;
  for (const o of [
    {topIn:raw.undersideIn},{blocks:[{outline:raw.outline,lowIn:1,highIn:0}]},
    {outlets:[{...out,inward:[0,0]}]},{outlets:[out,{...out,key:"duplicate"}]},
    {equipment:[...raw.equipment,...raw.equipment]},{openings:[gap,{...gap,key:"other"}]},
    {openings:[{...gap,at:[200,0]}]},{openings:[{...gap,passage:"ignore"}]},
    {outline:[[0,0],[3,2],[2,0],[0,2]]},{takeCredit:true}
  ])assert.throws(()=>call({...raw,...o}))
});
