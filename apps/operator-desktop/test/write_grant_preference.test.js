import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWriteGrantPreference, renewForegroundSessionLease } from "../write_grant_policy.js";

const ready = { general_agent: true };
const off = () => ({ active: false, mode: "off", write_ready: false });

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "operator-grant-choice-"));
  t.after(() => {
    assert.equal(path.dirname(dir), path.resolve(os.tmpdir()));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const calls = [];
  const issue = (mode, options = {}) => {
    calls.push({ mode, ...options });
    return mode === "off" ? off() : { active: true, mode, write_ready: true,
      uses_remaining: mode === "once" ? 1 : null,
      expires_at_utc: new Date(Date.now() + 10_000).toISOString() };
  };
  const start = (setGrant = issue) => createWriteGrantPreference({ workspaceRoot: () => dir, setGrant });
  return { dir, calls, issue, start };
}

test("fresh profiles keep General Agent defaults and explicit Off survives cold starts", t => {
  const { dir, calls, start } = fixture(t);
  const desktop = start();
  assert.deepEqual(desktop.ensureDefault(off(), {}), off());
  assert.deepEqual(calls, []);
  assert.equal(desktop.ensureDefault(off(), ready).mode, "session");
  assert.deepEqual(desktop.select("off"), off());
  assert.deepEqual(start().ensureDefault(off(), ready), off());
  assert.deepEqual(calls.map(c => c.mode), ["session", "off"]);
  const names = fs.readdirSync(dir);
  assert.equal(names.length, 1);
  assert.equal(fs.statSync(path.join(dir, names[0])).size, 0, "the restriction stores no token or user data");
});

for (const mode of ["once", "yolo"]) {
  test(mode + " survives restart only for the signed lifetime and cannot turn into a Session", t => {
    const { start, calls } = fixture(t);
    const grant = start().select(mode);
    const restarted = start();
    assert.deepEqual(restarted.ensureDefault(grant, ready), grant, "do not replace a near-expiry bounded grant");
    assert.deepEqual(start().ensureDefault({ ...off(), error: "Write grant expired." }, ready).mode, "off");
    assert.deepEqual(start().ensureDefault(off(), ready), off(), "consumed or removed grant must stay off");
    assert.deepEqual(calls, [{ mode }]);
    assert.equal(start().select("session").mode, "session");
    assert.equal(start().ensureDefault(off(), ready).mode, "session");
    assert.deepEqual(calls.at(-1), { mode: "session", renewSession: true });
  });
}

test("approval is not inferred from invalid input or an unconfirmed local Session publication", t => {
  const { start, calls } = fixture(t);
  start().select("off");
  for (const mode of [null, ["session"], { mode: "session" }, "allow"]) {
    assert.throws(() => start().select(mode), /Select a write permission/);
  }
  assert.equal(start(() => off()).select("session").active, false);
  assert.throws(() => start(() => { throw Error("storage unavailable"); }).select("session"), /storage unavailable/);
  assert.deepEqual(start().ensureDefault(off(), ready), off());
  assert.deepEqual(calls, [{ mode: "off" }]);
});

test("a saved restriction wins during another Sidecar's delayed foreground renewal", async t => {
  const { start, calls } = fixture(t);
  const earlier = start();
  const priorSession = earlier.select("session");
  assert.equal(await renewForegroundSessionLease({
    isWorkActive: () => true,
    readRuntimeProfile: async () => { start().select("off"); return ready; },
    readStatus: () => priorSession,
    readOverrideMode: earlier.readOverrideMode,
    renew: () => assert.fail("rechecked preference must stop renewal")
  }), false);
  assert.deepEqual(earlier.ensureDefault(off(), ready), off());
  assert.deepEqual(calls, [{ mode: "session" }, { mode: "off" }]);
});

test("an unusable preference path suppresses auto-issue, revokes on failure and reports the error", t => {
  const { dir, start, calls } = fixture(t);
  start().select("off");
  const marker = path.join(dir, fs.readdirSync(dir)[0]);
  fs.unlinkSync(marker);
  fs.mkdirSync(marker);
  const desktop = start();
  assert.deepEqual(desktop.ensureDefault(off(), ready), off());
  assert.throws(() => desktop.select("once"), /Could not save Read only/);
  assert.deepEqual(calls.at(-1), { mode: "off" });
  assert.throws(() => desktop.select("session"), /Could not read the write preference/);
  assert.deepEqual(calls, [{ mode: "off" }, { mode: "off" }]);
  assert.deepEqual(start().ensureDefault(off(), ready), off());
  assert.equal(fs.statSync(marker).isDirectory(), true);
});

test("old authenticated bounded grants can retain their limit even if expiry or consumption follows", t => {
  const { start, calls } = fixture(t);
  start().suppressAutomaticSession();
  assert.deepEqual(start().ensureDefault(off(), ready), off());
  assert.deepEqual(calls, []);
});

test("read-only and one-shot do not affect an independent workspace", t => {
  const first = fixture(t);
  const second = fixture(t);
  first.start().select("once");
  assert.deepEqual(first.start().ensureDefault(off(), ready), off());
  assert.equal(second.start().ensureDefault(off(), ready).mode, "session");
});

test("a changed marker cannot be removed or leave an unconfirmed Session active", t => {
  const { dir, start, calls, issue } = fixture(t);
  start().select("off");
  const marker = path.join(dir, fs.readdirSync(dir)[0]);
  const changing = start(mode => {
    if (mode === "session") fs.writeFileSync(marker, "unrelated data");
    return issue(mode);
  });
  assert.throws(() => changing.select("session"), /Could not restore automatic writes/);
  assert.deepEqual(calls.slice(-2), [{ mode: "session" }, { mode: "off" }]);
  assert.deepEqual(start().ensureDefault(off(), ready), off());
  assert.equal(fs.readFileSync(marker, "utf8"), "unrelated data");
});
