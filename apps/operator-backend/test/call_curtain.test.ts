import assert from "node:assert/strict";
import { test } from "node:test";
import { callPull } from "../src/clinical_call/pull.js";

const opening = {
  kind: "shower", curtainFt: [[0, 1], [5, 1]], insideFt: [2, 2],
  staff: { fromFt: [1, 0], maxIn: 30 },
};
const wall = {
  id: "recess", source: "Synthetic finished face", faceFt: [[0, 0], [0, 4]],
  mountIn: [36, 48], datum: "plate", plateIn: [4, 5], endIn: 3, endRangeIn: [2, 4],
  clearIn: .5, cordHalfWidthIn: .5, obstacles: [], evidence: "measured",
  check: { xyFt: [0, 1.25], affIn: 42 },
};
const band = { evidence: "estimated", source: "Illustrative parallel movement", offsetIn: [-1, 2] };
const run = (fixture: object, patch: object = {}) =>
  callPull.calculate(callPull.input.parse({ ...wall, ...patch, fixture }));
const ranged = { ...opening, curtainRange: band };
function hold(row: ReturnType<typeof run>, reason: string) {
  assert.equal(row.result, "hold");
  assert.ok("reason" in row && row.reason === reason, JSON.stringify(row));
  assert.ok(!("xyFt" in row));
}

test("a nominal fit on a short return does not survive inward movement", () => {
  const short = { faceFt: [[0, 0], [0, 1.5]] };
  const nominal = run(opening, short);
  assert.equal(nominal.result, "retain_candidate");
  assert.ok(!("curtainRange" in nominal));
  const q = run(ranged, short);
  hold(q, "outside_curtain");
  assert.equal(q.evidence, "estimated");
  assert.ok("curtainRange" in q);
  assert.deepEqual(q.curtainRange, { ...band, referenceResult: "retain_candidate",
    witness: { kind: "limit_held", offsetIn: 2, reason: "outside_curtain" } });
});

test("a shifted candidate must survive both limits, intermediate lines and a fresh range check", () => {
  for (const reverse of [true, false]) {
    // Non-axis-aligned, translated face. Order of the jambs must not reverse the meaning of inward.
    const xy = ([x, y]: number[]) => [72 + .8 * x - .6 * y, -50 + .6 * x + .8 * y];
    const jambs = reverse ? [...opening.curtainFt].reverse() : opening.curtainFt;
    const fixture = {
      ...ranged, insideFt: xy(opening.insideFt), curtainFt: jambs.map(xy),
      staff: { ...opening.staff, fromFt: xy(opening.staff.fromFt) },
    };
    const faceFt = wall.faceFt.map(xy);
    const q = run(fixture, { faceFt, check: { xyFt: xy(wall.check.xyFt), affIn: 42 } });
    assert.ok("xyFt" in q && q.result === "relocate");
    assert.ok(Math.abs(q.alongIn - 16.5) < .001);
    const check = { xyFt: q.xyFt, affIn: q.affIn };
    assert.equal(run(fixture, { faceFt, check }).result, "retain_candidate");
    for (const offset of [-1, -.1, 0, .25, 1.75, 2]) {
      const curtainFt = jambs.map(([x, y]) => xy([x, y + offset / 12]));
      const moved = { ...fixture, curtainFt, curtainRange: undefined };
      assert.equal(run(moved, { faceFt, check }).result, "retain_candidate");
    }
  }
});

test("two independently feasible jamb cones can have no common center", () => {
  const jambs = (x: number) => [[x, .4], [x, 2.4]];
  const fixture = { kind: "shower", insideFt: [1, 2], staff: { fromFt: [0, 0], maxIn: 100 } };
  const patch = { faceFt: [[1.25, 0], [1.25, 8]], check: undefined };
  for (const dx of [-5, 0, 5]) {
    assert.equal(run({ ...fixture, curtainFt: jambs(.5 + dx / 12) }, patch).result, "candidate");
  }
  const q = run({ ...fixture, curtainFt: jambs(.5), curtainRange: { ...band, offsetIn: [-5, 5] } }, patch);
  hold(q, "through_jamb");
  assert.ok("curtainRange" in q && "witness" in q.curtainRange);
  assert.deepEqual(q.curtainRange.witness, { kind: "no_common_center", reason: "through_jamb" });
});

test("never flip the wet side or accept staff on a possible curtain line", () => {
  hold(run({ ...ranged, insideFt: [1, 1.1] }), "wet_side_unverified");
  hold(run({ ...ranged, staff: { fromFt: [1, 11 / 12], maxIn: 30 } }), "staff_approach");
  hold(run({ ...ranged, staff: { fromFt: [1, 0], maxIn: 19.5 } }), "reach");
});

test("range checks still apply to the full cord, hardware and measured obstructions", () => {
  const short = { faceFt: [[0, 0], [0, 1.7]] };
  assert.equal(run(ranged, short).result, "relocate");
  hold(run(ranged, { ...short, cordHalfWidthIn: 3 }), "outside_curtain");
  hold(run(ranged, { ...short, plateIn: [6, 5] }), "outside_curtain");
  const obstacles = [{ id: "support", alongIn: [18.75, 48], affIn: [0, 60] }];
  assert.equal(run(opening, { obstacles }).result, "retain_candidate");
  hold(run(ranged, { obstacles }), "obstructed");
  hold(run(ranged, { endIn: 9 }), "cord_end_range");
});

test("source and evidence cannot silently upgrade estimates or authorize unknowns", () => {
  const measured = { ...ranged, curtainRange: { ...band, evidence: "measured" } };
  assert.equal(run(measured).evidence, "measured");
  assert.equal(run(measured, { evidence: "estimated" }).evidence, "estimated");
  hold(run(measured, { evidence: "unknown" }), "missing_geometry_or_criteria");
  hold(run({ ...ranged, curtainRange: { ...band, evidence: "unknown" } }), "missing_geometry_or_criteria");
  for (const change of [
    { offsetIn: [2, 1] }, { offsetIn: [0, 0] }, { offsetIn: [-3, -1] }, { offsetIn: [1, 3] },
    { offsetIn: [0, 800] }, { source: " " }, { evidence: undefined }, { shiftFt: 1 },
  ]) {
    assert.throws(() => run({ ...ranged, curtainRange: { ...band, ...change } }));
  }
});
