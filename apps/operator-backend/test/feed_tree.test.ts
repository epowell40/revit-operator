import test from "node:test";
import assert from "node:assert/strict";
import {reduceFeedTree} from "../src/air_layout/feed_tree.js";
import {rigidSectionRaw} from "../src/air_layout/runout.js";

type Point=[number,number,number];
type Peer=[number,number]|null;
const x=(v:number):Point=>[v,0,0];
function p(i:number,xyz:Point,d:number|null,mate:Peer,flow:number|null=null,size:number[]|null=null,side=0){
  return [i,...xyz,d,flow,...(mate??[null,null]),size,side];
}
function source(size:number[],next:number){
  return [1,"s",size,[p(0,x(0),1,[next,0],0)]];
}
function unit(id:number,at:Point,prior:Peer,diameter:number,flow:number|null){
  return [id,"v",[diameter],[p(0,at,-1,prior,flow),p(1,[at[0]+1,at[1],at[2]],1,[9000+id,0],flow,[14,9])]];
}
const read=(rows:unknown[])=>({root:[1,0],rows});
function simple(ft=12,flow:number|null=400,diameter=8){
  const size=[diameter];
  return read([source(size,2),[2,"d",size,[p(0,x(0),-1,[1,0]),p(1,x(ft),1,[3,0])]],
    unit(3,x(ft),[2,1],diameter,flow)]);
}
type Result=ReturnType<typeof reduceFeedTree>;
function records(t:Result["tables"]["units"]){
  return t.rows.map(row=>Object.fromEntries(t.fields.map((k,i)=>[k,row[i]])));
}
const terminal=(r:Result)=>records(r.tables.units)[0];
const sections=(r:Result)=>records(r.tables.sections);
const has=(checks:unknown,key:string)=>Array.isArray(checks)&&checks.includes(key);

test("one outlet and one leaf, separating model signals, connected demand and plan",()=>{
  const data=simple(),raw=JSON.stringify(data),pre=reduceFeedTree(data);
  assert.equal(JSON.stringify(data),raw);
  assert.equal(pre.summary.reached,1);
  assert.equal(pre.duty.outletSignal,0);
  assert.equal(pre.duty.screen.cfm,400);
  assert.equal(pre.duty.basis,"provisional");
  assert.equal(pre.duty.confirmedDeviceDemand.cfm,null);
  assert.equal(pre.duty.planned.cfm,null);
  assert.equal(pre.coverage.provisionalInlets,1);
  const rows=JSON.parse(raw).rows;
  rows[2][4]=[300,475];
  const r=reduceFeedTree(read(rows),{totalCfm:630});
  assert.deepEqual(r.duty.confirmedDeviceDemand,{units:1,cfm:475});
  assert.deepEqual(r.duty.planned,{units:1,cfm:300});
  assert.equal(r.duty.screen.cfm,475);
  assert.equal(r.duty.statedTotal?.cfm,630);
  assert.equal(r.duty.basis,"devices");
  assert.ok(has(terminal(r).checks,"reconcile_demand"));
  assert.ok(has(terminal(r).checks,"outlet_disagrees"));
  rows[2][4]=[570,475];
  assert.equal(reduceFeedTree(read(rows)).duty.screen.cfm,570);
  rows[2][3][1]=p(1,x(13),1,null,0);
  const open=reduceFeedTree(read(rows));
  assert.equal(open.summary.outletOpen,1);
  assert.equal(open.duty.confirmedDeviceDemand.cfm,null);
  assert.equal(open.duty.screen.cfm,570);
  assert.ok(has(terminal(open).checks,"unverified_device_total"));
});

test("missing and zero inlet signals never create a duty or a verified zero",()=>{
  for(const q of [null,0]){
    const r=reduceFeedTree(simple(10,q));
    assert.equal(r.coverage.unknownDuty,1);
    assert.equal(r.duty.screen.cfm,null);
    assert.equal(r.exposure.unscreened,1);
    assert.ok(r.duty.partial);
  }
  const low=reduceFeedTree(simple(20,1));
  assert.equal(low.duty.screen.rate,null);
  assert.ok(has(sections(low)[0].checks,"rate_unknown"));
});

