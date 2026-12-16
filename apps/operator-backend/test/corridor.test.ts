import {test} from "node:test";
import assert from "node:assert/strict";
import {corridorStudy} from "../src/equipment/corridor.js";
const rule={width:20,end:15,gap:100,step:2};
const stem={id:"stem",a:{x:0,y:0},b:{x:0,y:60},width:8};
const cross={id:"cross",a:{x:-60,y:0},b:{x:60,y:0},width:8};
const point=(x:number,y:number)=>({id:x+","+y,x,y,penalty:0});
const pool=[point(0,0),point(-58,0),point(56,0),point(0,58)];
test("a junction can serve two clear runs and still needs their far ends",()=>{
 const s=corridorStudy([stem,cross],pool,rule,()=>true,()=>false);
 assert.equal(s.missing.length,0);
 assert.equal(s.selected.length,4);
 assert.deepEqual(s.selected.find(i=>i.point.id==="0,0")?.runs,["stem","cross"]);
});
test("barriers, oversize spaces and end gaps cannot be silently credited",()=>{
 const s=corridorStudy([stem,{...cross,width:21}],pool,rule,p=>p.y>0,()=>false);
 assert.deepEqual(s.wide,["cross"]);
 assert(s.missing.some(q=>q.end&&q.y===0));
 assert(corridorStudy([cross],pool.slice(1),rule,()=>true,()=>false).missing.length>0);
 assert(corridorStudy([stem],pool,rule,()=>true,()=>true).missing.length>0);
 assert.throws(()=>corridorStudy([stem,stem],pool,rule,()=>true,()=>false));
 assert.throws(()=>corridorStudy([stem],pool,{...rule,step:100},()=>true,()=>false));
});
