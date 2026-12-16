import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeDesignStudy } from "../src/design/study.js";

const peer="passage";
const side=(p:number[],q:number[],kind="sharedUnverified")=>({ref:"model/finish",p,q,kind,peer});
const ring=[side([10,0],[10,7]),side([10,7],[3,7]),side([3,7],[0,7]),side([0,7],[0,0]),
  side([0,0],[2,0],"wall"),side([2,0],[10,0],"wall")];
const desk={id:"station",occupiedStaffUse:true,evidence:["table","task chair"],dedicated:false,
  conflicts:[],unverified:["hours"],circulation:[peer,"other"],snapFt:.01,ring};
const run=(patch:object)=>{
  const result=analyzeDesignStudy({method:"zone_workpoint",items:[{...desk,...patch}]});
  assert.ok("rows" in result);
  return result.rows[0] as any;
};
test("staffed workpoint faces a local bay after rotation, reflection and a split backing",()=>{
  assert.deepEqual(run({}).frontFt,[[10,7],[0,7]]);
  const reverse=ring.slice().reverse().map(e=>({...e,p:e.q,q:e.p}));
  for(const order of [ring,reverse])for(let i=0;i<order.length;i++)for(const flip of [-1,1]){
    const c=Math.cos(.438),s=Math.sin(.438);
    const turn=([x,y]:number[])=>[325+flip*(c*x-s*y),-41+s*x+c*y];
    const rotated=order.slice(i).concat(order.slice(0,i)).map(e=>({...e,p:turn(e.p),q:turn(e.q)}));
    const r=run({ring:rotated});
    assert.equal(r.status,"review");
    assert.equal(r.circulation,peer);
    assert.ok(Math.abs(r.outward[1]-c)<1e-8 && Math.abs(r.outward[0]+flip*s)<1e-8);
    assert.ok(r.verify.some((v:string)=>v.includes("communication")));
    assert.equal(r.merge,undefined);
  }
  assert.deepEqual(run({ring:ring.map(e=>e.kind==="wall"?e:{...e,kind:"sharedOpen"})}).verify,["hours"]);
});
test("keep blocked, mixed and unsupported workpoints separate",()=>{
  for(const patch of [{dedicated:true},{occupiedStaffUse:false},{evidence:[]},{circulation:[]},
    {conflicts:["different exposure"]},{conflicts:["smoke boundary"]},{ring:ring.slice(0,-1)}])
    assert.equal(run(patch).status,"hold");
  for(const part of [{kind:"blocked"},{kind:"unknown"},{peer:"other"},{peer:undefined},{p:[10,1]},{p:[10,7]}])
    assert.equal(run({ring:[{...ring[0],...part},...ring.slice(1)]}).status,"hold");
  for(const part of [{merge:true},{snapFt:1},{evidence:[""]},{terminal:"box"}])
    assert.throws(()=>run(part));
});