test("distinguish a long undersized rigid run from its protected final straight",()=>{
  const r=reduceFeedTree(simple());
  assert.equal(r.summary.long,1);
  assert.equal(terminal(r).straightFt,12);
  assert.equal(r.exposure.localReviewFt,2);
  assert.equal(r.exposure.aboveOutsideEndFt,10);
  assert.equal(r.summary.overLongDOutsideEnd,1);
  assert.equal(terminal(r).overFt,10);
  const [first]=sections(r);
  assert.equal(first.context,"long_feed");
  assert.equal(first.fromFt,0);
  assert.equal(first.toFt,10);
  assert.ok(has(first.checks,"friction"));
  const expected=rigidSectionRaw(400*144/(16*Math.PI),8).frictionInWgPer100Ft!;
  assert.ok(Math.abs(Number(first.loss)-expected/10)<1e-6);
  assert.ok(Math.abs(Number(terminal(r).feedLoss)-expected*12/100)<1e-6);
  assert.equal(reduceFeedTree(simple(4)).summary.long,0);
  assert.equal(reduceFeedTree(simple(4)).tables.sections.total,0);
  assert.equal(reduceFeedTree(simple(4.001)).summary.long,1);
  assert.equal(reduceFeedTree(simple(2)).summary.shortStraight,0);
  assert.equal(reduceFeedTree(simple(1.99)).summary.shortStraight,1);
  assert.equal(reduceFeedTree(simple(2),{straightD:4}).summary.shortStraight,1);
  assert.equal(reduceFeedTree(simple(5),{longD:9}).summary.long,0);
  assert.equal(reduceFeedTree(simple(12),{maxFriction:expected}).tables.sections.total,0);
  assert.equal(reduceFeedTree(simple(12),{maxFriction:expected-1e-9}).tables.sections.total,1);
});

function transition(measured:boolean){
  const f=(id:number,start:number,a:number[],b:number[])=>[id,"f",null,[
    p(0,x(start),-1,[id-1,1],null,measured?a:null),
    p(1,x(start+1),1,[id+1,0],null,measured?b:null)
  ]];
  const d=(id:number,size:number[],a:number,b:number)=>[id,"d",size,[
    p(0,x(a),-1,[id-1,id===2?0:1]),p(1,x(b),1,[id+1,0])
  ]];
  return read([source([14,10],2),d(2,[10,14],0,2),f(3,2,[14,10],[6]),d(4,[6],3,19),
    f(5,19,[6],[10]),d(6,[10],20,22.5),unit(7,x(22.5),[6,1],10,450)]);
}
test("a transition's true area gain is unique across swapped dimensions and missing fitting profiles",()=>{
  for(const measured of [true,false]){
    const r=reduceFeedTree(transition(measured));
    assert.equal(r.summary.areaIncreases,1);
    assert.equal(r.coverage.unprofiledFittings,measured?0:2);
    const [change]=records(r.tables.growth);
    assert.equal(change.at,5);
    assert.equal(change.to,6);
    assert.equal(change.priorReduction,true);
    assert.deepEqual(change.beforeIn,[6]);
    assert.deepEqual(change.afterIn,[10]);
    assert.equal(terminal(r).straightFt,2.5);
    assert.equal(r.summary.shortStraight,0);
    assert.equal(sections(r)[0].duct,4);
  }
});

test("measured adjacent fittings retain an intermediate gain even if the next fitting reverses it",()=>{
  const d=read([source([8],2),
    [2,"f",null,[p(0,x(0),-1,[1,0],null,[8]),p(1,x(1),1,[3,0],null,[11])]],
    [3,"f",null,[p(0,x(1),-1,[2,1],null,[11]),p(1,x(2),1,[4,0],null,[8])]],
    unit(4,x(2),[3,1],8,300)]);
  const r=reduceFeedTree(d);
  assert.equal(r.summary.areaIncreases,1);
  assert.equal(records(r.tables.growth)[0].at,2);
  assert.equal(terminal(r).feedLoss,null);
  assert.equal(terminal(r).straightFt,0);
  const missing=JSON.parse(JSON.stringify(d));
  for(const row of missing.rows.slice(1,3))for(const connector of row[3])connector[8]=null;
  missing.rows[3][2]=[11];
  const [gain]=records(reduceFeedTree(missing).tables.growth);
  assert.equal(gain.at,null);
  assert.equal(gain.unprofiledSteps,2);
});

