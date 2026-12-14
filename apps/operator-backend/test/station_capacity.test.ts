import test from "node:test";
import assert from "node:assert/strict";
import { stationCapacity, type StationCapacity } from "../src/equipment/station_capacity.js";
import { analyzePower } from "../src/equipment/analyze_power.js";

const desk={key:"computer",tier:"equipment",plugs:3,estimate:false} as const;
const low={key:"low",kind:"quad",tier:"equipment",reserved:0,state:"present",source:"normal"} as const;
const route={need:"computer",outlet:"low",lengthFt:4,limitFt:5,complete:true};
const base:StationCapacity={needs:[desk],outlets:[low],paths:[route]};

test("station census admits only usable endpoints, even next to an island feed",()=>{
  const sites:StationCapacity["outlets"]=[
    {...low,kind:"feed"}, {...low,kind:"data",key:"data"}, {...low,key:"upper",tier:"access"},
    {...low,key:"future",state:"unknown"},{...low,key:"held",reserved:4},
    {...low,key:"unverified",tier:"unspecified"}
  ];
  const item={...base,outlets:sites,paths:sites.map(q=>({...route,outlet:q.key}))};
  const a=stationCapacity(item);
  assert.equal(a.potential,0);
  assert.deepEqual(a.excluded,[0,1,3,4,5]);
  const v=analyzePower({method:"station_capacity",items:[item]});
  assert.ok("rows" in v);
  assert.deepEqual(v.rows,[a]);
  const scheduled:StationCapacity={...base,outlets:[{...low,kind:"scheduled",positions:4,reserved:2}]};
  assert.deepEqual(stationCapacity(scheduled).remaining,[1]);
});

test("no double count, scarce paths and known needs take priority over estimates",()=>{
  const q:StationCapacity={
    needs:[{...desk,estimate:true,key:"estimate"},{...desk,plugs:2},{...desk,key:"copier",plugs:2}],
    outlets:[{...low,kind:"duplex"},{...low,key:"alt",kind:"duplex"}],
    paths:[{...route,need:"estimate"},route,{...route,outlet:"alt",lengthFt:5},{...route,need:"copier"}]
  };
  const result=stationCapacity(q);
  assert.deepEqual(result.remaining,[3,0,0]);
  assert.deepEqual(result.possibleLinks,[[1,1,2],[2,0,2]]);
  assert.equal(result.measured,4);
  assert.equal(result.potential,4);
  assert.equal(result.known,4);
  assert.equal(result.assumed,3);
});

test("a preliminary lead or plate cannot establish a measured path",()=>{
  for(const q of [{paths:[{...route,limitFt:undefined}]},{paths:[{...route,complete:false}]},
    {outlets:[{...low,state:"layout" as const}]},{needs:[{...desk,estimate:true}]}]){
    const r=stationCapacity({...base,...q});
    assert.deepEqual([r.measured,r.potential],[0,3]);
  }
  const open=stationCapacity({...base,needs:[{...desk,plugs:null}]});
  assert.deepEqual(open.unknown,[0]);
  assert.deepEqual(open.remaining,[null]);
  assert.equal(stationCapacity({...base,paths:[{...route,limitFt:3.99}]}).potential,0);
  for(const source of ["normal","unknown"] as const)
    assert.equal(stationCapacity({...base,needs:[{...desk,required:"emergency"}],outlets:[{...low,source}]}).potential,0);
});

test("retain measured numbers when adding uncertain paths and flag mixed sources",()=>{
  const mixed:StationCapacity={
    needs:[desk],outlets:[{...low,kind:"duplex"},{...low,key:"second",kind:"duplex",source:"emergency"}],
    paths:[route,{...route,outlet:"second",complete:false}]
  };
  assert.deepEqual(stationCapacity(mixed).possibleMixed,[0]);
  assert.deepEqual(stationCapacity(mixed).measuredMixed,[]);
  const expanded:StationCapacity={...mixed,outlets:[...mixed.outlets,{...low,key:"third",kind:"duplex"}],
    paths:[...mixed.paths,{...route,complete:false,outlet:"third",lengthFt:5}]};
  assert.deepEqual(stationCapacity(expanded).possibleMixed,[]);
  const sharing:StationCapacity={needs:[{...desk,key:"next"},desk],outlets:[{...low,reserved:1}],
    paths:[route,{...route,need:"next",complete:false}]};
  assert.deepEqual(stationCapacity(sharing).remaining,[3,0]);
});

test("inconsistent rows cannot create phantom positions",()=>{
  for(const row of [{needs:[desk,desk]}, {outlets:[low,low]}, {outlets:[{...low,reserved:5}]},
    {paths:[route,route]},{paths:[{...route,outlet:"elsewhere"}]},{paths:[{...route,lengthFt:-1}]},
    {outlets:[{...low,kind:"feed",positions:2}]},{outlets:[{...low,kind:"scheduled"}]},
    {needs:[{...desk,plugs:1.5}]}])
    assert.throws(()=>analyzePower({method:"station_capacity",items:[{...base,...row}]}));
});

test("allocations meet independent min cuts and obey reservations on 512 competing graphs",()=>{
  const needs=[desk,{...desk,key:"b",plugs:2},{...desk,key:"c",plugs:4}];
  const outlets=[{...low,reserved:2},{...low,key:"d",reserved:3},{...low,key:"e"}];
  for(let mask=0;mask<512;mask++) {
    const paths=needs.flatMap((n,i)=>outlets.flatMap((s,j)=>mask&(1<<(3*i+j))?[{...route,need:n.key,outlet:s.key}]:[]));
    let bound=Infinity;
    for(let side=0;side<8;side++) {
      const upstream=needs.filter((_,i)=>side&(1<<i));
      const supply=outlets.filter(s=>paths.some(p=>p.outlet===s.key&&upstream.some(n=>n.key===p.need)));
      const value=needs.filter(q=>!upstream.includes(q)).reduce((a,b)=>a+b.plugs,0)
        +supply.reduce((a,b)=>a+4-b.reserved,0);
      bound=Math.min(bound,value);
    }
    const r=stationCapacity({needs,outlets,paths});
    assert.equal(r.measured,bound);
    assert.equal(r.potential,bound);
    assert.deepEqual(r.possibleLinks,r.measuredLinks);
    assert.equal(r.remaining.reduce<number>((acc,v)=>acc+v!,0),9-bound);
    for(const [i,n] of needs.entries()) {
      const q=r.measuredLinks.filter(link=>link[0]===i);
      assert.equal(q.reduce((a,b)=>a+b[2]!,0),n.plugs-r.remaining[i]!);
      for(const link of q)assert.ok(mask&(1<<(i*3+link[1]!)));
    }
    for(const [j,s] of outlets.entries())
      assert.ok(r.measuredLinks.filter(link=>link[1]===j).reduce((a,b)=>a+b[2]!,0)<=4-s.reserved);
  }
});
