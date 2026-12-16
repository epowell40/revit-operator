import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { guidance, studies } from "../src/clinical_call/index.js";

const plan = (item: unknown) => studies.call_plan.calculate(studies.call_plan.input.parse(item));
const pull = (item: unknown) => studies.call_pull.calculate(studies.call_pull.input.parse(item));
const route = (item: unknown) => studies.call_route.calculate(studies.call_route.input.parse(item));

const room = { room: "link/room", name: "AII ICU", setting: "hospital", anchors: [
  { id: "patient1", at: "bed" }, { id: "patient2", at: "bed" }, { id: "corridor", at: "entry" },
] };
const bed = { uses: ["critical_care"], at: "bed", basis: "adopted", source: "test row", needs: ["patient_call", "staff_assist", "code_blue"] };
const enhanced = { type: "combined", source: "test legend", at: ["bed"], provides: bed.needs };
const simple = { ...enhanced, type: "plain", provides: ["patient_call"] };
const assisted = { ...enhanced, type: "pair", provides: ["staff_assist", "code_blue"] };
const device = { physical: "master/one", serves: "patient1", type: "combined", evidence: "device" };

test("public contract is serializable, strict and assignment-sensitive", () => {
  for (const study of Object.values(studies)) {
    const schema = z.toJSONSchema(study.input);
    assert.equal(schema.additionalProperties, false);
    assert.ok(study.note.length > 30);
  }
  assert.throws(() => plan({ ...room, targets: ["test"] }));
  assert.throws(() => plan({ ...room, anchors: [room.anchors[0], room.anchors[0]] }));
  assert.throws(() => plan({ ...room, anchors: [{ ...room.anchors[0], foo: true }] }));
  const workflow = guidance("Lay out nurse call on this floor");
  assert.match(workflow, /call_route/);
  assert.match(workflow, /legends.*elevations.*mounting details/);
  assert.match(workflow, /Resolve conflicts explicitly/);
  assert.match(workflow, /Separate preliminary placements from holds/);
  assert.match(guidance("Check the reach of these bathroom emergency pulls"), /call_pull/);
  assert.equal(guidance("Move this nurse-call tag on the plan"), "");
  assert.equal(guidance("Count all nurse call devices"), "");
  assert.equal(guidance("Lay out the nurse station lighting"), "");
});

test("sketch distinguishes real patient positions, a door and TV control, without granting unverified functions", () => {
  const item = plan({ ...room, anchors: [...room.anchors, { id: "screen", at: "television" }] });
  assert.equal(item.use, "critical_care");
  assert.deepEqual(item.stations.map(s => s.needs), [["patient_call"], ["patient_call"], ["door_light"], ["tv_control"]]);
  assert.ok(item.stations.every(s => s.basis === "sketch" && s.unresolved.length));
  assert.ok(item.open.some(v => v.includes("edition")));
  assert.deepEqual(plan({ ...room, anchors: [] }).missing, ["bed", "entry"]);
  assert.equal(plan({ ...room, name: "ICU CORRIDOR" }).stations.length, 0);
  assert.equal(plan({ ...room, name: "M/S PATIENT RM (ACC)" }).use, "inpatient");
  assert.equal(plan({ ...room, name: "AII ICU PCU FLEX" }).use, "critical_care");
  assert.equal(plan({ ...room, name: "CARE STN 3" }).use, "staff_work");
});

test("a staff toilet, a connected patient toilet and a shower have distinct status", () => {
  const bath = { ...room, anchors: [{ id: "wc", at: "toilet" }, { id: "sh", at: "shower" }], name: "TLT." };
  assert.equal(plan(bath).use, "unknown");
  assert.deepEqual(plan({ ...bath, connectedPatientRoom: "patient" }).stations.map(s => s.needs),
    [["emergency_pull"], ["emergency_pull", "wet_location"]]);
  assert.deepEqual(plan({ ...bath, name: "PAT T/SH", anchors: [] }).missing, ["toilet", "shower"]);
  assert.equal(plan({ ...bath, name: "STAFF TLT" }).stations.length, 0);
  assert.equal(plan({ ...bath, name: "PUBLIC TOILET" }).stations.length, 0);
  assert.equal(plan({ ...bath, name: "Behavioral patient toilet" }).stations.length, 0);
  assert.equal(plan({ ...bath, name: "PATIENT RESTROOM", setting: "outpatient" }).stations.length, 0);
});