test("absent duct sizes do not manufacture a matching straight or a friction estimate",()=>{
  const d=JSON.parse(JSON.stringify(simple()));
  d.rows[1][2]=null;
  const r=reduceFeedTree(d);
  assert.equal(r.summary.reached,1);
  assert.equal(r.exposure.unscreened,1);
  assert.equal(terminal(r).feedLoss,null);
  assert.equal(terminal(r).straightFt,null);
  assert.ok(has(terminal(r).checks,"verify_straight"));
  assert.equal(records(r.tables.holds)[0].issue,"missing_duct_size");
});

function tapTree(){
  // Both centered Curve and actual face positions at one station. A later
  // through connection uses only the remaining load downstream of that split.
  return read([source([12],2),[2,"d",[12],[
    p(0,x(0),-1,[1,0]),p(1,x(20),1,[3,0]),
    p(2,x(5),1,[4,0],null,null,1),p(3,[5,-.5,0],1,[6,0],null,null,1)
  ]],unit(3,x(20),[2,1],12,200),
  [4,"d",[6],[p(0,[5,.5,0],-1,[2,2]),p(1,[5,3,0],1,[5,0])]],unit(5,[5,3,0],[4,1],6,180),
  [6,"d",[6],[p(0,[5,-.5,0],-1,[2,3]),p(1,[5,-3,0],1,[7,0])]],unit(7,[5,-3,0],[6,1],6,150)]);
}

test("coincident side stations, mixed duty and remaining straight on an end-fed unit",()=>{
  const d=JSON.parse(JSON.stringify(tapTree()));
  d.rows[4][4]=[220,null];
  const r=reduceFeedTree(d,{maxFpm:5});
  assert.equal(r.summary.reached,3);
  assert.equal(r.duty.basis,"mixed");
  assert.equal(r.duty.reportedInlet.cfm,530);
  assert.equal(r.duty.screen.cfm,570);
  assert.equal(r.duty.planned.units,1);
  const main=sections(r).filter(s=>s.duct===2).sort((a,b)=>Number(a.fromFt)-Number(b.fromFt));
  assert.deepEqual(main.map(t=>[t.fromFt,t.toFt,t.cfm]),[[0,5,570],[5,17,200]]);
  assert.equal(records(r.tables.units).find(t=>t.unit===3)?.straightFt,15);
  d.rows[1][3][3][1]=25;
  assert.equal(reduceFeedTree(d).summary.reached,0);
});

function fold(endY:number,turnOnly=false){
  const pts:Point[]=[[8,.5,0],[8,.75,0],[8,4,0],[9,5,0],[12,5,0],[13,4,0],[13,endY,0]];
  if(turnOnly)pts.splice(4,3,[3,5,0]);
  const rows:unknown[]=[source([12],2),[2,"d",[12],[p(0,x(0),-1,[1,0]),p(1,x(20),1,[3,0]),
    p(2,x(8),1,[4,0],null,null,1)]],[3,"c",[12],[p(0,x(20),-1,[2,1])]]];
  for(let i=0;i<pts.length-1;i++){
    const id=i+4;
    rows.push([id,i%2?"d":"f",[8],[p(0,pts[i],-1,i===0?[2,2]:[id-1,1]),p(1,pts[i+1],1,[id+1,0])]]);
  }
  const id=pts.length+3;
  rows.push(unit(id,pts.at(-1)!,[id-1,1],8,300));
  return read(rows);
}
test("opposition needs actual branch legs, with separate cross-axis evidence and no shaft or elbow alarm",()=>{
  const a=reduceFeedTree(fold(-1)),b=reduceFeedTree(fold(1));
  assert.equal(a.summary.opposed,1);
  assert.equal(records(a.tables.reversals)[0].crossesProjectedAxis,true);
  assert.equal(records(b.tables.reversals)[0].crossesProjectedAxis,false);
  assert.equal(reduceFeedTree(fold(0,true)).summary.opposed,0);
  const vertical=JSON.parse(JSON.stringify(fold(-1)));
  for(const row of vertical.rows)for(const port of row[3])[port[2],port[3]]=[port[3],port[2]];
  assert.equal(reduceFeedTree(vertical).summary.opposed,0);
});

