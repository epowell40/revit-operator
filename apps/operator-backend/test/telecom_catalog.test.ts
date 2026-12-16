import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../src/telecom/catalog.js";

const endpoint = "link:7";
const label = "Wall monitor";
const source = { ref: endpoint, source: "equipment", label };
const asset = { endpoint, description: label, observations: [source] };
const row = { ref: "sheet:3", code: "01", description: label, service: "wired" };
const run = (equipment: unknown[], rows: unknown[], offset = 0) => catalog.calculate(catalog.input.parse({
  scope: "survey", revision: "B", equipment, rows, offset
}));
const decision = (item = {}, rows: unknown[] = [row]) => run([{ ...asset, ...item }], rows).groups[0];

test("collapse repeated instances and identical schedule records, preserve separate links", () => {
  const other = { ...asset, endpoint: "other:7", observations: [{ ...source, ref: "other:7" }] };
  const r = run([asset, other, asset], [row, { ...row, revision: "B" }]);
  assert.deepEqual([r.observed, r.unique, r.repeated, r.distinctRows], [3, 2, 1, 1]);
  assert.equal(r.totals.requested, 2);
  assert.deepEqual(r.groups[0].endpoints, [endpoint, "other:7"]);
  assert.equal(r.groups[0].ref, row.ref);
  const conflict = run([asset, { ...asset, description: "other" }], [row]);
  assert.equal(conflict.groups[0].match, "endpoint_conflict");
  assert.equal(conflict.totals.hold, 1);
});

test("require an exact unique identity or a verified equipment code", () => {
  const alt = { ...row, code: "02", ref: "sheet:4", service: "none" };
  assert.equal(decision({ description: " WALL    MONITOR " }).duty, "requested");
  assert.equal(decision({ description: "Wall monitor arm" }).match, "unmatched");
  assert.equal(decision({ description: " " }).match, "missing_identity");
  assert.equal(decision({ description: "", code: "01" }).match, "code");
  assert.equal(decision({ code: "1" }).match, "unknown_code");
  assert.equal(decision({ code: "01", description: "Clock" }).match, "identity_conflict");
  assert.equal(decision({}, [row, alt]).match, "ambiguous");
  assert.equal(decision({ code: "02" }, [row, alt]).duty, "skip");
  assert.equal(decision({}, [row, { ...row, ref: "sheet:5" }]).duty, "hold");
  assert.equal(run([asset], [{ ref: "unreadable", service: "wired" }]).unkeyed, 1);
});

test("unresolved revisions, owner exclusions and cable notes stay visible", () => {
  assert.equal(decision({}, [row, { ...row, revision: "A" }]).match, "revision");
  assert.equal(decision({}, [{ ...row, revision: "A" }]).duty, "hold");
  assert.equal(decision({}, [row, { ...row, service: "none" }]).match, "row_conflict");
  assert.equal(decision({}, [{ ...row, service: "none", notes: "Data connection at the rear." }]).duty, "hold");
  assert.equal(decision({}, [{ ...row, notes: "Wireless only" }]).duty, "hold");
  assert.equal(decision({}, [{ ...row, service: "undecided" }]).duty, "hold");
  const exclusion = { ref: "owner", source: "owner", label, service: "none" };
  assert.equal(decision({ observations: [source, exclusion] }).duty, "hold");
  assert.equal(decision({}, [{ ...row, service: "wireless_only" }]).duty, "skip");
});

test("capability, accessory, wall plate and non-network equipment stay separate", () => {
  const computer = { observations: [{ ...source, label: "Computer" }] };
  assert.equal(decision(computer, []).duty, "likely");
  assert.equal(decision(computer, [{ ...row, service: "none" }]).duty, "skip");
  assert.equal(decision({ ...computer, description: "Wall System Furniture" }, []).duty, "skip");
  assert.equal(decision({ observations: [{ ...source, state: "component" }] }).duty, "hold");
  assert.equal(decision({ observations: [{ ...source, source: "plate" }] }).match, "check_endpoint");
  assert.equal(decision({ observations: [{ ...source, state: "mobile" }] }).duty, "hold");
  const option = { hardwired: "yes", wireless: "yes", path: "option" };
  assert.equal(decision({ observations: [{ ...source, capability: option }] }, []).duty, "hold");
  assert.throws(() => decision({}, [{ ...row, voltage: 120 }]));
  assert.throws(() => decision({}, [{ ...row, service: "capable" }]));
});

test("page by unique endpoint with complete totals and stable order", () => {
  const rows = Array.from({ length: 175 }, (_, i) =>
    ({ ...row, code: String(i), ref: String(i) + "設".repeat(32) }));
  const items = rows.map(r => ({ ...asset, code: r.code, endpoint: "link:" + r.code }));
  const first = run(items, rows);
  assert.notEqual(first.next, null);
  let current = first;
  const keys = [];
  for (;;) {
    assert.ok(Buffer.byteLength(JSON.stringify(current)) <= 23 * 1024);
    assert.equal(current.totals.requested, 175);
    keys.push(...current.groups.flatMap(g => g.endpoints));
    if (current.next === null) break;
    assert.ok(current.next > current.offset);
    current = run([...items].reverse(), rows, current.next);
  }
  assert.deepEqual(keys, items.map(i => i.endpoint).sort());
  assert.throws(() => run([asset], [row], 1));
});

test("a colliding source and schedule key is a local hold only",()=>{
 const result=run([asset], [{...row,ref:endpoint}]);
 assert.equal(result.groups[0].match,"row_conflict");
 assert.equal(result.groups[0].duty,"hold");
});
