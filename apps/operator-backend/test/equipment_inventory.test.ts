import { powerConnection } from "../src/equipment/power_connection.js";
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

test("distinguish direct, downstream and outlet evidence in a vendor workbook", () => {
  const book = utils.book_new();
  const data = [
    ["Item #", "Conn. Type", "Volts", "RI Height", "Remarks"],
    ["Kit-B", "DIRECT", "120/208 V", '10"', "From floor to serve items #5 & #7"],
    ["5", "RECEPT.", "120 V", '0"', "Serviced thru item #Kit-B"],
    ["7", "RECEPT.", "115 V", '48"', "Powered through items #A-1 & 24"],
    ["8", "RECEPT.", "120 V", '0"', "Powered thru various workroom outlets"],
    ["9", "RECEPT.", "208 V", '4\' - 2"', "Verify rating with supplier"],
  ];
  utils.book_append_sheet(book, utils.aoa_to_sheet(data), "Connections");
  const { rows } = readSchedule(book, "Connections")!;
  const connection = rows.map(r => r.powerConnection);
  assert.deepEqual(connection.map(c => c?.route), ["direct", "via equipment", "via equipment", "shared outlets", "outlet"]);
  assert.deepEqual(connection[0]?.serves, ["5", "7"]);
  assert.deepEqual(connection[1]?.via, ["KIT-B"]);
  assert.deepEqual(connection[2]?.via, ["A-1", "24"]);
  assert.deepEqual(connection.map(c => c?.roughInInches), [10, undefined, 48, undefined, 50]);
  assert.ok(connection[1]?.sources.includes("Connections!E3"));
  assert.match(schedulePreviews(book)[0].text, /via equipment/);
});

test("retain paired utility clues in equipment tables without counting dimensions as services", () => {
  for (const [name, service] of [
    ["Direct Waste Size", "waste"], ["Indirect waste size", "waste"], ["Exhaust volume", "ventilation"],
    ["FL Amps", "power"], ["Electric Connection Type", "power"], ["Rated Volts", "power"]
  ]) assert.equal(serviceFor(name), service);
  for (const name of ["Drain height", "Hot water RI height", "Vent width", "Direct waste height", "Phase", "Pipe connection type"])
    assert.equal(serviceFor(name), undefined);
});

test("guard mixed utility rows, ambiguous routing, competing heights and unqualified ratings", () => {
  const p = f("Electric Connection Type", "RECEPT.");
  assert.equal(powerConnection([f("Conn Type", "DIRECT"), f("Cold Water", "X")]), undefined);
  assert.equal(powerConnection([f("Conn Type", "DIRECT"), f("Cold Water", "X"), f("Volts", "240")]), undefined);
  assert.equal(powerConnection([f("FL Amps", "20 A"), f("Rated Volts", "115V")]), undefined);
  for (const value of ["NEMA 5-20R", "L6-20R", "NEMA 14-30R"])
    assert.equal(powerConnection([f("Power Connection", value)])?.route, "outlet");
  for (const value of ["NEMA L15-20", "L6-20P", "NEMA 5-20R or 6-20R"])
    assert.equal(powerConnection([f("Power Connection", value)])?.route, "review");
  for (const value of ["Not fed through item #B", "If serviced via item #P", "Serviced thru items #3-9",
    "Powered thru item #9 or #10", "No outlet", "Hardwired only", "Supplied via panel"])
    assert.equal(powerConnection([p, f("Notes", value)])?.route, "review", value);
  for (const other of [f("Power", "No"), f("Electrical Conn.", "DIRECT"), f("Notes", "No power required")])
    assert.equal(powerConnection([p, other])?.route, "review");
  assert.equal(powerConnection([f("Notes", "Serviced thru item #B")]), undefined);
  assert.deepEqual(powerConnection([f("Notes", "Powered through item #B.")])?.via, ["B"]);
  for (const raw of ['0"', '1\'-13"', "100", "48 mm", "by others", '12" or 36"', ""])
    assert.equal(powerConnection([p, f("RI Height", raw)])?.roughInInches, undefined);
  assert.deepEqual(powerConnection([p, f("Remarks", "To serve items #12, 14, 16, & (2) duplex recept.")])?.serves, ["12", "14", "16"]);
  assert.equal(powerConnection([f("Power connection", "DIRECT?")])?.route, "review");
  assert.equal(powerConnection([f("Volts", "verify 1st"), f("Conn Type", "DIRECT")]), undefined);
  assert.equal(powerConnection([f("Electric connection type", "DIRECT"), f("Conn Plug", "none")])?.route, "direct");
  const fromFamily = powerConnection([p, f("Elec Conn RI Height", '4\' - 0"'), f("Electrical Remarks", "Serviced thru #ABC"),
    f("Conn Plug NEMA", "L6-30P")]);
  assert.equal(fromFamily?.route, "via equipment");
  assert.equal(fromFamily?.roughInInches, 48);
  assert.ok(fromFamily?.evidence.some(q => q.value === "L6-30P"));
  const conflict = powerConnection([p, f("RI Height", '12"'), f("Power Rough-In Height", '48"')]);
  assert.equal(conflict?.roughInInches, undefined);
  assert.equal(conflict?.route, "review");
  for (const n of ["120/208", "120 / 208 V"]) assert.equal(facts(f("Rated volts", n))[0]?.volts, "120/208");
  for (const v of ["120 V or 240 V", "115V/208V"]) assert.equal(facts(f("Remarks", v))[0]?.volts, undefined);
});

test("same power routes for formatted family values, link summaries and anchored PDF rows", () => {
  const row: Candidate = { id: 3, source: "host", category: "Equipment", family: "", type: "", name: "" };
  const { rows: [a, b] } = inventory({
    rows: [row, { ...row, source: "link", linkInstanceId: 99 }], rooms: [], levelMap: {},
    sourceCoverage: { complete: true }, types: [], geometry: [],
    instances: [{ id: 3, uniqueId: "h", parameterDetails: [
      { name: "Power Connection", storageType: "String", value: "hardwired" },
      { name: "RI height", storageType: "Double", value: 0.5 }
    ] }],
    linked: [{ sourceScopedId: "link:99:3", uniqueId: "l", parameters: { electricConnectionType: "CORD & PLUG" } }]
  });
  assert.equal(a.powerConnection?.route, "direct");
  assert.equal(a.powerConnection?.roughInInches, undefined);
  assert.equal(b.powerConnection?.route, "outlet");
  assert.equal(b.powerConnection?.evidence[0].origin, "linked");
  const r = readRegion(new Map<number, Span[]>([[1, [
    ["A42", 1, 2, 5], ["DIRECT", 8, 2, 5], ["Supplied via item #B2", 22, 2, 5]
  ]]]), { page: 1, anchor: [0, 0, 7, 4], tag: "A42", origin: "schedule", cells: [
    { name: "Electrical Connection Type", box: [7, 0, 19, 4] }, { name: "Remarks", box: [19, 0, 55, 4] }
  ] });
  assert.deepEqual(r.powerConnection?.via, ["B2"]);
  assert.equal(r.powerConnection?.sources[1], "p1 [19,0,55,4]");
});
