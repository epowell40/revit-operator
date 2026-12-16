import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import test from "node:test";
import { decideCodex, warmCodexAppServer } from "../src/brains/codex_brain.js";
import { CodexAppServer } from "../src/codex/app_server.js";
import { __closeForTests } from "../src/memory/sqlite_store.js";

function fixture(t: test.TestContext) {
  const parent = path.resolve(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "operator-client-"));
  const keys = ["OPERATOR_WORKSPACE_ROOT", "OPERATOR_CODEX_AUTH_FILE", "REVIT_OPERATOR_MODE", "OPERATOR_BRAIN"];
  const old = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  Object.assign(process.env, { OPERATOR_WORKSPACE_ROOT: path.join(root, "workspace"), OPERATOR_CODEX_AUTH_FILE: "",
    REVIT_OPERATOR_MODE: "development", OPERATOR_BRAIN: "codex" });
  t.mock.method(os, "homedir", () => root);
  t.mock.method(os, "tmpdir", () => root);
  const clients: CodexAppServer[] = [];
  const initialized = new Set<CodexAppServer>();
  t.mock.method(CodexAppServer.prototype, "ensureStarted", async function(this: CodexAppServer) {
    clients.push(this);
    initialized.add(this);
  });
  t.mock.method(CodexAppServer.prototype, "hasInitializedTransport", function(this: CodexAppServer) {
    return initialized.has(this);
  });
  t.after(() => {
    __closeForTests();
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
    t.mock.restoreAll();
    assert.equal(path.dirname(root), parent);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  return { clients, initialized };
}

test("concurrent warmup waits for one ready client and replaces a detached client exactly once", async t => {
  const { clients, initialized } = fixture(t);
  let release!: () => void;
  const reload = new Promise<void>(resolve => { release = resolve; });
  const calls: string[] = [];
  t.mock.method(CodexAppServer.prototype, "request", async (method: string) => { calls.push(method); await reload; });
  let completed = 0;
  const warm = () => warmCodexAppServer().then(() => { completed++; });
  const initial = [warm(), warm(), warm()];
  await tick();
  assert.equal(completed, 0);
  assert.equal(clients.length, 1);
  release();
  await Promise.all(initial);
  await warm();
  assert.equal(clients.length, 1);
  initialized.delete(clients[0]!);
  await Promise.all([warm(), warm(), warm()]);
  assert.equal(clients.length, 2);
  assert.notEqual(clients[0], clients[1]);
  assert.deepEqual(calls, ["config/mcpServer/reload", "config/mcpServer/reload"]);
});

test("certified requests await shared MCP validation and must validate each replacement process", async t => {
  const { clients, initialized } = fixture(t);
  let release!: () => void;
  const check = new Promise<void>(resolve => { release = resolve; });
  const checked: CodexAppServer[] = [];
  const starts: CodexAppServer[] = [];
  let permitted = false;
  t.mock.method(CodexAppServer.prototype, "request", async function(this: CodexAppServer, method: string) {
    if (method === "config/mcpServer/reload") return {};
    if (method === "mcpServerStatus/list") {
      checked.push(this);
      await check;
      return { data: permitted ? [] : [{ name: "unexpected" }], nextCursor: null };
    }
    if (method === "thread/start") starts.push(this);
    throw new Error("Fixture ends at thread setup.");
  });
  const run = (id: string) => decideCodex({ version: "operator.backend.v1", session_id: id, message_id: id,
    user_text: "What view is active?", context: { operator_brain_route: "direct", certified_sidecar_bootstrap: {
      schema: "revit-operator.certified-sidecar-bootstrap.v1", method: "GET", path: "/revit/context",
      request: {}, effect: "read", channel: "typed_mcp", alias: "revit_get_context"
    } } });
  const pending = [run("first"), run("second")];
  await tick();
  assert.equal(checked.length, 1);
  assert.equal(starts.length, 0);
  const warming = warmCodexAppServer();
  await tick();
  assert.equal(clients.length, 2, "normal and certified clients must be separate");
  release();
  await Promise.all([...pending, warming]);
  assert.equal(starts.length, 0);
  permitted = true;
  await run("accepted");
  assert.equal(checked.length, 2);
  assert.equal(starts.length, 1);
  assert.equal(starts[0], checked[1]);
  initialized.delete(checked[1]!);
  permitted = false;
  await run("replacement");
  assert.equal(checked.length, 3);
  assert.notEqual(checked[1], checked[2]);
  assert.equal(starts.length, 1);
});
