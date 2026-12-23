import assert from "node:assert/strict";
import test from "node:test";
import {analyzeDesignStudy,designStudyGuidance} from "../src/design/study.js";
import {slotApproachGuidance} from "../src/air_layout/slot_approach.js";

const method="slot_approach";
const target={source:0,id:40,role:"supply",kind:"assigned_station",pointFt:[0,4,12],ref:"Surveyed branch station"};
const straight={requiredIn:18,currentIn:8,turnedIn:26,ref:"Detail and measured obstacle sweep"};
const base={source:0,terminalId:10,connectorId:0,role:"supply",direction:"In",state:"open",
  centerFt:[0,0,10],originFt:[0,-.25,11],outward:[0,-1,0],portRef:"Measured side collar",target,straight};
function run(changes:Record<string,unknown>={}){
  return (analyzeDesignStudy({method,items:[{...base,...changes}]}) as any).rows[0];
}

test("same-center turn moves the collar, preserves elevation and only recommends review",()=>{
  const before=structuredClone(base);
  const r=run();
  assert.equal(r.action,"review_half_turn");
  assert.equal(r.current.relation,"opposed");
  assert.deepEqual(r.current.offsetsFt,[{forward:-4.25,left:0,rise:1}]);
  assert.deepEqual(r.turned.originFt,[0,.25,11]);
  assert.deepEqual(r.turned.offsetsFt,[{forward:3.75,left:0,rise:1}]);
  assert.match(r.reason,/host.*obstacles.*tags/);
  assert.deepEqual(base,before);
});

test("use the same outward convention for a rotated return, regardless of flow",()=>{
  const r=run({role:"return",direction:"Out",centerFt:[10,20,10],originFt:[10.15,20.2,11],
    outward:[.6,.8,0],target:{...target,role:"return",pointFt:[12,25,10]},
    straight:{...straight,currentIn:18}});
  assert.equal(r.action,"retain_side");
  assert.deepEqual(r.current.offsetsFt,[{forward:4.95,left:1.4,rise:-1}]);
  assert.equal(r.turned.relation,"opposed");
  assert.equal(run({direction:"Out"}).action,"hold");
  assert.equal(run({role:"return",direction:"Out",target:{...target,role:"return",kind:"supply_outlet"}}).action,"hold");
});

test("connected devices are preserved even when the distant outlet is behind them",()=>{
  const r=run({state:"connected",target:{...target,kind:"supply_outlet"}});
  assert.equal(r.current.relation,"opposed");
  assert.equal(r.action,"preserve_connected");
  assert.equal(r.turned,null);
  assert.match(r.reason,/first_leg/);
  assert.equal(run({state:"connected",outward:[0,0,1]}).action,"preserve_connected");
  assert.equal(run({state:"unknown"}).turned,null);
});

test("finite runs and unit outlets need an actual station, even when both ends are behind",()=>{
  const runTarget={...target,kind:"assigned_run",endFt:[0,-2,11]};
  const r=run({target:runTarget});
  assert.equal(r.action,"hold");
  assert.equal(r.current.relation,"uncertain");
  assert.deepEqual(r.current.offsetsFt.map((x:any)=>x.forward),[-4.25,1.75]);
  for(const t of [{...runTarget,endFt:[2,3,11]},{...target,kind:"supply_outlet"}]){
    const held=run({target:t});
    assert.equal(held.action,"hold");
    assert.equal(held.current.relation,"opposed");
    assert.equal(held.turned.relation,"ahead");
  }
  assert.equal(run({target:{...runTarget,endFt:[0,4,18]}}).action,"hold");
});

test("reject assumptions, unrelated sources, ambiguous directions and unsupported axes",()=>{
  for(const edit of [{source:2},{role:"return"},{id:base.terminalId},{kind:"unassigned"}])
    assert.equal(run({target:{...target,...edit}}).current,null);
  for(const change of [{target:undefined},{direction:"Bidirectional"},{direction:"unknown"},
    {outward:[0,1,0]},{outward:[0,0,1]},{outward:[0,-2,0]},{originFt:[0,0,11]}])
    assert.equal(run(change).action,"hold");
  for(const pointFt of [[0,0,11],[100,4,11],[0,.25,17]]){
    const r=run({target:{...target,pointFt}});
    assert.equal(r.action,"hold");
    assert.equal(r.current.relation,"uncertain");
  }
});

test("a forward point alone cannot establish straight room or a usable turn",()=>{
  for(const measured of [undefined,{requiredIn:18,ref:"Detail only"},{...straight,turnedIn:17.9}])
    assert.equal(run({straight:measured}).action,"hold");
  const r=run({target:{...target,pointFt:[0,1.5,12]}});
  assert.equal(r.turned.straight,"short_projection");
  assert.equal(r.action,"hold");
  const ahead=run({target:{...target,pointFt:[0,-10,11]}});
  assert.equal(ahead.current.straight,"obstructed");
  assert.equal(ahead.action,"hold");
});

test("bound rows and require scoped references without accepting movement commands",()=>{
  for(const edit of [{portRef:" "},{connectorId:-1},{rotate:true},{target:{...target,ref:""}},
    {target:{...target,kind:"assigned_run"}},{target:{...target,kind:"nearest_main"}},
    {straight:{...straight,requiredIn:0}},{straight:{...straight,ref:""}}])
    assert.throws(()=>run(edit));
  const info=analyzeDesignStudy({method});
  assert.ok("limits"in info);
  assert.equal(info.limits.maxItems,16);
  const items=Array.from({length:16},(_,i)=>({...base,terminalId:100+i}));
  assert.equal((analyzeDesignStudy({method,items})as any).rows.length,16);
  assert.throws(()=>analyzeDesignStudy({method,items:[...items,base]}));
});

test("specific discovery for backwards linear diffusers, without panel or general duct noise",()=>{
  for(const q of ["These linear slots look backwards","Check return slot orientation",
    "Route a branch to this linear diffuser","Connect the side-inlet grille"]){
    assert.match(slotApproachGuidance(q),/slot_approach.*outward.*Preserve connected/);
    assert.match(designStudyGuidance(q,true),/slot_approach/);
  }
  for(const q of ["Reverse panel slots","Route a supply main","Place a linear light","Count slot diffusers"])
    assert.equal(slotApproachGuidance(q),"");
});
