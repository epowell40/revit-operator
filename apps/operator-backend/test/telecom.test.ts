import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { guidance, studies } from "../src/telecom/index.js";

const inventory = (observations: unknown[]) => studies.data_inventory.calculate(
  studies.data_inventory.input.parse({ endpoint: "unit:device", observations }));
const device = { ref: "equipment", source: "equipment", label: "Flat_Screen_TV" };
const marker = { ref: "architect:A", source: "plate", label: "Data / Electrical, multi-use" };
const owner = { ref: "project:detail", source: "owner", label: "Technology note" };

test("data guidance is scoped to relevant assignments", () => {
  for (const prompt of ["Lay out data rough-ins on level two.", "Coordinate data with power at the TVs.", "Find network drops in the unit."]) {
    for (const method of Object.keys(studies)) assert.match(guidance(prompt), new RegExp(method));
  }
  for (const prompt of ["Add one data jack at this TV.", "Lay out low voltage lighting.", "Export model data.", "Check data in a schedule.", "Coordinate power for the TV."]) {
    assert.equal(guidance(prompt), "");
  }
});

test("active mixed-family plate flags carry service, unrelated electrical symbols do not", () => {
  assert.equal(inventory([marker]).duty, "hold");
  assert.equal(inventory([{ ...marker, service: "none" }]).duty, "skip");
  assert.equal(inventory([{ ...marker, service: "none" }, device]).duty, "likely");
  assert.equal(inventory([{ ...marker, service: "wired" }, device]).duty, "requested");
  assert.equal(inventory([{ ...marker, source: "raceway", service: "wired" }]).duty, "hold");
  assert.equal(inventory([{ ...marker, service: "wired", state: "removed" }]).duty, "skip");
  assert.equal(inventory([{ ...device, label: "Power receptacle" }]).duty, "hold");
});

test("scope separates endpoint duty from accessories, owner choices and exclusions", () => {
  for (const label of ["VOIP_phone", "Thin Client", "Laser printer", "MED DISPENSER", "TV", "Computer_WS_Desk"]) {
    assert.equal(inventory([{ ...device, label }]).duty, "likely", label);
  }
  for (const label of ["Computer Support", "Dual monitor arms", "TV control", "Pillow speaker", "TV bracket", "Keyboard"]) {
    assert.equal(inventory([{ ...device, label }]).duty, "skip", label);
  }
  for (const label of ["Printer, Mobile", "Sterilizer", "BAS control panel", "WAP", "Camera", "Time clock (future)", "Monitor", "Card reader", "Physio monitor"]) {
    assert.equal(inventory([{ ...device, label }]).duty, "hold", label);
  }
  assert.equal(inventory([device, { ...owner, service: "wireless_only" }]).duty, "skip");
  assert.equal(inventory([device, { ...owner, service: "none" }]).duty, "skip");
  assert.equal(inventory([device, owner]).duty, "hold");
  assert.equal(inventory([{ ...device, label: "Camera" }, { ...owner, service: "wired" }]).duty, "requested");
  assert.equal(inventory([{ ...device, label: "Printer", state: "mobile", service: "wired" }]).duty, "hold");
});

test("schedule evidence can overrule a generic name, but conflicting notes and future service must stay visible", () => {
  const record = { ref: "equipment:schedule", source: "schedule", label: "Computer monitor", service: "wired" };
  assert.equal(inventory([record, { ...device, label: "Monitor" }]).duty, "requested");
  assert.equal(inventory([record, { ...device, state: "future" }]).duty, "hold");
  assert.equal(inventory([{ ...record, notes: "Wireless-only configuration." }]).duty, "hold");
  assert.equal(inventory([{ ...record, service: "none", notes: "Connect power and data to the back." }]).duty, "hold");
  assert.equal(inventory([{ ...record, service: "none", notes: "No data connection needed." }]).duty, "skip");
});

test("a verified precedent is provisional and cannot override current scope or authorize owner systems", () => {
  const typical = { ref: "teaching-room", source: "precedent", label: "bed station", service: "wired" };
  assert.equal(inventory([typical]).duty, "likely");
  assert.equal(inventory([{ ...typical, label: "camera" }]).duty, "hold");
  assert.equal(inventory([typical, { ...owner, service: "none" }]).duty, "skip");
  assert.equal(inventory([{ ...typical, service: "none" }, device]).duty, "likely");
});