test("no spatial joining, conflicting direction, separated End, unsupported or ambiguous references",()=>{
  for(const [index,value] of [[1,3],[4,1],[6,7],[7,42],[1,null]]){
    const d=JSON.parse(JSON.stringify(simple()));
    d.rows[1][3][0][index!]=value;
    const r=reduceFeedTree(d);
    assert.equal(r.summary.reached,0);
    assert.ok(r.duty.partial);
  }
  const d=JSON.parse(JSON.stringify(simple()));
  d.rows[1][3][0][1]=.0005;
  d.rows[1][3][0][4]=0;
  assert.equal(reduceFeedTree(d).summary.reached,1);
  d.rows[1][3][1]=p(1,x(12),1,null);
  const r=reduceFeedTree(d);
  assert.equal(r.summary.reached,0);
  assert.equal(r.summary.open,1);
  assert.deepEqual(r.summary.firstOpen,[[2,1]]);
  d.rows[1][3][1][6]=-1;
  assert.equal(records(reduceFeedTree(d).tables.holds)[0].issue,"ambiguous_peer");
  d.rows[1][1]="u";
  assert.equal(records(reduceFeedTree(d).tables.holds)[0].issue,"inspect_owner");
});

test("a broken tap leaves valid siblings visible without silently completing the parent",()=>{
  const d=JSON.parse(JSON.stringify(tapTree()));
  d.rows[3][3][0][2]=10;
  const r=reduceFeedTree(d);
  assert.equal(r.summary.reached,2);
  assert.equal(r.duty.partial,true);
  assert.equal(r.duty.screen.cfm,350);
  assert.equal(records(r.tables.holds)[0].issue,"check_face");
  d.rows[3][3][0][2]=.5;
  d.rows[5][3][0][2]=.5; // Reciprocal IDs on the wrong face are still inconsistent.
  assert.equal(reduceFeedTree(d).summary.reached,2);
});

test("a capped takeoff cannot give the upstream carrier a second free end allowance",()=>{
  const d=JSON.parse(JSON.stringify(simple(20)));
  d.rows[1][3].push(p(2,x(6),1,[4,0],null,null,1));
  d.rows.push([4,"c",[6],[p(0,[6,.333,0],-1,[2,2])]]);
  const r=reduceFeedTree(d);
  assert.equal(r.summary.open,0);
  assert.equal(r.exposure.localReviewFt,2);
  assert.equal(r.exposure.aboveOutsideEndFt,18);
  assert.equal(terminal(r).straightFt,14);
  assert.equal(terminal(r).overFt,12);
  assert.equal(sections(r).filter(s=>s.context==="carrier")[0].toFt,6);
  d.rows[3][1]="f";
  assert.equal(records(reduceFeedTree(d).tables.holds)[0].issue,"check_end_fitting");
});

test("reused discharge peers do not establish two confirmed device sets",()=>{
  const d=JSON.parse(JSON.stringify(tapTree()));
  for(const i of [4,6]){
    d.rows[i][4]=[null,210];
    d.rows[i][3][1][6]=9010;
  }
  const r=reduceFeedTree(d);
  assert.equal(r.summary.outletUncertain,2);
  assert.equal(r.duty.confirmedDeviceDemand.units,0);
  assert.equal(r.duty.screen.cfm,530);
  assert.ok(r.duty.partial);
});

