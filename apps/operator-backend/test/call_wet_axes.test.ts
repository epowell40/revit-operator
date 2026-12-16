import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { callWetAxes } from "../src/clinical_call/wet_axes.js";
import { callPull } from "../src/clinical_call/pull.js";

const frame = {
  id: "return", source: "Finish and local datum", evidence: "measured",
  faceFt: [[0, 0], [4, 0]], floorFt: 10, inward: [0, 1],
};
const track = {
  id: "rod", source: "Family box", evidence: "measured", kind: "track",
  boundsFt: [[1.8, -.1, 16], [2.2, 5.1, 17]],
};
const seat = {
  id: "seat", source: "Deployed allowance", evidence: "estimated", kind: "seat",
  boundsFt: [[-.5, 0, 10.5], [2.1, 1.8, 11.5]],
};
const wet = {
  kind: "shower", curtainFt: [[2, 0], [2, 5]], insideFt: [1, 2],
  staff: { fromFt: [3, 1], maxIn: 32 },
};
const pull = {
  fixture: wet, source: "Study dimensions", evidence: "measured", plateIn: [4, 4],
  datum: "center", mountIn: [44, 44], endIn: 6, endRangeIn: [5, 7], clearIn: .5,
  cordHalfWidthIn: .5, check: { xyFt: [1.75, 0], affIn: 44 },
};
const run = (boxes: object[], patch: object = {}) => callWetAxes.calculate(
  callWetAxes.input.parse({ ...frame, boxes, ...patch }));
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, String(a) + " != " + b);
const pair = (value: number[], lo: number, hi: number) => { near(value[0], lo); near(value[1], hi); };

test("signed spans use every box corner on a translated oblique wall, even in reverse order", () => {
  const faceFt = [[130, -70], [133, -74]], inward = [.8, .6];
  const box = { ...seat, boundsFt: [[130, -74, 9.5], [131, -69, 13]] };
  const a = run([box], { faceFt, inward });
  assert.equal(a.result, "projection_only");
  assert.equal(a.frameEvidence, "measured");
  const row = a.projections[0];
  assert.equal(row.evidence, "estimated");
  assert.equal(row.source, seat.source);
  assert.equal(row.side, "at_face");
  pair(row.alongIn, -9.6, 45.6);
  pair(row.clippedIn!, 0, 45.6);
  pair(row.affIn, -6, 36);
  pair(row.depthEnvelopeIn, -28.8, 16.8);
  const b = run([box], { faceFt: [...faceFt].reverse(), inward });
  pair(b.projections[0].alongIn, 14.4, 69.6);
  pair(b.projections[0].clippedIn!, 14.4, 60);
  pair(b.projections[0].depthEnvelopeIn, -28.8, 16.8);
  assert.deepEqual(a.section, { origin_ft: [131.5, -72, 10], sign: 1, zeroAlongIn: 30 });
  assert.equal(b.section.sign, -1);
  assert.equal(run([{ ...seat, boundsFt: [[5, 1, 11], [6, 2, 12]] }]).projections[0].clippedIn, null);
});

test("track envelope stays estimated and moves an otherwise acceptable point, then a seat holds the cord", () => {
  const prior = JSON.stringify({ frame, track, seat, pull });
  for (const reverse of [false, true]) {
    const fixture = { ...wet, curtainFt: reverse ? [...wet.curtainFt].reverse() : wet.curtainFt };
    const first = run([track], { pull: { ...pull, fixture } });
    assert.ok("screen" in first && "curtainRange" in first.screen && "xyFt" in first.screen);
    assert.equal(first.screen.evidence, "estimated");
    assert.equal(first.screen.curtainRange.referenceResult, "retain_candidate");
    assert.equal(first.screen.result, "relocate");
    pair(first.screen.curtainRange.offsetIn, -2.4, 2.4);
    near(first.screen.alongIn, 19.1);
    assert.equal(first.result, "screen_only");
    assert.ok(first.inspectOriginFt);
    near(first.inspectOriginFt[2], 10 + 44 / 12);
    const both = run([track, seat], { pull: { ...pull, fixture } });
    assert.ok("screen" in both && "reason" in both.screen && "blockedBy" in both.screen);
    assert.equal(both.result, "hold");
    assert.equal(both.screen.reason, "cord_projection");
    assert.deepEqual(both.screen.blockedBy, ["seat"]);
    assert.ok(!("xyFt" in both.screen));
    assert.ok(both.inspectOriginFt);
    near(both.inspectOriginFt[2], 10 + 44 / 12);
  }
  assert.equal(JSON.stringify({ frame, track, seat, pull }), prior);
});