test("use table and project legend precede analogies, combine verified functions only", () => {
  const proposal = plan({ ...room, rows: [bed], legend: [simple, enhanced, assisted] });
  assert.deepEqual(proposal.stations[0].propose, ["combined"]);
  assert.deepEqual(proposal.stations[1].propose, ["combined"]);
  assert.equal(proposal.stations[2].basis, "sketch");
  const otherLegend = [{ ...enhanced, provides: ["patient_call"] }, assisted];
  assert.deepEqual(plan({ ...room, rows: [bed], legend: otherLegend }).stations[0].propose, ["combined", "pair"]);
  assert.deepEqual(plan({ ...room, rows: [bed], legend: [simple] }).stations[0].unresolved, bed.needs);
  const conflict = plan({ ...room, rows: [bed, { ...bed, needs: [] }], legend: [enhanced] });
  assert.ok(conflict.stations[0].hold);
  assert.equal(conflict.stations[0].propose.length, 0);
  assert.throws(() => plan({ ...room, legend: [enhanced, enhanced] }));
  const tie = plan({ ...room, rows: [bed], legend: [enhanced, { ...enhanced, type: "other" }] });
  assert.ok(tie.stations[0].alternative);
  assert.equal(tie.stations[0].propose.length, 0);
  const noExtra = plan({ ...room, rows: [{ ...bed, needs: simple.provides }, { ...bed, basis: "example" }], legend: [enhanced] });
  assert.deepEqual(noExtra.stations[0].needs, simple.provides);
  assert.equal(noExtra.stations[0].propose.length, 0);
});

test("nested symbols do not multiply the device or satisfy a neighbor", () => {
  const p = { ...room, rows: [bed], legend: [enhanced, simple, assisted] };
  const pair = plan({ ...p, existing: [device, { ...device, evidence: "symbol" }] });
  assert.deepEqual(pair.stations[0].existing, [device.physical]);
  assert.equal(pair.stations[0].unresolved.length, 0);
  assert.equal(pair.stations[0].propose.length, 0);
  assert.deepEqual(pair.stations[1].propose, ["combined"]);
  assert.deepEqual(plan({ ...p, existing: [{ ...device, type: "plain" }] }).stations[0].propose, ["pair"]);
  const ambiguous = plan({ ...p, existing: [device, { ...device, serves: "patient2" }] });
  assert.ok(ambiguous.stations.slice(0, 2).every(s => s.hold && !s.propose.length && !s.covered.length));
  for (const evidence of ["provision", "symbol"]) {
    const station = plan({ ...p, existing: [{ ...device, evidence }] }).stations[0];
    assert.ok(station.hold && !station.propose.length && !station.covered.length);
  }
  assert.deepEqual(plan({ ...p, existing: [{ ...device, serves: "unknown" }] }).unassigned, [device.physical]);
});

const wc = {
  id: "toilet", source: "test limits only", faceFt: [[0, 0], [8, 0]],
  fixture: { kind: "toilet", frontFt: [3, 1.5], forward: [1, 0], offsetIn: [-12, 12], maxSideIn: 24 },
  mountIn: [36, 48], datum: "plate", plateIn: [3, 4], endIn: 3, endRangeIn: [2, 4], clearIn: 1, cordHalfWidthIn: 1,
  obstacles: [], evidence: "measured",
};
const shower = {
  ...wc, fixture: { kind: "shower", curtainFt: [[4, 0], [4, 4]], insideFt: [1, 2], staff: { fromFt: [5, 1], maxIn: 24 } },
};

test("an exact-width plate keeps the face and cord findings after translation", () => {
  for (const x of [0, 20, -30, 75]) {
    const half = 2.5 / 12;
    const q = {
      ...wc, faceFt: [[x - half, 0], [x + half, 0]], plateIn: [5, 4], clearIn: 0,
      fixture: { ...wc.fixture, frontFt: [x, 1.5] }, check: { xyFt: [x, 0.05], affIn: 40 },
    };
    const actual = pull(q);
    assert.ok("check" in actual && actual.result === "relocate");
    assert.deepEqual(actual.check, ["wrong_face"]);
    const rail = { id: "rail", alongIn: [1, 4], affIn: [25, 26] };
    const held = pull({ ...q, obstacles: [rail] });
    assert.ok("reason" in held && held.reason === "cord_projection" && "check" in held);
    assert.deepEqual(held.check, ["wrong_face", "obstructed"]);
    const short = pull({ ...q, plateIn: [5.001, 4] });
    assert.ok("reason" in short && short.reason === "insufficient_mounting_space");
  }
});