test("reconcile duplicate sources, confirmed components, contradictory needs and multiple physical plates", () => {
  const pc = { ...device, label: "Computer" };
  const display = { ...device, label: "Monitor", state: "component" };
  const one = inventory([pc, { ...display, ref: "a" }, { ...display, ref: "b" }]);
  assert.equal(one.duty, "likely");
  assert.equal(one.facts.length, 3);
  assert.equal(inventory([device, device]).duty, "hold");
  const plate = { ...marker, service: "wired" };
  assert.equal(inventory([plate, { ...marker, ref: "B", service: "wired" }]).duty, "hold");
  assert.equal(inventory([plate, { ...owner, service: "none" }]).duty, "hold");
});

const along = { x: 1, y: 0 };
const up = { x: 0, y: 1 };
const back = { x: -1, y: 0 };
const sample = {
  room: "unit:room", detail: "elevation",
  from: { origin: { x: 1, y: 1 }, axis: along, mirrored: false },
  to: { origin: { x: -5, y: 1 }, axis: up, mirrored: false },
  points: [{ key: "tv", at: { x: 3, y: 0 }, inward: up, affIn: 52 }],
  faces: [{ face: "same", start: { x: -4.5, y: 1 }, end: { x: -4.5, y: 7 }, inward: back }],
  maxShiftIn: 8, maxAngleDeg: 2, endMarginIn: 3, tieIn: 1
};
const project = (overrides: object) => studies.data_transfer.calculate(
  studies.data_transfer.input.parse({ ...sample, ...overrides })).results[0];

test("project a rotated or mirrored typical to the actual room side, never the unadjusted estimate", () => {
  const p = project({});
  assert.ok("at" in p);
  assert.deepEqual(p.estimate, { x: -4, y: 3 });
  assert.deepEqual(p.at, { x: -4.5, y: 3 });
  assert.equal(p.stationIn, 24);
  assert.equal(p.shiftIn, 6);
  assert.equal(p.affIn, 52);
  const planOnly = project({ points: [{ ...sample.points[0], affIn: undefined }] });
  assert.equal(planOnly.affIn, undefined);
  const mirrored = project({ to: { ...sample.to, mirrored: true },
    faces: [{ face: "side", start: { x: -6, y: 1 }, end: { x: -6, y: 7 }, inward: along }] });
  assert.ok("at" in mirrored);
  assert.deepEqual(mirrored.at, { x: -6, y: 3 });
});

test("transfer stops for opposite serving side, tied surfaces, missing support, excess shift, end margins or bad normals", () => {
  const face = sample.faces[0];
  for (const override of [
    { faces: [{ ...face, inward: along }] }, { faces: [face, { ...face, face: "overlap" }] },
    { faces: [] }, { maxShiftIn: 4 }, { endMarginIn: 26 }
  ]) assert.ok("hold" in project(override));
  assert.throws(() => project({ faces: [{ ...face, inward: up }] }), /perpendicular/);
  assert.throws(() => project({ faces: [{ ...face, start: face.end }] }), /distinct/);
});

const power = { key: "p", kind: "power", xIn: 50, affIn: 48, widthIn: 4, heightIn: 4 };
const target = { endpoint: "work", power: "p", duty: "likely", xIn: 48, widthIn: 4, heightIn: 4, reachIn: 12, mode: "align" };
const face = {
  room: "room", face: "casework:side", lengthIn: 100, bottomIn: 0, topIn: 80, verified: true,
  gapIn: 2, checkExistingIn: 12, existing: [power], targets: [target]
};
const solve = (edits: object) => studies.data_rough_in.calculate(studies.data_rough_in.input.parse({ ...face, ...edits }));
const single = (edits: object) => solve(edits).rows[0];

