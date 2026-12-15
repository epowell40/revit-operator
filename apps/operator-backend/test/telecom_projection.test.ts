import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { transfer } from "../src/telecom/transfer.js";

const face = { id: "wall", startFt: [0, 0], endFt: [5, 0], normal: [0, 1], affIn: [0, 100], interruptions: [] };
const point = { id: "unit", xyFt: [1, 1] };
const sample = { mode: "project", room: "suite", frame: "link A / upper / current", faces: [face], points: [point] };
function run(fields: object) {
  const reply = transfer.calculate(transfer.input.parse({ ...sample, ...fields }));
  assert.ok("planOnly" in reply && reply.planOnly);
  assert.equal(reply.room, sample.room);
  assert.equal(reply.frame, sample.frame);
  return reply.results[0];
}

test("oblique projection is stable under segment reversal and rejects the opposite side", () => {
  const wall = { ...face, startFt: [2, -1], endFt: [5, 3], normal: [4, -3] };
  const points = [{ ...point, xyFt: [5, 0] }];
  const candidate = (patch = {}) => run({ points, faces: [{ ...wall, ...patch }] }).candidates[0];
  const a = candidate(), b = candidate({ startFt: wall.endFt, endFt: wall.startFt });
  assert.deepEqual(a.projectedFt, [3.56, 1.08]);
  assert.deepEqual(b.projectedFt, a.projectedFt);
  assert.equal(a.xIn, 31.2);
  assert.equal(a.lengthIn - a.xIn, b.xIn);
  assert.equal(a.offFaceIn, 21.6);
  assert.equal(candidate({ normal: [4, -3.01] }).distanceIn, 21.6);
  const behind = candidate({ normal: [-4, 3] });
  assert.equal(behind.projectedFt, null);
  assert.ok(behind.flags.includes("opposite_side"));
});

test("rank finite spans and leave a projected overrun unresolved at either end", () => {
  const adjacent = { ...face, id: "return", startFt: [-4, -1], endFt: [2, -1] };
  const p = run({ points: [{ ...point, xyFt: [-2, 0.1] }], faces: [face, adjacent] });
  assert.equal(p.candidates[0].face, "return");
  const beyond = p.candidates[1];
  assert.equal(beyond.xIn, -24);
  assert.equal(beyond.projectedFt, null);
  assert.ok(beyond.flags.includes("beyond_end"));
  const far = run({ points: [{ ...point, xyFt: [6, 0] }] }).candidates[0];
  assert.equal(far.xIn, 72);
  assert.equal(far.projectedFt, null);
  const edge = run({ points: [{ ...point, xyFt: [0.1, 0] }], plateIn: [3, 4] });
  assert.ok(edge.candidates[0].flags.includes("plate_over_end"));
});

test("retain competing layers and interruption heights without inventing a mounting height", () => {
  const opening = { ref: "reveal", alongIn: [11, 38], affIn: [24, 72] };
  const back = { ...face, id: "rear", startFt: [0, -0.5], endFt: [5, -0.5], affIn: [24, 72] };
  const fields = { faces: [back, { ...face, interruptions: [opening] }], plateIn: [3, 4] };
  const unknown = run(fields);
  assert.equal(unknown.affIn, null);
  assert.equal(unknown.candidates[0].face, face.id);
  assert.deepEqual(unknown.candidates[0].interruptions, [{ ref: "reveal", affIn: [24, 72] }]);
  assert.ok(unknown.candidates[0].flags.includes("check_blocked_heights"));
  assert.ok(unknown.candidates[1].flags.includes("nearer_layer"));
  const low = run({ ...fields, points: [{ ...point, affIn: 18 }] });
  assert.equal(low.candidates[0].interruptions, undefined);
  assert.ok(low.candidates[1].flags.includes("outside_height"));
  const clip = run({ ...fields, points: [{ ...point, affIn: 23 }] });
  assert.ok(clip.candidates[0].flags.includes("interruption"));
  const bare = run({ faces: [{ ...face, affIn: undefined, interruptions: undefined }] });
  assert.deepEqual(bare.candidates[0].flags, ["height_unknown", "face_height_unknown", "interruptions_unknown"]);
  assert.ok(run({ faces: [] }).hold);
});

test("surface ties even beyond the bounded candidate list and identify truncated blockers", () => {
  const interruptions = [0, 1, 2].map(i => ({ ref: "object" + i, alongIn: [10, 13] }));
  const walls = [1, 2, 3, 4].map(i => ({ ...face, id: "layer" + i, interruptions }));
  const p = run({ faces: walls });
  assert.equal(p.candidates.length, 3);
  assert.equal(p.moreFaces, 1);
  assert.equal(p.ties, 4);
  assert.equal(p.candidates[0].moreInterruptions, 1);
  assert.ok(p.hold);
  const near = { ...face, id: "near", startFt: [0, 0.125], endFt: [5, 0.125] };
  assert.equal(run({ faces: [face, near], tieIn: 2 }).ties, 2);
  assert.equal(run({ faces: [face, near], tieIn: 1 }).hold, undefined);
});

test("strict project and untagged contracts stay distinct and bounded", () => {
  const schema = z.toJSONSchema(transfer.input, { io: "input", target: "draft-7" });
  assert.equal(schema.additionalProperties, false);
  assert.equal(schema.anyOf?.length, 2);
  for (const patch of [
    { frame: "" }, { room: "" }, { mode: undefined }, { detail: "typical" }, { points: [point, point] },
    { faces: [face, face] }, { faces: [{ ...face, room: "elsewhere" }] }, { faces: [{ ...face, affIn: [6, 5] }] },
    { points: [{ ...point, affIn: Infinity }] }, { faces: [{ ...face, endFt: [0, 0] }] },
    { faces: [{ ...face, normal: [1, 0] }] }, { points: Array.from({ length: 9 }, (_, i) => ({ ...point, id: String(i) })) }
  ]) assert.throws(() => run(patch));
});