test("toilet elevation and side-wall window survive mirroring and rotation", () => {
  const a = pull(wc);
  assert.ok("xyFt" in a);
  assert.deepEqual([a.alongIn, a.affIn], [46.5, 38]);
  const reversed = pull({ ...wc, faceFt: [...wc.faceFt].reverse() });
  assert.ok("xyFt" in reversed);
  assert.deepEqual(reversed.xyFt, a.xyFt);
  const b = pull({ ...wc, faceFt: [[0, 0], [0, 8]], fixture: { ...wc.fixture, frontFt: [-1.5, 3], forward: [0, 1] } });
  assert.ok("xyFt" in b && b.alongIn === a.alongIn);
  assert.equal(pull({ ...wc, fixture: { ...wc.fixture, forward: [0, 1] } }).result, "hold");
  assert.equal(pull({ ...wc, fixture: { ...wc.fixture, frontFt: [3, 9] } }).result, "hold");
  assert.equal(pull({ ...wc, endIn: 9 }).result, "hold");
  assert.equal(pull({ ...wc, evidence: "unknown" }).result, "hold");
});

test("check cord path as well as faceplate and find the narrow available interval", () => {
  const bar = { id: "grab", alongIn: [0, 42], affIn: [33, 35] };
  const right = { ...bar, id: "vertical", alongIn: [48, 96], affIn: [35, 60] };
  const a = pull({ ...wc, check: { xyFt: [3, 0], affIn: 45 }, obstacles: [bar, right] });
  assert.ok("xyFt" in a && a.result === "relocate");
  assert.deepEqual(a.blockedBy, ["grab"]);
  assert.ok(a.alongIn > 44 && a.alongIn < 45.5);
  const blocked = pull({ ...wc, obstacles: [{ ...bar, alongIn: [0, 48] }] });
  assert.ok("reason" in blocked && blocked.reason === "cord_projection");
  assert.ok("inspectSectionAt" in blocked && !("xyFt" in blocked));
  const full = pull({ ...wc, obstacles: [{ ...bar, alongIn: [0, 48], affIn: [20, 72] }] });
  assert.ok("reason" in full && full.reason === "obstructed");
  const retain = pull({ ...wc, check: { xyFt: [3, 0], affIn: 42 } });
  assert.equal(retain.result, "retain_candidate");
});

test("inside curtain means the entire plate on the wet side with approach through the opening", () => {
  const result = pull({ ...shower, check: { xyFt: [5, 0], affIn: 42 } });
  assert.ok("xyFt" in result && result.result === "relocate" && result.xyFt[0] < 3.875);
  assert.ok(result.horizontalReachIn && result.horizontalReachIn < 24);
  const flipped = pull({ ...shower, fixture: { ...shower.fixture, curtainFt: [...shower.fixture.curtainFt].reverse() } });
  assert.ok("xyFt" in flipped && flipped.xyFt[0] === result.xyFt[0]);
  for (const staff of [{ fromFt: [3, 1], maxIn: 24 }, { fromFt: [7, 1], maxIn: 24 }, { fromFt: [5, -1], maxIn: 24 }]) {
    assert.equal(pull({ ...shower, fixture: { ...shower.fixture, staff } }).result, "hold");
  }
});

const dome = { id: "destination", xyFt: [10, 0], heightFt: 8, kind: "door", state: "existing" };
const walk = {
  group: "sample", source: "test sightline assumptions", pathFt: [[0, 0], [10, 0]],
  pathBasis: "measured", eyeFt: 5, rangeFt: 20,
  indicators: [dome], barriers: [],
};

test("exact visibility rejects short mid-span gaps even when endpoints are visible", () => {
  // A very narrow opaque return half way to an offset dome. Ray at y=1 is x=5+t/2.
  const barrier = { id: "return", kind: "wall", lineFt: [[7, 1], [7.03125, 1]] };
  const result = route({ ...walk, indicators: [{ ...dome, xyFt: [10, 2] }], barriers: [barrier] });
  assert.ok(result.result !== "hold" && result.result === "visibility_gap");
  assert.deepEqual(result.existing.firstGapsFt, [[4, 4.0625]]);
  assert.equal(result.existing.unseenFt, 0.0625);
  const lower = route({ ...walk, indicators: [{ ...dome, xyFt: [10, 2] }], barriers: [{ ...barrier, affFt: [0, 6] }] });
  assert.equal(lower.result, "continuous_in_scenario");
});

test("turns need earlier directional guidance, not just route connectivity", () => {
  const toward = { ...dome, xyFt: [10, 10] };
  const turn = { ...dome, id: "turn", xyFt: [10, 0], kind: "guide", state: "candidate" };
  const item = { ...walk, pathFt: [[0, 0], [10, 0], [10, 10]], indicators: [toward, turn],
    barriers: [{ id: "insideCorner", kind: "wall", lineFt: [[0, 2], [8, 2]] }] };
  const result = route(item);
  assert.ok(result.result !== "hold" && result.result === "continuous_in_scenario");
  assert.deepEqual(result.existing.firstGapsFt, [[0, 7.5]]);
  assert.equal(result.proposed.gapCount, 0);
  assert.deepEqual(result.add, ["turn"]);
  const unconfirmed = route({ ...item, indicators: [toward, { ...turn, state: "unconfirmed" }] });
  assert.ok(unconfirmed.result !== "hold" && unconfirmed.unresolved[0] === "turn");
  assert.equal(unconfirmed.result, "visibility_gap");
  const wrongWay = route({ ...item, indicators: [toward, { ...turn, facing: [1, 0] }] });
  assert.equal(wrongWay.result, "visibility_gap");
  assert.equal(route({ ...item, indicators: [toward, { ...turn, throughFt: 2 }] }).result, "visibility_gap");
});

