import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { callWetLimit } from "../src/clinical_call/wet_limit.js";

const source = "Example dimensioned detail";
const bar = { id: "rail", kind: "bar", source, alongIn: [-20, 24], topIn: 35, endClearIn: 1 };
const item = {
  id: "check", faceIn: [-30, 32], centerSpanIn: [-12, 12], edgeIn: 1, plateIn: [4, 4],
  mountIn: [40, 48], projection: "projecting", hardwareSource: "Example product envelope",
  aboveIn: 12, source, runs: [bar],
};
const run = (patch: Record<string, unknown> = {}) =>
  callWetLimit.calculate(callWetLimit.input.parse({ ...item, ...patch }));
function values(patch: Record<string, unknown>) {
  const row = run(patch);
  if (!("windows" in row) || !row.windows) throw new Error(JSON.stringify(row));
  return row.windows;
}

test("a continuous rail reports the unavoidable gap and maximum centered projection height", () => {
  const q = run();
  assert.equal(q.result, "hold");
  assert.match(q.action, /lateral shift cannot fix/);
  assert.deepEqual(q, { id: "check", projection: "projecting", result: "hold", reason: "height",
    topIn: 35, centerIn: 48, limiting: ["rail"], bestGapIn: 11, shortByIn: 1, maxPlateHeightIn: 2,
    action: q.action });
  assert.ok(q.action.includes("1 in short"));
});

test("a verified flush basis removes only the above-bar allowance", () => {
  const q = run({ projection: "verified_flush" });
  assert.equal(q.result, "screen_only");
  assert.match(q.action, /call_pull/);
  assert.equal(run({ projection: "verified_flush", mountIn: [34, 36] }).reason, "height");
  assert.equal(run({ projection: "verified_flush",
    blocked: [{ id: "pipe", source, alongIn: [-14,14], clearIn: .1 }] }).reason, "blocked");
});

test("unknown projection never yields an actionable location", () => {
  for (const max of [48, 52]) {
    const q = run({ projection: "unknown", mountIn: [40, max] });
    assert.equal(q.reason, "projection_unverified");
    assert.equal(q.result, "hold");
    assert.doesNotMatch(JSON.stringify(q), /inspectAtIn/);
    if (max === 48) assert.match(q.action, /1 in short/);
  }
});

test("separate rails leave a narrow interval including the exact minimum end allowances", () => {
  const runs = [{ ...bar, alongIn: [-23, -3.016] }, { ...bar, id: "right", alongIn: [3.02,18] }];
  const [q] = values({ runs });
  assert.ok(Math.abs(q.alongIn[0]+.016)<1e-8 && Math.abs(q.alongIn[1]-.02)<1e-8);
  assert.deepEqual(q.endsIncluded,[true,true]);
  assert.ok(q.inspectAtIn>-.016 && q.inspectAtIn<.02);
  assert.equal(q.minCenterAtProbeIn,40);
  assert.equal(run({runs:[...runs, { ...bar, kind:"support", id:"middle", alongIn:[-1,1], topIn:38 }]}).reason,"height");
});

test("touching bare edges stays excluded, and a point-only fit is called out by equal ends", () => {
  const runs = [{...bar, alongIn:[-20,-3]}, {...bar,id:"r",alongIn:[3,20]}];
  assert.deepEqual(values({ runs })[0].alongIn,[0,0]);
  assert.deepEqual(values({ runs:runs.map(q=>({...q,endClearIn:0})) })[0].endsIncluded,[false,false]);
  assert.equal(run({runs:runs.map(q=>({...q, endClearIn:1.1}))}).reason,"height");
});

test("supports and face margins are included in the plate footprint before selecting the best gap", () => {
  const runs = [{ ...bar, alongIn:[-6,5], topIn:35 }, { ...bar, id:"flange", kind:"support", alongIn:[5,9], topIn:38 }];
  assert.equal(run({runs, faceIn:[-8,13],centerSpanIn:[9,11]}).reason,"height");
  assert.equal(run({runs, faceIn:[-8,10],centerSpanIn:[9,11]}).reason,"face_edges");
  assert.equal(run({runs, faceIn:[-3,1],centerSpanIn:[0,1]}).reason,"face_edges");
  assert.deepEqual(values({runs,faceIn:[-8,19],centerSpanIn:[7,15]})[0].alongIn,[12,15]);
});

test("the least restrictive occupied run is used when no clear opening exists", () => {
  const q = run({runs:[{ ...bar, topIn:39, alongIn:[-20,1] },
    { ...bar, topIn:35.5, alongIn:[1,24],id:"lower" }]});
  assert.equal(q.reason,"height");
  assert.ok("bestGapIn" in q && q.bestGapIn===10.5 && q.shortByIn===1.5);
  assert.deepEqual(q.limiting,["lower"]);
});

test("a no-mount strip splits otherwise usable travel and a flange can block the exact endpoint", () => {
  const runs = [{...bar, topIn:30}];
  const blocked = [{id:"blocked",source,alongIn:[-1,1],clearIn:0}];
  const intervals = values({runs,blocked});
  assert.deepEqual(intervals.map(q=>q.alongIn),[[-12,-3],[3,12]]);
  assert.deepEqual(intervals.map(q=>q.endsIncluded),[[true,false],[false,true]]);
  assert.equal(run({runs,blocked,centerSpanIn:[3,3]}).reason,"blocked");
  assert.equal(run({runs,blocked,centerSpanIn:[-12,-12]}).result,"screen_only");
});

test("exact vertical clearance is allowed. A too-low band cannot cut through the floor", () => {
  assert.equal(values({mountIn:[42,49]})[0].minCenterAtProbeIn,49);
  assert.equal(run({mountIn:[0,1]}).reason,"floor");
});

test("strict records reject missing evidence, repeated IDs, unsorted ranges and invalid dimensions", () => {
  const schema = z.toJSONSchema(callWetLimit.input,{io:"input", target:"draft-7"});
  assert.ok(JSON.stringify(schema).length<12000);
  for (const patch of [{ foo: "a" },{ plateIn:[0,3] },{ centerSpanIn:[2,0] },{ faceIn:[0,-1] },
      {hardwareSource:" "},{runs:[]},{runs:[{...bar,source:" "}]},{runs:[bar,bar]},
      {runs:[{...bar,topIn:-1}]},{runs:[{...bar,kind:"unknown"}]},{mountIn:[49,39]},
      {blocked:[{id:bar.id,source,alongIn:[0,1],clearIn:0}]}]) assert.throws(()=>run(patch));
});