test("an actual second path cannot double-credit or orient the load by order",()=>{
  const d=read([source([8],2),
    [2,"f",[8],[p(0,x(0),-1,[1,0]),p(1,x(1),1,[3,0]),p(2,x(2),1,[4,0])]],
    [3,"f",[8],[p(0,x(1),-1,[2,1]),p(1,x(3),0,[4,1]),p(2,x(4),1,[5,0])]],
    [4,"a",[8],[p(0,x(2),-1,[2,2]),p(1,x(3),0,[3,1])]],unit(5,x(4),[3,2],8,350)]);
  for(const rows of [d.rows,[...d.rows].reverse()]){
    const r=reduceFeedTree(read(rows));
    assert.equal(r.coverage.loop,true);
    assert.equal(r.summary.reached,0);
    assert.equal(r.duty.screen.cfm,null);
    assert.ok(r.duty.partial);
  }
});

test("reject ambiguous identity, bad transport and invalid criteria",()=>{
  const data=simple();
  for(const bad of [{},null,{...data,root:[1,4]},read([...data.rows,...data.rows]),
    read([[1,"s",[0],[p(0,x(0),1,null)]]]),read([[1,"s",[8],[p(0,x(0),1,[3,NaN])]]]),
    read([[1,"s",[8],[p(0,x(0),1,null,Infinity)]]]),read(new Array(1025).fill(data.rows[0]))]){
    assert.throws(()=>reduceFeedTree(bad),/intact supply tree/);
  }
  for(const bad of [{maxFpm:0},{straightD:7,longD:6},{totalCfm:Infinity},{offset:-1},{offset:1e5}])
    assert.throws(()=>reduceFeedTree(data,bad));
});

test("hundreds of owners remain deterministic and every bounded detail page is recoverable",()=>{
  const count=170;
  const rows:unknown[]=[source([24],2)];
  for(let i=0;i<count;i++){
    const id=2+i*3,a=i*8,at=a+2;
    rows.push([id,"d",[24],[p(0,x(a),-1,i?[id-3,1]:[1,0]),p(1,x(a+8),1,[id+3,0]),
      p(2,[at,1,0],1,[id+1,0],null,null,1)]]);
    rows.push([id+1,"d",[6],[p(0,[at,1,0],-1,[id,2]),p(1,[at,6,0],1,[id+2,0])]]);
    rows.push(unit(id+2,[at,6,0],[id+1,1],6,175));
  }
  rows.push([2+count*3,"c",[24],[p(0,x(count*8),-1,[count*3-1,1])]]);
  const data=read(rows),r=reduceFeedTree(data);
  assert.equal(r.summary.reached,count);
  assert.equal(r.duty.screen.cfm,175*count);
  assert.ok(r.nextOffset!==null);
  assert.deepEqual(reduceFeedTree(read(rows.reverse())),r);
  const seen=new Set<string>();
  let page=r;
  for(;;){
    assert.ok(Buffer.byteLength(JSON.stringify(page))<21000);
    for(const [k,t] of Object.entries(page.tables))for(const row of t.rows)seen.add(k+JSON.stringify(row));
    if(page.nextOffset===null)break;
    assert.ok(page.nextOffset>page.offset);
    page=reduceFeedTree(data,{offset:page.nextOffset});
  }
  assert.equal(seen.size,Object.values(r.tables).reduce((n,t)=>n+t.total,0));
});

test("offset side ports retain the host load split and expose the axial shift for review",()=>{
  const simpleTree=reduceFeedTree(tapTree());
  assert.equal(simpleTree.offsetTaps,undefined);
  for(const sign of [-1,1]){
    const d=JSON.parse(JSON.stringify(tapTree()));
    // The fitting face projects either side of the duct port.
    d.rows[3][3][0][1]+=sign*.125;
    const r=reduceFeedTree(d);
    assert.equal(r.summary.reached,3);
    assert.equal(r.offsetTaps?.count,1);
    assert.deepEqual(r.offsetTaps?.first.rows,[[2,2,4,0,sign*1.5]]);
    assert.match(r.offsetTaps!.guidance,/host port to split/i);
    assert.deepEqual(sections(r).filter(v=>v.duct===2),sections(simpleTree).filter(v=>v.duct===2));
    d.rows[3][3][0][7]=3;
    const broken=reduceFeedTree(d);
    assert.equal(broken.offsetTaps,undefined);
    assert.ok(records(broken.tables.holds).some(v=>v.issue==="unverified_peer"));
  }
});
