import test from "node:test";
import assert from "node:assert/strict";
import {z} from "zod";
import {returnTreeStudy as study} from "../src/air_layout/return_tree.js";
import {ductTreeStudy} from "../src/air_layout/duct_tree.js";

const demand=(id:string,cfm:number,duty="return")=>({id,cfm,duty});
const head={id:"header",parent:"fan",endFt:[5,0,0],sizeIn:[24,16]};
const side={id:"side",parent:"header",endFt:[5,10,0],sizeIn:[8],load:demand("side",115)};
const mid={id:"middle",parent:"header",endFt:[15,0,0],sizeIn:[10,10],load:demand("near",260)};
const end={id:"tip",parent:"middle",endFt:[30,0,0],sizeIn:[10,10],load:demand("far",180)};
const first={...demand("new",300),at:"tip"};
const tree={source:"station survey",root:"fan",duty:"return",pressure:"low",startFt:[0,0,0],
  totalCfm:855,sections:[end,side,mid,head],pending:[first]};
const profilesIn=[[8],[10,10],[14,12],[24,16]];
function run(update:object={}){
  return study.calculate(study.input.parse({...tree,...update}));
}
function row(r:ReturnType<typeof run>,id:string){
  return r.sections.find(t=>t.id===id)!;
}

test("compare attributed and attached cuts against the existing duct tree",()=>{
  const x=run({profilesIn});
  assert.equal(x.state,"comparison");
  assert.deepEqual([x.attachedCfm,x.pendingCfm,x.attributedCfm,x.unallocatedCfm],[555,300,855,0]);
  assert.deepEqual([x.currentOverFt,x.plannedOverFt,x.unresolvedFt],[0,10,0]);
  assert.equal(x.sizing,"options");
  assert.equal(row(x,"tip").testSplitAt,"header");
  assert.equal(row(x,"tip").bypassedOverFt,10);
  assert.equal(row(x,"side").nowRate,row(x,"side").rate);
  assert.equal(row(x,"middle").nowCfm,440);
  assert.equal(row(x,"middle").cfm,740);
  const {pending,totalCfm,...core}=tree;
  const clean=[head,{...mid,load:{id:"near",cfm:260}},{...side,load:{id:"side",cfm:115}},
    {...end,load:{id:"far",cfm:480}}];
  const check=ductTreeStudy.calculate(ductTreeStudy.input.parse({...core,sections:clean,sizing:{profilesIn,totalCfm}}));
  for(const t of check.sections){
    const a=row(x,t.id);
    assert.deepEqual([a.cfm,a.rate,a.fpm,a.ft,a.checks],[t.cfm,t.rate,t.fpm,t.ft,t.checks]);
    const s=check.sizing!.rows.find(v=>v&&"id" in v&&v.id===a.id)!;
    assert.deepEqual({id:a.id,...a.option},s);
  }
});

test("merge pending loads only at the same station, without counting a shared cut twice",()=>{
  const x=run({pending:[{...first,cfm:90},{...demand("second",210),at:"tip"}]});
  assert.equal(row(x,"tip").addCfm,300);
  assert.equal(row(x,"tip").testSplitAt,"header");
  assert.equal(x.plannedOverFt,10);
  const y=run({totalCfm:1155,pending:[first,{...demand("other",300),at:"middle"}]});
  assert.equal(row(y,"tip").hold,"review_shared_load");
  assert.equal(row(y,"middle").hold,"review_shared_load");
  assert.equal(row(y,"tip").testSplitAt,undefined);
  assert.equal(y.plannedOverFt,10);
});

test("unallocated or duplicated duty does not become a guessed attachment",()=>{
  for(const totalCfm of [1000,750]){
    const r=run({totalCfm,profilesIn});
    assert.equal(r.state,"reconcile_demand");
    assert.equal(r.unallocatedCfm,totalCfm-855);
    assert.equal(r.attributedCfm,855);
    assert.equal(row(r,"middle").nowCfm,440);
    assert.equal(row(r,"middle").cfm,740);
    assert.equal(r.sizing,undefined);
    assert.ok(r.sections.every(s=>!s.testSplitAt&&!s.option));
  }
  assert.throws(()=>run({pending:[{...first,id:"far"}]}),/only once/);
  assert.throws(()=>run({pending:[first,first]}),/only once/);
  assert.throws(()=>run({sections:[head,mid,{...end,load:mid.load}]}),/only once/);
});

test("separate each service and reject mixed or unknown inputs",()=>{
  assert.throws(()=>run({duty:"supply"}));
  assert.throws(()=>run({pending:[{...first,duty:"exhaust"}]}),/separate/);
  assert.throws(()=>run({sections:[head,mid,{...end,load:demand("far",180,"exhaust")}]}),/separate/);
  assert.throws(()=>run({pending:[{...first,at:"absent"}]}),/existing branch/);
  assert.throws(()=>run({pending:[{...first,at:"fan"}]}),/existing branch/);
  assert.throws(()=>run({pending:[{...first,cfm:0}]}));
  assert.throws(()=>run({sections:[head,mid,{...end,connection:"outlet"}]}),/final outlet/);
  assert.throws(()=>run({totalCfm:0}));
  assert.throws(()=>run({extra:"unexpected"}));
  const x=run({duty:"exhaust",sections:[head,{...mid,load:demand("near",260,"exhaust")}],
    totalCfm:560,pending:[{...demand("extra",300,"exhaust"),at:"middle"}]});
  assert.equal(x.duty,"exhaust");
  assert.equal(x.attachedCfm,260);
  assert.equal(x.attributedCfm,560);
});

