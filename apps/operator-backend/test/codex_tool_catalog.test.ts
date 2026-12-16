import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CodexAppServer } from "../src/codex/app_server.js";
import { CodexMcpToolRuntime } from "../src/codex/mcp_tool_runtime.js";
import { READ_ATTACHMENT_TOOL } from "../src/attachments/read_attachment.js";
import { CODE_MODE_IMAGE_DISPLAY } from "../src/codex/code_mode_images.js";
import { assignmentStudyTools, taskCatalog } from "../src/brains/codex_assignment_studies.js";
import { getOrCreateCodexThread } from "../src/brains/codex_thread_lifecycle.js";
import { getCodexThreadStartProfile } from "../src/brains/codex_turn_profile.js";
import { codexTelemetryThreadKey } from "../src/brains/codex_turn_model_telemetry.js";
import { codexToolCatalogHash, withCodexCapabilityHandoff } from "../src/brains/codex_tool_catalog.js";
import { appendEvent, setCodexThreadId, getCodexThreadId, getCodexThreadCapabilities } from "../src/memory/sqlite_store.js";

test("retained evidence can be retrieved before deferred native capability discovery", async () => {
  // Every projected native result points to this read-only expansion edge.
  const schema = { type: "object", additionalProperties: false,
    properties: { evidenceId: { type: "string" }, purpose: { type: "string" },
      itemRange: { type: "object", properties: { path: { type: "string" }, start: { type: "integer" },
        count: { type: "integer" }, fields: { type: "array", items: { type: "string" } } } } },
    required: ["evidenceId", "purpose", "itemRange"] };
  const tools = [
    { name: "operator_retrieve_evidence", description: "Bounded retained evidence, never a fresh native observation", inputSchema: schema },
    { name: "revit_delete_elements", description: "Unrelated mutation", inputSchema: { type: "object" } }
  ];
  for (const v2 of ["1", "0"]) {
    const runtime = new CodexMcpToolRuntime({ backendCwd: process.cwd(), workspaceRoot: process.cwd(),
      codexHome: process.cwd(), spawnEnv: { OPERATOR_ASSIGNMENT_KERNEL_V2: v2 } });
    (runtime as any).ensureStarted = async () => {};
    (runtime as any).client = { listTools: async () => ({ tools }), close: async () => {} };
    try {
      const catalog = await runtime.getDynamicToolNamespace();
      const retrieval = catalog.tools.find((tool: any) => tool.name === "operator_retrieve_evidence");
      assert.equal(retrieval.deferLoading, false, "The evidence projection needs a directly callable expansion tool");
      assert.deepEqual(retrieval.inputSchema, schema);
      assert.equal(retrieval.description, tools[0].description);
      assert.equal(catalog.tools.find((tool: any) => tool.name === "revit_delete_elements").deferLoading, true);
      await runtime.validateToolArguments("operator_retrieve_evidence", {
        evidenceId: "ev1_example", purpose: "Review this panel's load and rating",
        itemRange: { path: "payload.items", start: 0, count: 16, fields: ["id", "uniqueId", "panelName", "ratingAmps"] }
      });
      await assert.rejects(runtime.validateToolArguments("operator_retrieve_evidence", { evidenceId: "ev1_example" }));
      assert.notEqual(codexToolCatalogHash([catalog]), codexToolCatalogHash([{ ...catalog,
        tools: catalog.tools.map((tool: any) => tool.name === "operator_retrieve_evidence" ? { ...tool, deferLoading: true } : tool) }]));
    } finally { runtime.stop(); }
  }
});

