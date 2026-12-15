import assert from "node:assert/strict";
import test from "node:test";
import { station } from "../src/telecom/station.js";

const seat = (key: string, x: number) => ({ key, x, y: 2, seatDirection: [0, 1] });
const devices = [
  { endpoint: "computer", duty: "requested", role: "computer" },
  { endpoint: "phone", duty: "requested", role: "phone" }
];

function desk(phoneX: number, otherSeatX: number, direction = [0, 1], services = devices) {
  const item = station.input.parse({
    room: "team room", station: "a", kind: "desk", verified: true,
    evidence: "continuous counter with two seats", services,
    seatedRoughIn: {
      policy: "project_example", ref: "typical seated position", phoneMount: "desk",
      position: {
        pairing: "candidate", chairs: [seat("a", 0), seat("b", otherSeatX)],
        computer: { key: "computer", surface: "counter", x: 0, y: 0, seatDirection: [0, 1] },
        phone: { key: "phone", surface: "counter", x: phoneX, y: 0, seatDirection: direction }
      }
    }
  });
  return station.calculate(item);
}

test("a closer or equally close handset seat outside the computer radius prevents inferred sharing", () => {
  for (const x of [2, 1.5, -2, -1.5]) {
    const result = desk(x, Math.sign(x) * 3);
    assert.deepEqual(result.boxes.map(b => b.endpoints), [["computer"]]);
    assert.deepEqual(result.holds.map(h => h.endpoint), ["phone"]);
    assert.match(result.holds[0].reason, /chair.*handset/);
  }
});

test("a unique shared seat and a documented common box retain both duties", () => {
  const clear = desk(1, 3);
  assert.deepEqual(clear.boxes.map(b => b.endpoints), [["computer", "phone"]]);
  assert.deepEqual(clear.holds, []);
  const assigned = desk(2, 3, [0, 1], devices.map(d => ({
    ...d, assignment: { box: "joint", ref: "owner outlet schedule" }
  })));
  assert.equal(assigned.boxes[0].basis, "documented");
  assert.deepEqual(assigned.boxes[0].endpoints, ["computer", "phone"]);
  assert.deepEqual(assigned.holds, []);
});

test("an angled return with conflicting directions preserves the computer and flags the handset", () => {
  const result = desk(1, 3, [1, 1]);
  assert.deepEqual(result.boxes.map(b => b.endpoints), [["computer"]]);
  assert.deepEqual(result.holds.map(h => h.endpoint), ["phone"]);
  assert.match(result.holds[0].reason, /directions.*plan or detail/);
});
