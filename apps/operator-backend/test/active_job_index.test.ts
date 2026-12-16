import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { enumerateActiveJobs, resetActiveJobIndexes } from "../src/courier/active_job_index.js";

function withIndex(ids: string[], inspect: (root: string) => void) {
  resetActiveJobIndexes();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-index-recovery-"));
  try {
    for (const id of ids) fs.mkdirSync(path.join(root, id));
    inspect(root);
  } finally {
    resetActiveJobIndexes();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("a warm job read miss withholds cached work and later returns only the current state", () => {
  const id = "a".repeat(32), other = "b".repeat(32);
  withIndex([id, other], root => {
    const active = { id, status: "pending", claim: null as string | null };
    const neighbor = { id: other, status: "pending", claim: null };
    let state: typeof active | null = active;
    const scan = () => enumerateActiveJobs(root, k => k === other ? neighbor : state);
    assert.deepEqual(scan().find(row => row.id === id), active);
    state = null;
    assert.deepEqual(scan(), [neighbor]);
    assert.deepEqual(scan(), [neighbor]);
    state = { id, status: "running", claim: "another worker" };
    assert.deepEqual(scan().find(row => row.id === id), state);
    state = null;
    assert.deepEqual(scan(), [neighbor]);
    state = { id, status: "failed", claim: null };
    assert.deepEqual(scan(), [neighbor]);
    let reads = 0;
    enumerateActiveJobs(root, k => {
      if (k === id) reads++;
      return k === other ? neighbor : state;
    });
    assert.equal(reads, 0, "a terminal result leaves the active set");
  });
});

test("a late poll still reads once before retiring an unreadable warm job", t => {
  const id = "c".repeat(32);
  let now = 10000;
  t.mock.method(Date, "now", () => now);
  withIndex([id], root => {
    const scan = (status: string | null) => enumerateActiveJobs(root, () => status ? { id, status } : null);
    assert.equal(scan("pending").length, 1);
    assert.deepEqual(scan(null), []);
    now += 6000;
    assert.deepEqual(scan("running"), [{ id, status: "running" }]);
    let reads = 0;
    const miss = () => { reads++; return null; };
    assert.deepEqual(enumerateActiveJobs(root, miss), []);
    now += 1000;
    assert.deepEqual(enumerateActiveJobs(root, miss), []);
    assert.equal(reads, 2);
    now += 5000;
    assert.deepEqual(enumerateActiveJobs(root, miss), []);
    for (let i = 0; i < 10; i++) assert.deepEqual(enumerateActiveJobs(root, miss), []);
    assert.equal(reads, 3, "permanently missing files must not accumulate in steady polls");
  });
});