test("C54 V2 runtime catalog exposes canonical completion and excludes incompatible legacy completion tools",async()=>{
  const names=["operator_submit_read_completion","operator_submit_noop_completion","operator_evaluate_assignment_criteria","revit_list_sheets"];
  const tools=names.map(name=>({name,description:name,inputSchema:{type:"object",additionalProperties:false,properties:{}}}));
  for(const enabled of [true,false]) {
    const runtime=new CodexMcpToolRuntime({backendCwd:process.cwd(),workspaceRoot:process.cwd(),codexHome:process.cwd(),spawnEnv:{OPERATOR_ASSIGNMENT_KERNEL_V2:enabled?"1":"0"}});
    (runtime as any).client={listTools:async()=>({tools}),close:async()=>{}};
    try {
      const catalog=await runtime.getDynamicToolNamespace();
      for(const name of names.slice(0,2)) {
        assert.equal(catalog.tools.some((tool:any)=>tool.name===name),!enabled);
        if(enabled)await assert.rejects(runtime.validateToolArguments(name,{}));
      }
      assert.ok(catalog.tools.some((tool:any)=>tool.name==="operator_evaluate_assignment_criteria"));
      await runtime.validateToolArguments("revit_list_sheets",{});
    }finally{runtime.stop();}
  }
});

test("actual runtime advertisement includes the host PDF reader eagerly even when MCP omits it", async () => {
  const runtime = new CodexMcpToolRuntime({backendCwd:process.cwd(),workspaceRoot:process.cwd(),codexHome:process.cwd(),spawnEnv:{}});
  (runtime as any).ensureStarted = async () => {};
  (runtime as any).client = { listTools: async () => ({ tools: [{ name: "old_reader", inputSchema: { type: "object" } }] }) };
  const catalog = await runtime.getDynamicToolNamespace();
  assert.deepEqual(catalog.tools[0], READ_ATTACHMENT_TOOL);
  assert.equal(catalog.tools.filter((t: any) => t.name === "operator_read_output_pdf" && t.deferLoading === false).length, 1);
  assert.equal(catalog.tools.filter((t: any) => t.name === "operator_read_attachment").length, 1);
  const reordered = [{ ...catalog, tools: [...catalog.tools].reverse() }];
  assert.equal(codexToolCatalogHash([catalog]), codexToolCatalogHash(reordered));
  assert.notEqual(codexToolCatalogHash([catalog]), codexToolCatalogHash([{ ...catalog, tools: catalog.tools.slice(1) }]));
  assert.notEqual(codexToolCatalogHash([catalog]), codexToolCatalogHash([{ ...catalog, tools: [{ ...READ_ATTACHMENT_TOOL, deferLoading: true }, ...catalog.tools.slice(1)] }]));
});

test("actual dynamic namespace advertises the same image display recipe on native image tools without changing other tool contracts", async () => {
  const runtime = new CodexMcpToolRuntime({ backendCwd: process.cwd(), workspaceRoot: process.cwd(), codexHome: process.cwd(), spawnEnv: {} });
  const tools = ["revit_call_tool", "revit_export_view_frame", "revit_capture_view", "revit_get_context"].map(name => ({ name, description: "Original contract", inputSchema: { type: "object", additionalProperties: false, properties: {} } }));
  (runtime as any).ensureStarted = async () => {};
  (runtime as any).client = { listTools: async () => ({ tools }) };
  const catalog = await runtime.getDynamicToolNamespace();
  for (const original of tools) {
    const actual = catalog.tools.find((item: any) => item.name === original.name);
    assert.deepEqual(actual.inputSchema, original.inputSchema);
    if (original.name === "revit_get_context") assert.equal(actual.description, original.description);
    else { assert.ok(actual.description.includes(CODE_MODE_IMAGE_DISPLAY)); assert.match(actual.description, /same call|same.*result|Keep the result/); }
  }
  assert.ok(catalog.tools[0].description.includes(CODE_MODE_IMAGE_DISPLAY));
});

