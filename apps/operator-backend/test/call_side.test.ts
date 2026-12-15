import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { sideGuidance, sideStudy } from "../src/clinical_call/side.js";

const box = (x: number, y: number, w: number, h: number) =>
  [[x, y], [x+w, y], [x+w, y+h], [x, y+h]];
const room = (id: string, name: string, ringsFt: number[][][] = []) => ({ id, name, ringsFt });
const station = (id: string, x: number, n = 1) => ({ id, role: "duty", xyFt: [x, 5], facing: [n, 0] });
const rooms = [
  { ...room("left", "Clean supply", [box(-10,0,9.9,10)]), number:"010" },
  { ...room("right", "Soiled utility", [box(.1,0,10,10)]), number:"011" },
];
function run(items: unknown[], outlines: unknown[] = rooms, complete = true) {
  return sideStudy.calculate(sideStudy.input.parse({ rooms: outlines, items, complete }));
}

test("call_side retains opposite rooms on one partition despite a shifted plan symbol", () => {
  const pair = [{ ...station("L", -.1, -1), symbolFt:[-2,5] }, { ...station("R", .1), symbolFt:[2,5] }];
  const original = structuredClone(pair);
  const r = run(pair);
  assert.deepEqual(pair, original);
  assert.deepEqual(r.probesIn,[2,6,12]);
  assert.deepEqual(r.devices.map(d => d.probeRooms), [["left","left","left"], ["right","right","right"]]);
  assert.deepEqual(r.devices.map(d => d.sideRoomId),["left","right"]);
  assert.deepEqual(r.devices.map(d => d.symbolOffsetIn),[22.8,22.8]);
  assert.ok(r.devices.every(d => d.state === "candidate" && d.originRoomId === null));
  assert.deepEqual(r.pairs,[{ ids:["L","R"], gapIn:2.4, relation:"opposite_sides" }]);
});

test("call_side never moves physical service to agree with a tag, glyph or duplicate", () => {
  const tags = [{ ...rooms[1], tagNumber:"11" },rooms[0]];
  const first = { ...station("desk", .1), role:"master", symbolFt:[-2,5], tagNumber:"010" };
  const r = run([first, station("other",.11)], tags);
  assert.equal(r.devices[0].sideRoomId, "right");
  assert.equal(r.devices[0].symbolRoomId, "left");
  assert.equal(r.devices[0].state, "review");
  assert.deepEqual(r.devices[0].holds, ["check_symbol_registration_or_side","reconcile_room_number","verify_nearby_instances"]);
  assert.equal(r.pairs[0].relation,"review_nearby");
  assert.ok(r.rooms[0].holds.includes("reconcile_room_number"));
});

test("call_side holds missing coverage, uncertain normal, competing origin and crossings between probes", () => {
  const d = station("a",0);
  const unmeasured = room("open","Store");
  for (const r of [
    run([d],rooms,false),
    run([d],[...rooms,unmeasured]),
    run([{...d,facing:undefined}]),
    run([station("a",0,.01)]),
    run([d],[...rooms,room("extra","Other",[box(.1,1,2,6)])]),
    run([d],[room("thin","Room",[box(.1,0,.7,10)])]),
  ]) assert.equal(r.devices[0].state,"hold");
  const edge = room("thin","Room",[box(-1,0,1.01,10)]);
  assert.deepEqual(run([d],[edge,rooms[1]]).devices[0].holds, ["insertion_conflict"]);
  const withVoid = room("a-room","Room",[box(-2,0,8,10),box(.23,4,.05,2)]);
  const r = run([d],[withVoid]).devices[0];
  assert.deepEqual(r.probeRooms,["a-room","a-room","a-room"]);
  assert.deepEqual(r.holds,["intervening_boundary"]);
  assert.equal(r.sideRoomId,null);
});

test("call_side normalizes measured facing while retaining optional and unresolved checks", () => {
  const r = run([{...station("station",0),role:"unknown",facing:[0,-.9999]}],
    [{...room("A","Equipment storage",[box(-3,0,6,10)]),historical:true}]);
  assert.equal(r.devices[0].sideRoomId,"A");
  assert.deepEqual(r.devices[0].holds,["confirm_station_role","historical_context_only"]);
  assert.equal(r.rooms[0].scenario,"optional_review");
  assert.deepEqual(r.rooms[0].holds,["historical_context_only","confirm_project_scope"]);
});

test("call_side treats dispensing, handling, call destination and furniture as separate evidence", () => {
  const probe = (name: string, labels: string[] = [], department?: string) =>
    run([], [{...room("site",name),department,cues:labels.map((label,i)=>({id:String(i),label}))}]).rooms[0];
  const meds = ["Automated medication dispensing cabinet","Pharmacy return bin"];
  assert.equal(probe("Meds",meds).scenario,"duty_candidate");
  assert.equal(probe("Medication room",[meds[0]]).scenario,"program_hold");
  assert.equal(probe("Meds",["Medication dispenser enclosure", meds[1]]).scenario,"program_hold");
  assert.equal(probe("Staff lounge",meds).reason,"conflicting_equipment");
  const q=probe("Soiled utility",["Clinical sink","Hand sink"],"Clean supplies");
  assert.equal(q.scenario,"duty_candidate");
  assert.ok(q.holds.includes("verify_department_conflict"));
  assert.equal(probe("Soiled utility",["Clinical sink"]).scenario,"program_hold");
  assert.equal(probe("Soiled holding").scenario,"optional_review");
  assert.equal(probe("Clean supply",["Mop basin","Hand sink"]).scenario,"optional_review");
  assert.equal(probe("Nurse manager",["Desk phone"]).scenario,"unknown");
  assert.equal(probe("Nursing station").scenario,"master_candidate");
  assert.equal(probe("Team station",["Telemetry monitor","Desk phone"]).scenario,"program_hold");
  assert.equal(probe("Waiting").scenario,"unknown");
});

test("call_side validates scope, cue identity, descriptions, limits and relevance", () => {
  assert.equal(sideStudy.single,true);
  assert.doesNotThrow(()=>z.toJSONSchema(sideStudy.input,{io:"input",target:"draft-7"}));
  assert.throws(()=>run([station("left",0)]));
  assert.throws(()=>run([], [{...rooms[0],cues:[{id:"same",label:"Sink"},{id:"same",label:"Hopper"}]}]));
  assert.throws(()=>run([], [room("x","Room",[[[1,1],[2,2],[3,3]]])]));
  assert.throws(()=>run([{...station("X",0),role:"patient"}]));
  assert.throws(()=>run(Array.from({length:8},(_,i)=>station("s"+i,0))), /split/i);
  assert.match(sideGuidance("Check nurse call support spaces"),/call_side/);
  assert.equal(sideGuidance("List call station types"),"");
  assert.equal(sideGuidance("Plan electrical lighting"),"");
});
