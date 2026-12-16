import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("durable multi-room plan uses authenticated host binding and rejects invalid calls before HTTP", async t => {
  const requests: any[] = [];
  let inspectionError: string | null = null;
  const backend = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    requests.push({ path: req.url, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
    if (inspectionError) { res.writeHead(409, { 'content-type': 'application/json' }); res.end(JSON.stringify({error:inspectionError})); return; }
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>(resolve => backend.listen(0, "127.0.0.1", resolve));
  const port = (backend.address() as any).port;
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "operator-work-plan-"));
  const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
  const transport = new StdioClientTransport({ command: process.execPath, args: import.meta.url.endsWith(".ts") ? ["--loader", "ts-node/esm", path.join(process.cwd(), "src", "server.ts")] : [path.join(process.cwd(), "dist", "server.js")], cwd: process.cwd(),
    env: { ...env, OPERATOR_API_BASE_URL: `http://127.0.0.1:${port}`, OPERATOR_AUTH_MODE: "shared_token", OPERATOR_TOKEN: "test-only",
      OPERATOR_WORKSPACE_ROOT: workspace, REVIT_OPERATOR_MODE: "development", OPERATOR_TOOL_EXPOSURE_PROFILE: "laboratory" }, stderr: "pipe" });
  transport.stderr?.on("data", () => {});
  const client = new Client({ name: "work-plan-stdio", version: "1.0.0" }, { capabilities: {} });
  t.after(async () => { await client.close(); await transport.close(); await new Promise<void>((resolve,reject) => backend.close(error => error ? reject(error) : resolve())); fs.rmSync(workspace, { recursive: true, force: true }); });
  await client.connect(transport);
  const workPlanTool = (await client.listTools()).tools.find(tool => tool.name === "operator_manage_work_plan");
  assert(workPlanTool);
  const actionField = workPlanTool.inputSchema.properties?.action as { description?: string } | undefined;
  assert.match(actionField?.description ?? "", /complete.*itemId.*operationIds.*Omit reason and completionProposal/);
  assert.match(actionField?.description ?? "", /Omit locationHint on complete/);
  const hintField = workPlanTool.inputSchema.properties?.locationHint as { description?: string } | undefined;
  assert.match(hintField?.description ?? "", /For locate only.*Omit on complete/);
  assert.match(actionField?.description ?? "", /Only defer and resume_item accept top-level reason.*Use propose_completion for the separate handoff/);
  assert.match(workPlanTool.description??'',/at most 24 entries.*at most 1000 characters/);
  assert.match(workPlanTool.description??'',/Correct rejected report arguments without redoing model edits/);
  assert.match(workPlanTool.description ?? "", /\/revit\/get-element-summary.*includeTagReferences:true/);
  assert.match(workPlanTool.description ?? "", /\/revit\/inspect-family-content.*unfiltered loaded-family read/);
  assert.match(workPlanTool.description ?? "", /\/revit\/inspect-exported-files.*paired with the saved\/exported artifact/);
  assert.match(workPlanTool.description ?? "", /File proof covers only exact artifact paths, never model elements or drawing completeness/);
  assert.match(workPlanTool.description ?? "", /ordinary broad view-owned-detailing inventory cannot close another inspection/);
  for(const action of ["defer","resume_item"]) {
    const meta={"revit-operator/assignment-kernel-binding-v2":{assignment_id:"area-assignment",run_id:"area-run",session_id:"area-session",generation:1,principal_id:"test"}};
    assert.notEqual((await client.callTool({name:"operator_manage_work_plan",arguments:{action,itemId:"coordination",reason:"Need architect response"},_meta:meta})).isError,true);
    assert.equal(requests.at(-1).body.reason,"Need architect response");
    assert.equal(requests.at(-1).body.action,action);
  }
  requests.splice(0,requests.length);
  assert.match(workPlanTool.description ?? "", /\/revit\/view-owned-detailing/,
    "the agent must be told that a native copied-view read can close a detailing inspection");
  const binding = { assignment_id: "area-assignment", run_id: "area-run", session_id: "area-session", generation: 1, principal_id: "test" };
  const _meta = { "revit-operator/assignment-kernel-binding-v2": binding };
  const retained74=JSON.parse(fs.readFileSync(path.resolve(process.cwd(),'../operator-backend/test/fixtures/work-plan-completion-refusal-74.json'),'utf8'));
  const completeCount=requests.length;
  const reasonRefusal=await client.callTool({name:'operator_manage_work_plan',arguments:retained74.attempts[0].arguments,_meta});
  assert.equal(reasonRefusal.isError,true);assert.match(JSON.stringify(reasonRefusal.content),/reason is only for defer\/resume_item/);
  const completedItem = { action: "complete", itemId: "checked-item", operationIds: ["kept-operation"] };
  const withReason = await client.callTool({name:"operator_manage_work_plan",arguments:{...completedItem,reason:"Checked"},_meta});
  assert.equal(withReason.isError, true);
  assert.match(JSON.stringify(withReason.content), /Omit reason and completionProposal on complete/);
  const withProposal = await client.callTool({name:"operator_manage_work_plan",arguments:{...completedItem,
    completionProposal:{claimed_completed:["Checked"],remaining_work:[],uncertainties:[]}},_meta});
  assert.equal(withProposal.isError, true);
  assert.match(JSON.stringify(withProposal.content), /advisory_proposal_arguments_invalid/);
  assert.equal(requests.length,completeCount,'invalid explanation remains refused before HTTP, with actionable recovery');
  for(const args of [retained74.attempts[1].arguments,{...retained74.attempts[1].arguments,operationIds:[]}]) {
    assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:args,_meta})).isError,true);
    assert.equal(requests.at(-1).body.item_id,'wsp-cover');assert.equal(requests.at(-1).body.action,'complete');
    assert.deepEqual(requests.at(-1).body.operation_ids,args.operationIds);
    assert.equal(requests.at(-1).body.verified,undefined,'MCP forwards a claim, never manufactures proof');
  }
  const saveIds=['opv2_eade4da3ce6a031c9b9fceb7286a2c2cdc2cef79751622a57ce9ee4f4d6e2b97'];
  assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'complete',itemId:'wsp-save',operationIds:saveIds},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body.operation_ids,saveIds,'exact saved-artifact apply ID survives the authenticated boundary');
  const emptyScopeCount=requests.length;
  assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'firm',operationIds:[],scopeCheck:{kind:'family_static_text_v1',category:'Title Blocks',expected_text:'Example firm'}},_meta})).isError,true);
  assert.equal(requests.length,emptyScopeCount,'empty explicit scope references cannot silently become host selection');
  const scopeCheck={category:'OST_ElectricalEquipmentTags',view_ids:[123],subject_family_names:['Panelboard'],has_leader:false};
  assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'typical',operationIds:['inventory','property'],scopeCheck},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body.scope_check,scopeCheck);
  const scopeRequests=requests.length;
  for(const arguments_ of [{action:'status',scopeCheck},{action:'check_scope',scopeCheck},
    {action:'check_scope',scopeCheck:{...scopeCheck,pass:true},itemId:'typical',operationIds:['inventory']}])
    assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:arguments_,_meta})).isError,true);
  assert.equal(requests.length,scopeRequests,'invalid scope arguments must not cross the HTTP boundary');
  const graphicsScope={kind:'category_graphics_v1',category:'Plumbing Fixtures',disciplines:['Electrical'],view_types:['FloorPlan','Section','Elevation','ThreeD'],halftone:true,hidden_policy:'exclude_hidden'};
  assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'typical',operationIds:['view-census','read-all-views'],scopeCheck:graphicsScope},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body.scope_check,graphicsScope);
  const noOpaqueIds=await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'plumbing-halftone',scopeCheck:{...graphicsScope,category:'OST_PlumbingFixtures',view_types:['FloorPlan','CeilingPlan','EngineeringPlan','Section','Elevation','ThreeD']}},_meta});
  assert.notEqual(noOpaqueIds.isError,true,'retained49 second request must reach host evidence selection without opaque operation IDs');
  assert.equal(requests.at(-1).body.operation_ids,undefined);
  const graphicsRequests=requests.length;
  for(const scope of [{...graphicsScope,pass:true},{...graphicsScope,view_ids:[123]},{...graphicsScope,view_types:['DrawingSheet']},{...graphicsScope,halftone:'true'},{...graphicsScope,hidden_policy:'verified_unchanged'}])
    assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'typical',operationIds:['view-census'],scopeCheck:scope},_meta})).isError,true);
  assert.equal(requests.length,graphicsRequests,'graphics selectors cannot claim a pass or drop census views at the MCP boundary');
  const visibilityScope={kind:'category_visibility_v1',category:'OST_DataDevices',disciplines:['Electrical'],view_types:['FloorPlan'],hidden:true,sheet_ids:[1661139]};
  for(const hidden of [true,false]){
    assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'data',scopeCheck:{...visibilityScope,hidden}},_meta})).isError,true);
    assert.deepEqual(requests.at(-1).body.scope_check,{...visibilityScope,hidden});
    assert.equal(requests.at(-1).body.operation_ids,undefined,'Host selects fresh references without agent-supplied operation IDs');
  }
  const visibilityRequests=requests.length;
  for(const scope of [{...visibilityScope,pass:true},{...visibilityScope,view_ids:[1]},{...visibilityScope,hidden:'true'},
    {...visibilityScope,sheet_ids:[]},{...visibilityScope,sheet_ids:[0]},{...visibilityScope,view_types:['DrawingSheet']},
    {...visibilityScope,sheet_ids:[1661139,1661139]},{...visibilityScope,category:'OST_bad token'}])
    assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'data',scopeCheck:scope},_meta})).isError,true);
  assert.equal(requests.length,visibilityRequests,'Invalid visibility claims/subset shortcuts never reach HTTP');
  const familyScope={kind:'family_static_text_v1',category:'OST_TitleBlocks',expected_text:'Example firm\nExample address'};
  assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'firm',scopeCheck:familyScope},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body.scope_check,familyScope);assert.equal(requests.at(-1).body.operation_ids,undefined);
  const familyRequests=requests.length;
  for(const scope of [{...familyScope,verified:true},{...familyScope,type_ids:[1]},{...familyScope,instance_ids:[1]},
    {...familyScope,expected_count:26},{...familyScope,expected_text:''},{...familyScope,expected_text:'x\0'}])
    assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'check_scope',itemId:'firm',scopeCheck:scope},_meta})).isError,true);
  assert.equal(requests.length,familyRequests,'Actor subset/pass claims never reach the family scope HTTP boundary');
  requests.splice(0,requests.length);
  const items = [{ itemId: "room_a_supply", description: "Supply branch in first room", sourceBasis: "Source plan, first room" },
    { itemId: "room_b_supply", description: "Supply branch in second room", sourceBasis: "Source plan, second room" }];
  const declared = await client.callTool({ name: "operator_manage_work_plan", arguments: { action: "declare", items, assumptions: ["Elevation inferred from context"] }, _meta });
  assert.notEqual(declared.isError, true);
  assert.deepEqual(requests[0], { path: "/api/assignments/v2/work-plan", body: {
    assignment_id: binding.assignment_id, run_id: binding.run_id, session_id: binding.session_id, generation: 1,
    action: "declare", declaration: { items: items.map(item => ({ item_id: item.itemId, description: item.description, source_basis: item.sourceBasis })), assumptions: ["Elevation inferred from context"] }
  } });
  for (const args of [{ action: "declare" }, { action: "complete" }, { action: "complete", operationIds: [] },
    { action: "status", items }, { action: "delete", itemId: "room_b_supply" }, { action: "declare", items: [{ ...items[0], itemId: "../bad" }] }]) {
    assert.equal((await client.callTool({ name: "operator_manage_work_plan", arguments: args, _meta })).isError, true);
  }
  assert.equal((await client.callTool({ name: "operator_manage_work_plan", arguments: { action: "status" } })).isError, true);
  assert.equal(requests.length, 1);
  assert.notEqual((await client.callTool({ name: "operator_manage_work_plan", arguments: { action: "complete", itemId: "room_a_supply", operationIds: ["native-op-a"] }, _meta })).isError, true);
  assert.deepEqual(requests[1].body.operation_ids, ["native-op-a"]);
  assert.notEqual((await client.callTool({ name: "operator_manage_work_plan", arguments: { action: "status", start: 8, operationStart: 16, assumptionStart: 2 }, _meta })).isError, true);
  const qc={itemId:"room_qc",kind:"inspection",dependsOn:["room_a_supply","room_b_supply"],description:"Inspect completed branches",sourceBasis:"Drawing connectivity"};
  assert.notEqual((await client.callTool({name:"operator_manage_work_plan",arguments:{action:"declare",items:[qc]},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body.declaration.items[0],{item_id:qc.itemId,kind:qc.kind,depends_on:qc.dependsOn,description:qc.description,source_basis:qc.sourceBasis});
  const checked={itemId:'checked',description:'Return checked PDF',sourceBasis:'Attached redlines',artifact:{role:'checked-markup',sourceSha256:'e'.repeat(64)}};
  assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'declare',items:[checked]},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body.declaration.items[0].artifact,{role:'checked-markup',source_sha256:'e'.repeat(64)});
  const beforeBadArtifact=requests.length;
  for(const artifact of [{...checked.artifact,verified:true},{...checked.artifact,sourceSha256:'missing'},{...checked.artifact,role:'email-sent'}])
    assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'declare',items:[{...checked,artifact}]},_meta})).isError,true);
  assert.equal(requests.length,beforeBadArtifact,'Model artifact declarations cannot transport host proof or Send authority');
  for (const extra of [{ inspection: { target_ids: ["element_id:42"] } }, { verified: true }, { native_payload: { ok: true } }]) {
    await client.callTool({ name: "operator_manage_work_plan", arguments: {
      action: "complete", itemId: "tag_review", operationIds: ["retained-summary", "retained-loaded-family"], ...extra }, _meta });
    const body = requests.at(-1).body;
    for (const key of ["inspection", "verified", "native_payload"]) assert.equal(body[key], undefined,
      "SDK-stripped actor claims cannot be forwarded as authoritative inspection proof");
    assert.deepEqual(body.operation_ids, ["retained-summary", "retained-loaded-family"]);
  }
  assert.notEqual((await client.callTool({ name: "operator_manage_work_plan", arguments: {
    action: "complete", itemId: "tag_review", operationIds: ["retained-summary", "retained-loaded-family"] }, _meta })).isError, true);
  assert.deepEqual(requests.at(-1).body.operation_ids, ["retained-summary", "retained-loaded-family"]);
  const checkpoint = { claimed_completed: ["Drafted visible routes"], remaining_work: ["Independent grade pending"], uncertainties: ["Unknown drawing elevation"] };
  assert.notEqual((await client.callTool({ name: "operator_manage_work_plan", arguments: { action: "propose_completion", completionProposal: checkpoint }, _meta })).isError, true);
  assert.deepEqual(requests.at(-1).body, { assignment_id: binding.assignment_id, run_id: binding.run_id, session_id: binding.session_id, generation: 1,
    action: "propose_completion", completion_proposal: checkpoint });
  const presentation={...checkpoint,user_facing_text:'Review the saved routes; the drawing elevation still needs an engineering decision.'};
  const proposalSchema=(workPlanTool.inputSchema.properties as any).completionProposal;
  assert.equal(proposalSchema.properties.user_facing_text.maxLength,8000);
  assert(!proposalSchema.required.includes('user_facing_text'),'legacy reports remain valid');
  assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'propose_completion',completionProposal:presentation},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body.completion_proposal,presentation);
  assert.equal(requests.at(-1).body.verified,undefined,'presentation never manufactures native proof');
  const presentationRequests=requests.length;
  for(const invalid of ['', 'x'.repeat(8001),42,{text:'No authority'}])
    assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'propose_completion',completionProposal:{...checkpoint,user_facing_text:invalid}},_meta})).isError,true);
  assert.equal(requests.length,presentationRequests,'malformed presentation never reaches the host');
  const followup = { command_id: "split-scope", item_id: "followup:2:remaining_work:0", expected_version: 2,
    disposition: "superseded", reason: "The unresolved clause is retained separately.",
    replacements: [{ kind: "remaining_work", text: "Confirm the exterior devices." }] };
  assert.notEqual((await client.callTool({ name: "operator_manage_work_plan", arguments: { action: "update_followup", followup }, _meta })).isError, true);
  assert.deepEqual(requests.at(-1).body, { assignment_id: binding.assignment_id, run_id: binding.run_id, session_id: binding.session_id, generation: 1,
    action: "update_followup", followup });
  assert.notEqual((await client.callTool({ name: "operator_manage_work_plan", arguments: { action: "status", followupStart: 8 }, _meta })).isError, true);
  assert.equal(requests.at(-1).body.followup_start, 8);
  const followupCount = requests.length;
  for (const args of [{ action: "update_followup" }, { action: "status", followup }, { action: "update_followup", followup, completionProposal: checkpoint },
    { action: "update_followup", followup: { ...followup, expected_version: 0 } },
    { action: "update_followup", followup: { ...followup, verified: true } },
    { action: "update_followup", followup: { ...followup, replacements: [{ kind: "remaining_work", text: "x".repeat(1001) }] } },
    { action: "update_followup", followup: { ...followup, replacements: Array(9).fill({ kind: "remaining_work", text: "Unresolved" }) } },
    { action: "status", followupStart: -1 }])
    assert.equal((await client.callTool({ name: "operator_manage_work_plan", arguments: args, _meta })).isError, true);
  assert.equal((await client.callTool({ name: "operator_manage_work_plan", arguments: { action: "update_followup", followup } })).isError, true);
  assert.equal(requests.length, followupCount, "invalid followups must not reach HTTP or obtain an untrusted binding");
  const count = requests.length;
  for (const args of [{ action: "propose_completion" }, { action: "status", completionProposal: checkpoint },
    { action: "propose_completion", completionProposal: { ...checkpoint, uncertainties: ["x".repeat(1001)] } },
    { action: "propose_completion", completionProposal: checkpoint, items },
    { action: "propose_completion", completionProposal: { ...checkpoint, execution_policy: "local_advisory_v1" } }])
    assert.equal((await client.callTool({ name: "operator_manage_work_plan", arguments: args, _meta })).isError, true);
  assert.equal(requests.length, count, "invalid proposals must not reach the backend");
  assert.deepEqual(requests[2].body, { assignment_id: binding.assignment_id, run_id: binding.run_id, session_id: binding.session_id,
    generation: 1, action: "status", start: 8, operation_start: 16, assumption_start: 2 });
  const locationHint={status:"candidate",reason:"Located mark on full sheet; recheck model address before editing.",
    source:{attachment_id:"binder",filename:"drawings.pdf",sha256:"a".repeat(64),page:4,page_count:26,sheet_label:"E010",region:{min_u:.48,min_v:.6,max_u:.76,max_v:.727}},
    native:{document_fingerprint:"document-a",view_id:1661139,view_name:"CONCEPTUAL POWER DISTRIBUTION",sheet_number:"E010"}};
  assert.notEqual((await client.callTool({name:"operator_manage_work_plan",arguments:{action:"locate",itemId:"room_a_supply",locationHint},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body,{assignment_id:binding.assignment_id,run_id:binding.run_id,session_id:binding.session_id,generation:1,
    action:"locate",item_id:"room_a_supply",location_hint:locationHint});
  const drafting={pass:'geometry',stage:'drafted',element_ids:[42,43],read_operation_ids:[],
    next_action:'Read the outlet and compare its reference crop.',remaining:'Outlet connection and size label.'};
  assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'locate',itemId:'room_a_supply',locationHint:{...locationHint,drafting}},_meta})).isError,true);
  assert.deepEqual(requests.at(-1).body.location_hint.drafting,drafting,'Existing authenticated locate path carries the drafting record.');
  const reusedHint={status:'candidate',reason:'Check the next pass in this retained area.',drafting};
  assert.notEqual((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'locate',itemId:'room_a_supply',reuseLocation:true,locationHint:reusedHint},_meta})).isError,true);
  assert.equal(requests.at(-1).body.reuse_location,true);
  assert.deepEqual(requests.at(-1).body.location_hint,reusedHint);
  const beforeInvalidReuse=requests.length;
  for(const args of [{action:'status',reuseLocation:true},{action:'locate',itemId:'room_a_supply',reuseLocation:true,locationHint}]){
    assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:args,_meta})).isError,true);
  }
  assert.equal(requests.length,beforeInvalidReuse);
  const draftCount=requests.length;
  for(const invalid of [{...drafting,pass:'all'},{...drafting,stage:'complete'},{...drafting,host_certified:true},{...drafting,element_ids:[-1]}])
    assert.equal((await client.callTool({name:'operator_manage_work_plan',arguments:{action:'locate',itemId:'room_a_supply',locationHint:{...locationHint,drafting:invalid}},_meta})).isError,true);
  assert.equal(requests.length,draftCount);
  const locationCount=requests.length;
  for(const args of [{action:"locate",itemId:"room_a_supply"},{action:"locate",locationHint},
    {action:"status",locationHint},{action:"locate",itemId:"room_a_supply",locationHint,operationIds:["native-op-a"]},
    {action:"locate",itemId:"room_a_supply",locationHint:{...locationHint,verified:true}},
    {action:"locate",itemId:"room_a_supply",locationHint:{...locationHint,source:{...locationHint.source,page:27}}},
    {action:"locate",itemId:"room_a_supply",locationHint:{...locationHint,source:{...locationHint.source,region:{min_u:.8,min_v:.6,max_u:.7,max_v:.8}}}},
    {action:"locate",itemId:"room_a_supply",locationHint:{status:"candidate",reason:"No address"}},
    {action:"locate",itemId:"room_a_supply",locationHint:{...locationHint,native:{...locationHint.native,view_id:0}}}])
    assert.equal((await client.callTool({name:"operator_manage_work_plan",arguments:args,_meta})).isError,true);
  assert.equal((await client.callTool({name:"operator_manage_work_plan",arguments:{action:"locate",itemId:"room_a_supply",locationHint}})).isError,true);
  const extraLocation = await client.callTool({name:"operator_manage_work_plan",
    arguments:{action:"complete",itemId:"room_a_supply",operationIds:["native-op-a"],locationHint},_meta});
  assert.equal(extraLocation.isError,true);
  assert.match(JSON.stringify(extraLocation.content),/locationHint is only for locate.*complete with itemId.*operationIds only.*Do not repeat model edits/);
  assert.equal(requests.length,locationCount,"invalid or unbound locations must not reach HTTP");
  const invalidRead='opv2_'+'b'.repeat(64),goodRead='opv2_'+'a'.repeat(64);
  inspectionError=`work_plan_inspection_incomplete_native_read: Rejected operationIds[1] (${invalidRead}). The retained find-text-notes request lacks an exact elementIds array. Every cited read must qualify. Adding a valid read does not repair a rejected citation.`;
  const rejected=await client.callTool({name:'operator_manage_work_plan',arguments:{action:'complete',itemId:'native-preservation',operationIds:[goodRead,invalidRead]},_meta});
  assert.equal(rejected.isError,true);
  assert(JSON.stringify(rejected.content).includes(inspectionError),'model-visible error preserves the offending operation and corrective explanation');
  assert.deepEqual(requests.at(-1).body.operation_ids,[goodRead,invalidRead],'transport does not silently drop a rejected citation');
  assert.equal(requests.length,locationCount+1,'a rejected inspection does not auto-retry, reread or complete');
});
