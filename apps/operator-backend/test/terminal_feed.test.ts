import test from "node:test";
import assert from "node:assert/strict";
import {analyzeDesignStudy,designStudyGuidance} from "../src/design/study.js";
import {straightRoundRaw} from "../src/air_layout/runout.js";

const q={id:"AT",designCfm:400,designRef:"design duty",inletIn:8,runFt:12,straightFt:2,currentFeedIn:8};
const review=(changes:Record<string,unknown>={})=>
  (analyzeDesignStudy({method:"terminal_feed",items:[{...q,...changes}]}) as any).rows[0];

test("long medium pressure run uses the stated flow and protects a measured inlet straight",()=>{
  const r=review();
  assert.equal(r.suggested.diameterIn,10);
  assert.equal(r.inlet.diameterIn,8);
  assert.equal(r.inlet.velocityOk,true);
  assert.equal(r.current.frictionOk,false);
  assert.equal(r.minStraightFt,2);
  assert.ok(r.checks.includes("check_existing_feed_criteria"));
  assert.ok(r.checks.includes("verify_transition_space_before_final_straight"));
  assert.equal(review({basis:"velocity"}).suggested.diameterIn,8);
  assert.equal(review({designCfm:300}).suggested.diameterIn,8);
  assert.equal(review({sizesIn:[12,12,6,10]}).suggested.diameterIn,10);
  assert.equal(review({designCfm:50,sizesIn:[6]}).suggested,null);
});
test("six-diameter threshold is strict, straight requirements and final connection exceptions remain visible",()=>{
  const short=review({runFt:4});
  assert.equal(short.long,false);
  assert.equal(short.suggested.diameterIn,8);
  assert.ok(short.checks.includes("check_short_connection_exception"));
  assert.equal(review({runFt:4.001}).long,true);
  assert.equal(review({runFt:4.001,longD:7}).long,false);
  assert.ok(review({straightD:4}).checks.includes("short_final_rigid_straight"));
  assert.ok(review({straightFt:undefined}).checks.includes("verify_final_rigid_straight"));
  assert.ok(review({runFt:1,straightFt:0}).checks.includes("make_room_for_straight_inlet"));
  assert.ok(review({currentFeedIn:6}).checks.includes("feed_smaller_than_inlet"));
  assert.throws(()=>review({straightFt:20}),/exceeds/);
});
test("do not manufacture an upstream size for unsupported conditions or round down a near miss",()=>{
  assert.equal(review({designCfm:1}).suggested,null);
  assert.equal(review({sizesIn:[8,6]}).suggested,null);
  assert.equal(review({designCfm:1,basis:"velocity"}).suggested.frictionOk,null);
  assert.equal(review({basis:"velocity",maxFpm:1145.9}).suggested.diameterIn,10);
  const limit=straightRoundRaw(400,8).frictionInWgPer100Ft!;
  assert.equal(review({maxFriction:limit}).suggested.diameterIn,8);
  assert.equal(review({maxFriction:limit-1e-8}).suggested.diameterIn,10);
  for(const patch of [{designRef:" "},{designCfm:0},{inletIn:0},{runFt:-1},{currentFeedIn:0},{sizesIn:[]},{basis:"anything"}])
    assert.throws(()=>review(patch));
});
test("air terminal guidance distinguishes a feed from the low-pressure runout chart",()=>{
  const explain=analyzeDesignStudy({method:"terminal_feed"});
  assert.match(JSON.stringify(explain),/designCfm/);
  assert.match(designStudyGuidance("Size the duct to the VAV box inlets.",true),/terminal_feed/);
  assert.doesNotMatch(designStudyGuidance("Tag the VAV boxes only.",true),/terminal_feed/);
  assert.doesNotMatch(designStudyGuidance("Lay out the plumbing in this room.",true),/terminal_feed/);
});

test("distinguish single-basis selection from raising a pressure limit",()=>{
  const bySpeed=review({basis:"velocity"});
  assert.equal(bySpeed.inlet.fits,true);
  assert.equal(bySpeed.inlet.frictionOk,false);
  assert.ok(!("relaxedFrom" in bySpeed));
  assert.equal(review({basis:"friction"}).inlet.fits,false);
  const adjusted=review({maxFpm:1300,maxFriction:1});
  assert.deepEqual(adjusted.relaxedFrom,{maxFriction:.18});
  assert.equal(adjusted.basis,"both");
  assert.equal(adjusted.inlet.fits,true);
  assert.deepEqual(review({maxFpm:1800}).relaxedFrom,{maxFpm:1500});
});
