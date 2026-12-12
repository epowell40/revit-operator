import test from "node:test";
import assert from "node:assert/strict";
import { read, utils, write } from "xlsx";
import { facts, requirements, serviceFor, type Field } from "../src/equipment/utility_evidence.js";
import { assignRoom, equipmentInventoryGuidance, inventory, type Candidate, type Room } from "../src/equipment/inventory.js";
import { readRegion, readSchedule, schedulePreviews, type Span } from "../src/equipment/schedule.js";

function f(name: string, value: string): Field { return { source: "Example!A1", origin: "schedule", name, value }; }
test("formatted ratings, controls, zeroes and scope", () => {
  for (const [name, value, v] of [["Electrical", "120 V", "120"], ["Volts", "208", "208"], ["Notes", "120V", "120"],
  ["Supply voltage", "277 VAC", "277"], ["V", "480", "480"], ["Volts/Hertz", "115V/60Hz", "115"], ["VOLTS / PHASE / Hz", "460 / 3 / 60", "460"]])
    assert.equal(facts(f(name, value))[0]?.volts, v);
  for (const name of ["Phase", "EL", "Vent", "Model", "Air", "Workset", "CWG", "Flow", "Voltage drop"])
    assert.equal(serviceFor(name), undefined);
  for (const value of ["0 V", "0", "TBD", "", "—", "N/A"])
    assert.equal(requirements([f("Power", value)]).power?.status, "unknown");
  assert.equal(facts(f("Comments", "120V-24VAC transformer"))[0]?.volts, undefined);
  assert.equal(facts(f("Comments", "optional 120V receptacle"))[0].signal, "note");
  assert.equal(facts(f("Notes", "no space for power"))[0].signal, "note");
  assert.equal(facts(f("Notes", "no ventilation required"))[0].signal, "no");
  assert.equal(requirements([f("Volts", "120V"), f("Voltage", "208 V")]).power?.status, "multiple ratings");
  const sys = requirements([f("System Classification", "Supply Air,Hydronic Return,Hydronic Supply,Power")]);
  assert.deepEqual(Object.keys(sys), ["ventilation", "hydronic", "power"]);
  assert.equal(sys.power?.status, "indicated");
});
test("workbook keeps room and per-cell evidence, merged identity, no fill-down and conflicts", () => {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet([["Cover"]]), "Cover");
  const s = utils.aoa_to_sheet([["Example"], ["Room #", "Equipment ID", "Water Required", "Exhaust", "Electrical", "Remarks", "WTR2"],
  ["001", "A", "X", "No", "No", "120 V; no ventilation required", "yes"],
  ["", "B", "", "Yes", "", "", ""], ["", "C", "No", "", "", "ventilation required", ""]]);
  s["!merges"] = [utils.decode_range("A3:A4")];
  utils.book_append_sheet(wb, s, "Utility");
  const book = read(write(wb, { type: "buffer", bookType: "xlsx" }), { type: "buffer" });
  const result = readSchedule(book, "Utility", { aliases: { WTR2: "coldWater" } })!;
  const [a, b, c] = result.rows;
  assert.equal(a.services.water?.status, "specified");
  assert.equal(a.services.coldWater?.status, "specified");
  assert.equal(a.services.ventilation?.status, "excluded");
  assert.equal(a.services.power?.status, "conflict");
  assert.equal(a.services.power?.evidence[1].source, "Utility!F3");
  assert.equal(b.room, "001"); assert.equal(c.room, "");
  assert.equal(b.services.water?.status, "unknown");
  assert.equal(c.services.water?.status, "excluded");
  assert.equal(c.services.ventilation?.status, "specified");
  assert.equal(readSchedule(book, "Utility", {}, 1)?.truncated, true);
  assert.match(schedulePreviews(book)[0].text, /Utility!F3/);
  assert.equal(readSchedule(book, "Utility", { tag: "Serial" }), undefined);
});
test("printed table and cut sheet require an exact anchor and retain empty cells", () => {
  const pages = new Map<number, Span[]>([[7, [["AH-01", 10, 10, 5], ["120V", 25, 10, 6], ["208 V", 25, 20, 6]]]]);
  const def = readRegion.bind(null, pages);
  for (const origin of ["schedule", "cutSheet"] as const) {
    const row = def({
      page: 7, tag: "AH-01", origin, anchor: [5, 5, 20, 15], cells: [
        { name: "Voltage", box: [20, 5, 35, 15] }, { name: "Water", box: [35, 5, 55, 15] }]
    });
    assert.equal(row.services.power?.evidence[0].volts, "120");
    assert.equal(row.services.water?.status, "unknown");
  }
  assert.throws(() => def({ page: 7, tag: "AH-1", origin: "schedule", anchor: [5, 5, 20, 15], cells: [] }), /anchor/);
});
const row: Candidate = { id: 7, category: "Mechanical Equipment", family: "unit", type: "X", name: "01", level: "L1", source: "host" };
const square = (a: number, b: number) => [{ x: a, y: a }, { x: a, y: b }, { x: b, y: b }, { x: b, y: a }];
const room: Room = { sourceScopedId: "11:8", number: "01", name: "Lab", levelName: "1", area: 99, boundaryLoops: [square(0, 10), square(3, 4)] };
test("floor alignment, holes, edges and overlapping rooms", () => {
  const method = (x: number, rooms = [room], levels: Record<string, string> = { L1: "1" }) => assignRoom(row, { x, y: x }, rooms, levels).method;
  assert.equal(method(2), "plan footprint");
  assert.equal(method(3.5), "unresolved");
  assert.equal(method(0), "unresolved");
  assert.equal(method(2, [room, { ...room, sourceScopedId: "11:9" }]), "shared label");
  assert.equal(method(2, [room, { ...room, number: "03" }]), "ambiguous");
  assert.equal(method(2, [room], {}), "unresolved");
});
test("same numeric IDs in different documents never share evidence", () => {
  const link = { ...row, source: "link" as const, linkInstanceId: 21 };
  const input = {
    rows: [row, link, { ...link, linkInstanceId: 22 }], rooms: [room], levelMap: { L1: "1" },
    sourceCoverage: { complete: false, unavailableLinkInstances: 2 }, geometry: [{ elementId: 7, typeId: 13 }],
    instances: [{ id: 7, uniqueId: "h", parameterDetails: [{ name: "Voltage", storageType: "Double", value: 1291 }] }],
    types: [{ id: 13, uniqueId: "t", parameterDetails: [{ name: "CW", storageType: "Double", valueString: '1/2"' }] }],
    linked: [{ sourceScopedId: "link:21:7", uniqueId: "l", parameters: { systemClassification: "Power,Sanitary" } }]
  };
  const { rows: [a, b, c], coverage } = inventory(input);
  assert.equal(coverage.complete, false);
  assert.equal(a.services.coldWater?.evidence[0].origin, "type");
  assert.equal(a.services.power, undefined);
  assert.equal(b.services.power?.status, "indicated");
  assert.equal(b.services.coldWater, undefined);
  assert.equal(c.parameterScope, "missing");
  assert.throws(() => inventory({ ...input, rows: [row, row] }), /Duplicate/);
  assert.equal(equipmentInventoryGuidance("place electrical fixtures"), "");
  assert.match(equipmentInventoryGuidance("Inventory equipment"), /Never query a linked ID as a host ID/);
});
