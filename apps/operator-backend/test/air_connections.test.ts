import assert from "node:assert/strict";
import test from "node:test";
import { analyzeDesignStudy,designStudyGuidance } from "../src/design/study.js";
import { airFromReads } from "../src/design/air_input.js";
import type { BalancingNode as Node, BalancingPort as Port } from "../src/balancing/index.js";

type Part = [Node["kind"],number,number?,string?];
const duct:Part=["duct",4,4], manual:Part=["accessory",.5,undefined,"Manual balancing damper"];
const flex:Part=["flex",3,4.5], transition:Part=["fitting",1,undefined,"Transition"];
const allowed={terminalIds:[1],rule:{flex:"permitted",ref:"Project details"}};
function run(parts: Part[],system="SupplyAir"){
  let x=0;
  const nodes:Node[]=[];
  const port=(id:number,peer:number):Port=>({id,x,y:0,z:9,system,refs:[{id:peer,port:1-id}]});
  nodes.push({id:1,kind:"terminal",ports:[port(1,2)]});
  for(const [kind,span,lengthFt,family] of parts){
    const id=nodes.length+1;
    const start=port(0,id-1);
    x+=span;
    nodes.push({id,kind,lengthFt,family,ports:[start,port(1,id+1)]});
  }
  nodes.push({id:nodes.length+1,kind:"equipment",family:"AHU",ports:[port(0,nodes.length)]});
  return nodes;
}
const check=(nodes:Node[],extra:Record<string,unknown>={})=>
  (analyzeDesignStudy({method:"air_balance",items:[{terminalIds:[1],nodes,...extra}]}) as any).rows[0].terminals[0];

test("the first usable straight is a gross measurement bounded by the actual fittings",()=>{
  const leg=run([transition,duct,["fitting",2,undefined,"Elbow"],duct,manual],"ReturnAir");
  leg[1].partType="Transition";leg[2].family="Round Duct";
  assert.deepEqual(check(leg).connection.firstStraight,{segmentId:3,spanFt:4,sectionHint:"round"});
  leg[1].partType="Elbow";assert.equal(check(leg).connection.firstStraight,undefined);
  leg[1].partType="Transition";leg[2].lengthFt=7;
  assert.equal(check(leg).connection.firstStraight,undefined);
  assert.equal(check(run([manual,duct])).connection.firstStraight,undefined);
  assert.equal(check(run([flex,duct])).connection.firstStraight,undefined);
  assert.equal(check(run([duct,manual])).connection.firstStraight.sectionHint,"unknown");
});

test("a straight feeding a tapped main retains distances to the owner and first tap axis separately",()=>{
  const nodes=run([manual,duct,["duct",12,12]]);
  const p=(id:number,peer:number,port:number)=>({id,system:"SupplyAir",refs:[{id:peer,port}]});
  nodes[3].ports.push({...p(2,6,0),x:7.5,y:0,z:9});
  nodes.push({id:6,kind:"fitting",partType:"TapPerpendicular",ports:[p(0,4,2),p(1,7,0)]},
    {id:7,kind:"terminal",ports:[p(0,6,1)]});
  const valve=()=>check(nodes).connection.manual;
  assert.equal(valve().branchSideLowerBoundFt,4);
  assert.deepEqual(valve().firstTap,{mainId:4,tapId:6,additionalAxisFt:3});
  nodes[3].ports[2].z=9.1;
  assert.equal(valve().firstTap,undefined);
  nodes[3].ports[2].z=9;nodes[3].lengthFt=13;
  assert.equal(valve().firstTap,undefined);
});

test("final connections keep permission, measured length, approach and balancing distinct on all air systems",()=>{
  for(const service of ["SupplyAir","ReturnAir","ExhaustAir"]){
    const t=check(run([transition,flex,duct,manual,duct],service));
    assert.equal(t.status,"manual");
    const c=t.connection;
    assert.equal(c.route,"flex_present");assert.equal(c.position,"via_fittings");
    assert.equal(c.leg,"flex");assert.equal(c.stop,"equipment");
    assert.equal(c.preference,"short_flex_if_permitted");
    assert.equal(c.flex.length,"measured_within");assert.equal(c.flex.totalFt,4.5);
    assert.equal(c.manual.pathLowerBoundFt,9.5);
    assert.equal(c.manual.adjacentDeviceSideStraightFt,4);
    assert.equal(c.manual.branchSideLowerBoundFt,4);
    assert.equal(c.manual.compareSegmentId,6);
    assert.ok(c.checks.includes("verify_flex_permission"));
    assert.ok(c.checks.includes("verify_straight_supported_approach"));
    assert.ok(!c.checks.includes("review_damper_at_device_end"));
    const end=check(run([manual,duct,flex],service)).connection;
    assert.equal(end.manual.pathLowerBoundFt,0);
    assert.equal(end.position,"upstream");
    assert.ok(end.checks.includes("review_damper_at_device_end"));
    assert.ok(end.checks.includes("review_rigid_device_end"));
  }
});

