import assert from "node:assert/strict";
import { test } from "node:test";
import { callPull } from "../src/clinical_call/pull.js";
import { callWetAxes } from "../src/clinical_call/wet_axes.js";

const fixture = {
  kind: "toilet", frontFt: [2, 1], forward: [1, 0], offsetIn: [-9, 9], maxSideIn: 20,
  reach: { fromFt: [1, 1], maxIn: 20 },
};
const pull = {
  source: "Illustrative project dimensions", evidence: "estimated", fixture,
  mountIn: [40, 45], datum: "center", plateIn: [4, 4], endIn: 4, endRangeIn: [3, 5],
  clearIn: .5, cordHalfWidthIn: .5,
};
const face = { id: "face", faceFt: [[0, 0], [6, 0]] };
const check = { alongIn: 22, affIn: 42, source: "Trial from first finished corner" };
const run = (patch: object) => callPull.calculate(callPull.input.parse({ ...face, ...pull, obstacles: [], ...patch }));
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < .000001);

test("signed center and legacy XY retain the actual datum on a rotated wall in either order", () => {
  const wall = [[2, 3], [8, 11]], frontFt = [3.3, 6.4]; // 42 in along, 12 in normal
  const oblique = { ...fixture, frontFt, forward: [.6, .8], reach: { fromFt: frontFt, maxIn: 20 } };
  for (const reverse of [false, true]) {
    const faceFt = reverse ? [...wall].reverse() : wall;
    const alongIn = reverse ? 78 : 42;
    const result = run({ faceFt, fixture: oblique, check: { ...check, alongIn } });
    assert.equal(result.result, "retain_candidate");
    const receipt = result.checkReceipt;
    assert.ok(receipt.state === "candidate_only");
    assert.equal(receipt.source, check.source);
    assert.equal(receipt.affIn, 42);
    assert.equal(receipt.alongIn, alongIn);
    close(receipt.xyFt[0], 4.1);
    close(receipt.xyFt[1], 5.8);
    close(receipt.horizontalReachIn!, 12);
    const same = run({ faceFt, fixture: oblique, check: { xyFt: [4.1, 5.8], affIn: 42 } });
    assert.ok(same.checkReceipt.state === "candidate_only");
    assert.equal(same.checkReceipt.source, null);
    close(same.checkReceipt.alongIn, alongIn);
  }
});

test("a real test and a search give distinct receipts and never swap reach", () => {
  const search = run({});
  assert.equal(search.result, "candidate");
  assert.equal(search.checkReceipt.state, "search_only");
  const outside = run({ check: { ...check, alongIn: 29, affIn: 39 } });
  assert.ok("xyFt" in outside && outside.result === "relocate");
  assert.ok(outside.checkReceipt.state === "rejected");
  assert.deepEqual(outside.check, ["outside_reachable_span", "height"]);
  assert.equal(outside.checkReceipt.alongIn, 29);
  assert.equal(outside.checkReceipt.affIn, 39);
  close(outside.checkReceipt.horizontalReachIn!, Math.hypot(17, 12));
  assert.equal(outside.checkReceipt.maxIn, 20);
  assert.equal(outside.horizontalReachIn, 20);
  assert.equal(outside.alongIn, 28);
  const off = run({ check: { xyFt: [2, .2], affIn: 42, source: "Host read" } });
  assert.ok("check" in off && off.check?.includes("wrong_face"));
  assert.deepEqual(off.checkReceipt.xyFt, [2, .2]);
  assert.equal(run({ check, evidence: "unknown" }).checkReceipt.state, "not_checked");
  for (const invalid of [{ ...check, xyFt: [1, 1] }, { ...check, source: "" },
    { alongIn: 13, affIn: 40 }, { source: "XY unknown", affIn: 40 }]) {
    assert.throws(() => run({ check: invalid }));
  }
});

test("early wall holds and section probes cannot appear as checks of the proposed location", () => {
  const box = { source: "Host box", evidence: "measured" };
  const axes = (...boxes: object[]) => callWetAxes.calculate(callWetAxes.input.parse({
    ...face, ...box, inward: [0, 1], floorFt: 10, pull: { ...pull, check }, boxes,
  }));
  const plate = { ...box, id: "box", kind: "accessory", boundsFt: [[1.7, 0, 13], [2, .1, 14]] };
  const rail = { ...box, id: "rail", kind: "bar", boundsFt: [[0, .2, 11], [5, .3, 12]] };
  const early = axes({ ...plate, kind: "door" });
  assert.ok("reason" in early && early.reason === "split_face_at_opening");
  assert.equal(early.checkReceipt?.state, "not_checked");
  assert.equal(early.checkReceipt?.source, check.source);
  assert.ok(!("screen" in early) && !("inspectOriginFt" in early));
  const held = axes(plate, rail);
  assert.ok("screen" in held && held.inspectUse === "held_section");
  assert.ok("inspectSectionAt" in held.screen && "blockedBy" in held.screen && held.inspectOriginFt);
  assert.deepEqual(held.screen.blockedBy, ["rail"]);
  assert.ok(held.screen.checkReceipt.state === "rejected");
  assert.deepEqual(held.screen.checkReceipt.blockedBy, ["box", "rail"]);
  assert.notEqual(held.inspectOriginFt[0], held.screen.checkReceipt.xyFt[0]);
  const alternative = axes(plate);
  assert.ok("screen" in alternative && alternative.screen.result === "relocate");
  assert.equal(alternative.inspectUse, "candidate_only");
  assert.equal(alternative.screen.checkReceipt.state, "rejected");
});

test("a blocked reference line is never reported as checking the full movable curtain", () => {
  const wet = {
    kind: "shower", curtainFt: [[0, 1], [4, 1]], insideFt: [1, 2],
    staff: { fromFt: [1, 0], maxIn: 30 },
    curtainRange: { source: "Movement allowance", evidence: "estimated", offsetIn: [-1, 2] },
  };
  const patch = { fixture: wet, faceFt: [[0, 0], [0, 4]], check: { ...check, alongIn: 15 } };
  const ranged = run(patch);
  assert.equal(ranged.result, "relocate");
  assert.ok(ranged.checkReceipt.state === "rejected");
  assert.deepEqual(ranged.checkReceipt.testedOffsetsIn, [-1, 2]);
  const held = run({ ...patch, obstacles: [{ id: "seat", alongIn: [0, 40], affIn: [14, 17] }] });
  assert.equal(held.result, "hold");
  assert.ok(held.checkReceipt.state === "rejected");
  assert.deepEqual(held.checkReceipt.testedOffsetsIn, [0, 0]);
  assert.deepEqual(held.checkReceipt.blockedBy, ["seat"]);
});
