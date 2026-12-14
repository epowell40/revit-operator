import {test} from "node:test";
import assert from "node:assert/strict";
import {seatingAccess, type SeatAccess} from "../src/equipment/seating_access.js";

function sample():SeatAccess {
  return {
    key:"target",floor:"E",area:260,
    seats:[[3,0],[4,0],[6,0],[10,0],[13,0],[16,0]],
    fixed:[{xy:[0,0],seats:[0,1]}],
    options:[
      {xy:[4,0],seats:[1,2],marginFt:1},
      {xy:[8,0],seats:[2,3,3],marginFt:.8},
      {xy:[11,0],seats:[3,4],marginFt:.4},
      {xy:[15,0],seats:[4,5],marginFt:1.2}
    ],
    peers:["A","B","C","D"].map(floor=>({floor,key:"room-"+floor,outlets:3,charging:2}))
  };
}

test("Each additional point reaches distinct seats, including both ends of a sofa",()=>{
  const result=seatingAccess(sample());
  assert.equal(result.evidence.usb,true);
  assert.equal(result.before,2);
  assert.equal(result.after,6);
  assert.deepEqual(result.unserved,[]);
  assert.deepEqual(result.picks,[{index:1,gain:[2,3]},{index:3,gain:[4,5]}]);
});

test("Same room, same floor, unsupported custom or contradictory history cannot earn USB",()=>{
  const g=sample();
  const withCurrent=[...g.peers.slice(1),{...g.peers[0],key:g.key},{...g.peers[0],floor:g.floor}];
  for(const peers of [withCurrent, g.peers.map(p=>({...p,floor:"a"})),g.peers.map(p=>({...p,charging:1})),[]]){
    assert.equal(seatingAccess({...g,peers}).evidence.usb,false);
  }
  assert.throws(()=>seatingAccess({...g,peers:[...g.peers,g.peers[0]]}),/Ambiguous/);
});

test("Do not claim coverage through a barrier or rely on distance alone",()=>{
  const g=sample();
  assert.deepEqual(seatingAccess({...g,options:[g.options[0],{...g.options[1],seats:[]}]}).picks,[]);
  assert.equal(seatingAccess({...g,area:55}).picks.length,0);
  for(const seats of [[8],[-1],[.25],[5]]){
    assert.throws(()=>seatingAccess({...g,options:[{...g.options[1],seats}]}),/Unsupported/);
  }
  assert.throws(()=>seatingAccess({...g,area:NaN}),/Invalid/);
  assert.throws(()=>seatingAccess({...g,fixed:[{xy:[1,Infinity],seats:[]}]}),/Unsupported/);
});

test("Fixed access holds its place, while a nearby seat without an unobstructed path stays open",()=>{
  const g=sample();
  const result=seatingAccess({...g,options:g.options.slice(0,3)});
  assert.deepEqual(result.unserved,[4,5]);
  assert.deepEqual(result.picks.map(x=>x.index),[1]);
});