test("all dedicated pieces count toward the limit and short three-dimensional chords alone never pass",()=>{
  const measured=(...parts:Part[])=>check(run(parts)).connection.flex;
  assert.equal(measured(["flex",3,6]).length,"measured_within");
  assert.equal(measured(["flex",3,6.001]).length,"over_limit");
  assert.equal(measured(["flex",3]).length,"unmeasured");
  assert.equal(measured(["flex",3,0]).length,"unmeasured");
  assert.equal(measured(["flex",3,1]).length,"inconsistent");
  assert.equal(measured(["flex",3,1]).totalFt,null);
  const sum=measured(flex,duct,["flex",2]);
  assert.equal(sum.count,2);assert.equal(sum.measured,1);
  assert.equal(sum.length,"over_limit");assert.equal(sum.totalFt,null);
  assert.equal(sum.lowerBoundFt,6.5);
  const v=run([["flex",4],manual]);
  v[1].ports[1].z=14;
  assert.equal(check(v).connection.flex.length,"over_limit");
  v[1].ports[1].y=null;
  assert.equal(check(v).connection.flex.length,"unmeasured");
  assert.equal(check(v).connection.manual.pathLowerBoundFt,null);
});

test("scope a project detail to exact terminal IDs and carry it through retained air_branch reads",()=>{
  const port=(id:number,peer:number,other:number,x:number)=>[id,[[peer,other]],[x,0,0],"","ExhaustAir",0];
  const packet={schema:"operator.air-branch.v1",source:0,level:5,phase:2,bandFt:null,terminalIds:[1],
    count:3,page:1,pages:1,stamp:1,cut:false,nodes:[
      [1,"terminal",11,"Grille","A","","","",null,0,[port(1,2,1,0)],""],
      [2,"flex",12,"Flex","B","","","",5.25,0,[port(1,1,1,0),port(2,3,1,3)],""],
      [3,"equipment",13,"Fan","C","","","",null,0,[port(1,2,2,3)],""]
    ]};
  const from=(...connectionRules:unknown[])=>(analyzeDesignStudy(
    airFromReads([packet],{connectionRules}).input) as any).rows[0].terminals[0].connection;
  const a=from({...allowed,rule:{...allowed.rule,maxFlexFt:5}});
  assert.equal(a.position,"direct");assert.equal(a.preference,"short_flex");
  assert.equal(a.flex.totalFt,5.25);assert.equal(a.flex.length,"over_limit");
  const rigid=from({...allowed,rule:{flex:"rigid_required",ref:"Dedicated exhaust"}});
  assert.ok(rigid.checks.includes("flex_conflicts_with_detail"));
  assert.ok(!rigid.checks.includes("reduce_flex_length"));
  assert.throws(()=>from(allowed,allowed));
  assert.throws(()=>from({...allowed,terminalIds:[1,2]}));
  assert.throws(()=>from({...allowed,rule:{...allowed.rule,maxFlexFt:9}}));
});

test("an open, contradictory, truncated or unmeasured path never establishes rigid-only service or a passing length",()=>{
  const route=run([duct]);
  assert.equal(check(route).connection.route,"rigid_only");
  assert.equal(check(route,{incomplete:true}).connection.route,"unresolved");
  assert.equal(check(run([])).connection.route,"no_duct_evidence");
  const reversed=run([duct]);
  reversed[0].ports[0].direction="Out";reversed[1].ports[0].direction="In";
  const wrongDirection=check(reversed).connection;
  assert.equal(wrongDirection.leg,"unresolved");assert.equal(wrongDirection.route,"unresolved");
  assert.ok(wrongDirection.checks.includes("verify_air_direction"));
  route[1].ports[1].refs=[];
  assert.equal(check(route).connection.route,"unresolved");
  const wrong=run([flex,duct]);
  wrong[2].ports[0].system="ReturnAir";
  assert.equal(check(wrong).connection.flex.length,"route_unresolved");
  assert.equal(check(wrong).connection.route,"unresolved");
  const fixed=check(run([duct]),{connectionRules:[{...allowed,rule:{flex:"rigid_required",ref:"Detail"}}]});
  assert.equal(fixed.connection.preference,"rigid_per_detail");
  assert.ok(!fixed.connection.checks.some((x:string)=>x.includes("consider_short_flex")));
});

