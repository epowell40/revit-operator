import test from "node:test";
import assert from "node:assert/strict";
import { studies } from "../src/thermal/index.js";
import type { LayoutInput, RoomInput } from "../src/thermal/schema.js";

const {zone_layout:layout,zone_review:review,zone_economy:economy}=studies;
const scope="model/link:phase:option:r1";
const run=(v:unknown)=>layout.calculate(layout.input.parse(v));
const room=(id:string,x:number,y:number,w=10,h=10,extra:Partial<RoomInput>={}):RoomInput=>({
  id,name:"Office",exposure:[],loops:[[x,y,x+w,y,x+w,y+h,x,y+h]],...extra
});
const desk:Partial<RoomInput>={name:"Care station",use:"nursing",disposition:"serve"};
const bank:LayoutInput={
  floor:"4",smoke:"north",ahu:"west",shareMode:"measured",review:{scope},
  rooms:[room("a",8.5,5,7,7,desk),room("b",8.5,48,7,7,desk),
    room("h",0,0,8,60,{name:"Corridor",use:"circulation"})],
  contacts:{links:[["a","h","front"],["b","h","front"]],studyUnknownDepartment:true}
};
const choice={rooms:["b","h","a"],ttRoom:"a",reason:"Staff work at this desk throughout the shift"};
function first(x:ReturnType<typeof run>){
  const group=x.rows[0];
  assert.ok(group&&"rooms" in group);
  return group;
}

test("layout review is opt-in and uses the unrounded measured area, holes and actual service dispositions",()=>{
  const rooms=[room("a",0,0,10,10,{loops:[[0,0,10,0,10,10,0,10],[1,1,1,3,3,3,3,1]],terminals:2}),
    room("pending",20,0,4,5,{disposition:"hold"}),room("context",40,0,5,5,{disposition:"exclude"}),
    room("old",60,0,10,10,{existing:["2-01"]}),room("corner",80,0,9.96,10,{exposure:[0,90]}),
    room("patient",100,0,9.96,10,{use:"sleep"})];
  const source={floor:"2",rooms};
  const plain=run(source);
  assert.ok(!("review" in plain));
  const {review:joined,...unchanged}=run({...source,review:{scope}});
  assert.deepEqual(unchanged,plain);
  assert.ok(joined);
  assert.equal(joined.preservedRooms,1);
  assert.deepEqual(joined.inactiveSqFt,{held:20,excluded:25,preserved:100});
  const s=joined.stats;
  assert.deepEqual([s.inputRooms,s.assigned,s.held,s.excluded,s.terminals,s.transmitters],[6,3,1,2,4,null]);
  assert.deepEqual([s.assignedSqFt,s.corners.independent,s.priority.independent],[295,1,1]);
  assert.equal(s.unknownByZone.transmitter_count,3);
});

test("a whole-roster check equals independent review before paging and distinguishes room choices from sensors",()=>{
  const p=run(bank),g=first(p),r=p.review!;
  assert.equal(g.ttRoom,"a");
  assert.match(g.review!.join(" "),/staffed hours/);
  const standalone=review.input.parse({rooms:bank.rooms.map(({id,name,use,exposure})=>({
    id,name,use,exposure,areaSqFt:id==="h"?480:49,smoke:"north",ahu:"west"})),
    zones:[{id:"shared",rooms:g.rooms,ttRoom:g.ttRoom,terminals:g.units.length}]});
  assert.deepEqual(r.stats,review.calculate(standalone).stats);
  assert.equal(r.decision,"review");
  assert.deepEqual(r.stats.unknownByZone,{transmitter_count:1,department:1,pressure:1,flow:1,hours:1,loadClass:1});
  const changed=run({...bank,review:{scope,basis:r.basis,ttRooms:[{...choice,ttRoom:"b"}]}});
  const revised=first(changed);
  assert.equal(revised.ttRoom,"b");
  assert.ok(revised.review?.some(n=>n.includes(choice.reason)));
  assert.ok(!revised.review?.some(n=>n.includes("passage sensing")));
  assert.deepEqual(revised.rooms,g.rooms);
  assert.deepEqual(revised.units,g.units);
  assert.deepEqual(changed.review?.stats,r.stats);
  assert.equal(changed.review?.basis,r.basis);
  assert.notEqual(changed.review?.fingerprint,r.fingerprint);
  assert.deepEqual(run(bank),p);
});

test("reusing a basis rejects mixed revisions, roster, geometry, thresholds or superseded control evidence",()=>{
  const rooms=[...bank.rooms,room("hold",50,0,4,5,{disposition:"hold"})];
  const base={...bank,rooms};
  const {basis}=run(base).review!;
  const revision={scope,basis,ttRooms:[choice]};
  for(const patch of [{review:{...revision,scope:"different"}},{targetSqFt:620},
      {rooms:bank.rooms},{rooms:[...bank.rooms,room("hold",51,0,4,5,{disposition:"hold"})]},
      {rooms:rooms.map(r=>({...r,hours:"staffed"}))},{first:6}])
    assert.throws(()=>run({...base,review:revision,...patch}),/stale/);
  assert.throws(()=>run({...base,review:{scope,ttRooms:[choice]}}),/basis/);
  assert.throws(()=>run({...base,rooms:[...rooms,rooms[0]]}),/Duplicate/);
  const fingerprint=run({...base,review:revision}).review!.fingerprint;
  assert.throws(()=>run({...base,offset:1,review:{...revision,fingerprint,
    ttRooms:[{...choice,reason:"Changed representative rationale"}]}}),/choices changed/);
});