test("a closed door, walk through wall, missing basis and unreachable destination stay explicit", () => {
  const crossing = { id: "barrier", kind: "closed_door", lineFt: [[5, -2], [5, 2]] };
  const door = route({ ...walk, barriers: [crossing] });
  assert.ok(door.result !== "hold" && door.existing.unseenFt === 5);
  assert.deepEqual(door.crossingReview, ["barrier"]);
  assert.equal(route({ ...walk, barriers: [{ ...crossing, kind: "wall" }] }).result, "hold");
  assert.equal(route({ ...walk, pathBasis: "unknown" }).result, "hold");
  const noDome = route({ ...walk, indicators: [{ ...dome, state: "unconfirmed" }, { ...dome, kind: "guide", id: "guide" }] });
  assert.ok(noDome.result !== "hold" && noDome.existing.gapCount === 0 && !noDome.existing.destinationDomeVisible);
  assert.equal(noDome.result, "visibility_gap");
  assert.throws(() => route({ ...walk, indicators: [] }));
});

test("height and range split visibility intervals without a fixed sampling pitch", () => {
  const limited = route({ ...walk, rangeFt: 5 });
  assert.ok(limited.result !== "hold");
  assert.deepEqual(limited.existing.firstGapsFt, [[0, 6]]);
  const screen = { id: "partition", kind: "screen", lineFt: [[5, -1], [5, 1]], affFt: [0, 6] };
  const mask = route({ ...walk, barriers: [screen] });
  assert.ok(mask.result !== "hold");
  assert.deepEqual(mask.existing.firstGapsFt, [[2.5, 5]]);
});

const inventory = (item: unknown) => studies.call_inventory.calculate(studies.call_inventory.input.parse(item));
const adjacent = {
  toleranceFt: 0.2, probeFt: 1.5,
  rooms: [
    { id: "patient", name: "Patient Room", ringsFt: [[[0, 0], [10, 0], [10, 10], [0, 10]]] },
    { id: "toilet", name: "TLT", ringsFt: [[[10.5, 0], [16, 0], [16, 10], [10.5, 10]]] },
    { id: "circulation", name: "Corridor", ringsFt: [[[0, 10.5], [16, 10.5], [16, 18], [0, 18]]] },
  ],
  items: [
    { id: "hw", label: "Headwall Unit", xyFt: [10.1, 4], zFt: 110, facing: [1, 0] },
    { id: "door1", label: "Unit_Door_Glazed", xyFt: [3, 10.25], doorNormal: [0, -1] },
    { id: "door2", label: "Toilet Door", xyFt: [10.25, 7], doorNormal: [-1, 0] },
    { id: "wc", label: "Toilet Floor Mounted", xyFt: [14, 3] },
    { id: "transfer", label: "Toilet Safety Seat", xyFt: [14, 3] },
    { id: "sh", label: "Shower Base", xyFt: [14, 8] },
    { id: "head", label: "Hand Shower", xyFt: [12, 8] },
    { id: "extra", label: "Future TV", xyFt: [1, 2] },
  ],
};

test("inventory infers both sides of a door, checks nearest room independently of facing and links patient toilet", () => {
  const inv = inventory(adjacent);
  assert.deepEqual(inv.rooms[0].anchors.map(a => a.id), ["door1", "hw"]);
  assert.deepEqual(inv.rooms[1].anchors.map(a => a.id), ["sh", "wc"]);
  assert.equal(inv.rooms[1].use, "patient_bath");
  assert.equal(inv.rooms[1].connectedPatientRoom, "patient");
  assert.equal(inv.rooms[2].connectedPatientRoom, undefined);
  assert.deepEqual(inv.review.map(v => v.reason), ["verify_boundary_side", "headwall_proxy"]);
  assert.equal(inv.other, 2);
});

test("same oriented instance twice at identical XYZ stays one provisional position with both source IDs", () => {
  const bed = { id: "bedA", label: "Patient Bed with Locator", xyFt: [8, 3], zFt: 110, facing: [-1, 0] };
  const inv = inventory({ ...adjacent, items: [...adjacent.items, bed, { ...bed, id: "bedB" }] });
  assert.deepEqual(inv.duplicates, [{ keep: "bedA", duplicate: "bedB" }]);
  assert.deepEqual(inv.rooms[0].anchors.filter(a => a.at === "bed").map(a => a.id), ["bedA"]);
  const opposed = inventory({ ...adjacent, items: [bed, { ...bed, id: "bedB", facing: [1, 0] }] });
  assert.equal(opposed.duplicates.length, 0);
});