test("serve gives credit for a usable position and reports coordination separately", () => {
  const area = { ref:"measured display", alongIn:[31,67], affIn:[36,64] };
  const screen = { ...target, mode:"serve", serviceArea:area };
  const tv = (settings:object={},patch:object={}) => single({ targets:[{ ...screen,...patch }],...settings });
  const served = { ...power, key:"d", kind:"data", xIn:40, affIn:54, serves:"work" };
  const existing = [power,served];
  assert.equal(tv().xIn,44);
  assert.equal(tv().alignment,"same_height");
  const good=tv({existing});
  for (const [shift, expected] of [[0.000012,"same_height"],[0.1,"offset"]] as const) {
    const aligned=tv({existing:[power,{...served,affIn:power.affIn+shift}]});
    assert.equal(aligned.action,"reuse");
    assert.equal(aligned.alignment,expected);
  }
  assert.equal(good.action,"reuse");
  assert.equal(good.serviceArea,area.ref);
  assert.equal(good.alignment,"offset");
  assert.equal(tv({existing},{mode:"align"}).action,"hold");
  assert.equal(tv({existing},{affIn:48}).action,"hold");
  assert.equal(tv({existing:[power,{...served,serves:undefined}],checkExistingIn:0}).action,"hold");
  assert.equal(tv({existing:[power,{...served,affIn:63}]}).action,"hold");
  assert.equal(tv({existing:[power,{...served,xIn:33}]}).action,"hold"); // outside reach
  assert.equal(tv({verified:false}).action,"hold");
  assert.equal(tv({},{serviceArea:undefined}).action,"hold");
  assert.throws(()=>tv({},{serviceArea:{...area,alongIn:[60,45]}}),/extents/);
  const low={...power,affIn:18};
  const above=tv({existing:[low]});
  assert.equal(above.action,"propose");
  assert.ok(above.affIn!>=38 && above.affIn!<=62);
  assert.notEqual(above.alignment,"same_height");
  assert.equal(tv({existing:[low]},{mode:"align"}).action,"hold");
  assert.equal(tv({existing:[low]},{affIn:18}).action,"hold");
  assert.equal(tv({existing:[]},{power:undefined,affIn:60}).affIn,60);
  assert.equal(tv({existing:[]},{power:undefined,affIn:60,mode:"fixed",xIn:31}).action,"hold");
  assert.equal(tv({existing:[],topIn:36.9},{power:undefined}).action,"hold");
});

test("a verified window can use an adjacent clear interval, never an opening or another work bay", () => {
  const shutter={...power,key:"glass",kind:"obstacle",xIn:38, widthIn:18,heightIn:60};
  const panel={...power,key:"panel",kind:"obstacle",xIn:56, widthIn:4,heightIn:60};
  const x={ ...target, reachIn:18, mode:"serve", serviceArea:{ref:"bay",alongIn:[30,74],affIn:[43,63]} };
  const clear = single({targets:[x],existing:[power,shutter,panel]});
  assert.equal(clear.action,"propose");
  assert.equal(clear.xIn,62);
  assert.equal(clear.affIn,power.affIn);
  const smaller={...x,serviceArea:{...x.serviceArea,alongIn:[30,63]}};
  assert.equal(single({targets:[smaller],existing:[power,shutter,panel]}).action,"hold");
  assert.equal(single({targets:[smaller],existing:[power,shutter]}).xIn,56);
});

test("choose a clear power-aligned plate, with actual edge gap and deliberate stacking only", () => {
  assert.deepEqual(single({}), { endpoint: "work", duty: "likely", action: "propose", xIn: 44, affIn: 48,
    existing: undefined, power: "p", alignment: "same_height" });
  const block = { ...power, key: "opening", kind: "obstacle", xIn: 43 };
  assert.equal(single({ existing: [power, block] }).xIn, 56);
  assert.equal(single({ existing: [power, block], lengthIn: 57 }).action, "hold");
  const stack = single({ targets: [{ ...target, mode: "stack" }], topIn: 54 });
  assert.equal(stack.alignment, "stacked");
  assert.equal(stack.affIn, 42);
  assert.equal(single({ targets: [{ ...target, affIn: 32 }] }).action, "hold");
  assert.equal(single({ targets: [{ ...target, xIn: 3 }] }).action, "hold");
  assert.equal(single({ verified: false }).action, "hold");
  assert.equal(single({ existing: [] }).action, "hold");
});