test("saved pre-reader thread receives a new catalog without losing conversation, replaying work, or replacing an active turn", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-catalog-"));
  const previous = process.env.OPERATOR_WORKSPACE_ROOT;
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  t.after(() => { if (previous === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT; else process.env.OPERATOR_WORKSPACE_ROOT = previous; });
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const fixture = [path.join(dir,"fixtures/codex_app_server_fixture.js"),path.join(dir,"../../test/fixtures/codex_app_server_fixture.js")].find(fs.existsSync)!;
  const status = path.join(root,"status"); fs.writeFileSync(status,"idle");
  const trace = path.join(root,"trace.jsonl");
  const makeClient = () => new CodexAppServer({ cwd: root, codexHome: path.join(root,".codex"), command: process.execPath, commandPrefixArgs: [fixture],
    spawnEnv: { ...process.env, CODEX_FIXTURE_STATE_PATH: path.join(root,"state.json"), CODEX_FIXTURE_TRACE_PATH: trace, CODEX_FIXTURE_RESUME_STATUS_PATH: status } });
  const client = makeClient(), restarted = makeClient(); t.after(() => { client.stop(); restarted.stop(); });
  const profile = getCodexThreadStartProfile({ session_id: "same-conversation", context: {} }, { baseInstructions: "Same assistant", developerInstructions: "Same policy" });
  const key = codexTelemetryThreadKey(profile);
  await client.ensureStarted();
  const legacy = await client.startThread({ ...profile, dynamicTools: [] } as any);
  setCodexThreadId(key,legacy.thread.id);
  appendEvent("same-conversation","user","chat.message",{ display: { message_id:"prior",text:"Review all eight pages. Do not modify the model.",attachments:[{id:"registered-pdf",name:"Checklist.pdf"}] } });
  appendEvent("another-conversation","user","chat.message",{ display: { message_id:"private",text:"Other conversation must not leak." } });
  const tools = [{ type:"namespace",name:"revit_operator",description:"Operator",tools:[READ_ATTACHMENT_TOOL] }] as any;
  const args = { sessionId:"same-conversation",client,profile,cwd:root,settings:{model:"fixture",reasoning_effort:"medium" as const},getDynamicTools:async()=>tools };
  fs.writeFileSync(status,"active");
  await assert.rejects(getOrCreateCodexThread(args),/prior thread is active/);
  assert.equal(getCodexThreadId(key),legacy.thread.id);
  assert.equal(await getOrCreateCodexThread({ ...args, monitoringOnly:true }),legacy.thread.id);
  fs.writeFileSync(status,"idle");
  const next = await getOrCreateCodexThread(args);
  assert.notEqual(next,legacy.thread.id); assert.equal(getCodexThreadId(key),next);
  assert.equal(getCodexThreadCapabilities(next)?.tool_sha256,codexToolCatalogHash(tools));
  const input = withCodexCapabilityHandoff([{type:"text",text:"Continue the review",text_elements:[]}],next);
  const text = JSON.stringify(input);
  assert.match(text,/all eight pages/); assert.match(text,/registered-pdf/); assert.doesNotMatch(text,/Other conversation/); assert.match(text,/Do not restart or replay prior work/);
  client.stop(); await restarted.ensureStarted();
  const afterRestart = await getOrCreateCodexThread({...args,client:restarted});
  assert.notEqual(afterRestart,next,"cold resume needs a raw-event-enabled provider while retaining the user conversation");
  const restartedInput=withCodexCapabilityHandoff(input.slice(1),afterRestart);
  assert.match(JSON.stringify(restartedInput),/all eight pages/);
  assert.match(JSON.stringify(restartedInput),/registered-pdf/);
  assert.match(JSON.stringify(restartedInput),/cannot emit per-call response receipts/);
  assert.doesNotMatch(JSON.stringify(restartedInput),/Other conversation/);
  const turn = await restarted.startBoundTurn({threadId:afterRestart,input:restartedInput},profile);
  appendEvent("same-conversation","assistant","codex.turn.start",{thread_id:afterRestart,turn_id:turn.turn.id});
  restarted.acknowledgePersistedTurnInstructionBinding(afterRestart,turn.turn.id);
  assert.deepEqual(withCodexCapabilityHandoff(input.slice(1),afterRestart),input.slice(1),"accepted history is not repeated on every turn");
  const requests = fs.readFileSync(trace,"utf8").trim().split('\n').map(s=>JSON.parse(s)).filter(r=>r.direction==='in');
  assert.equal(requests.filter(r=>r.method==='thread/start').length,3);
  assert.equal(requests.filter(r=>r.method==='turn/start').length,1);
  assert.equal(requests.filter(r=>r.method==='turn/interrupt').length,0);
  assert.equal(requests.filter(r=>r.method==='thread/start')[1].params.dynamicTools[0].tools[0].name,"operator_read_attachment");
});