test("unclosed boundaries, double ownership, and holes never earn a room assignment", () => {
  const bed = { id: "b", label: "Hospital bed", xyFt: [5, 5] };
  const testRoom = adjacent.rooms[0];
  const hole = [[4, 4], [6, 4], [6, 6], [4, 6]];
  for (const rooms of [
    [{ ...testRoom, ringsFt: [...testRoom.ringsFt, hole] }],
    [{ ...testRoom, ringsFt: [] }],
    [testRoom, { ...testRoom, id: "copy" }],
  ]) {
    const inv = inventory({ ...adjacent, items: [bed], rooms });
    assert.equal(inv.rooms[0].anchors.length, 0);
    assert.equal(inv.review[0].reason, "missing_or_ambiguous_room");
  }
});

test("conditional shower rows do not create imaginary fixtures in a plain toilet", () => {
  const row = { uses: ["patient_bath"], at: "shower", ifPresent: true,
    needs: ["emergency_pull", "wet_location"], basis: "example", source: "sample" };
  const input = { ...room, name: "Patient toilet", anchors: [{ id: "wc", at: "toilet" }], rows: [row] };
  assert.deepEqual(plan(input).missing, []);
  assert.deepEqual(plan({ ...input, name: "PAT T/SH" }).missing, ["shower"]);
  assert.deepEqual(plan({ ...input, rows: [{ ...row, ifPresent: false }] }).missing, ["shower"]);
});

test("type description recovers equipment with opaque names without treating a flush valve as a toilet", () => {
  const item = { id: "x", category: "Plumbing Fixtures", label: "Vendor X8", xyFt: [14, 3] };
  const f = (description: string) =>
    inventory({ ...adjacent, items: [{ ...item, description }] }).rooms[1].anchors;
  assert.deepEqual(f("Patient size on-floor toilet").map(v => v.at), ["toilet"]);
  assert.deepEqual(f("Water closet flush valve"), []);
  assert.deepEqual(f("Plumbing fixture"), []);
});

test("neutral toilet opening into waiting is a public hypothesis, and a training bed triggers review only", () => {
  const rooms = [{ ...adjacent.rooms[0], name: "Family Waiting" }, adjacent.rooms[1]];
  const inv = inventory({ ...adjacent, rooms, items: [adjacent.items[2], adjacent.items[3]] });
  assert.equal(inv.rooms[1].use, "public_bath");
  assert.ok(inv.review.some(q => q.reason === "confirm_public_access"));
  const training = plan({ ...room, name: "Training / Staff Work" });
  assert.equal(training.use, "training");
  assert.deepEqual(training.stations, []);
  assert.ok(training.open.some(q => q.includes("simulation")));
});

test("distinguish receiving and support roles, apply a sourced duty row once per room", () => {
  const duty = { uses: ["medication", "clean_supply", "soiled_utility"], at: "room",
    needs: ["duty"], basis: "project", source: "example owner decision" };
  const names = ["MEDS 2", "MEDICATION PREP", "Soiled Utility", "Clean Supply"];
  for (const name of names) {
    const v = plan({ ...room, name, anchors: [], rows: [duty] });
    assert.deepEqual(v.stations.map(s => s.needs), [["duty"]]);
  }
  for (const name of ["Clean Compounding", "Clean Room", "Medication Office", "Med Surg", "Nurse Manager Office"]) {
    assert.equal(plan({ ...room, name, anchors: [], rows: [duty] }).stations.length, 0);
  }
  assert.equal(plan({ ...room, name: "NURSE" }).use, "nursing_station");
  assert.equal(plan({ ...room, name: "Unit Sec. & Touch Down" }).use, "nursing_station");
  assert.equal(plan({ ...room, name: "Team Station" }).use, "staff_work");
  assert.deepEqual(plan({ ...room, name: "Nurse" }).stations, []);
});

test("a fixture assembly keeps its identity when its description mentions an accessory, and vice versa", () => {
  const result = inventory({ ...adjacent, items: [
    { id: "wc", label: "Floor Mounted Toilet", description: "Toilet assembly with grab bar", xyFt: [13, 4] },
    { id: "hose", label: "Flexible Hose", description: "Metal shower hose", xyFt: [15, 7] },
    { id: "hand", label: "Hand shower", xyFt: [15, 7] },
    { id: "bed", label: "Care model Q", description: "Bed, patient", xyFt: [2, 3] },
  ] });
  assert.deepEqual(result.rooms[1].anchors.map(v => v.id), ["hand", "wc"]);
  assert.deepEqual(result.rooms[0].anchors.map(v => v.id), ["bed"]);
  assert.ok(result.review.some(v => v.reason === "shower_head_proxy"));
});

