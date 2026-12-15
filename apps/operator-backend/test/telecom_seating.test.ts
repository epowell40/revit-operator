import assert from "node:assert/strict";
import test from "node:test";
import { station } from "../src/telecom/station.js";

const work = { endpoint: "pc", duty: "requested", role: "computer" };
const tel = { endpoint: "tel", duty: "requested", role: "phone" };
const at = (key: string, x: number, y: number, seatDirection = [0, 1]) => ({ key, x, y, seatDirection });
const chair = at("seat", 0, 2);
const position = {
  pairing: "plan_only", computer: { ...at("pc", 0, 0), surface: "counter" },
  phone: { ...at("tel", 1.75, 0), surface: "counter" }, chairs: [chair]
};
const evidence = { policy: "project_example", phoneMount: "desk", ref: "local:detail", position };
function screen(geometry = {}, policy = {}, more = {}) {
  return station.calculate(station.input.parse({
    station: "seat", room: "office", kind: "desk", verified: true, services: [tel, work],
    evidence: "equipment layout with shared knee space and service access",
    seatedRoughIn: { ...evidence, position: { ...position, ...geometry }, ...policy }, ...more
  }));
}

test("one seated rough-in preserves both local duties without inferring port or cable counts", () => {
  const result = screen();
  assert.deepEqual(result.holds, []);
  assert.deepEqual(result.boxes, [{
    anchor: "pc", endpoints: ["pc", "tel"], basis: "provisional", duty: "requested",
    refs: ["local:detail"], surface: "counter",
    review: "Shared rough-in only. Confirm owner acceptance, pathway, capacity and individual connections."
  }]);
  const mirror = screen({
    pairing: "candidate", computer: { ...at("pc", 5, 10, [-2, 0]), surface: "return" },
    phone: { ...at("tel", 5, 8.25, [-3, 0]), surface: "return" },
    chairs: [at("seat", 3, 10, [-1, 0]), at("other", 3, 12, [-1, 0])]
  }, { policy: "owner_allows" }, { services: [work, tel, { ...tel, endpoint: "laser", role: "printer" }] });
  assert.deepEqual(mirror.boxes.map(b => b.endpoints), [["pc", "tel"]]);
  assert.deepEqual(mirror.holds.map(h => h.endpoint), ["laser"]);
});

test("geometry ties, other chairs and unsupported or contrary axes never establish a shared desk", () => {
  for (const change of [
    { pairing: "ambiguous" }, { pairing: "contested" }, { pairing: "no_candidate" },
    { chairs: [] }, { chairs: [chair, at("adjacent", 0.3, 2)] }, { chairs: [at("other", 0, 2)] },
    { chairs: [at("seat", 0, -2)] }, { chairs: [at("seat", 0, 2, [0, -1])] },
    { chairs: [at("seat", 0, 3.1)] }, { chairs: [chair, chair] },
    { computer: { ...position.computer, seatDirection: [0, 0] } },
    ...[{ key: "other" }, { x: 4 }, { x: 2.95 }, { surface: "other" }, { seatDirection: [1, 0] }]
      .map(override => ({ phone: { ...position.phone, ...override } }))
  ]) {
    const result = screen(change);
    assert.deepEqual(result.boxes.map(b => b.endpoints), [["pc"]], JSON.stringify(change));
    assert.deepEqual(result.holds.map(h => h.endpoint), ["tel"]);
    assert.equal(result.holds[0].possibleAnchor, undefined);
  }
});

const seated = {
  computer: { ...position.computer, seatDirection: null },
  phone: { ...position.phone, seatDirection: null },
  chairs: [{ ...chair, seatDirection: null }, { ...at("far", 8, 0), seatDirection: null }]
};