test("a track proxy cannot narrow a supplied range, establish the opening or erase an unknown", () => {
  const explicit = { evidence: "measured", source: "Observed travel", offsetIn: [-4, 1] };
  const screen = (range: object, box: object = track) => run([box], {
    pull: { ...pull, fixture: { ...wet, curtainRange: range } },
  });
  const result = screen(explicit);
  assert.ok("screen" in result && "curtainRange" in result.screen);
  assert.deepEqual(result.suppliedLimits, explicit);
  pair(result.screen.curtainRange.offsetIn, -4, 2.4);
  const missing = screen({ ...explicit, evidence: "unknown" });
  assert.ok("screen" in missing && "reason" in missing.screen);
  assert.equal(missing.screen.reason, "missing_geometry_or_criteria");
  for (const boundsFt of [[[1.75, 1, 17], [2.25, 4, 17]], [[2.3, 0, 16], [3, 5, 17]]]) {
    const q = screen(explicit, { ...track, boundsFt });
    assert.ok("reason" in q && q.reason === "verify_track_against_opening");
  }
  const line = run([{ ...track, boundsFt: [[2, 0, 16], [2, 5, 17]] }], { pull });
  assert.ok("reason" in line && line.reason === "verify_curtain_limits");
});

test("an oblique opening uses a wet-side normal independent of the return, with the actual reach limit", () => {
  const box = { ...track, boundsFt: [[2, 0, 16], [5, 4, 17]] };
  const angled = { ...wet, curtainFt: [[2, 0], [5, 4]], insideFt: [1, 1], staff: { fromFt: [4, .5], maxIn: 40 } };
  const test = run([box], { pull: { ...pull, fixture: angled } });
  assert.ok("screen" in test && "curtainRange" in test.screen);
  // A rectangular envelope can greatly exaggerate a diagonal track's travel.
  pair(test.screen.curtainRange.offsetIn, -28.8, 28.8);
  assert.equal(test.result, "hold");
  const nearOnly = run([track], { pull: { ...pull, fixture: { ...wet, staff: { fromFt: [3, 1], maxIn: 5 } } } });
  assert.ok("screen" in nearOnly && "reason" in nearOnly.screen && nearOnly.screen.reason === "reach");
});

test("a bounding envelope cannot prove free depth at a WC, and the projection matches call_pull", () => {
  const fixture = { kind: "toilet", frontFt: [2, 1.5], forward: [1, 0], offsetIn: [-4, 4], maxSideIn: 20 };
  const bar = { ...seat, id: "rail", kind: "bar", boundsFt: [[.5, .3, 12.5], [3.5, .5, 13]] };
  const trial = { ...pull, fixture };
  const result = run([bar], { pull: trial });
  assert.ok("screen" in result && "reason" in result.screen);
  assert.equal(result.screen.reason, "cord_projection");
  assert.deepEqual(result.screen, callPull.calculate(callPull.input.parse({
    ...trial, evidence: "estimated", id: frame.id, faceFt: frame.faceFt,
    obstacles: [{ id: "rail", alongIn: [6, 42], affIn: [30, 36] }],
  })));
  const higher = run([{ ...bar, plateAboveIn: 9 }], { pull: trial });
  assert.ok("screen" in higher && "reason" in higher.screen && higher.screen.reason === "obstructed");
  for (const f of [{ ...fixture, frontFt: [2, -1.5] }, { ...fixture, reach: { fromFt: [2, -1], maxIn: 20 } },
    { ...wet, staff: { fromFt: [3, -1], maxIn: 32 } }, { ...wet, insideFt: [1, -1] }]) {
    const q = run([bar], { pull: { ...pull, fixture: f } });
    assert.ok("reason" in q && q.reason === "verify_fixture_or_approach_side" && !("screen" in q));
  }
});