const register = (item: unknown) => studies.call_fit.calculate(studies.call_fit.input.parse(item));
const fitExample = {
  room: "level/room", source: "verified room typical", toleranceIn: .5,
  controls: [
    { id: "door", fromFt: [0, 0], toFt: [100, 40] },
    { id: "left", fromFt: [10, 0], toFt: [100, 50] },
    { id: "right", fromFt: [10, 4], toFt: [96, 50] },
  ],
  targets: [{ id: "bed", fromFt: [8, 3] }],
};

test("verified typical fits rotated and mirrored rooms without a room-specific scale", () => {
  const q = register(fitExample);
  assert.equal(q.result, "registered");
  assert.equal(q.mirrored, false);
  assert.deepEqual(q.positions[0].xyFt, [97, 48]);
  const r = register({ ...fitExample, controls: fitExample.controls.map(p =>
    ({ ...p, toFt: [200 - p.toFt[0], p.toFt[1]] })) });
  assert.equal(r.result, "registered");
  assert.equal(r.mirrored, true);
  assert.deepEqual(r.positions[0].xyFt, [103, 48]);
  assert.match(guidance("Lay out patient call here"), /call_fit/);
});

test("bad scale, displaced anchor and collinear controls cannot authorize a transfer", () => {
  const bad = register({ ...fitExample, controls: fitExample.controls.map((q, i) =>
    i === 1 ? { ...q, toFt: [101, 50] } : q) });
  assert.equal(bad.result, "hold");
  assert.equal(bad.reason, "check_scale_or_room_variant");
  assert.ok(!("positions" in bad));
  const wrongScale = register({ ...fitExample, controls: fitExample.controls.map(q =>
    ({ ...q, toFt: q.toFt.map(v => v / 2) })) });
  assert.equal(wrongScale.result, "hold");
  const ambiguous = register({ ...fitExample, controls: fitExample.controls.map((q, i) =>
    ({ ...q, fromFt: [i, i], toFt: [i, i] })) });
  assert.equal(ambiguous.result, "hold");
  assert.equal(ambiguous.reason, "ambiguous_handedness");
  assert.throws(() => register({ ...fitExample, controls: [...fitExample.controls, fitExample.controls[0]] }));
});

test("auxiliary jacks are separate from bed connections and visitors are not automatically patient users", () => {
  const r = plan({ ...room, rows: [{ ...bed, needs: ["auxiliary_jack", "bed_connector"] }],
    legend: [{ ...simple, type: "bedlink", provides: ["bed_connector"] },
      { ...simple, type: "ports", provides: ["auxiliary_jack"] }] });
  assert.deepEqual(r.stations[0].propose.sort(), ["bedlink", "ports"]);
  const publicRoom = plan({ ...room, name: "Vis TLT", anchors: [{ id: "wc", at: "toilet" }] });
  assert.equal(publicRoom.use, "public_bath");
  assert.equal(publicRoom.stations.length, 0);
  assert.ok(publicRoom.open.some(note => note.includes("mixed patient")));
});

const stepped = { ...wc, cordHalfWidthIn: .25, clearIn: .25, check: { xyFt: [3, 0], affIn: 42 },
  depth: { reference: "measured finish", cordIn: 1, plateIn: 1.5, wallClearIn: .25, source: "trial" } };
const fixtureRail = { id: "rail", source: "measured rail section", alongIn: [0, 96], affIn: [33, 35] };

test("section differentiates an overlapping projection, a free cord concealed by a rail, and independent clearance", () => {
  const projected = pull({ ...stepped, obstacles: [fixtureRail] });
  assert.equal(projected.result, "hold");
  assert.ok("reason" in projected && projected.reason === "cord_projection");
  const concealed = pull({ ...stepped, obstacles: [{ ...fixtureRail, depthIn: [1.6, 3.2] }] });
  assert.ok("reason" in concealed && concealed.reason === "access_review");
  assert.ok("checkedSection" in concealed);
  assert.deepEqual(concealed.checkedSection, [{ id: "rail", part: "cord", effect: "approach" }]);
  const touches = pull({ ...stepped, obstacles: [{ ...fixtureRail, depthIn: [1.5, 3.2] }] });
  assert.ok("reason" in touches && touches.reason === "cord_envelope");
  const proud = pull({ ...stepped, depth: { ...stepped.depth, plateIn: 4, cordIn: 4 },
    obstacles: [{ ...fixtureRail, depthIn: [1.6, 3.2] }] });
  assert.equal(proud.result, "retain_candidate");
  assert.ok("checkedSection" in proud);
  assert.deepEqual(proud.checkedSection, []);
});