test("assignment calculators are callable without route search and never leak into the cached namespace", async () => {
  const runtime = new CodexMcpToolRuntime({backendCwd:process.cwd(), workspaceRoot:process.cwd(), codexHome:process.cwd(), spawnEnv:{}});
  (runtime as any).ensureStarted = async () => {};
  const listed = ["operator_run_dynamic_revit_program", "revit_delete_elements"].map(name =>
    ({name, inputSchema:{type:"object"}, description:"test"}));
  (runtime as any).client = {listTools:async () => ({tools:listed})};
  const base = await runtime.getDynamicToolNamespace();
  const hash = codexToolCatalogHash([base]);
  const promote = (req:string, pinned=false, src=base):any =>
    taskCatalog(src, assignmentStudyTools(req,pinned));
  const diff = (catalog:any) => {
    assert.equal(catalog.tools.length,base.tools.length);
    return catalog.tools.filter((tool:any,i:number)=>{
      if(tool===base.tools[i])return false;
      assert.deepEqual(tool,{...base.tools[i],deferLoading:false});
      return true;
    }).map((tool:any)=>tool.name).sort();
  };
  const sparse = "Estimate both options at the work surface. Show your basis.";
  assert.equal(promote(sparse),base);
  const leakAttempt = {...assignmentStudyTools(sparse,false),revit_delete_elements:true};
  assert.equal(taskCatalog(base,leakAttempt),base);
  const selected = promote(sparse,true);
  assert.deepEqual(diff(selected),["operator_design_study"]);
  assert.notEqual(codexToolCatalogHash([selected]),hash);
  assert.deepEqual(diff(promote("Check photometrics at the work surface.")),["operator_design_study","operator_survey_design"]);
  assert.ok(diff(promote("Lay out power for the whole floor.")).includes("operator_survey_power"));
  for (const short of ["Read only. Run operator_survey_power step service on this level.",
    "How many data outlets are in the suite?", "Count receptacles in the renovated offices."]) {
    assert.ok(diff(promote(short)).includes("operator_survey_power"));
  }
  assert.ok(!diff(promote("List outlet tags.")).includes("operator_survey_power"));
  assert.ok(!diff(promote("Try operator_survey_power_extra.")).includes("operator_survey_power"));
  assert.equal(promote("Export this sheet."),base);
  const desk = "From the architectural link, how big and how high is the work surface of the main desk in the new office? Read only.";
  assert.deepEqual(diff(promote(desk)), ["operator_survey_design"]);
  assert.deepEqual(diff(promote("Check casework dimensions.")), ["operator_survey_design"]);
  assert.deepEqual(diff(promote("Measure the desktop height.")), ["operator_survey_design"]);
  assert.equal(promote("Is the Desktop app running?"), base);
  assert.equal(promote("Compare options at the work surface."), base);
  // An absent or duplicated tool is never supplied by a prompt.
  if (base.type !== "namespace") throw Error("expected namespace");
  const survey = base.tools.find((tool:{name:string})=>tool.name==="operator_survey_design");
  assert.ok(survey);
  const power = base.tools.find((t:{name:string})=>t.name==="operator_survey_power");
  assert.ok(power);
  for(const tools of [base.tools.filter((t:unknown)=>t!==power),[...base.tools,power]]){
    const changed = {...base,tools};
    assert.equal(promote("Run operator_survey_power.",false,changed),changed);
  }
  for(const tools of [base.tools.filter((t:unknown)=>t!==survey),[...base.tools,survey]]) {
    const changed = {...base,tools};
    assert.equal(promote(desk,false,changed), changed);
  }
  assert.equal(await runtime.getDynamicToolNamespace(),base);
  assert.equal(codexToolCatalogHash([base]),hash);
  assert.equal(taskCatalog(base),base);
  const row = base.tools.find((tool:any)=>tool.name==="operator_design_study");
  for(const other of [{...base,name:"other"},{...base,tools:base.tools.filter((t:any)=>t!==row)},
      {...base,tools:[...base.tools,row]},selected]){
    assert.equal(promote(sparse,true,other),other);
  }
});