test("nearby existing data is not automatically serving. Conflicts and duplicates are explicit holds", () => {
  const served = { ...power, key: "d", kind: "data", xIn: 56, serves: "work" };
  assert.equal(single({ existing: [power, served] }).action, "reuse");
  assert.equal(single({ existing: [power, { ...served, serves: undefined }] }).action, "hold");
  assert.equal(single({ existing: [power, { ...served, serves: "different" }] }).xIn, 44);
  assert.equal(single({ existing: [power, { ...served, affIn: 32 }] }).action, "hold");
  assert.equal(single({ existing: [power, served, { ...served, key: "other", xIn: 44 }] }).action, "hold");
  assert.throws(() => solve({ existing: [power, power] }), /duplicate/);
  assert.throws(() => solve({ targets: [target, target] }), /duplicate/);
});

test("competing requests are solved jointly and documented needs win the last slot", () => {
  const narrow = { ...target, endpoint: "second", duty: "requested", xIn: 44, reachIn: 1 };
  const two = solve({ targets: [target, narrow] }).rows;
  assert.equal(two[0].xIn, 56);
  assert.equal(two[1].xIn, 44);
  const tight = solve({ targets: [narrow, target], lengthIn: 57 }).rows;
  assert.equal(tight[0].action, "propose");
  assert.equal(tight[1].action, "hold");
  const fixed = { ...narrow, mode: "fixed", xIn: 44, affIn: 48 };
  const conflict = solve({ targets: [fixed, { ...fixed, endpoint: "third" }, target] }).rows;
  assert.deepEqual(conflict.map(row => row.action), ["hold", "hold", "propose"]);
  assert.equal(conflict[2].xIn, 56);
});

test("study methods reject unknown keys, excessive counts and non-finite inputs and can describe strict contracts", () => {
  for (const study of Object.values(studies)) {
    const schema = z.toJSONSchema(study.input);
    assert.equal(schema.additionalProperties, false);
    assert.ok(JSON.stringify(schema).length < 8192);
  }
  assert.throws(() => solve({ unknown: true }));
  assert.throws(() => solve({ targets: Array(9).fill(target) }));
  assert.throws(() => solve({ lengthIn: Infinity }));
  assert.throws(() => solve({ gapIn: -1 }));
  assert.throws(() => solve({ targets: [{ ...target, ports: 4 }] }));
  assert.throws(() => inventory([{ ...device, service: "yes" }]));
});

test("one-to-one location hints retain real height deltas, separate sides, missing items and close duplicates", () => {
  const point = { key: "a", x: 2, y: 3, room: "room", side: "in", role: "clock", affIn: 80 };
  const compare = (expected: object[], observed: object[]) => studies.data_reconcile.calculate(
    studies.data_reconcile.input.parse({ scope: "unit", maxIn: 24, tieIn: 3, expected, observed }));
  const second = { ...point, key: "b", x: 8 };
  const measured = { ...point, key: "x", x: 2.5, affIn: 72 };
  const other = { ...measured, key: "y", x: 2.6 };
  const result = compare([point, second], [measured, other, { ...point, key: "z", side: "out" }]);
  assert.equal(result.rows[0].status, "ambiguous");
  assert.equal(result.rows[1].status, "no_candidate");
  assert.equal(result.leftOver.length, 2);
  const valid = compare([point], [measured]).rows[0];
  assert.deepEqual(valid, { expected: "a", observed: "x", deltaIn: 6, status: "candidate", heightDeltaIn: -8 });
  for (const change of [{ side: "out" }, { room: "other" }, { role: "television" }, { side: undefined }]) {
    assert.equal(compare([point], [{ ...measured, ...change }]).rows[0].status, "no_candidate");
  }
  const hint = compare([{ ...point, side: undefined }], [{ ...measured, side: undefined, affIn: undefined }]).rows[0];
  assert.equal(hint.status, "plan_only");
  assert.equal(hint.heightDeltaIn, null);
  const shared = compare([point, { ...point, key: "duplicate" }], [measured]);
  assert.deepEqual(shared.rows.map(r => r.status).sort(), ["ambiguous", "contested"]);
  assert.throws(() => compare([point], [measured, measured]), /duplicate/);
});