test("a depth band can relocate a cord clear of an accessory while staying within reach", () => {
  const r = pull({ ...stepped, obstacles: [
    { ...fixtureRail, id: "accessory", alongIn: [33, 39], affIn: [18, 26], depthIn: [.5, 3] },
    { ...fixtureRail, id: "bracket", alongIn: [39, 96], depthIn: [.1, 1.8] },
  ] });
  assert.equal(r.result, "relocate");
  assert.ok("alongIn" in r && r.alongIn < 32.5 && r.alongIn > 31);
  assert.deepEqual(r.checkedSection, [{ id: "accessory", part: "cord", effect: "envelope" }]);
});

test("depth requires provenance and a plausible wall margin and exit", () => {
  const bare = { id: "grab", alongIn: [3, 60], affIn: [32, 36], depthIn: [1, 3] };
  assert.throws(() => pull({ ...stepped, obstacles: [bare] }));
  assert.throws(() => pull({ ...wc, obstacles: [{ ...bare, source: "test" }] }));
  const narrow = pull({ ...stepped, depth: { ...stepped.depth, cordIn: .3 } });
  assert.ok("reason" in narrow && narrow.reason === "cord_wall_clearance");
  const far = pull({ ...stepped, depth: { ...stepped.depth, cordIn: 2 } });
  assert.ok("reason" in far && far.reason === "verify_drop_geometry");
  const plate = pull({ ...stepped, obstacles: [{ ...fixtureRail, affIn: [30, 60], depthIn: [1.1, 1.3] }] });
  assert.ok("reason" in plate && plate.reason === "obstructed");
});

test("a specified above-bar housing gap is independent of the hanging cord and lateral margin", () => {
  const rail = { ...fixtureRail, depthIn: [1.6, 3.1], affIn: [33.75, 35.25], plateAboveIn: 12 };
  const example = { ...stepped, mountIn: [42, 48], datum: "center", plateIn: [3, 4.5],
    depth: { ...stepped.depth, plateIn: 4, cordIn: 4 },
    check: { xyFt: [3, 0], affIn: 48 }, obstacles: [rail] };
  const blocked = pull(example);
  assert.ok("reason" in blocked && blocked.reason === "obstructed");
  assert.ok("checkedSection" in blocked && blocked.checkedSection?.some(c => c.part === "plate"));
  assert.equal(pull({ ...example, plateIn: [3, 1.5] }).result, "retain_candidate");
  const beyond = { ...rail, alongIn: [0, 33] };
  assert.equal(pull({ ...example, obstacles: [beyond] }).result, "retain_candidate");
});

test("preserve precedent and partial legend evidence without turning either into an instruction",()=>{
  const adopted={...bed,needs:["patient_call"]};
  const precedent={...bed,basis:"example",source:"Comparable room",needs:["patient_call","bed_connector"]};
  const other={type:"connector",source:"legend",at:["bed"],provides:["bed_connector"]};
  const legend=[simple,other];
  const study:any=plan({...room,rows:[precedent,adopted],legend});
  assert.deepEqual(study.stations[0].needs,["patient_call"]);
  assert.deepEqual(study.stations[0].propose,["plain"]);
  assert.deepEqual(study.exampleOnly,[{at:"bed",rows:[0],functions:["bed_connector"]}]);
  assert.ok(study.open.some((m:string)=>/example/i.test(m)));
  const excluded:any=plan({...room,rows:[precedent,{...adopted,needs:[]}],legend});
  assert.ok(!excluded.stations.some((s:any)=>s.at==="bed"));
  assert.deepEqual(excluded.exceptions,[{at:"bed",rows:[1]}]);
  assert.equal(excluded.exampleOnly,undefined);
  const partial:any=plan({...room,rows:[bed],legend:[simple,other]});
  assert.deepEqual(partial.stations[0].unresolved,bed.needs);
  assert.deepEqual(partial.stations[0].propose,[]);
  assert.deepEqual(partial.stations[0].partialLegend,[{type:"plain",provides:["patient_call"]}]);
  assert.equal(partial.stations[1].covered.length,0);
  const duplicate:any=plan({...room,rows:[bed],legend,existing:[{...device,type:"plain",evidence:"symbol"}]});
  assert.equal(duplicate.stations[0].hold,true);
  assert.equal(duplicate.stations[0].partialLegend,undefined);
  const alternatives:any=plan({...room,rows:[adopted],legend:[simple,{...simple,type:"unresolved"}]});
  assert.equal(alternatives.stations[0].alternative,true);
  assert.equal(alternatives.stations[0].partialLegend,undefined);
  const conflicting:any=plan({...room,rows:[adopted,{...adopted,needs:[]}],legend});
  assert.ok(conflicting.stations[0].hold);
  assert.equal(conflicting.exceptions,undefined);
});

