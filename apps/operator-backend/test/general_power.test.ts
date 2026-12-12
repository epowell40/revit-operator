import {test} from "node:test";
import assert from "node:assert/strict";
import {roomSide,nearestEdge,routeDistances,generalPowerGuidance} from "../src/equipment/general_power.js";
const rooms=[0,10].map(x=>({id:String(x),loops:[[{x,y:0},{x:x+10,y:0},{x:x+10,y:10},{x,y:10}]]}));
test("coincident wall points require room-side evidence",()=>{
 const p={x:10,y:4};
 assert.equal(roomSide(rooms,p).room,null);
 assert.equal(roomSide(rooms,p,{x:9.94,y:4}).room,"0");
 assert.equal(roomSide(rooms,p,{x:10.07,y:4}).room,"10");
 assert.equal(roomSide(rooms,p,{x:12,y:4}).room,null);
 assert.equal(roomSide(rooms,{x:3,y:4}).room,"0");
 assert.equal(roomSide([...rooms,rooms[1]],p,{x:10.1,y:4}).room,null);
 assert.equal(nearestEdge(rooms[0],p)?.along,4);
 assert.equal(nearestEdge(rooms[0],{x:12,y:13})?.distance,Math.hypot(2,3));
});
test("route reach respects detours, lead lengths and disconnected areas",()=>{
 const points=[{x:0,y:0},{x:0,y:10},{x:2,y:10},{x:2,y:0},{x:2,y:1}];
 const edges:[number,number][]=[[0,1],[1,2],[2,3]];
 assert.deepEqual(routeDistances(points,edges,[{node:0,lead:2}]),[2,12,14,24,Infinity]);
 assert.deepEqual(routeDistances(points,edges,[{node:0,lead:2},{node:3,lead:1}]),[2,12,11,1,Infinity]);
 assert.throws(()=>routeDistances(points,edges,[{node:2,lead:-1}]));
 assert.throws(()=>routeDistances(points,[[1,6]],[]));
});
test("intent guidance stays scoped",()=>{
 assert.match(generalPowerGuidance("Design the general power layout"),/load placeholders/);
 assert.match(generalPowerGuidance("Review corridor receptacles"),/accessible routes/);
 assert.equal(generalPowerGuidance("Count switches"),"");
 assert.equal(generalPowerGuidance("Select receptacles"),"");
});