test("a high outlet can use the upper segment of a stacked wall. Missing height leaves the overlap unresolved", () => {
  const face = sample.faces[0];
  const faces = [
    { ...face, face: "lower", bottomIn: 0, topIn: 84 },
    { ...face, face: "upper", bottomIn: 84, topIn: 132 }
  ];
  for (const [affIn, name] of [[44, "lower"], [90, "upper"]] as const) {
    const result = project({ faces, points: [{ ...sample.points[0], affIn }] });
    assert.ok("face" in result);
    assert.equal(result.face, name);
  }
  for (const affIn of [undefined, 84, 150]) {
    assert.ok("hold" in project({ faces, points: [{ ...sample.points[0], affIn }] }));
  }
  assert.throws(() => project({ faces: [{ ...face, bottomIn: 15, topIn: 10 }] }), /vertical/);
});


const stationMember = (key: string, role: string, more = {}) =>
  ({ endpoint: key, role, duty: "requested", ...more });
const group = (services: unknown[], more = {}) => studies.data_station.calculate(studies.data_station.input.parse({
  station: "A", room: "B", kind: "desk", evidence: "furniture:group", verified: true, services, ...more
}));

test("check unscheduled project-specific roles, ambiguous tags and owner prohibitions", () => {
  for (const label of ["PNEUMATIC_TUBE_SYSTEM", "P-TUBE STATION"]) {
    const f = inventory([{ ...device, label }]);
    assert.equal(f.facts[0]?.kind, "tube");
    assert.equal(f.duty, "hold");
    assert.equal(inventory([{ ...device, label }, { ...owner, service: "wired" }]).duty, "requested");
  }
  assert.equal(inventory([{ ...device, label: "PT/1" }]).duty, "hold");
  assert.equal(inventory([{ ...device, label: "Smart signage monitor" }]).facts[0]?.kind, "display");
  assert.equal(inventory([{ ...device, label: "Computer + dual monitors and keyboard" }]).duty, "likely");
  assert.equal(inventory([device, { ...owner, label: "TV bracket", service: "none" }]).duty, "skip");
});

test("a verified work position leaves peripheral service open without adding or claiming duplicate boxes", () => {
  const members = ["computer", "phone", "printer", "scanner", "monitoring", "tube", "display"]
    .map(role => stationMember(role, role));
  const result = group(members);
  assert.deepEqual(result.boxes.map(q => q.anchor), ["computer", "monitoring", "tube", "display"]);
  assert.deepEqual(result.holds.map(q => q.endpoint), ["phone", "printer", "scanner"]);
  assert.ok(result.holds.every(q => q.possibleAnchor === "computer"));
  assert.equal(result.ignored.length, 0);
  assert.equal(group(members, { kind: "equipment" }).boxes.length, members.length);
  assert.equal(group(members, { verified: false }).holds.length, members.length);
  assert.deepEqual(group([...members].reverse()).holds.map(q => q.endpoint).sort(), ["phone", "printer", "scanner"]);
  assert.equal(group([members[2]]).boxes.length, 1);
});

test("documented assignments preserve dedicated and shared boxes with source references", () => {
  const desk = { box: "desk", ref: "owner:v1" };
  const a = stationMember("cpu", "computer", { assignment: desk });
  const b = stationMember("phone", "phone", { assignment: desk });
  const c = stationMember("printer", "printer", { assignment: { ...desk, box: "dedicated" } });
  const result = group([a, b, c, stationMember("scanner", "scanner")]);
  assert.deepEqual(result.boxes.map(x => [x.box, x.endpoints, x.refs]),
    [["desk", ["cpu", "phone"], [desk.ref]], ["dedicated", ["printer"], [desk.ref]]]);
  assert.equal(result.holds[0].endpoint, "scanner");
  assert.equal(result.holds[0].possibleAnchor, undefined);
  for (const duty of ["hold", "skip"]) {
    const mixed = group([a, { ...b, duty }, c]);
    assert.equal(mixed.holds.length, 2);
    assert.deepEqual(mixed.boxes.map(x => x.box), ["dedicated"]);
  }
});

