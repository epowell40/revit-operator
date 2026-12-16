import {test} from "node:test";
import assert from "node:assert/strict";
import {ceilingIndex,footprint,overlap} from "../src/equipment/ceiling_support.js";
const box=(a:number,b:number)=>[{x:a,y:a},{x:b,y:a},{x:b,y:b},{x:a,y:b}];
const top={ceiling:9,z:12,loops:[box(0,20)]};
const low={ceiling:8,z:9,loops:[box(1,18),box(3,8)]};
test("lowest actual underside first, including openings, never through a low edge",()=>{
  const lookup=ceilingIndex([top,low],.3);
  assert.equal(lookup({x:2,y:5})?.ceiling,8);
  assert.equal(lookup({x:4,y:4})?.ceiling,9);
  assert.equal(lookup({x:3,y:4}),null);
  assert.equal(lookup({x:2.9,y:4}),null);
  assert.equal(lookup({x:23,y:4}),null);
  assert.equal(ceilingIndex([low],.3)({x:5,y:6}),null);
  assert.throws(()=>ceilingIndex([{...low,loops:[]}],0));
  assert.throws(()=>ceilingIndex([top],-1));
});
test("asymmetric printed text can hit another symbol without coincident centers",()=>{
  const e={left:1,right:2,top:1,bottom:1.8};
  const a=footprint({x:0,y:0},e);
  assert(overlap(a,footprint({x:2.9,y:-2},e)));
  assert(!overlap(a,footprint({x:3.1,y:-2},e)));
  assert.throws(()=>footprint({x:0,y:0},{...e,left:-1}));
});
