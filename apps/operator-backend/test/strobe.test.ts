import { test } from "node:test";
import assert from "node:assert/strict";
import { screenStrobe, strobeGuidance, type StrobeStudy } from "../src/equipment/strobe.js";

const base: StrobeStudy = {
  edition: "2013", scope: "single-nonsleeping-room", point: {x: 10, y: 6},
  box: {left: 0, right: 20, bottom: 0, top: 12}, surface: "ceiling", lensTopFt: 10,
  lensVerified: true, sightlinesVerified: true,
  product: {reference: "test", orientation: "ceiling", settingsCd: [75, 30, 15]}
};
const score = (args: Partial<StrobeStudy> = {}) => screenStrobe({...base, ...args});
test("off-center and height change intensity even at constant area", () => {
  assert.equal(score().minimumCd, 15);
  assert.equal(score({point:{x: 9.9, y: 6}}).minimumCd, 30);
  assert.equal(score({lensTopFt:10.01}).minimumCd, 30);
  assert.equal(score({lensTopFt:20.01}).minimumCd, 55);
  const high = score({surface:"structure",lensTopFt:23});
  assert.equal(high.settingCd, 75);
  assert.equal(high.status, "screened");
  assert.equal(score({lensTopFt:30.01}).status, "unscored");
  assert.equal(score({surface:"suspended",lensTopFt:20}).settingCd, 30);
  assert.equal(score({surface:"assumed"}).status, "provisional");
});
test("no interpolation, invented product or rating outside profile", () => {
  assert.equal(score({product:undefined}).settingCd, undefined);
  assert.equal(score({product:{reference:"test",orientation:"wall",settingsCd:[15]}}).settingCd, undefined);
  assert.equal(score({product:{reference:"test",orientation:"ceiling",settingsCd:[10]}}).status, "provisional");
  assert.equal(score({lensVerified:false}).status, "provisional");
  assert.equal(score({sightlinesVerified:false}).status, "provisional");
  for (const s of [{scope:"other" as const}, {edition:"2016"}, {lensTopFt:NaN},
    {box:{...base.box,right:95}}, {point:{x:0,y:7}}, {point:{x:-1,y:7}}]) {
    assert.equal(score(s).status, "unscored");
    assert.equal(score(s).minimumCd, undefined);
  }
  assert.equal(score({box:{...base.box,right:32.5}}).minimumCd, 80);
});
test("wall checks use the lens extent, perpendicular depth and side distances", () => {
  const wall: Partial<StrobeStudy> = {surface:"wall",wall:"bottom",point:{x:10,y:0},
    lensTopFt:8,lensBottomFt:80/12,product:{reference:"fixture",orientation:"wall",settingsCd:[15,30,75]}};
  assert.equal(score(wall).minimumCd, 15);
  assert.equal(score({...wall,point:{x:5,y:0}}).minimumCd, 34);
  assert.equal(score({...wall,point:{x:5,y:0}}).settingCd, 75);
  assert.equal(score({...wall,wall:"right",point:{x:20,y:6}}).minimumCd, 15);
  for (const delta of [{lensBottomFt:6.65},{lensTopFt:8.01},{lensBottomFt:undefined},{point:{x:3,y:1}}])
    assert.equal(score({...wall,...delta}).status, "unscored");
});
test("only explicit strobe tasks with matching edition expose the study table", () => {
  assert.equal(strobeGuidance("place receptacles"), "");
  for (const r of ["coordinate strobes","strobes NFPA 72 2022","strobe NFPA 72 (2013) and 2022"])
    assert.doesNotMatch(strobeGuidance(r), /\[10,20,15\]/);
  assert.match(strobeGuidance("strobe NFPA 72 (2013)"), /\[10,20,15\]/);
});
test("strobe placement checks reentrant corners and family display defaults", () => {
  const hints = strobeGuidance("Place ceiling strobes");
  assert.match(hints, /inward edge half-planes/);
  assert.match(hints, /Horn Right/);
  assert.match(hints, /room tags/);
  assert.match(hints, /suspension/);
});