test("an identified single position does not need invented family axes", () => {
  for (const q of [seated, { ...seated, computer: position.computer },
    { ...seated, chairs: [chair] }, { ...seated, phone: position.phone }]) {
    const result = screen(q);
    assert.deepEqual(result.holds, []);
    assert.equal(result.boxes.length, 1);
    assert.deepEqual(result.boxes[0].endpoints, ["pc","tel"]);
    assert.equal(result.boxes[0].basis, "provisional");
    assert.match(result.boxes[0].review!, /Direction unverified/);
  }
});

test("a guessed direction cannot bypass competition, contrary measured evidence or ownership", () => {
  for (const q of [
    { chairs: [] },
    { chairs: [at("other",0,2)] },
    { chairs: [seated.chairs[0],at("far",4,1)] },
    { chairs: [seated.chairs[0],at("near",-2.8,0)] },
    { chairs: [at("seat",0,2,[0,-1])] },
    { chairs: [at("seat",0,0), ...seated.chairs] },
    { phone: { ...seated.phone, seatDirection: [1,0] } },
    { computer: { ...seated.computer, seatDirection: [0,-1] } },
    { phone: { ...seated.phone, surface:"second counter" } },
    { phone: { ...seated.phone, x:3.1 } },
    { pairing: "ambiguous" }
  ]) {
    const result=screen({ ...seated, ...q });
    assert.deepEqual(result.boxes.map(b=>b.endpoints), [["pc"]]);
    assert.deepEqual(result.holds.map(h=>h.endpoint), ["tel"]);
  }
  assert.equal(screen(seated,{}, {verified:false}).boxes.length,0);
  assert.equal(screen(seated,{policy:"unknown"}).holds.length,1);
  assert.equal(screen(seated,{policy:"separate"}).boxes.length,2);
});

test("local scope, positive service evidence and verified access govern the proposal", () => {
  for (const override of [{ policy: "unknown" }, { policy: "conflict" }, { phoneMount: "unknown" },
    { phoneMount: "wall" }, { position: undefined }]) {
    const result = screen({}, override);
    assert.deepEqual(result.boxes.map(b => b.endpoints), [["pc"]]);
    assert.deepEqual(result.holds.map(h => h.endpoint), ["tel"]);
  }
  for (const override of [
    { verified: false }, { services: [{ ...work, duty: "likely" }, tel] },
    { services: [work, { ...tel, duty: "likely" }] }, { services: [{ ...work, duty: "hold" }, tel] },
    { services: [work, tel, { ...work, endpoint: "extra-pc" }] },
    { services: [work, tel, { ...tel, endpoint: "extra-phone" }] }
  ]) {
    assert.equal(screen({}, {}, override).boxes.some(b => b.endpoints.length > 1), false);
  }
  assert.throws(() => screen({}, { ref: " " }));
  assert.throws(() => screen({}, { ports: 2 }));
  assert.throws(() => screen({}, {}, { kind: "equipment" }));
});

test("honor dedicated or documented boxes and surface conflicting owner instructions", () => {
  const assigned = (s: typeof work, box: string) => ({ ...s, assignment: { box, ref: "owner" } });
  const separate = screen({}, { policy: "separate", position: undefined });
  assert.deepEqual(separate.boxes.map(b => b.endpoints), [["tel"], ["pc"]]);
  const services = [assigned(work, "A"), assigned(tel, "B")];
  assert.deepEqual(screen({}, {}, { services }).boxes.map(b => b.box), ["A", "B"]);
  assert.deepEqual(screen({}, {}, { services: [services[0], tel] }).holds.map(h => h.endpoint), ["tel"]);
  const documented = { services: [services[0], assigned(tel, "A")] };
  assert.equal(screen({}, {}, documented).boxes[0].basis, "documented");
  for (const policy of [{ policy: "separate" }, { policy: "conflict" }, { phoneMount: "wall" }]) {
    const result = screen({}, policy, documented);
    assert.deepEqual(result.boxes, []);
    assert.deepEqual(result.holds.map(h => h.endpoint), ["pc", "tel"]);
  }
});