test("a project typical preserves shared outlets, future work, accessories and undecoded service marks",()=>{
  const common={uses:["critical_care"],source:"Typical bay"};
  const marks=[
    {...common,symbol:"A",at:"bed",form:"station"},
    {...common,symbol:"J",at:"bed",form:"accessory"},
    {...common,symbol:"F",at:"bed",form:"future"},
    {...common,symbol:"L",at:"entry",form:"station"},
    {...common,symbol:"V",at:"television",form:"common_box"}
  ];
  const type=(symbol:string,provides:string[],at="bed")=>({type:symbol,at:[at],provides,source:"Applicable legend"});
  const sources=[type("A",["patient_call","staff_assist","code_blue"]),type("J",["bed_connector"]),
    type("F",["auxiliary_jack"]),type("L",["door_light"],"entry"),
    type("V",["tv_control"],"television"),type("notShown",["staff_assist","code_blue"])];
  const q={...room,anchors:[...room.anchors,{at:"television",id:"screen"}],marks,legend:sources};
  const result:any=plan(q);
  const list=result.serviceList;
  assert.equal(list.length,8);
  assert.equal(list.filter((x:any)=>x.state==="future").length,2);
  assert.equal(list.find((x:any)=>x.symbol==="V").state,"coordinate");
  assert.equal(list.find((x:any)=>x.symbol==="J").form,"accessory");
  assert.equal(list.find((x:any)=>x.symbol==="J").anchor,"patient1");
  assert.equal(list.find((x:any)=>x.symbol==="A").anchor,"patient1");
  const first=result.stations.find((a:any)=>a.anchor==="patient1");
  assert.deepEqual(first.propose,["A","J"]);
  assert.deepEqual(first.needs,["patient_call","staff_assist","code_blue","bed_connector"]);
  assert.equal(first.basis,"example");
  const only=(q:unknown,symbol:string)=> (plan(q) as any).serviceList.find((r:any)=>r.symbol===symbol);
  assert.equal(only({...q,legend:[]},"A").state,"decode_symbol");
  assert.equal(only({...q,legend:[type("A",["voice"],"shower")]},"A").state,"decode_symbol");
  assert.equal(only({...q,rows:[bed]},"J").state,"confirm_scope");
  assert.equal(only({...q,rows:[{...bed,needs:[]}]},"J").state,"exception");
  assert.equal(only({...q,anchors:room.anchors},"V").state,"locate_anchor");
  const variants=[...sources,{...type("A1",["patient_call"]),symbol:"A"}];
  assert.equal(only({...q,legend:variants},"A").state,"confirm_type");
  assert.ok(!plan({...q,legend:variants}).stations.find(a=>a.at==="bed")!.propose.length);
  const shower={...room,name:"Patient bath",anchors:[{at:"shower",id:"wet"}],
    marks:[{...common,uses:["patient_bath"],at:"shower",symbol:"E",form:"station"}],
    legend:[type("E",["emergency_pull"],"shower")]};
  assert.equal(only(shower,"E").state,"confirm_capability");
  assert.ok(!plan(shower).stations[0].propose.length);
  assert.equal((plan({...q,name:"Special care NICU"}) as any).serviceList,undefined);
  assert.equal((plan({...room,legend:sources}) as any).serviceList,undefined);
  assert.throws(()=>plan({...q,marks:[...marks,marks[0]]}));
  assert.throws(()=>plan({...q,marks:[{...marks[0],source:""}]}));
  assert.throws(()=>plan({...q,marks:[{...marks[0],needs:["voice"]}]}));
});

test("legend alternatives cannot silently replace an observed accessory or activate a future provision",()=>{
  const role=(type:string,provides:string[])=>({at:["bed"],type,provides,source:"legend"});
  const seen=(symbol:string,form:string)=>({symbol,form,uses:bed.uses,at:"bed",source:"applicable example"});
  const input={...room,legend:[role("S",["patient_call"]),role("C",["bed_connector"]),
    role("SC",["patient_call","bed_connector"]),role("A",["auxiliary_jack"])],
    marks:[seen("S","station"),seen("C","accessory"),seen("A","future")]};
  assert.deepEqual(plan(input).stations[0].propose,["S","C"]);
  const conflict=plan({...input,rows:[{...bed,needs:["auxiliary_jack"]}]}).stations[0];
  assert.deepEqual(conflict.unresolved,["auxiliary_jack"]);
  assert.deepEqual(conflict.propose,[]);
});
