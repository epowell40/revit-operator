import {test} from "node:test";
import assert from "node:assert/strict";
import {analyzeDesignStudy} from "../src/design/study.js";
test("paired heating water branches count each scheduled duty once and retain gaps",()=>{
 const a={id:"coil",ref:"schedule",gpm:5,branches:["root","west"]};
 const b={id:"second",ref:"pending",branches:["root","east"]};
 const run=(coils:unknown[])=>analyzeDesignStudy({method:"hydronic_plan_duty",items:[{complete:true,coils}]}) as any;
 const result=run([a,b]).rows[0];
 assert.equal(result.knownGpm,5);
 assert.equal(result.complete,false);
 assert.equal(result.branches[0].missing,1);
 assert.equal(result.branches[1].complete,true);
 assert.throws(()=>run([a,a]),/Duplicate/);
 assert.throws(()=>run([a,{...b,branches:["east","west"]}]),/parent/);
});
