import assert from "node:assert/strict";
import test from "node:test";
import { connectionPreview, printedConnections } from "../src/equipment/printed_connections.js";
import type { Span } from "../src/equipment/schedule.js";

function sheet(): Span[] {
  return [
    ["Equipment ID", 10, 55, 60], ["Description", 120, 55, 60], ["Voltage", 265, 55, 30],
    ["Amps", 324, 55, 32], ["Connection", 370, 40, 60], ["Type", 390, 55, 20],
    ["RI", 455, 40, 10], ["Height", 440, 55, 40], ["Remarks", 580, 55, 40],
    ["14", 32, 85, 16], ["Counter", 91, 85, 60], ["A", 223, 85, 6], ["120/208 V", 252, 85, 40],
    ["DIRECT", 375, 85, 35], ["48\"", 435, 85, 14], ["To serve item #K", 500, 85, 90],
    ["K", 36, 103, 8], ["Printer", 91, 103, 38], ["120 V", 252, 103, 30], ["3 A", 312, 103, 16],
    ["RECEPT.", 375, 103, 40], ["Serviced thru item #14A", 500, 103, 125],
    ["14", 32, 122, 16], ["Counter", 91, 122, 60], ["B", 223, 122, 6],
    ["208 V", 252, 122, 30], ["RECEPT.", 375, 122, 40], ["18\"", 435, 122, 14],
    ["Item #", 15, 241, 40], ["Qty", 100, 241, 20]
  ];
}

test("printed connections tolerate a changed plot scale, order and origin but retain row and source", () => {
  for (const scale of [0.75, 1, 2]) {
    const spans = sheet().reverse().map(([t, x, y, w]): Span => [t, 15 + x * scale, y * scale, w * scale]);
    const rows = printedConnections(spans, 7)!;
    assert.deepEqual(rows.map(r => r.tag), ["14A", "K", "14B"]);
    assert.deepEqual(rows.map(r => r.powerConnection?.route), ["direct", "via equipment", "outlet"]);
    assert.deepEqual(rows.map(r => r.powerConnection?.roughInInches), [48, undefined, 18]);
    assert.deepEqual(rows[0].powerConnection?.serves, ["K"]);
    assert.deepEqual(rows[1].powerConnection?.via, ["14A"]);
    assert.equal(rows[1].powerConnection?.sources.at(-1), "p7 [" + (15 + 500 * scale) + "," + (103 * scale) + "]");
    assert.match(connectionPreview(spans, 7)!.text, /via equipment 1/);
  }
});
test("decline ambiguous layouts instead of joining rows across an unanchored line", () => {
  for (const extra of [
    ["Note carried over", 510, 94, 120], ["B", 232, 85, 7], ["Note 2", 662, 103, 50],
    ["W", 40, 86, 5], ["0", NaN, 30, 10], ["split", 322, 103, 12]
  ] as Span[]) assert.equal(printedConnections([...sheet(), extra], 1), undefined, extra[0]);
  for (const term of ["Connection", "Description", "RI", "Voltage", "Remarks", "Equipment ID"])
    assert.equal(connectionPreview(sheet().filter(v => v[0] !== term), 1), undefined, term);
  assert.equal(connectionPreview([...sheet(), ...sheet()], 1), undefined);
  assert.equal(connectionPreview([], 0), undefined);
});

test("count centered equipment rows once and keep GFI notes separate from NEMA and height", () => {
  const data: Span[] = [
    ["Owner", 10, 16, 30], ["EQ. NO.", 10, 24, 30], ["QTY", 66, 20, 18], ["Equipment Name", 119, 20, 93],
    ["V", 267, 20, 6], ["Phase", 303, 20, 34], ["Conn. Type", 351, 20, 58], ["GFI Req.", 432, 20, 36],
    ["R.I. height", 485, 20, 50], ["Notes", 630, 20, 40],
    ["6A", 20, 40, 10], ["3", 72, 40, 6], ["Cooler", 120, 40, 40], ["120", 261, 40, 18],
    ["1", 317, 40, 6], ["NEMA 5-20R", 352, 40, 56], ["Receptacle", 424, 40, 52], ["50 in", 502, 40, 16],
    ["6B", 20, 60, 10], ["1", 72, 60, 6], ["Heater", 120, 60, 39], ["208", 261, 60, 18],
    ["1", 317, 60, 6], ["DIRECT", 360, 60, 40], ["Breaker", 425, 60, 50], ["-", 507, 60, 6],
    ["Notes:", 10, 83, 30]
  ];
  const rows = printedConnections(data, 1)!;
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(r => r.connection), ["NEMA 5-20R", "DIRECT"]);
  assert.deepEqual(rows.map(r => r.powerConnection?.route), ["outlet", "direct"]);
  assert.equal(rows[0].powerConnection?.roughInInches, 50);
  assert.equal(rows[1].powerConnection?.roughInInches, undefined);
  assert.match(connectionPreview(data, 1)!.text, /outlet 1, direct 1/);
  assert.equal(connectionPreview([...data, ["DIRECT", 360, 40, 40]], 1), undefined);
  assert.equal(connectionPreview([...data, ["DO NOT CONNECT", 566, 54, 81]], 1), undefined);
});