test("choose the farthest feasible exclusive straight segment, preserve an actual one-device unit and scoped face exceptions",()=>{
  const criteria={upstreamClearanceIn:6,downstreamClearanceIn:6,damperLengthIn:8};
  const t=check(run([flex,duct,transition,duct,["duct",1,1]]),{criteria});
  assert.equal(t.suggestion.segmentId,5);
  assert.equal(t.suggestion.offsetFromUpstreamIn,10);
  assert.ok(Math.abs(12*(12-t.suggestion.pointFt[0])-10)<.001);
  const unit=run([flex,duct]);
  unit[3].family="VAV box";unit[3].ports[0].direction="Out";
  unit[3].ports.push({id:1,refs:[{id:10,port:0}],system:"SupplyAir",direction:"In"});
  const one=check(unit,{criteria});
  assert.equal(one.status,"exception");assert.equal(one.suggestion,undefined);
  assert.equal(one.connection.flex.length,"measured_within");
  const face=check(run([duct]),{criteria,notes:[{terminalIds:[1],text:"OBD",ref:"Approved schedule"}]});
  assert.equal(face.status,"obd");assert.equal(face.suggestion,undefined);
  assert.equal(face.connection.route,"rigid_only");
});

test("stop at the first verified common takeoff even when a sibling shows both flex and a volume damper",()=>{
  const nodes=run([duct,["fitting",1,undefined,"Tee"],duct]);
  nodes[2].ports.push({id:2,system:"SupplyAir",refs:[{id:6,port:0}]});
  const p=(id:number,peer:number,port:number)=>({id,refs:[{id:peer,port}]});
  nodes.push({id:6,kind:"accessory",family:manual[3],ports:[p(0,3,2),p(1,7,0)]},
    {id:7,kind:"flex",lengthFt:9,ports:[p(0,6,1),p(1,8,0)]},
    {id:8,kind:"terminal",ports:[p(0,7,1)]});
  const t=check(nodes);
  assert.equal(t.boundary.kind,"shared");assert.equal(t.connection.route,"rigid_only");
  assert.equal(t.manualCount,0);assert.equal(t.connection.flex,undefined);
  assert.equal(t.suggestion.segmentId,2);
  assert.equal(t.connection.leg,"rigid");assert.equal(t.connection.stopId,3);
  // Lose the feed beyond the first tap. Keep the local observation and
  // withdraw the proposed balancing change on the now unverified branch.
  nodes[3].ports[1].refs=[];
  const gap=check(nodes);
  assert.equal(gap.connection.leg,"rigid");assert.equal(gap.connection.route,"unresolved");
  assert.equal(gap.suggestion,undefined);
  nodes[1].ports[0].system="OtherAir";
  assert.equal(check(nodes).connection.leg,"unresolved");
});

test("on a capped side connection the tap end is on the physical wall, not the main axis",()=>{
  const nodes=run([["fitting",1,undefined,"Tap"],["duct",10,12],manual,duct]);
  nodes[1].partType="TapPerpendicular";
  nodes[2].ports[0].x=.8;nodes[2].ports[0].y=.25;
  nodes[2].ports.push({id:2,refs:[{id:7,port:0}],system:"SupplyAir"});
  nodes.push({id:7,kind:"fitting",family:"End cap",ports:[{id:0,refs:[{id:3,port:2}],system:"SupplyAir"}]});
  const t=check(nodes);
  assert.equal(t.status,"manual");
  assert.equal(t.connection.manual.pathLowerBoundFt,11);
  assert.equal(t.connection.manual.adjacentDeviceSideStraightFt,null);
  assert.equal(t.connection.stop,"first_tap");
});
test("noise and flex checks are discoverable without capturing piping or unrelated tasks",()=>{
  for(const text of ["Audit diffuser flex lengths","Check for hard ducted return air","Review noise at the grilles",
    "Check the balancing dampers and flex at the air devices"]){
    assert.match(designStudyGuidance(text,true),/air_balance/);
    assert.match(designStudyGuidance(text,true),/6 ft/);
  }
  for(const text of ["Count plumbing flex connections","Review the flexible piping","Export the registers"])
    assert.doesNotMatch(designStudyGuidance(text,true),/air_balance/);
});