test("trim unloaded leaves without fake duty, preserve positive load and interval checks",()=>{
  const tip={...end,load:undefined};
  const x=run({sections:[head,mid,tip],totalCfm:560});
  assert.equal(row(x,"tip").nowCfm,0);
  assert.equal(row(x,"tip").nowFpm,null);
  assert.equal(row(x,"tip").nowRate,null);
  assert.equal(row(x,"middle").nowCfm,260);
  assert.equal(row(x,"tip").testSplitAt,"header");
  const y=run({sections:[{...head,sizeIn:[8]}],totalCfm:300,pending:[{...first,at:"header"}]});
  assert.equal(y.attachedCfm,0);
  assert.equal(y.currentOverFt,0);
  assert.equal(row(y,"header").hold,"size_pending_branch");
  assert.equal(row(y,"header").testSplitAt,undefined);
});

test("retain existing issues, velocity-only limits, unresolved rates and reserved branch holds",()=>{
  const hot=run({sections:[head,{...mid,sizeIn:[8,8]},end],totalCfm:740});
  assert.equal(row(hot,"tip").hold,"review_existing_limit");
  assert.ok(hot.currentOverFt>0);
  const v=run({maxFriction:1,maxFpm:800});
  assert.deepEqual(row(v,"middle").checks,["velocity"]);
  assert.equal(row(v,"tip").testSplitAt,"header");
  const slow=run({sections:[head,{...end,parent:"header",load:demand("tiny",1)}],totalCfm:301,maxFpm:400});
  assert.ok(slow.currentUnresolvedFt>0);
  assert.equal(row(slow,"tip").hold,"resolve_rate");
  const fast=run({sections:[{...head,sizeIn:[2]}],totalCfm:300,pending:[{...first,at:"header"}]});
  assert.equal(fast.unresolvedFt,5);
  assert.equal(row(fast,"header").hold,"resolve_rate");
  const root=run({sections:[{...head,sizeIn:[10,10]},mid,end],totalCfm:740});
  assert.equal(row(root,"tip").testSplitAt,"fan");
  assert.equal(row(root,"tip").bypassedOverFt,15);
});

test("preserve both units and the selected pressure class with a held profile",()=>{
  const changes={sections:[head,{...mid,spaceIn:[8,8]},end],totalCfm:740,profilesIn};
  const a=run(changes);
  assert.equal(a.sizing,"review");
  assert.deepEqual(row(a,"middle").option,{hold:"check_space_or_split"});
  assert.equal(row(a,"middle").nowFpm,633.6);
  assert.equal(row(a,"middle").fpm,1065.6);
  const b=run({...changes,pressure:"medium"});
  assert.equal(b.maxFriction,.18);
  assert.equal(b.maxFpm,1500);
  assert.equal(row(b,"tip").testSplitAt,undefined);
});

test("preserve duct tree validation even on a pending-only leaf",()=>{
  assert.throws(()=>run({sections:[head,head,mid,end]}),/unique/);
  assert.throws(()=>run({sections:[head,{...mid,parent:"tip"},end]}),/loops|verified terminal/);
  assert.throws(()=>run({sections:[head,mid,{...end,endFt:mid.endFt}]}),/coincident/);
  assert.throws(()=>run({sections:[head,mid,{...end,load:undefined}],pending:[]}),/verified terminal/);
  assert.throws(()=>run({pending:[{...first,cfm:1e6}]}));
});

test("the bounded station study fits a normal design-study response",()=>{
  const names=Array.from({length:48},(_,i)=>"支".repeat(33)+String(100+i));
  const r=run({totalCfm:48*620,root:"根".repeat(36),profilesIn,
    sections:names.map((id,i)=>({id,parent:"根".repeat(36),endFt:[i+1,1,1],sizeIn:[10,10],load:demand("a"+i,310)})),
    pending:names.map((at,i)=>({...demand("b"+i,310),at}))});
  assert.equal(r.sections.length,48);
  assert.equal(study.maxBatch,1);
  assert.ok(Buffer.byteLength(JSON.stringify({method:"return_tree",rows:[r],scope:"Preliminary"}))<24*1024);
  assert.ok(Buffer.byteLength(JSON.stringify(z.toJSONSchema(study.input,{io:"input",target:"draft-7"})))<24*1024);
  assert.throws(()=>run({sections:Array.from({length:49},()=>head)}));
  assert.throws(()=>run({pending:Array.from({length:129},()=>first)}));
});
