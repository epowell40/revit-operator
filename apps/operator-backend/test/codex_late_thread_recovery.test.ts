import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CodexJsonRpcError, type CodexAppServer } from "../src/codex/app_server.js";
import { assertHostInstructionBinding, hostInstructionBinding } from "../src/codex/instruction_binding.js";
import { getOrCreateCodexThread, isExactMissingThreadRejection } from "../src/brains/codex_thread_lifecycle.js";
import { codexToolCatalogHash, withCodexCapabilityHandoff } from "../src/brains/codex_tool_catalog.js";
import { codexTelemetryThreadKey } from "../src/brains/codex_turn_model_telemetry.js";
import { getCodexThreadStartProfile } from "../src/brains/codex_turn_profile.js";
import * as store from "../src/memory/sqlite_store.js";

const missing = (id = "previous") => new CodexJsonRpcError("thread not found: " + id, -32602);

function setup(t: test.TestContext) {
  const old = process.env.OPERATOR_WORKSPACE_ROOT;
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-thread-rejection-"));
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  t.after(() => {
    store.__closeForTests();
    if (old === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = old;
    fs.rmSync(root, {recursive:true,force:true});
  });
  const sessionId = "sample-conversation";
  const profile = getCodexThreadStartProfile({session_id:sessionId,context:{}},
    {baseInstructions:"fixture",developerInstructions:"fixed"});
  const key = codexTelemetryThreadKey(profile);
  store.bindCodexThreadCapabilities(key,"previous",codexToolCatalogHash([]),null,"");
  const counts = {resumes:0, starts:0};
  const client = {
    hasLoadedThread: () => true, hasRawEventThread: () => true,
    getThreadInstructionBinding: () => hostInstructionBinding(profile),
    assertThreadInstructions: () => assertHostInstructionBinding(hostInstructionBinding(profile),hostInstructionBinding(profile)),
    async resumeThread({threadId}: {threadId: string}): Promise<unknown> {
      counts.resumes++; assert.equal(threadId,"previous"); throw missing();
    },
    async startThread(): Promise<unknown> { counts.starts++; return {thread:{id:"fresh",status:{type:"idle"}}}; }
  };
  const recover = (monitoringOnly=false, ordinary=false) => getOrCreateCodexThread({
    client:client as unknown as CodexAppServer, profile, sessionId, cwd:root,
    settings:{model:"fixture",reasoning_effort:"medium"}, getDynamicTools:async()=>[],
    rejectedStartFor:ordinary?undefined:"previous",monitoringOnly
  });
  return {sessionId,client,key,counts,recover};
}

test("only matching missing-thread RPC rejection qualifies for a late retry", () => {
  assert(isExactMissingThreadRejection(missing(),"previous"));
  for (const e of [new Error("thread not found: previous"),new Error("transport closed"),missing("different"),
    new CodexJsonRpcError("thread not found: previous",-32603),
    new CodexJsonRpcError("thread not found: previous",-32602,{status:"unknown"}),
    new CodexJsonRpcError("error: thread not found: previous",-32602)]) {
    assert(!isExactMissingThreadRejection(e,"previous"));
  }
});

test("late recovery bypasses the loaded cache and binds one bounded handoff to the same session", async t => {
  const {sessionId,key,counts,recover} = setup(t);
  for(let i=0;i<6;i++) store.appendEvent(sessionId,"user","chat.message",
    {display:{message_id:String(i),text:"a".repeat(13_000)}});
  store.appendEvent(sessionId,"user","chat.message",
    {display:{message_id:"recent",text:"East alcove only",attachments:[{id:"fixture-drawing",name:"office.pdf"}]}});
  store.appendEvent("another","user","chat.message",{display:{message_id:"other",text:"omit this outsider"}});
  assert.equal(await recover(),"fresh");
  assert.deepEqual(counts,{resumes:1,starts:1});
  assert.equal(store.getCodexThreadId(key),"fresh");
  const binding = store.getCodexThreadCapabilities("fresh")!;
  assert.equal(binding.previous_thread_id,"previous");
  assert.equal(binding.tool_sha256,codexToolCatalogHash([]));
  const handoff = store.getPendingCodexThreadHandoff("fresh");
  assert.match(handoff,/East alcove only/); assert.match(handoff,/fixture-drawing/);
  assert.doesNotMatch(handoff,/omit this outsider/);
  const body = JSON.parse(handoff.split("\n").at(-1)!);
  assert(body.omitted_recent_messages > 0);
  assert(body.recent_messages.every((row:{text:string}) => row.text.length <= 12_000));
  assert(body.recent_messages.reduce((n:number,row:unknown) => n+JSON.stringify(row).length,0) <= 48_000);
  assert.equal(withCodexCapabilityHandoff([],"fresh").length,1);
  store.appendEvent(sessionId,"assistant","codex.turn.start",{thread_id:"fresh",turn_id:"accepted"});
  assert.equal(withCodexCapabilityHandoff([],"fresh").length,0);
});

test("resumed, ambiguous or non-idle predecessors never permit a second turn", async t => {
  const {client,key,recover,counts} = setup(t);
  await assert.rejects(recover(true));
  for (const type of ["active","idle","systemError",undefined]) {
    client.resumeThread = async () => ({thread:{id:"previous",status:{type}}});
    await assert.rejects(recover());
  }
  for (const e of [missing("unrelated"),new Error("thread not found: previous"),new Error("transport closed")]) {
    client.resumeThread = async () => {throw e;};
    await assert.rejects(recover());
  }
  assert.equal(counts.starts,0);
  assert.equal(store.getCodexThreadId(key),"previous");
});

test("failed replacement and unconfirmed new thread leave the predecessor mapped", async t => {
  const {client,key,recover} = setup(t);
  client.startThread = async () => {throw Error("fixture unavailable");};
  await assert.rejects(recover(),/fixture unavailable/);
  for(const [id,type] of [["fresh","active"],["fresh",undefined],["previous","idle"],["","idle"]]) {
    client.startThread = async () => ({thread:{id,status:{type}}});
    await assert.rejects(recover(),/identity or idle/);
  }
  assert.equal(store.getCodexThreadId(key),"previous");
  assert.equal(store.getCodexThreadCapabilities("fresh"),null);
});

test("a late ordinary resume cannot bind a different thread or overwrite a newer selection",async t=>{
  const {client,key,recover,counts} = setup(t);
  client.hasLoadedThread=()=>false;
  client.resumeThread=async()=>({thread:{id:"unrelated",status:{type:"idle"}}});
  await assert.rejects(recover(false,true),/different conversation/);
  assert.equal(store.getCodexThreadId(key),"previous");
  client.resumeThread=async()=>{
    store.bindCodexThreadCapabilities(key,"newer",codexToolCatalogHash([]),"previous","original handoff");
    return {thread:{id:"previous",status:{type:"idle"}}};
  };
  await assert.rejects(recover(false,true),/mapping changed/);
  assert.equal(store.getCodexThreadId(key),"newer");
  assert.equal(store.getPendingCodexThreadHandoff("newer"),"original handoff");
  assert.equal(counts.starts,0);
});

for (const race of ["before recovery","while resuming","while starting"]) {
  test("changed mapping " + race + " survives attempted replacement", async t => {
    const {client,key,recover,counts} = setup(t);
    const advance = () => store.bindCodexThreadCapabilities(key,"newer",codexToolCatalogHash([]),"previous","handoff");
    if (race === "before recovery") advance();
    if (race === "while resuming") client.resumeThread = async () => {advance(); throw missing();};
    if (race === "while starting") client.startThread = async () => {
      counts.starts++; advance(); return {thread:{id:"fresh",status:{type:"idle"}}};
    };
    await assert.rejects(recover());
    assert.equal(counts.starts,race === "while starting" ? 1 : 0);
    assert.equal(store.getCodexThreadId(key),"newer");
    assert.equal(store.getCodexThreadCapabilities("fresh"),null);
    assert.equal(store.getPendingCodexThreadHandoff("newer"),"handoff");
  });
}