test("split unverified multiple seats and preserve inactive and conflicting inventory decisions", () => {
  const a = stationMember("pc", "computer");
  const b = stationMember("b", "computer");
  const c = stationMember("phone", "phone");
  const partial = group([a, b, c, stationMember("monitor", "monitoring"), stationMember("gone", "computer", { duty: "skip" })]);
  assert.equal(partial.boxes.length, 1);
  assert.deepEqual(partial.holds.map(q => q.endpoint), ["pc", "b", "phone"]);
  assert.deepEqual(partial.ignored, ["gone"]);
  assert.throws(() => group([a, a]), /duplicate/);
  assert.throws(() => group([a], { evidence: "" }));
  assert.equal(group([{ ...a, duty: "hold" }, c]).holds.length, 2);
});

test("an appliance exclusion cannot decide separate monitoring or turn adjacent outlets into requirements", () => {
  const cooler = { ...device, label: "Medication refrigerator" };
  const negative = { ...cooler, ref: "schedule", source: "schedule", service: "none" };
  const excluded = inventory([cooler, negative]);
  assert.equal(excluded.duty, "skip");
  assert.match(excluded.reason, /separate owner monitoring/);
  const typical = { ref: "room", source: "precedent", label: "Wire at fridge", service: "wired" };
  assert.equal(inventory([cooler, typical]).duty, "hold");
  assert.equal(inventory([{ ...negative, service: "wired" }]).duty, "requested");
  assert.equal(inventory([{ ...owner, label: "Sensor serving the refrigerator", service: "wired" }]).duty, "requested");
  assert.equal(inventory([{ ...device, label: "Nurse call TV control", service: "wired" }]).duty, "hold");
});

test("a future device requires a distinct current instruction before reserving its infrastructure", () => {
  const future = { ...device, state: "future", label: "Future display" };
  const order = { ref: "plan:keynote", source: "detail", service: "rough_in_now",
    label: "Provide TV infrastructure now", notes: "For future use." };
  const reserve = inventory([future, order]);
  assert.equal(reserve.duty, "requested");
  assert.match(reserve.reason, /No active data/);
  assert.equal(inventory([future]).duty, "hold");
  for (const source of ["precedent", "plate", "equipment", "raceway"]) {
    assert.equal(inventory([future, { ...order, source }]).duty, "hold");
  }
  assert.equal(inventory([future, { ...order, state: "future" }]).duty, "hold");
  assert.equal(inventory([future, { ...order, state: "removed" }]).duty, "hold");
  assert.equal(inventory([future, order, { ...owner, service: "none" }]).duty, "hold");
  assert.equal(inventory([future, order, { ...marker, service: "wired" }]).duty, "hold");
});

test("a project can explicitly request current infrastructure for a future system in a single note", () => {
  const order = { ...owner, state: "active", label: "Rough in now for future displays", service: "rough_in_now" };
  assert.equal(inventory([order]).duty, "requested");
  assert.equal(inventory([{ ...order, state: "future" }]).duty, "hold");
  assert.equal(inventory([{ ...order, state: "mobile" }]).duty, "hold");
});

test("a network-capable device does not imply commissioned data or a separate wall outlet", () => {
  const capability = { hardwired: "yes", wireless: "yes", path: "network" };
  const row = { ref: "book:page:row", source: "schedule", label: "Cabinet", capability };
  const decision = inventory([row]);
  assert.equal(decision.duty, "likely");
  assert.deepEqual(decision.facts[0].capability, capability);
  assert.equal(inventory([{ ...row, service: "wired" }]).duty, "hold");
  assert.equal(inventory([{ ...row, source: "precedent" }]).duty, "hold");
  assert.equal(inventory([row, { ...owner, service: "wireless_only" }]).duty, "skip");
  assert.equal(inventory([row, { ...owner, service: "wired" }]).duty, "requested");
  assert.equal(inventory([row, { ...device, label: "Camera" }]).duty, "hold");
  assert.equal(inventory([{ ...row, label: "Medication refrigerator" }]).duty, "hold");
  assert.equal(inventory([{ ...row, state: "future" }]).duty, "hold");
  assert.equal(inventory([{ ...row, label: "TV bracket" }]).duty, "hold");
});