test("openings break a finish, swings stay obstacles and back-side or absent boxes stay on hold", () => {
  for (const kind of ["door", "opening"]) {
    const door = run([{ ...seat, kind, boundsFt: [[2, -.1, 10], [4, .1, 17]] }], { pull });
    assert.ok("reason" in door && door.reason === "split_face_at_opening" && !("screen" in door));
  }
  const sweep = run([{ ...seat, kind: "swing" }], { pull });
  assert.ok("screen" in sweep && sweep.result === "hold");
  const wrong = run([{ ...seat, boundsFt: [[0, -.7, 11], [2, -.4, 12]] }], { pull });
  assert.ok("reason" in wrong && wrong.reason === "verify_wall_side");
  const unknown = run([{ ...seat, boundsFt: undefined, evidence: "unknown" }], { pull });
  assert.ok("reason" in unknown && unknown.reason === "unknown_envelope_or_frame");
  assert.deepEqual(unknown.ids, [seat.id]);
});

test("exact edge contact survives clipping and an unrelated wall cannot clear a study", () => {
  const edge = { ...seat, kind: "bar", boundsFt: [[-.25, 0, 13.5], [0, .3, 13.75]] };
  const result = run([edge], { pull: { ...pull,
    fixture: { ...wet, staff: { fromFt: [3, 1], maxIn: 48 } }, check: { xyFt: [2.5 / 12, 0], affIn: 44 } } });
  assert.deepEqual(result.projections[0].clippedIn, [0, 0]);
  assert.ok("screen" in result && "xyFt" in result.screen);
  assert.equal(result.screen.result, "relocate");
  assert.deepEqual(result.screen.blockedBy, [edge.id]);
  const missed = run([{ ...edge, boundsFt: [[-.25, 0, 13.5], [-.01, .3, 13.75]] }], { pull });
  assert.ok("reason" in missed && missed.reason === "verify_face_extent");
});

test("a projected seat far from the cord still needs a depth check, and the far side stays separate", () => {
  const front = run([{ ...seat, boundsFt: [[0, 3, 10.5], [2.1, 4, 11.5]] }], { pull });
  pair(front.projections[0].depthEnvelopeIn, 36, 48);
  assert.equal(front.projections[0].side, "front");
  assert.ok("screen" in front && "reason" in front.screen && front.screen.reason === "cord_projection");
  assert.ok(!("xyFt" in front.screen));
  const back = run([{ ...seat, boundsFt: [[0, -1, 10.5], [2.1, -.25, 11.5]] }], { pull });
  assert.equal(back.projections[0].side, "back");
  assert.ok("reason" in back && back.reason === "verify_wall_side" && !("screen" in back));
});

test("bounded item schema retains controls and forbids guessed depth, duplicate IDs and malformed frames", () => {
  const schema = z.toJSONSchema(callWetAxes.input, { io: "input", target: "draft-7" });
  assert.ok(Buffer.byteLength(JSON.stringify(schema)) < 24000);
  assert.equal(callWetAxes.single, true);
  for (const patch of [
    { boxes: [] }, { boxes: [seat, seat] }, { boxes: [track, { ...track, id: "extra" }] },
    { boxes: Array.from({ length: 13 }, (_, i) => ({ ...seat, id: "s" + i })) },
    { boxes: [{ ...seat, boundsFt: [[2, 1, 2], [0, 1, 2]] }] },
    { boxes: [{ ...seat, boundsFt: undefined }] }, { boxes: [{ ...seat, depthIn: [0, 3] }] },
    { inward: [0, 0] }, { inward: [1, 0] }, { inward: [0, .5] }, { floorFt: Infinity },
    { faceFt: [[1, 1], [1, 1]] }, { pull: { ...pull, depth: {} } },
  ]) assert.throws(() => run([seat], patch));
});