test("no partial, repeated, alien or lower-priority sensing choices, area overrides or invented counts",()=>{
  const basis=run(bank).review!.basis;
  for(const ttRooms of [[{...choice,rooms:["a","h"]}],[{...choice,ttRoom:"elsewhere"}],
      [{...choice,rooms:["a","h","a"]}],[choice,{...choice,rooms:["h","b","a"]}]])
    assert.throws(()=>run({...bank,review:{scope,basis,ttRooms}}),/complete group/);
  const priority={...bank,rooms:bank.rooms.map(r=>({...r,priority:r.id==="b"?2:0}))};
  const q=run(priority);
  assert.equal(first(q).ttRoom,"b");
  assert.throws(()=>run({...priority,review:{scope,basis:q.review!.basis,ttRooms:[choice]}}),/priorities/);
  for(const patch of [{sensors:2},{areaSqFt:800},{zones:[]},{rooms:[]},{ttRooms:[{...choice,sensors:1}]}])
    assert.equal(layout.input.safeParse({...bank,review:{scope,basis,...patch}}).success,false);
  assert.equal(economy.input.safeParse({scope,layout:bank}).success,false);
});

test("malformed room geometry prevents a full check and overlaps stay visible even beyond page one",()=>{
  const broken=room("broken",60,0,0,4);
  const source={...bank,rooms:[...bank.rooms,broken]};
  assert.throws(()=>run(source),/invalid room geometry/);
  assert.equal(run({...source,review:undefined}).stats.held,1);
  const overlap={...bank,rooms:[...bank.rooms,room("x",50,0),room("y",55,0)],limit:1};
  const p=run(overlap);
  assert.deepEqual([p.rows.length,p.next,p.review!.stats.assigned,p.review!.stats.held],[1,1,3,2]);
  assert.equal(p.review!.overlappingRooms,2);
  assert.equal(p.review!.decision,"revise");
  assert.throws(()=>run({...overlap,review:{scope,basis:p.review!.basis,ttRooms:[choice]}}),/overlapping/);
});

test("independent recheck identifies an obscured priority, unplaced units and placeholder system fields",()=>{
  const source={floor:"1",review:{scope},rooms:[room("first",0,0,10,10,{name:"Procedure room",use:"office"}),
    room("second",10.5,0)]};
  const v=run({...source,ahu:"TBD",smoke:"none"});
  assert.equal(v.review!.decision,"revise");
  assert.equal(v.review!.stats.violationsByZone.priority_shared,1);
  assert.match(first(v).review!.join(" "),/priority_shared/);
  assert.equal(v.review!.stats.unknownByZone.ahu,1);
  assert.equal(v.review!.stats.unknownByZone.smoke,1);
  const large=run({...source,terminalLimitCfm:100,rooms:[room("single",0,0,10,10,{preliminaryCfm:1900})]});
  assert.ok(large.stats.unplaced>0);
  assert.equal(large.review!.decision,"revise");
});

test("the same full review is repeated on bounded pages, even when all visible rows are independent",()=>{
  const rooms=Array.from({length:213},(_,i)=>room("area-"+i,i*14,0,10,10,{exposure:i===210?undefined:[]}));
  const base={rooms,floor:"1",shareMode:"individual",review:{scope}};
  const p=run(base);
  assert.ok(p.next&&p.next<210);
  assert.ok(Buffer.byteLength(JSON.stringify(p))<23000);
  assert.equal(p.review!.stats.unknownExposure,1);
  assert.equal(p.review!.stats.zones,rooms.length);
  assert.throws(()=>run({...base,offset:p.next}),/fingerprint/);
  assert.throws(()=>run({...base,offset:p.next,review:{scope,basis:p.review!.basis}}),/fingerprint/);
  const seen=[...p.rows];
  let offset:number|null=p.next;
  while(offset!==null){
    const q=run({...base,offset,review:{scope,fingerprint:p.review!.fingerprint}});
    assert.ok(Buffer.byteLength(JSON.stringify(q))<23000);
    assert.deepEqual(q.review,p.review);
    seen.push(...q.rows);
    offset=q.next;
  }
  assert.deepEqual(seen.map(r=>"rooms" in r?r.rooms[0]:r.id).sort(),rooms.map(r=>r.id).sort());
});

test("an open staffed counter breaks a priority tie but the aisle stays available for a verified control point",()=>{
  const layout=run(bank),proposed=first(layout);
  // Desks at y=8.5 and y=51.5 are equidistant from the group center at y=30.
  assert.equal(proposed.ttRoom,"a");
  assert.equal(first(run({...bank,rooms:[...bank.rooms].reverse()})).ttRoom,"a");
  const closer={...bank,rooms:bank.rooms.map(r=>r.id==="b"?room("b",8.5,37,7,7,desk):r)};
  assert.equal(first(run(closer)).ttRoom,"b");
  const selectAisle={rooms:proposed.rooms,ttRoom:"h",reason:"Verified service access beside the counter"};
  const alternative=first(run({...bank,review:{scope,basis:layout.review!.basis,ttRooms:[selectAisle]}}));
  assert.equal(alternative.ttRoom,"h");
  assert.match(alternative.review!.join(" "),/passage sensing/);
  assert.deepEqual(alternative.units,proposed.units);
  const withOwner=run({...bank,rooms:bank.rooms.map(r=>r.id==="h"?{...r,priority:7}:r)});
  const explicit=first(withOwner);
  assert.equal(explicit.ttRoom,"h");
  assert.deepEqual(explicit.rooms,proposed.rooms);
  assert.deepEqual(explicit.units,proposed.units);
  assert.throws(()=>run({...bank,rooms:bank.rooms.map(r=>r.id==="h"?{...r,priority:7}:r),
    review:{scope,basis:withOwner.review!.basis,ttRooms:[choice]}}),/priorities/);
});