test("a serial alternative, upgrade or host connection is a separate decision", () => {
  const row = (path: string, hardwired = "yes") => ({
    ref: "asset-list", source: "schedule", label: "Lab instrument",
    capability: { hardwired, wireless: "unknown", path }
  });
  assert.equal(inventory([row("option"), device]).duty, "hold");
  assert.equal(inventory([row("option"), { ...owner, service: "wired" }]).duty, "requested");
  assert.equal(inventory([row("unknown")]).duty, "hold");
  assert.equal(inventory([row("network", "unknown")]).duty, "hold");
  assert.equal(inventory([row("equipment_link"), device]).duty, "hold");
  assert.equal(inventory([row("equipment_link"), { ...owner, service: "wired" }]).duty, "hold");
  assert.equal(inventory([row("network", "no"), { ...owner, service: "wired" }]).duty, "hold");
  assert.throws(() => inventory([row("probe")]));
});

test("a confirmed existing service still has to fit the requested plate", () => {
  const served = { ...power, key: "existing", kind: "data", xIn: 57, serves: target.endpoint };
  for (const patch of [{ widthIn: 3 }, { heightIn: 3 }]) {
    const result = single({ existing: [power, { ...served, ...patch }] });
    assert.equal(result.action, "hold");
    assert.match(result.reason ?? "", /smaller/);
  }
  assert.equal(single({ existing: [power, served] }).action, "reuse");
});

test("pathway intent depends on the actual project directive, access and verified destination", () => {
  const condition = { instruction: "accessible_ceiling_stub", destination: "main corridor",
    route: "clear", ceilingAccess: "accessible", surveyRef: "walk:01", openRunAllowed: true };
  const exercise = (patch: object) => solve({ pathway: "directive:1", pathwayCheck: { ...condition, ...patch } });
  assert.equal(solve({ pathwayCheck: condition }).pathwayReview?.action, "hold");
  assert.equal(exercise({}).pathwayReview?.action, "propose");
  for (const blocker of [{ ceilingAccess: "inaccessible" }, { openRunAllowed: false }, { route: "blocked" },
    { openRunAllowed: undefined }, { destination: undefined }, { surveyRef: undefined }, { instruction: "vendor" }]) {
    const reply = exercise(blocker);
    assert.equal(reply.rows[0].action, "propose");
    assert.equal(reply.pathwayReview?.action, "hold");
  }
  const existing = { instruction: "existing_pathway" };
  assert.equal(exercise(existing).pathwayReview?.action, "hold");
  assert.equal(exercise({ ...existing, spareCapacity: true }).pathwayReview?.action, "propose");
  assert.equal(exercise({ instruction: "continuous_conduit", ceilingAccess: "inaccessible" }).pathwayReview?.action, "propose");
  assert.equal(solve({ verified: false, pathway: "note", pathwayCheck: condition }).pathwayReview?.action, "hold");
});

test("a new signal point stays near its power on either side of a bracket when both plates fit", () => {
  const area = { ref: "screen", alongIn: [14, 86], affIn: [35, 63] };
  const mount = { ...power, key: "bracket", kind: "obstacle", xIn: 50, widthIn: 24, heightIn: 18 };
  const t = { ...target, xIn: 50, mode: "serve", reachIn: 36, affIn: 48, serviceArea: area };
  for (const side of [-1, 1]) {
    const feed = { ...power, xIn: 50 + side * 19 };
    const settings = { targets: [t], existing: [feed, mount], gapIn: 3 };
    const close = single(settings);
    assert.equal(close.action, "propose");
    assert.equal(close.xIn, feed.xIn + side * 7);
    assert.equal(close.affIn, feed.affIn);
    const block = { ...mount, key: "rail", widthIn: 10, xIn: 50 + side * 31 };
    const split = single({ ...settings, existing: [feed, mount, block] });
    assert.equal(split.action, "propose");
    assert.ok((split.xIn! - 50) * side < 0);
    assert.equal(split.affIn, feed.affIn);
  }
});
