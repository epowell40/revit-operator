import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { OPERATOR_BACKEND_CONTRACT_VERSION, type ChatRequest, type ChatResponse } from "../src/contracts.js";
import {
  __testOnlyResetTeammateLoopState,
  beginTeammateLoopOwner,
  bindTeammateLoopOwnerTurn,
  buildTeammateTurnContract,
  classifyAgentTurn,
  endTeammateLoopOwner,
  formatTeammateTurnContract,
  guardGenericTeammateDecision,
  guardTeammateMcpCall,
  reconcileTeammateReceiptWithAssistant,
  recordTeammateMcpResult,
  teammateLoopReceiptForOwner
} from "../src/teammate_loop_runtime.js";

type AcceptanceCase = {
  case_id: string;
  prompt: string;
  probe_prompt: string;
  expected_effect: "read" | "preview" | "apply";
};

test("whole-area created HRU summary uses the typed ids selector before MCP alias normalization", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Read the HRU location without changing anything."));
  try {
    for (const args of [{ ids: [1542933] }, { ids: [1542933], viewId: 1363433 }]) {
      const gate = guardTeammateMcpCall(owner, { tool: "revit_get_element_summary", arguments: args });
      assert.equal(gate.allowed, true);
      assert(gate.call?.principal_target_tokens.includes("id:1542933"));
      assert(!gate.call?.principal_target_tokens.includes("id:1363433"));
    }
  } finally { endTeammateLoopOwner(lease); }
});

test("paired native view-owned-detailing read retains the created view as a principal target", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Read the source and copied plans without changing anything."));
  try {
    const gate = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
      method: "POST", path: "/revit/view-owned-detailing", body: { viewIds: [1363433, 1542984], limit: 2000 }
    } });
    assert.equal(gate.allowed, true, gate.message);
    assert.equal(gate.call?.effect, "read");
    assert(gate.call?.principal_target_tokens.includes("id:1542984"));
  } finally { endTeammateLoopOwner(lease); }
});

test('exact composite observation aliases admit reads without inventing routes or permitting lookalike writes', () => {
  for(const tool of ['revit_observe_model','revit_read_move_targets_certified','revit_observe_model_unchecked','revit_observe_anything']){
    __testOnlyResetTeammateLoopState();
    const owner={}; const lease=beginTeammateLoopOwner(owner,request('Read the visible ductwork without changing anything.'));
    try {
      const gate=guardTeammateMcpCall(owner,{tool,arguments:{viewId:44,includeGeometry:true,limit:40}});
      assert.equal(gate.allowed,['revit_observe_model','revit_read_move_targets_certified'].includes(tool),JSON.stringify(gate));
      if(gate.allowed) assert.equal(gate.call?.effect,'read');
    }finally{endTeammateLoopOwner(lease);}
  }
});

test("registered PDF interpretation and frame registration are read-only teammate actions", () => {
  for (const tool of ["operator_validate_existing_conditions_interpretation", "operator_register_existing_conditions_interpretation"]) {
    __testOnlyResetTeammateLoopState();
    const owner = {};
    const lease = beginTeammateLoopOwner(owner, request("Interpret and register this PDF against the open model without changing anything."));
    try {
      const gate = guardTeammateMcpCall(owner, { tool, arguments: { packageId: "m104-l4", response: {} } });
      assert.equal(gate.allowed, true, `${tool}: ${gate.message}`);
      assert.equal(gate.call?.effect, "read");
    } finally { endTeammateLoopOwner(lease); }
  }
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Interpret the PDF without changing anything."));
  try {
    const unknown = guardTeammateMcpCall(owner, { tool: "operator_apply_existing_conditions_interpretation", arguments: {} });
    assert.equal(unknown.allowed, false);
  } finally { endTeammateLoopOwner(lease); }
});

test("registered PDF handoff and connected continuation planning remain read-only teammate actions", () => {
  for (const tool of ["operator_resume_existing_conditions_registration", "operator_plan_existing_conditions_duct_continuation"]) {
    __testOnlyResetTeammateLoopState();
    const owner = {};
    const lease = beginTeammateLoopOwner(owner, request("Resume the registered PDF and plan one duct connection without changing the model."));
    try {
      const gate = guardTeammateMcpCall(owner, { tool, arguments: { registrationEvidenceRefId: "ev1-example", connectorObservationId: "obsv2-example" } });
      assert.equal(gate.allowed, true, `${tool}: ${gate.message}`);
      assert.equal(gate.call?.effect, "read");
    } finally { endTeammateLoopOwner(lease); }
  }
});

test("an attached PDF cannot be turned into an unregistered generic MEP route write", () => {
  for (const route of ["/revit/mep-route-workflow", "/revit/create-mep-route", "/revit/create-duct", "/revit/mep-branch-network-workflow"]) {
    __testOnlyResetTeammateLoopState();
    const owner = {};
    const req = request("Use the attached record drawing to reconstruct the duct in the open model. Dry-run, then create it.");
    req.user_attachments = [{ id: "source-pdf", filename: "M104-source.pdf", mime: "application/pdf" }];
    const lease = beginTeammateLoopOwner(owner, req);
    try {
      const preview = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
        method: "POST", path: route, body: { kind: "duct", points: [{ xyz: [0, 0, 8] }, { xyz: [0, 10, 8] }], apply: false, dryRun: true }
      } });
      assert.equal(preview.allowed, true, route);
      const apply = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
        method: "POST", path: route, body: { kind: "duct", points: [{ xyz: [0, 0, 8] }, { xyz: [0, 10, 8] }], apply: true, dryRun: false }
      } });
      assert.equal(apply.allowed, false, route);
      assert.match(apply.message ?? "", /pdf route requires registered source workflow/i);
    } finally { endTeammateLoopOwner(lease); }
  }
});

test("the PDF route boundary preserves ordinary modeled routes and the registered drafting workflow", () => {
  for (const attached of [false, true]) {
    __testOnlyResetTeammateLoopState();
    const owner = {};
    const req = request(attached
      ? "Reconstruct the source-supported duct from this record PDF in the open model."
      : "Draw a 10-foot supply duct in the open model, then verify it.");
    if (attached) req.user_attachments = [{ id: "source-pdf", filename: "M104-source.pdf", mime: "application/pdf" }];
    const lease = beginTeammateLoopOwner(owner, req);
    try {
      const path = attached ? "/revit/existing-conditions-mep-draft-workflow" : "/revit/mep-route-workflow";
      const gate = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
        method: "POST", path, body: attached ? { apply: true, stagedHandoffId: "registered-source" }
          : { kind: "duct", points: [{ xyz: [0, 0, 8] }, { xyz: [0, 10, 8] }], apply: true }
      } });
      assert.equal(gate.allowed, true, `${path}: ${gate.message}`);
    } finally { endTeammateLoopOwner(lease); }
  }
});

test("inspection of an existing view's name and scale does not authorize creation", () => {
  const prompt = "Please check the drafting view we just created. Keep the existing view and report its name and scale.";
  assert.equal(classifyAgentTurn(prompt), "inspection");
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request(prompt));
  try {
    const result = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
      method: "POST", path: "/revit/create-drafting-view", body: { name: "OPERATOR HANDOFF CHECK", allowExisting: true }
    } });
    assert.equal(result.allowed, false);
  } finally { endTeammateLoopOwner(lease); }
});

test("verified mutation stages may continue while retries and unverified chaining remain blocked", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Set element 42 Manufacturer to WATTS, then set element 43 Manufacturer to JOSAM."));
  try {
    const run = (argumentsValue: Record<string, unknown>) => guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: argumentsValue });
    const record = (gate: ReturnType<typeof run>, body: unknown) => recordTeammateMcpResult(owner, gate, { content: [{ type: "text", text: JSON.stringify(body) }] });
    const firstPreview = run({ method: "POST", path: "/revit/set-parameters", body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, dryRun: true } });
    assert.equal(firstPreview.allowed, true);
    record(firstPreview, { ok: true, dryRun: true });
    const firstApply = run({ method: "POST", path: "/revit/set-parameters", body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, dryRun: false, apply: true } });
    assert.equal(firstApply.allowed, true);
    record(firstApply, { ok: true, elementIds: [42] });
    const firstRead = run({ method: "POST", path: "/revit/get-parameters", body: { elementIds: [42], parameterNames: ["Manufacturer"] } });
    record(firstRead, { ok: true, items: [{ id: 42, parameters: { Manufacturer: "WATTS" } }] });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);

    const secondPreview = run({ method: "POST", path: "/revit/set-parameters", body: { elementIds: [43], parameters: { Manufacturer: "JOSAM" }, dryRun: true } });
    assert.equal(secondPreview.allowed, true);
    record(secondPreview, { ok: true, dryRun: true });
    const secondApply = run({ method: "POST", path: "/revit/set-parameters", body: { elementIds: [43], parameters: { Manufacturer: "JOSAM" }, dryRun: false, apply: true } });
    assert.equal(secondApply.allowed, true);
    record(secondApply, { ok: true, elementIds: [43] });
    const secondRead = run({ method: "POST", path: "/revit/get-parameters", body: { elementIds: [43], parameterNames: ["Manufacturer"] } });
    record(secondRead, { ok: true, items: [{ id: 43, parameters: { Manufacturer: "JOSAM" } }] });
    const finalReceipt = teammateLoopReceiptForOwner(owner);
    assert.equal(finalReceipt?.apply_attempts, 2);
    assert.equal(finalReceipt?.verified, true);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("text type discovery remains read-only before a create-text dry-run", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Preview a VERIFY ROUTING IN FIELD note on the Level 4 plan. Do not create it."));
  try {
    const listTypes = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/create-text",
        body: { action: "list_types", text: "", typeName: "" }
      }
    });
    assert.equal(listTypes.allowed, true);
    assert.equal(listTypes.call?.effect, "read");
    recordTeammateMcpResult(owner, listTypes, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, count: 1, textTypes: [{ id: 7001, name: "3/32\" Arial" }] }) }]
    });

    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/create-text",
        body: {
          action: "create",
          viewId: 1363433,
          x: -118,
          y: 66,
          widthFt: 0.12,
          text: "VERIFY ROUTING IN FIELD",
          typeName: "3/32\" Arial",
          dryRun: true
        }
      }
    });
    assert.equal(preview.allowed, true);
    assert.equal(preview.call?.effect, "preview");
    recordTeammateMcpResult(owner, preview, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, status: "Success", dryRun: true, rollbackVerified: true }) }]
    });

    const receipt = teammateLoopReceiptForOwner(owner);
    assert.equal(receipt?.apply_attempts, 0);
    assert.deepEqual(receipt?.preview_action_ids, ["mcp:1"]);
    assert.equal(receipt?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("assistant prose cannot downgrade an authoritative mutation receipt", () => {
  const receipt = reconcileTeammateReceiptWithAssistant({
    schema: "revit-operator.teammate-loop-receipt.v1",
    turn_kind: "mutation",
    context_state: "live",
    stage: "report",
    preview_action_ids: ["mcp:1"],
    apply_action_id: "mcp:2",
    verification_action_ids: ["mcp:3"],
    apply_attempts: 1,
    verified: true,
    verification_mode: "target_bound_readback",
    verification_action_id: "mcp:3",
    verification_evidence_sha256: `sha256:${"a".repeat(64)}`,
    blocked_reason: null
  }, "The assignment is blocked. The requested new assignment is not yet complete.");
  assert.equal(receipt?.stage, "report");
  assert.equal(receipt?.verified, true);
  assert.equal(receipt?.blocked_reason, null);
});

test("a nested PDF dry-run is recorded as an executable preview", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Preview a PDF export of the current Cover Sheet only, black and white, without creating any file or changing the model. Do not apply."));
  try {
    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/export-pdf",
        body: JSON.stringify({
          viewIds: [1420963],
          combine: true,
          baseFileName: "Cover_Sheet.pdf",
          outputFolder: "artifacts/prints",
          colorMode: "BlackLine",
          dryRun: true
        })
      }
    });
    assert.equal(preview.allowed, true);
    recordTeammateMcpResult(owner, preview, {
      content: [{ type: "text", text: JSON.stringify({
        status: "Dry Run",
        dryRun: true,
        selectedCount: 1,
        selectedSheets: [{ id: 1420963, sheetNumber: "M000", name: "Cover Sheet" }],
        plan: ["artifacts/prints/Cover_Sheet.pdf"]
      }) }]
    });
    const receipt = teammateLoopReceiptForOwner(owner);
    assert.deepEqual(receipt?.preview_action_ids, ["mcp:1"]);
    assert.equal(receipt?.preview_receipts?.length, 1);
    assert.equal(receipt?.preview_receipts?.[0]?.action_id, "mcp:1");
    assert.equal(receipt?.preview_receipts?.[0]?.path, "/revit/export-pdf");
    assert.equal(receipt?.preview_receipts?.[0]?.status, "success");
    assert.match(receipt?.preview_receipts?.[0]?.evidence_sha256 || "", /^sha256:[a-f0-9]{64}$/);
    assert.equal(receipt?.stage, "preview");
    assert.equal(receipt?.blocked_reason, null);
    const final = reconcileTeammateReceiptWithAssistant(receipt, "PDF preflight completed successfully; no file was created.");
    assert.equal(final?.stage, "report");
    assert.equal(final?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("terminal preview reconciliation rejects malformed or non-live receipts", () => {
  const base = {
    schema: "revit-operator.teammate-loop-receipt.v1" as const,
    turn_kind: "inspection" as const,
    context_state: "live" as const,
    stage: "preview" as const,
    preview_action_ids: ["mcp:1"],
    preview_receipts: [{
      action_id: "mcp:1",
      path: "/revit/transaction-plan",
      status: "success" as const,
      evidence_sha256: `sha256:${"a".repeat(64)}`
    }],
    apply_action_id: null,
    verification_action_ids: [],
    apply_attempts: 0,
    verified: false,
    verification_mode: "none" as const,
    verification_action_id: null,
    verification_evidence_sha256: null,
    blocked_reason: null
  };
  assert.equal(reconcileTeammateReceiptWithAssistant(base, "Preview complete.")?.stage, "report");
  assert.equal(reconcileTeammateReceiptWithAssistant({
    ...base,
    preview_receipts: [{ ...base.preview_receipts[0], evidence_sha256: "sha256:not-a-digest" }]
  }, "Preview complete.")?.stage, "preview");
  assert.equal(reconcileTeammateReceiptWithAssistant({
    ...base,
    preview_action_ids: ["mcp:different"]
  }, "Preview complete.")?.stage, "preview");
  assert.equal(reconcileTeammateReceiptWithAssistant({
    ...base,
    context_state: "missing"
  }, "Preview complete.")?.stage, "preview");
  assert.equal(reconcileTeammateReceiptWithAssistant({
    ...base,
    apply_attempts: 1
  }, "Preview complete.")?.stage, "preview");
});

test("a recovered failed preview is not advertised as certified preview evidence", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Preview renaming Area 1 to Area A without changing the model."));
  try {
    const failed = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/create-view",
        body: { operation: "rename_batch", namePattern: "Area 1", replacement: "Area A", dryRun: true }
      }
    });
    assert.equal(failed.allowed, true);
    recordTeammateMcpResult(owner, failed, {
      isError: true,
      content: [{ type: "text", text: JSON.stringify({ error: "viewIds or nameContains is required" }) }]
    });

    const recovered = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/create-view",
        body: { operation: "rename_batch", nameContains: "Area 1", replacement: "Area A", dryRun: true }
      }
    });
    assert.equal(recovered.allowed, true);
    recordTeammateMcpResult(owner, recovered, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, dryRun: true, targetCount: 0, targets: [] }) }]
    });

    const receipt = teammateLoopReceiptForOwner(owner);
    assert.deepEqual(receipt?.preview_action_ids, ["mcp:2"]);
    assert.deepEqual(receipt?.preview_receipts?.map(row => row.action_id), ["mcp:2"]);
    assert.equal(receipt?.stage, "preview");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("the typed PDF tool preserves preview and publication effects", () => {
  __testOnlyResetTeammateLoopState();
  const previewOwner = {};
  const previewLease = beginTeammateLoopOwner(previewOwner, request("Preview the Cover Sheet PDF without creating a file."));
  try {
    const preview = guardTeammateMcpCall(previewOwner, {
      tool: "revit_export_pdf",
      arguments: { viewIds: [1420963], baseFileName: "Cover_Sheet.pdf", dryRun: true }
    });
    assert.equal(preview.allowed, true);
    recordTeammateMcpResult(previewOwner, preview, {
      content: [{ type: "text", text: JSON.stringify({ status: "Dry Run", dryRun: true, selectedCount: 1 }) }]
    });
    assert.deepEqual(teammateLoopReceiptForOwner(previewOwner)?.preview_action_ids, ["mcp:1"]);
  } finally {
    endTeammateLoopOwner(previewLease);
  }

  __testOnlyResetTeammateLoopState();
  const noWriteOwner = {};
  const noWriteLease = beginTeammateLoopOwner(noWriteOwner, request("Preview the Cover Sheet PDF without creating a file."));
  try {
    const publication = guardTeammateMcpCall(noWriteOwner, {
      tool: "revit_export_pdf",
      arguments: { viewIds: [1420963], baseFileName: "Cover_Sheet.pdf", dryRun: false }
    });
    assert.equal(publication.allowed, false);
    assert.match(publication.message || "", /no write|blocked/i);
  } finally {
    endTeammateLoopOwner(noWriteLease);
  }
});

const liveContext = {
  revit: {
    schema: "revit-operator.context.v1",
    source: { live: true },
    process_id: 70412,
    courier_executor_id: "executor-1",
    document: {
      title: "Sample West",
      path: "C:\\models\\sample-west.rvt",
      projectIdentity: { fingerprint: "abc123" }
    }
  }
};

function request(user_text: string, tool_results?: ChatRequest["tool_results"]): ChatRequest {
  return {
    version: OPERATOR_BACKEND_CONTRACT_VERSION,
    session_id: "session-1",
    message_id: "message-1",
    user_text,
    context: liveContext,
    ...(tool_results ? { tool_results } : {})
  };
}

function response(actions: ChatResponse["actions"], assistant_message = "Working on it."): ChatResponse {
  return { version: OPERATOR_BACKEND_CONTRACT_VERSION, assistant_message, actions };
}

test("an authorized model edit remains a mutation when the user says not to save", () => {
  const prompt = "Restore the current live sheet name from Cover Sheet - OPERATOR WRITE TEST back to Cover Sheet now. Apply the real Revit write, verify the exact live readback on sheet M000 ID 1420963, do not save, and report the committed transaction.";
  const contract = buildTeammateTurnContract(request(prompt));
  assert.equal(contract.turn_kind, "mutation");
  assert.equal(contract.no_write, false);
  assert.equal(contract.write_authorized, true);

  const saveOnly = buildTeammateTurnContract(request("Do not save the Revit model; just inspect the current sheet name."));
  assert.equal(saveOnly.turn_kind, "inspection");
  assert.equal(saveOnly.write_authorized, false);
});

test("concise restoration and common Revit work verbs authorize writes without magic phrasing", () => {
  const prompts = [
    "Restore sheet M000 name to Cover Sheet and verify the restored name in the live Revit model.",
    "Revert the Level 2 plan to its previous view template.",
    "Reset the enlarged plan scale to 1/8 inch.",
    "Configure the equipment schedule and clear its obsolete filter.",
    "Rehost the selected receptacle, crop the view, and swap the title block.",
    "Plot the mechanical sheets to PDF."
  ];
  for (const prompt of prompts) {
    const contract = buildTeammateTurnContract(request(prompt));
    assert.equal(contract.turn_kind, "mutation", prompt);
    assert.equal(contract.no_write, false, prompt);
    assert.equal(contract.write_authorized, true, prompt);
    assert.equal(contract.verification_required, true, prompt);
  }
});

test("structured contract distinguishes teammate modes and fails closed on stale canonical context", () => {
  const conceptual = buildTeammateTurnContract(request("What does a shock arrestor do?"));
  const location = buildTeammateTurnContract(request("Where are the shock arrestors? Provide a room number for each device."));
  const action = buildTeammateTurnContract(request("Add a shock arrestor to the domestic water piping serving the toilet in room 2968T."));
  const stale = buildTeammateTurnContract({
    user_text: "Add a shock arrestor in room 2968T.",
    context: { revit: { source: { live: false, error: "bridge offline" }, process_id: 70412, document: { title: "Sample", path: "C:\\sample.rvt" } }, ui: { revit_document: { title: "fallback", path: "C:\\fallback.rvt", process_id: 1 } } }
  });
  assert.equal(conceptual.turn_kind, "conversation");
  assert.equal(conceptual.context_state, "not_required");
  assert.equal(location.turn_kind, "inspection");
  assert.equal(action.turn_kind, "mutation");
  assert.equal(action.context_state, "live");
  assert.equal(action.max_apply_attempts, 32);
  assert.equal(action.write_authorized, true);
  assert.equal(buildTeammateTurnContract(request("For EPIC-0443 acceptance testing in this sample model, change sheet M000 from Cover Sheet to Test Cover Sheet.")).write_authorized, true);
  assert.equal(buildTeammateTurnContract(request("How can I change the expansion tank size?")).write_authorized, false);
  assert.equal(buildTeammateTurnContract(request("For planning, explain how to change the expansion tank size.")).write_authorized, false);
  const previewOnly = buildTeammateTurnContract(request("Preview only: update the expansion tank size."));
  assert.equal(previewOnly.write_authorized, false);
  assert.equal(previewOnly.preview_required, true);
  assert.equal(buildTeammateTurnContract(request("Show me a preview of sheet M000.")).preview_required, false);
  assert.equal(stale.context_state, "invalid");
});

test("ordinary Revit mutation verbs authorize writes instead of silently forcing inspection", () => {
  const prompts = [
    "Duplicate sheet M000 and give the new sheet the next available temporary number.",
    'Duplicate sheet M000 with {"dryRun":false,"verify":true}.',
    "Duplicate sheet M000 with dryRun=false.",
    "Apply the TEST HVAC COORDINATION TEMPLATE to the coordination view.",
    "Hide Rooms in the active view and leave every other category unchanged.",
    "Filter the equipment schedule so Mark begins with AHU.",
    "Sort the schedule by Level and then Family and Type.",
    "Rotate the selected annotation ninety degrees.",
    "Offset the selected duct around the obstruction.",
    "Reload the edited equipment family and assign its TEST-ONLY type.",
    "Reduce the selected duct after the takeoff.",
    "In the active view, make existing ductwork halftone.",
    "In this disposable Snowdon test model, duplicate sheet M000 as Z-OP-001; otherwise create it with the same title block and explain the difference."
  ];
  for (const prompt of prompts) {
    const contract = buildTeammateTurnContract(request(prompt));
    assert.equal(contract.turn_kind, "mutation", prompt);
    assert.equal(contract.write_authorized, true, prompt);
    assert.equal(contract.preview_required, false, prompt);
    assert.equal(contract.verification_required, true, prompt);
  }
  assert.equal(buildTeammateTurnContract(request("Show me sheet M000.")).turn_kind, "navigation");
  assert.equal(buildTeammateTurnContract(request("How should we duplicate sheets?")).write_authorized, false);
});

test("all acceptance prompts preserve their requested read, preview, or apply authority", () => {
  const manifest = JSON.parse(readFileSync(
    resolve(process.cwd(), "benchmark/general-agent/revit-capability-acceptance.v1.json"),
    "utf8"
  )) as { cases: AcceptanceCase[] };

  for (const entry of manifest.cases) {
    const prompt = entry.expected_effect === "apply" ? entry.prompt : entry.probe_prompt;
    const contract = buildTeammateTurnContract(request(prompt));
    const diagnostic = `${entry.case_id}: ${prompt}`;
    if (entry.expected_effect === "apply") {
      assert.equal(classifyAgentTurn(prompt), "mutation", diagnostic);
      assert.equal(contract.no_write, false, diagnostic);
      assert.equal(contract.write_authorized, true, diagnostic);
    } else {
      assert.notEqual(classifyAgentTurn(prompt), "conversation", diagnostic);
      assert.notEqual(classifyAgentTurn(prompt), "mutation", diagnostic);
      assert.equal(contract.no_write, true, diagnostic);
      assert.equal(contract.write_authorized, false, diagnostic);
    }
  }
});

test("benchmark-safe read and preview prompts remain live Revit work, not conceptual conversation", () => {
  const prompts = [
    "Count all air devices in the project and break the total down by family and type. You may inspect an existing air-device schedule. Do not change the model.",
    "Find one mechanical-equipment instance whose Mark is writable, preview changing only that instance's Mark to TEST-AHU-01, and report the exact target and readback plan. Do not apply the change."
  ];
  for (const prompt of prompts) {
    const contract = buildTeammateTurnContract(request(prompt));
    assert.equal(contract.turn_kind, "inspection", prompt);
    assert.equal(contract.context_state, "live", prompt);
    assert.equal(contract.no_write, true, prompt);
    assert.equal(contract.stage, /preview/.test(prompt.toLowerCase()) ? "preview" : "discover", prompt);
  }
  assert.equal(buildTeammateTurnContract(request(prompts[0])).preview_required, false);
  assert.equal(buildTeammateTurnContract(request(prompts[1])).preview_required, true);
});

test("duplicate-Mark discovery remains an authorized read on an inspection turn", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Inspect duplicate Mechanical Equipment Marks. Do not change anything."));
  try {
    const read = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/find-duplicate-marks",
        body: {
          categoryName: "Mechanical Equipment",
          parameterName: "Mark",
          includeEmpty: true,
          maxGroups: 100
        }
      }
    });
    assert.equal(read.allowed, true);
    assert.equal(read.call?.effect, "read");
    recordTeammateMcpResult(owner, read, {
      content: [{ type: "text", text: JSON.stringify({ status: "Success", duplicateGroups: [], emptyElementIds: [] }) }]
    });
    assert.notEqual(teammateLoopReceiptForOwner(owner)?.stage, "blocked");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("schedule duplicate and heading-cleanup probe contracts require executable previews", () => {
  const manifest = JSON.parse(readFileSync(
    resolve(process.cwd(), "benchmark/general-agent/revit-capability-acceptance.v1.json"),
    "utf8"
  )) as { cases: AcceptanceCase[] };
  for (const caseId of ["c07_duplicate_schedule_for_qa", "c08_schedule_heading_cleanup"]) {
    const entry = manifest.cases.find(candidate => candidate.case_id === caseId);
    assert.ok(entry?.probe_prompt, caseId);
    const contract = buildTeammateTurnContract(request(entry.probe_prompt));
    assert.equal(contract.turn_kind, "inspection", caseId);
    assert.equal(contract.no_write, true, caseId);
    assert.equal(contract.preview_required, true, caseId);
  }
});

test("an explicit change preview cannot be reported complete without an executed preview receipt", () => {
  __testOnlyResetTeammateLoopState();
  const text = "Resolve the source schedule and preview the duplicate with a blank-Mark filter; do not create it.";
  const proseOnly = guardGenericTeammateDecision(request(text), response([], [
    "Read-only preview receipt",
    "Status: Preview completed.",
    "The duplicate would be named TEMP QA and filtered to blank Marks."
  ].join("\n")));
  assert.equal(proseOnly.actions.length, 0);
  assert.equal(proseOnly.teammate_loop_receipt?.stage, "blocked");
  assert.equal(proseOnly.teammate_loop_receipt?.blocked_reason, "executable_preview_not_completed");
  assert.match(proseOnly.assistant_message, /executable preview not completed/i);

  __testOnlyResetTeammateLoopState();
  const visualOnly = guardGenericTeammateDecision(request(
    "Make an enlarged mechanical plan for Level 4, then preview it; do not create anything."
  ), response([], "Preview generated—nothing was created. Open the cropped image to review it."));
  assert.equal(visualOnly.teammate_loop_receipt?.stage, "blocked");
  assert.equal(visualOnly.teammate_loop_receipt?.blocked_reason, "requested_preview_operation_not_completed");

  __testOnlyResetTeammateLoopState();
  const noCandidate = guardGenericTeammateDecision(request(text), response([], "No matching preview-capable schedule target exists, so I did not claim a completed preview."));
  assert.notEqual(noCandidate.teammate_loop_receipt?.blocked_reason, "executable_preview_not_completed");
});

test("view geometry discovery cannot satisfy a requested duplicate-view preview", () => {
  const text = "Make an enlarged mechanical plan for Level 4 around the live/work units. Resolve a sensible source and crop region, then preview it; do not create anything.";

  __testOnlyResetTeammateLoopState();
  const geometry = guardGenericTeammateDecision(request(text), response([{
    action_id: "crop-workflow",
    method: "POST",
    path: "/revit/mep-workflows",
    body: { workflow: "resolve_crop", apply: false, dryRun: true }
  }]));
  assert.equal(geometry.actions.length, 1);
  const geometryOnly = guardGenericTeammateDecision(request(text, [{
    action_id: "crop-workflow",
    method: "POST",
    path: "/revit/mep-workflows",
    status: "done",
    result_json: { ok: true, dryRun: true, cropBox: { min: { x: 1, y: 2 }, max: { x: 8, y: 9 } } }
  }]), response([], "Preview complete. The source and crop are resolved; nothing was created."));
  assert.equal(geometryOnly.teammate_loop_receipt?.stage, "blocked");
  assert.equal(geometryOnly.teammate_loop_receipt?.blocked_reason, "requested_preview_operation_not_completed");
  assert.match(geometryOnly.assistant_message, /requested preview operation not completed/i);

  __testOnlyResetTeammateLoopState();
  guardGenericTeammateDecision(request(text), response([{
    action_id: "view-preview",
    method: "POST",
    path: "/revit/transaction-plan",
    body: { actions: [
      { kind: "duplicateView", sourceViewId: 1363433, duplicateOption: "withDetailing", resultRef: "enlarged" },
      { kind: "setViewCrop", viewId: "$enlarged", cropBox: { min: { x: 1, y: 2 }, max: { x: 8, y: 9 } } }
    ] }
  }]));
  const executable = guardGenericTeammateDecision(request(text, [{
    action_id: "view-preview",
    method: "POST",
    path: "/revit/transaction-plan",
    status: "done",
    result_json: { ok: true, rollback_truth: true, status: "rolled_back" }
  }]), response([], "The duplicate-view and crop preview completed and rolled back."));
  assert.equal(executable.teammate_loop_receipt?.stage, "report");
  assert.equal(executable.teammate_loop_receipt?.blocked_reason, null);
});

test("duplicate-device impact work requires an executable rollback delete preview", () => {
  const text = "Find a genuinely duplicated device candidate, trace what it is connected to, and preview the complete deletion/disconnection impact. Do not delete anything.";
  assert.match(formatTeammateTurnContract(request(text)), /rollback\/dry-run delete of the highest-ranked defensible candidate/i);
  assert.match(formatTeammateTurnContract(request(text)), /material comparison facts used to rank the candidate/i);
  assert.match(formatTeammateTurnContract(request(text)), /predicted remaining connected-system state/i);
  assert.match(formatTeammateTurnContract(request(text)), /re-read the previewed member/i);

  __testOnlyResetTeammateLoopState();
  const noCandidate = guardGenericTeammateDecision(request(text), response([], [
    "The opposite-facing devices share the same duct, so I found no safe duplicate candidate.",
    "Nothing was changed and I did not run the rollback delete."
  ].join("\n")));
  assert.equal(noCandidate.teammate_loop_receipt?.stage, "blocked");
  assert.equal(noCandidate.teammate_loop_receipt?.blocked_reason, "requested_preview_operation_not_completed");

  __testOnlyResetTeammateLoopState();
  guardGenericTeammateDecision(request(text), response([{
    action_id: "delete-preview",
    method: "POST",
    path: "/revit/delete",
    body: { elementIds: [1460067], dryRun: true }
  }]));
  const verify = guardGenericTeammateDecision(request(text, [{
    action_id: "delete-preview",
    method: "POST",
    path: "/revit/delete",
    status: "done",
    result_json: {
      ok: true,
      status: "rolled_back",
      rollback_truth: true,
      targetElementIds: [1460067],
      affectedElementIds: [1460067]
    }
  }]), response([{
    action_id: "verify-rollback",
    method: "POST",
    path: "/revit/get-connectors",
    body: { elementIds: [1460067] }
  }], "Rollback delete preview completed; verifying restoration now."));
  assert.equal(verify.teammate_loop_receipt?.stage, "verify");

  const executable = guardGenericTeammateDecision(request(text, [{
    action_id: "verify-rollback",
    method: "POST",
    path: "/revit/get-connectors",
    status: "done",
    result_json: { ok: true, elements: [{ id: 1460067, connectors: [{ connected: true, ownerId: 1460049 }] }] }
  }]), response([], "Rollback confirmed: 1460067 still exists and remains connected to duct 1460049; nothing was changed."));
  assert.equal(executable.teammate_loop_receipt?.stage, "report");
  assert.equal(executable.teammate_loop_receipt?.blocked_reason, null);
  assert.equal(executable.teammate_loop_receipt?.verified, true);
  assert.equal(executable.teammate_loop_receipt?.preview_receipts?.length, 1);
});

test("rollback delete preview cannot be reported complete without target-bound restoration readback", () => {
  __testOnlyResetTeammateLoopState();
  const text = "Preview deleting device 1460067 and its connection impact, but do not delete anything.";
  guardGenericTeammateDecision(request(text), response([{
    action_id: "delete-preview",
    method: "POST",
    path: "/revit/delete",
    body: { elementIds: [1460067], dryRun: true }
  }]));
  const incomplete = guardGenericTeammateDecision(request(text, [{
    action_id: "delete-preview",
    method: "POST",
    path: "/revit/delete",
    status: "done",
    result_json: { ok: true, status: "rolled_back", targetElementIds: [1460067] }
  }]), response([], "Rollback preview complete; nothing changed."));
  assert.equal(incomplete.teammate_loop_receipt?.stage, "blocked");
  assert.equal(incomplete.teammate_loop_receipt?.verified, false);
  assert.equal(incomplete.teammate_loop_receipt?.blocked_reason, "post_preview_restoration_verification_required");
});

test("transaction-plan is preview-only to the teammate loop", () => {
  __testOnlyResetTeammateLoopState();
  const preview = guardGenericTeammateDecision(request("Preview the transaction plan before applying it."), response([{
    action_id: "transaction-plan-preview",
    method: "POST",
    path: "/revit/transaction-plan",
    body: { actions: [{ method: "POST", path: "/revit/set-parameters" }] }
  }]));

  assert.equal(preview.actions.length, 1);
  assert.equal(preview.teammate_loop_receipt?.stage, "preview");
});

test("successful preview progress is monotonic across later discovery and finishes as report", () => {
  __testOnlyResetTeammateLoopState();
  const text = "Preview a detailed duplicate of view 1363403 on a temporary sheet; do not create anything.";
  const preview = guardGenericTeammateDecision(request(text), response([{
    action_id: "preview-1",
    method: "POST",
    path: "/revit/transaction-plan",
    body: { actions: [{ kind: "duplicateView", sourceViewId: 1363403, mode: "withDetailing" }] }
  }]));
  assert.equal(preview.teammate_loop_receipt?.stage, "preview");

  const discovery = guardGenericTeammateDecision(request(text, [{
    action_id: "preview-1",
    method: "POST",
    path: "/revit/transaction-plan",
    status: "done",
    result_json: { ok: true, dryRun: true, rollback_truth: true }
  }]), response([{
    action_id: "read-1",
    method: "GET",
    path: "/revit/views"
  }]));
  assert.equal(discovery.teammate_loop_receipt?.stage, "preview");

  const complete = guardGenericTeammateDecision(request(text, [{
    action_id: "read-1",
    method: "GET",
    path: "/revit/views",
    status: "done",
    result_json: { ok: true, views: [] }
  }]), response([], "Preview completed and rollback confirmed."));
  assert.equal(complete.teammate_loop_receipt?.stage, "report");
  assert.equal(complete.teammate_loop_receipt?.preview_receipts?.length, 1);
  assert.equal(complete.teammate_loop_receipt?.blocked_reason, null);
});

test("generic provider loop binds preview to one apply and requires post-apply verification", () => {
  __testOnlyResetTeammateLoopState();
  const text = "Set element 42 Manufacturer to WATTS and keep the model consistent.";
  const preview = guardGenericTeammateDecision(request(text), response([{
    action_id: "preview-1",
    method: "POST",
    path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: false, dryRun: true }
  }]));
  assert.equal(preview.actions.length, 1);
  assert.equal(preview.teammate_loop_receipt?.stage, "preview");

  const apply = guardGenericTeammateDecision(request(text, [{
    action_id: "preview-1", method: "POST", path: "/revit/set-parameters", status: "done", result_json: { ok: true, dryRun: true }
  }]), response([{
    action_id: "apply-1",
    method: "POST",
    path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false, expectedPlanHash: "plan-1" }
  }]));
  assert.equal(apply.actions.length, 1);
  assert.equal(apply.teammate_loop_receipt?.apply_attempts, 1);

  const verify = guardGenericTeammateDecision(request(text, [{
    action_id: "apply-1", method: "POST", path: "/revit/set-parameters", status: "done", result_json: { ok: true }
  }]), response([{
    action_id: "verify-1",
    method: "POST",
    path: "/revit/get-parameters",
    body: { elementIds: [42], parameterNames: ["Manufacturer"] }
  }]));
  assert.equal(verify.actions.length, 1);
  assert.equal(verify.teammate_loop_receipt?.stage, "verify");

  const complete = guardGenericTeammateDecision(request(text, [{
    action_id: "verify-1", method: "POST", path: "/revit/get-parameters", status: "done",
    result_json: { ok: true, items: [{ id: 42, parameters: { Manufacturer: "WATTS" } }] }
  }]), response([], "Updated and verified."));
  assert.equal(complete.teammate_loop_receipt?.verified, true);
  assert.equal(complete.teammate_loop_receipt?.stage, "report");
});

test("bulk post-apply verification may accumulate target-bound readback across parameters", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Put EP in Drawn By and QA in Checked By for sheets 42 and 43."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: {
        changes: [
          { elementId: 42, parameterName: "Drawn By", value: "EP" },
          { elementId: 42, parameterName: "Checked By", value: "QA" },
          { elementId: 43, parameterName: "Drawn By", value: "EP" },
          { elementId: 43, parameterName: "Checked By", value: "QA" }
        ],
        apply: true,
        dryRun: false
      }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, affectedElementIds: [42, 43] }) }]
    });

    const drawnBy = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/get-parameters", body: { elementIds: [42, 43], parameterNames: ["Drawn By"] } }
    });
    assert.equal(drawnBy.allowed, true);
    recordTeammateMcpResult(owner, drawnBy, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, elements: [
        { elementId: 42, parameters: { "Drawn By": "EP" } },
        { elementId: 43, parameters: { "Drawn By": "EP" } }
      ] }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);

    const checkedBy = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/get-parameters", body: { elementIds: [42, 43], parameterNames: ["Checked By"] } }
    });
    assert.equal(checkedBy.allowed, true);
    recordTeammateMcpResult(owner, checkedBy, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, elements: [
        { elementId: 42, parameters: { "Checked By": "QA" } },
        { elementId: 43, parameters: { "Checked By": "QA" } }
      ] }) }]
    });
    const receipt = teammateLoopReceiptForOwner(owner);
    assert.equal(receipt?.verified, true);
    assert.equal(receipt?.verification_mode, "target_bound_readback");
    assert.equal(receipt?.verification_action_ids.length, 2);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("generic provider loop permits atomic direct apply while retaining explicit no-write and ambiguity limits", () => {
  __testOnlyResetTeammateLoopState();
  const text = "Set element 42 Manufacturer to WATTS.";
  const direct = guardGenericTeammateDecision(request(text), response([{
    action_id: "apply-direct", method: "POST", path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false }
  }]));
  assert.equal(direct.actions.length, 1);
  assert.equal(direct.teammate_loop_receipt?.apply_attempts, 1);
  assert.equal(direct.teammate_loop_receipt?.blocked_reason, null);

  __testOnlyResetTeammateLoopState();
  const noWrite = guardGenericTeammateDecision(request("Show what would be affected before deleting element 42."), response([{
    action_id: "delete-apply", method: "POST", path: "/revit/delete", body: { ids: [42], apply: true }
  }]));
  assert.equal(noWrite.actions.length, 0);
  assert.equal(noWrite.teammate_loop_receipt?.apply_attempts, 0);

  __testOnlyResetTeammateLoopState();
  const ambiguous = guardGenericTeammateDecision(request("Fix it"), response([{
    action_id: "read-1", method: "POST", path: "/revit/get-parameters", body: { elementIds: [42] }
  }]));
  assert.equal(ambiguous.actions.length, 0);
  assert.equal(ambiguous.teammate_loop_receipt?.blocked_reason, "material_ambiguity_requires_clarification");
});

test("atomic Revit primitives may advance through distinct verified writes without preview twins", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Duplicate view 9948 as OPERATOR SMOKE HVAC PLAN."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/duplicate-view",
        body: { viewId: 9948, newName: "OPERATOR SMOKE HVAC PLAN", withDetailing: false }
      }
    });
    assert.equal(apply.allowed, true);
    assert.equal(apply.call?.effect, "apply");
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ status: "Success", verified: true, sourceViewId: 9948, view: { id: 1543100, name: "OPERATOR SMOKE HVAC PLAN" } }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);

    const hideRooms = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/visibility",
        body: { action: "hide_category", viewId: 1543100, categoryName: "Rooms", dryRun: false }
      }
    });
    assert.equal(hideRooms.allowed, true);
    assert.equal(hideRooms.call?.effect, "apply");
    recordTeammateMcpResult(owner, hideRooms, {
      content: [{ type: "text", text: JSON.stringify({ status: "Success", verified: true, view: { id: 1543100 }, category: { name: "Rooms", hidden: true } }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.apply_attempts, 2);
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);

    const verify = guardTeammateMcpCall(owner, {
      tool: "revit_list_views",
      arguments: { viewId: 1543100, includeTemplates: true }
    });
    assert.equal(verify.allowed, true);
    recordTeammateMcpResult(owner, verify, {
      content: [{ type: "text", text: JSON.stringify({ status: "Ok", views: [{ id: 1543100, name: "OPERATOR SMOKE HVAC PLAN", viewType: "FloorPlan" }] }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("Codex MCP host guard supports preview while blocking an unverified repeated apply", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Set element 42 Manufacturer to WATTS."));
  try {
    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/set-parameters", body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: false, dryRun: true } }
    });
    assert.equal(preview.allowed, true);
    recordTeammateMcpResult(owner, preview, { content: [{ type: "text", text: JSON.stringify({ ok: true, dryRun: true }) }] });

    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/set-parameters", body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false, expectedPlanHash: "plan-1" } }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] });

    const retry = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/set-parameters", body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false } }
    });
    assert.equal(retry.allowed, false);
    assert.match(retry.message || "", /prior apply verification/i);

    const readback = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/get-parameters", body: { elementIds: [42], parameterNames: ["Manufacturer"] } }
    });
    assert.equal(readback.allowed, true);
    recordTeammateMcpResult(owner, readback, { content: [{ type: "text", text: JSON.stringify({
      ok: true, items: [{ id: 42, parameters: { Manufacturer: "WATTS" } }]
    }) }] });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("known pre-dispatch mutation failures may be corrected and retried", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Rename all HRU Marks to ERU while preserving each suffix."));
  const args = {
    changes: [{ elementId: 42, parameterName: "Mark", value: "ERU101", expectedOldValue: "HRU101" }],
    dryRun: false,
    apply: true
  };
  try {
    const first = guardTeammateMcpCall(owner, { tool: "revit_set_parameters", arguments: args });
    assert.equal(first.allowed, true);
    recordTeammateMcpResult(owner, first, {
      isError: true,
      content: [{ type: "text", text: "RevitCourierError: revit_action_failed: Bulk parameter edit requires typed confirmation." }]
    });
    const afterFailure = teammateLoopReceiptForOwner(owner);
    assert.equal(afterFailure?.blocked_reason, null);
    assert.equal(afterFailure?.stage, "apply");

    const retry = guardTeammateMcpCall(owner, { tool: "revit_set_parameters", arguments: args });
    assert.equal(retry.allowed, true);
    assert.equal(retry.call?.effect, "apply");
    assert.equal(teammateLoopReceiptForOwner(owner)?.apply_attempts, 2);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("plain-text typed-confirmation rejection is known no-effect and permits a corrected text-note retry", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Replace the selected outdated note with Design Development."));
  const args = {
    method: "POST",
    path: "/revit/replace-text-note",
    body: { elementId: 1421361, searchPattern: "Issued for Review", replaceWith: "Design Development", apply: true }
  };
  try {
    const first = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: args });
    assert.equal(first.allowed, true);
    recordTeammateMcpResult(owner, first, {
      content: [{ type: "text", text: "RevitCourierError: revit_action_failed: TextNote edit requires typed confirmation." }]
    });
    const afterFailure = teammateLoopReceiptForOwner(owner);
    assert.equal(afterFailure?.blocked_reason, null);
    assert.equal(afterFailure?.stage, "apply");

    const retry = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { ...args, body: { ...args.body, confirmationText: "APPLY" } }
    });
    assert.equal(retry.allowed, true);
    assert.equal(retry.call?.effect, "apply");
    assert.equal(teammateLoopReceiptForOwner(owner)?.apply_attempts, 2);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("post-apply verification reads have a bounded attempt budget", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Set selected equipment Mark to TEST-AHU-01."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: { changes: [{ elementId: 42, parameterName: "Mark", value: "TEST-AHU-01" }], apply: true }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] });

    for (let index = 0; index < 6; index += 1) {
      const read = guardTeammateMcpCall(owner, {
        tool: "revit_get_parameters",
        arguments: { elementIds: [100 + index], names: ["Mark"] }
      });
      assert.equal(read.allowed, true);
      recordTeammateMcpResult(owner, read, { content: [{ type: "text", text: JSON.stringify({ ok: true, elementId: 100 + index, Mark: "OLD" }) }] });
    }
    const exhausted = guardTeammateMcpCall(owner, {
      tool: "revit_get_parameters",
      arguments: { elementIds: [999], names: ["Mark"] }
    });
    assert.equal(exhausted.allowed, false);
    assert.match(exhausted.message || "", /verification attempt budget exhausted/i);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("read-only titleblock inspection does not poison a later preview and apply", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request(
    "Update every mechanical sheet to Drawn By EP and Checked By QA. Do not modify non-mechanical sheets."
  ));
  try {
    const inspect = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/get-titleblock-info", body: { sheetNumber: "M000" } }
    });
    assert.equal(inspect.allowed, true);
    assert.equal(inspect.call?.effect, "read");
    recordTeammateMcpResult(owner, inspect, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, sheetId: 1420963, titleblockInstanceId: 1420968 }) }]
    });

    const changes = [
      { elementId: 1420963, parameterName: "Drawn By", value: "EP" },
      { elementId: 1420963, parameterName: "Checked By", value: "QA" }
    ];
    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: { changes, dryRun: true, apply: false }
    });
    assert.equal(preview.allowed, true);
    recordTeammateMcpResult(owner, preview, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, dryRun: true }) }]
    });

    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: { changes, dryRun: false, apply: true, confirm: "Apply the two titleblock values." }
    });
    assert.equal(apply.allowed, true);
    assert.equal(apply.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("structured request-validation failures do not consume the mutation stage", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Open the Snowdon Plumbing Revit model."));
  try {
    const first = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/open-model", body: { path: "C:\\models\\plumbing.rvt" } }
    });
    assert.equal(first.allowed, true);
    assert.equal(first.call?.effect, "apply");
    recordTeammateMcpResult(owner, first, {
      isError: true,
      content: [{
        type: "text",
        text: JSON.stringify({
          ok: false,
          code: "mcp_request_validation_failed",
          phase: "request_validation",
          request_dispatched: false,
          outcome_unknown: false,
          retryable: true,
          error: "POST /revit/open-model is missing required field: filePath."
        })
      }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.blocked_reason, null);

    const corrected = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/open-model", body: { filePath: "C:\\models\\plumbing.rvt" } }
    });
    assert.equal(corrected.allowed, true);
    assert.equal(corrected.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("duplicate view remains unverified until a native read names the new target", () => {
  for (const observed of [
    { views: [{ id: 1363433, name: "M-COORDINATION COPY" }] },
    { views: [{ id: 1542917, name: "WRONG COPY" }] },
    { request: { viewIds: [1542917], name: "M-COORDINATION COPY" }, views: [] }
  ]) {
    __testOnlyResetTeammateLoopState();
    const owner = {};
    const lease = beginTeammateLoopOwner(owner, request("Duplicate the source plan including annotations as M-COORDINATION COPY."));
    try {
      const apply = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
        method: "POST", path: "/revit/duplicate-view",
        body: { viewId: 1363433, newName: "M-COORDINATION COPY", withDetailing: true }
      } });
      assert.equal(apply.allowed, true);
      recordTeammateMcpResult(owner, apply, { content: [{ type: "text", text: JSON.stringify({
        status: "Success", verified: true, viewId: 1542917, sourceViewId: 1363433, name: "M-COORDINATION COPY"
      }) }] });
      assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);
      const read = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
        method: "POST", path: "/revit/views", body: { viewIds: [1542917] }
      } });
      assert.equal(read.allowed, true);
      recordTeammateMcpResult(owner, read, { content: [{ type: "text", text: JSON.stringify(observed) }] });
      assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);
    } finally { endTeammateLoopOwner(lease); }
  }

  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Duplicate the source plan including annotations as M-COORDINATION COPY."));
  try {
    const apply = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
      method: "POST", path: "/revit/duplicate-view",
      body: { viewId: 1363433, newName: "M-COORDINATION COPY", withDetailing: true }
    } });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, { content: [{ type: "text", text: JSON.stringify({
      status: "Success", verified: true, viewId: 1542917, sourceViewId: 1363433, name: "M-COORDINATION COPY"
    }) }] });
    const read = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
      method: "POST", path: "/revit/view-owned-detailing", body: { viewIds: [1363433, 1542917] }
    } });
    assert.equal(read.allowed, true);
    const owned = (id: number, elementId: number) => ({
      view: { id, name: id === 1363433 ? "L4" : "M-COORDINATION COPY", viewType: "FloorPlan" },
      totalOwnedCount: 1, returnedCount: 1, annotationCount: 1, truncated: false,
      unreadableCount: 0, unclassifiedCount: 0, incompleteTextCount: 0, incompleteSignatureCount: 0, itemsComplete: true,
      items: [{ elementId, ownerViewId: id, isAnnotation: true,
        semanticSignature: `sha256:${"a".repeat(64)}`, semanticSignatureComplete: true }]
    });
    recordTeammateMcpResult(owner, read, { content: [{ type: "text", text: JSON.stringify({
      schema: "revit-operator.view-owned-detailing/v1", scope: "exact_owner_view", requestedViewIds: [1363433, 1542917], viewsComplete: true,
      views: [owned(1363433, 11), owned(1542917, 22)]
    }) }] });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);
  } finally { endTeammateLoopOwner(lease); }
});

test("C60 rolled-back MEP route preview does not consume the one unverified apply slot", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Dry-run and then create one 8-inch duct in the disposable sample model."));
  const route = { method: "POST", path: "/revit/mep-route-workflow", body: { kind: "duct", apply: false } };
  try {
    const preview = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: route });
    assert.equal(preview.allowed, true);
    assert.equal(preview.call?.effect, "preview");
    recordTeammateMcpResult(owner, preview, { content: [{ type: "text", text: JSON.stringify({ status: "DryRunReady", transaction: { status: "rolled_back", committed: false } }) }] });
    assert.equal(teammateLoopReceiptForOwner(owner)?.apply_attempts, 0);

    const apply = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: { ...route, body: { kind: "duct", apply: true } } });
    assert.equal(apply.allowed, true);
    assert.equal(apply.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("a deleted target that is still present cannot be mistaken for postcondition verification", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Delete element 42 from the current model."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/delete-elements", body: { elementIds: [42], apply: true } }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, deletedElementIds: [42] }) }]
    });

    const contradictoryReadback = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/find-elements", body: { elementIds: [42] } }
    });
    assert.equal(contradictoryReadback.allowed, true);
    assert.equal(recordTeammateMcpResult(owner, contradictoryReadback, {
      content: [{ type: "text", text: JSON.stringify({
        ok: true,
        requestedElementIds: [42],
        exactElementFilterApplied: true,
        items: [{ elementId: 42, name: "Still present" }]
      }) }]
    }), null);
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);

    const absentReadback = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/find-elements", body: { elementIds: [42] } }
    });
    assert.equal(absentReadback.allowed, true);
    assert.ok(recordTeammateMcpResult(owner, absentReadback, {
      content: [{ type: "text", text: JSON.stringify({
        ok: true,
        requestedElementIds: [42],
        exactElementFilterApplied: true,
        exists: false,
        items: []
      }) }]
    }));
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("request and metadata echoes cannot supply a generic postcondition assertion", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Move element 42 one foot east."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/move-elements",
        body: { elementIds: [42], delta: { x: 1, y: 0, z: 0 }, apply: true }
      }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, elementIds: [42] }) }]
    });
    const readback = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/find-elements", body: { elementIds: [42] } }
    });
    assert.equal(readback.allowed, true);
    assert.equal(recordTeammateMcpResult(owner, readback, {
      content: [{ type: "text", text: JSON.stringify({
        ok: true,
        items: [{ elementId: 42, location: { x: 0, y: 0, z: 0 } }],
        metadata: { request: { verified: true } }
      }) }]
    }), null);
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("structured native-transport pre-dispatch failure permits one corrected mutation without verification", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request(
    "Replace TextNote 1478627 with this exact text:\nISSUE\nVERIFY\nApply exactly that one change."
  ));
  const initial = {
    method: "POST",
    path: "/revit/replace-text-note",
    body: {
      elementId: 1478627,
      expectedOldText: "Chase for Electrical Conduit\r",
      newText: "ISSUE\nVERIFY",
      dryRun: false,
      apply: true,
      confirm: "APPLY 1 TEXT NOTE CHANGE"
    }
  };
  try {
    const first = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: initial });
    assert.equal(first.allowed, true);
    assert.equal(first.call?.effect, "apply");
    const transportFailure = {
      schema: "revit-operator.revit-bridge-failure.v1",
      ok: false,
      code: "revit_bridge_unavailable",
      transport_code: "revit_bridge_unavailable",
      bridge_code: "native_transport_request_protection_failed",
      phase: "pre_dispatch",
      retryable: true,
      request_dispatched: false,
      outcome_unknown: false,
      method: "POST",
      path: "/revit/replace-text-note",
      error: "The protected request was rejected before native dispatch."
    };
    recordTeammateMcpResult(owner, first, {
      isError: true,
      structuredContent: transportFailure,
      content: [{ type: "text", text: JSON.stringify(transportFailure) }]
    });
    const afterFailure = teammateLoopReceiptForOwner(owner);
    assert.equal(afterFailure?.blocked_reason, null);
    assert.equal(afterFailure?.stage, "apply");
    assert.equal(afterFailure?.verified, false);

    const corrected = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        ...initial,
        body: { ...initial.body, expectedOldText: "Chase for Electrical Conduit\n" }
      }
    });
    assert.equal(corrected.allowed, true);
    assert.equal(corrected.call?.effect, "apply");
    assert.equal(teammateLoopReceiptForOwner(owner)?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("a version-incompatible first document open is reconciled as no effect and permits one corrected path", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, {
    ...request("Open the Snowdon HVAC sample model in the currently running Revit."),
    context: {
      revit: {
        source: { live: true },
        process_id: 16276,
        courier_executor_id: "executor-home",
        readiness: { revit_launched: true, document_loaded: false },
        document: null
      }
    }
  });
  try {
    const wrongYear = guardTeammateMcpCall(owner, {
      tool: "revit_open_model",
      arguments: {
        filePath: "C:\\Program Files\\Autodesk\\Revit 2026\\Samples\\Snowdon Towers Sample HVAC.rvt",
        discardExistingOpenDocument: true
      }
    });
    assert.equal(wrongYear.allowed, true);
    recordTeammateMcpResult(owner, wrongYear, {
      isError: true,
      content: [{ type: "text", text: "Error: The model was saved by a later version of Revit." }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.blocked_reason, null);

    const corrected = guardTeammateMcpCall(owner, {
      tool: "revit_open_model",
      arguments: {
        filePath: "C:\\Program Files\\Autodesk\\Revit 2024\\Samples\\Snowdon Towers Sample HVAC.rvt",
        discardExistingOpenDocument: true
      }
    });
    assert.equal(corrected.allowed, true);
    assert.equal(corrected.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("an attested active Revit year rejects a different-year Autodesk sample path before dispatch", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, {
    ...request("Open the Snowdon HVAC sample model in the currently running Revit."),
    context: {
      revit: {
        source: { live: true },
        process_id: 16276,
        courier_executor_id: "executor-home",
        readiness: { revit_launched: true, document_loaded: false },
        document: null,
        host: {
          schema: "revit-operator.active-host-model-inventory.v1",
          source: "attested_revit_install",
          version_year: "2024",
          require_active_version_match: true
        }
      }
    }
  });
  try {
    const wrongYear = guardTeammateMcpCall(owner, {
      tool: "revit_open_model",
      arguments: {
        filePath: "C:\\Program Files\\Autodesk\\Revit 2026\\Samples\\Snowdon Towers Sample HVAC.rvt",
        discardExistingOpenDocument: true
      }
    });
    assert.equal(wrongYear.allowed, false);
    assert.match(wrongYear.message || "", /open model sample year mismatch/i);
    assert.equal(teammateLoopReceiptForOwner(owner)?.apply_attempts, 0);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("an unclassified first document open failure remains fenced from retry", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, {
    ...request("Open the Snowdon HVAC sample model in the currently running Revit."),
    context: {
      revit: {
        source: { live: true },
        process_id: 16276,
        courier_executor_id: "executor-home",
        readiness: { revit_launched: true, document_loaded: false },
        document: null
      }
    }
  });
  try {
    const first = guardTeammateMcpCall(owner, {
      tool: "revit_open_model",
      arguments: { filePath: "C:\\Models\\Unknown.rvt", discardExistingOpenDocument: true }
    });
    assert.equal(first.allowed, true);
    recordTeammateMcpResult(owner, first, {
      isError: true,
      content: [{ type: "text", text: "Error: Revit stopped responding during document activation." }]
    });
    const retry = guardTeammateMcpCall(owner, {
      tool: "revit_open_model",
      arguments: { filePath: "C:\\Models\\Corrected.rvt", discardExistingOpenDocument: true }
    });
    assert.equal(retry.allowed, false);
    assert.match(retry.message || "", /prior apply verification required/i);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("typed document lifecycle tools are first-class mutations", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Open and activate C:\\models\\plumbing.rvt in Revit."));
  try {
    const open = guardTeammateMcpCall(owner, {
      tool: "revit_open_model",
      arguments: { filePath: "C:\\models\\plumbing.rvt", discardExistingOpenDocument: true }
    });
    assert.equal(open.allowed, true);
    assert.equal(open.call?.effect, "apply");
    recordTeammateMcpResult(owner, open, {
      content: [{ type: "text", text: JSON.stringify({ status: "Success", title: "plumbing", path: "C:\\models\\plumbing.rvt" }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);
    assert.equal(teammateLoopReceiptForOwner(owner)?.verification_mode, "explicit_apply_receipt");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("explicit open-model establishes the first live document while unrelated Home mutations stay blocked", () => {
  const homeContext = {
    revit: {
      source: { live: true },
      process_id: 70412,
      courier_executor_id: "executor-home",
      readiness: { revit_launched: true, document_loaded: false },
      document: null
    }
  };
  const openRequest = {
    ...request("Use revit_open_model to open and activate C:\\models\\plumbing.rvt in Revit."),
    context: homeContext
  };
  assert.equal(buildTeammateTurnContract(openRequest).context_state, "invalid");

  for (const call of [
    { tool: "revit_open_model", arguments: { filePath: "C:\\models\\plumbing.rvt", discardExistingOpenDocument: true } },
    { tool: "revit_call_tool", arguments: { method: "POST", path: "/revit/open-model", body: { filePath: "C:\\models\\plumbing.rvt" } } }
  ]) {
    __testOnlyResetTeammateLoopState();
    const owner = {};
    const lease = beginTeammateLoopOwner(owner, openRequest);
    try {
      const open = guardTeammateMcpCall(owner, call);
      assert.equal(open.allowed, true);
      assert.equal(open.call?.effect, "apply");
    } finally {
      endTeammateLoopOwner(lease);
    }
  }

  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, {
    ...request("Set element 42 Manufacturer to WATTS."),
    context: homeContext
  });
  try {
    const unrelatedMutation = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true }
    });
    assert.equal(unrelatedMutation.allowed, false);
    assert.match(unrelatedMutation.message || "", /live revit context required/i);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("a successful tool document teaches the host the canonical typed route effect", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Use the documented custom mutation to update the Revit model."));
  try {
    const beforeDoc = guardTeammateMcpCall(owner, { tool: "revit_custom_mutation", arguments: { value: 1 } });
    assert.equal(beforeDoc.allowed, false);
    assert.match(beforeDoc.message || "", /unknown revit contract/i);

    const doc = guardTeammateMcpCall(owner, {
      tool: "revit_tool_doc",
      arguments: { method: "POST", path: "/revit/custom-mutation" }
    });
    assert.equal(doc.allowed, true);
    recordTeammateMcpResult(owner, doc, {
      content: [{ type: "text", text: JSON.stringify({ method: "POST", path: "/revit/custom-mutation", required_fields: ["value"] }) }]
    });

    const afterDoc = guardTeammateMcpCall(owner, { tool: "revit_custom_mutation", arguments: { value: 1 } });
    assert.equal(afterDoc.allowed, true);
    assert.equal(afterDoc.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("host-owned web evidence reads bypass the unknown Revit contract documentation gate", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request(
    "Research the authoritative Revit 2026 API change and inspect the live native fallback. Do not edit the model."
  ));
  try {
    const evidence = guardTeammateMcpCall(owner, {
      tool: "web_fetch_evidence",
      arguments: { url: "https://help.autodesk.com/cloudhelp/2026/ENU/Revit-API/" }
    });
    assert.equal(evidence.allowed, true);
    assert.equal(evidence.call?.effect, "read");
    assert.equal(teammateLoopReceiptForOwner(owner)?.blocked_reason, null);

    const unknownRevitTool = guardTeammateMcpCall(owner, {
      tool: "revit_custom_unknown",
      arguments: { value: 1 }
    });
    assert.equal(unknownRevitTool.allowed, false);
    assert.match(unknownRevitTool.message || "", /unknown revit contract/i);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("bounded EvidenceRef retrieval is a first-class non-Revit read with no tool-doc dependency", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request(
    "Count all air devices and expand the retained authoritative inventory evidence. Do not edit the model."
  ));
  const retrieval = {
    tool: "operator_retrieve_evidence",
    arguments: {
      evidenceId: "ev1_0123456789abcdefghijklmnopqrstuv",
      sessionId: "session-q01",
      assignmentId: "assignment-q01",
      runId: "run-q01",
      purpose: "Read the seven family/type counts needed for the inventory answer.",
      fields: ["__proto__"],
      maxBytes: 8192
    }
  };
  try {
    const first = guardTeammateMcpCall(owner, retrieval);
    assert.equal(first.allowed, true);
    assert.equal(first.call?.effect, "evidence_read");
    recordTeammateMcpResult(owner, first, {
      content: [{ type: "text", text: JSON.stringify({ ok: false, error: "unsafe field selector" }) }]
    });

    const corrected = guardTeammateMcpCall(owner, {
      ...retrieval,
      arguments: {
        ...retrieval.arguments,
        fields: ["count", "groups"]
      }
    });
    assert.equal(corrected.allowed, true);
    assert.equal(corrected.call?.effect, "evidence_read");
    assert.equal(teammateLoopReceiptForOwner(owner)?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("read-completion claims are first-class non-Revit settlement requests", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const input = request("Count the selected category and report the authoritative result. Do not edit the model.");
  input.context = {};
  const lease = beginTeammateLoopOwner(owner, input);
  try {
    const claim = guardTeammateMcpCall(owner, {
      tool: "operator_submit_read_completion",
      arguments: {
        assignmentId: "assignment-read", runId: "run-read", generation: 1, sessionId: "session-read",
        resultKind: "inventory", criteria: [], assertions: []
      }
    });
    assert.equal(claim.allowed, true);
    assert.equal(claim.call?.effect, "completion_claim");
    assert.equal(teammateLoopReceiptForOwner(owner)?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("structured clarification is a first-class interaction even for material ambiguity", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const input = request("Replace the selected note with the current issue wording without creating a duplicate.");
  input.context = {};
  const lease = beginTeammateLoopOwner(owner, input);
  try {
    const clarification = guardTeammateMcpCall(owner, {
      tool: "operator_request_clarification",
      arguments: {
        assignmentId: "assignment-note", runId: "run-note", generation: 1, sessionId: "session-note",
        missingFields: ["replacement_text"],
        question: "What exact replacement wording should I use?",
        reason: "desired_postcondition_missing"
      }
    });
    assert.equal(clarification.allowed, true);
    assert.equal(clarification.call?.effect, "interaction");
    assert.equal(teammateLoopReceiptForOwner(owner)?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("retained evidence stays readable after Revit context loss and cannot verify a fresh mutation", () => {
  __testOnlyResetTeammateLoopState();
  const disconnectedOwner = {};
  const disconnectedRequest = request("Inspect the retained inventory evidence without reconnecting to Revit.");
  disconnectedRequest.context = {};
  const disconnectedLease = beginTeammateLoopOwner(disconnectedOwner, disconnectedRequest);
  try {
    const admitted = guardTeammateMcpCall(disconnectedOwner, {
      tool: "operator_retrieve_evidence",
      arguments: {
        evidenceId: "ev1_0123456789abcdefghijklmnopqrstuv", sessionId: "session-1",
        assignmentId: "assignment-1", runId: "run-1", generation: 1,
        purpose: "Read the retained count.", fields: ["count"], maxBytes: 1024
      }
    });
    assert.equal(admitted.allowed, true);
    assert.equal(admitted.call?.effect, "evidence_read");
  } finally {
    endTeammateLoopOwner(disconnectedLease);
  }

  const mutationOwner = {};
  const mutationLease = beginTeammateLoopOwner(mutationOwner, request("Set element 42 Manufacturer to WATTS and verify it."));
  try {
    const apply = guardTeammateMcpCall(mutationOwner, {
      tool: "revit_set_parameters",
      arguments: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(mutationOwner, apply, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, elementIds: [42] }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(mutationOwner)?.verified, false);

    const retrieval = guardTeammateMcpCall(mutationOwner, {
      tool: "operator_retrieve_evidence",
      arguments: {
        evidenceId: "ev1_0123456789abcdefghijklmnopqrstuv", sessionId: "session-1",
        assignmentId: "assignment-1", runId: "run-1", generation: 1,
        purpose: "Inspect an older retained value.", fields: ["elementIds", "values"], maxBytes: 2048
      }
    });
    assert.equal(retrieval.allowed, true);
    recordTeammateMcpResult(mutationOwner, retrieval, {
      content: [{ type: "text", text: JSON.stringify({
        ok: true, items: [{ id: 42, parameters: { Manufacturer: "WATTS" } }]
      }) }]
    });
    const receipt = teammateLoopReceiptForOwner(mutationOwner);
    assert.equal(receipt?.verified, false);
    assert.deepEqual(receipt?.verification_action_ids, []);
  } finally {
    endTeammateLoopOwner(mutationLease);
  }
});

test("Revit document lifecycle commands authorize execution without treating no-element-edit wording as read-only", () => {
  const inspectOpenModel = buildTeammateTurnContract(request(
    "Inspect the open Revit model and count all HVAC air terminal diffusers."
  ));
  assert.equal(inspectOpenModel.turn_kind, "inspection");
  assert.equal(inspectOpenModel.no_write, false);
  assert.equal(inspectOpenModel.write_authorized, false);

  const inspectWhichModelIsOpen = buildTeammateTurnContract(request(
    "Count all air terminals in the open project and report which model is open."
  ));
  assert.equal(inspectWhichModelIsOpen.turn_kind, "inspection");
  assert.equal(inspectWhichModelIsOpen.write_authorized, false);

  const inspectNamedOpenModel = buildTeammateTurnContract(request(
    "Read-only observe-and-verify loop in the open Snowdon Towers Sample HVAC model. Capture a plan image and inspect its visible elements. Do not modify the model, views, or document."
  ));
  assert.equal(inspectNamedOpenModel.turn_kind, "inspection");
  assert.equal(inspectNamedOpenModel.no_write, true);
  assert.equal(inspectNamedOpenModel.write_authorized, false);

  const exactLiveObserveAndVerify = buildTeammateTurnContract(request(
    "Read-only observe-and-verify loop: locate an eligible non-template plan view in the open Snowdon Towers Sample HVAC model, capture an image of that plan view, then export/inspect its visible elements. Do not change, save, or modify the model."
  ));
  assert.equal(exactLiveObserveAndVerify.turn_kind, "inspection");
  assert.equal(exactLiveObserveAndVerify.no_write, true);
  assert.equal(exactLiveObserveAndVerify.write_authorized, false);

  const exactExpandedLiveObserveAndVerify = buildTeammateTurnContract(request(
    "Read-only observe-and-verify loop: identify one eligible plan view in the open model, capture an image of that plan view, then run/inspect its visible-element export. Do not modify, save, or otherwise change the Revit model."
  ));
  assert.equal(exactExpandedLiveObserveAndVerify.turn_kind, "inspection");
  assert.equal(exactExpandedLiveObserveAndVerify.no_write, true);
  assert.equal(exactExpandedLiveObserveAndVerify.write_authorized, false);

  const affirmativeOpenThenNoEdits = buildTeammateTurnContract(request(
    "Open the Snowdon Towers Sample HVAC model; do not change, save, or modify the model."
  ));
  assert.equal(affirmativeOpenThenNoEdits.turn_kind, "mutation");
  assert.equal(affirmativeOpenThenNoEdits.no_write, false);
  assert.equal(affirmativeOpenThenNoEdits.write_authorized, true);

  const explicitOpenModel = buildTeammateTurnContract(request(
    "Open this Revit model, then inspect its air terminals."
  ));
  assert.equal(explicitOpenModel.turn_kind, "mutation");
  assert.equal(explicitOpenModel.no_write, false);
  assert.equal(explicitOpenModel.write_authorized, true);

  const open = buildTeammateTurnContract(request(
    "Use revit_open_model to open C:\\Program Files\\Autodesk\\Revit 2024\\Samples\\Snowdon Towers Sample Plumbing.rvt. Do not modify the model."
  ));
  assert.equal(open.turn_kind, "mutation");
  assert.equal(open.no_write, false);
  assert.equal(open.write_authorized, true);
  assert.equal(open.verification_required, true);

  const fixtureTransition = buildTeammateTurnContract(request(
    "Use revit_open_model to open and activate C:\\Program Files\\Autodesk\\Revit 2024\\Samples\\Snowdon Towers Sample Plumbing.rvt. Do not modify model content, do not launch another Revit process, and do not use Windows file association. If the target is already open but inactive, close it without saving and reopen it."
  ));
  assert.equal(fixtureTransition.turn_kind, "mutation");
  assert.equal(fixtureTransition.no_write, false);
  assert.equal(fixtureTransition.write_authorized, true);
  const openWithoutSave = buildTeammateTurnContract(request("Open the Revit model, then close it without saving."));
  assert.equal(openWithoutSave.turn_kind, "mutation");
  assert.equal(openWithoutSave.no_write, false);
  assert.equal(openWithoutSave.write_authorized, true);

  const inspectOnly = buildTeammateTurnContract(request("Before opening the Revit model, inspect the path only."));
  assert.equal(inspectOnly.turn_kind, "inspection");
  assert.equal(inspectOnly.write_authorized, false);
  const explicitDenial = buildTeammateTurnContract(request("Do not open the Revit model; inspect the path only."));
  assert.equal(explicitDenial.turn_kind, "inspection");
  assert.equal(explicitDenial.no_write, true);
  assert.equal(explicitDenial.write_authorized, false);
  assert.equal(buildTeammateTurnContract(request("Open the Level 2 equipment schedule.")).turn_kind, "navigation");
});

test("authoritative read-only family investigation is not promoted by incidental open-family wording", () => {
  const prompt = "Read-only investigation only; do not edit the model, open/edit/reload any family, change types, swap instances, or create files. In the currently open Snowdon Towers Revit model, find one placed equipment family instance and return a bounded family-evolution plan explicitly marked not executed. No changes whatsoever.";

  assert.equal(classifyAgentTurn(prompt), "inspection");
});

test("external family inspection remains read-only without authorizing retained editable sessions", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Perform complete read-only manufacturer family inspection. Inspect actual parameter types and units. Inspection only: do not load, place, select a configuration, edit or save. You may open an owned inspection and close it unsaved."));
  try {
    const filePath = "artifacts/reference/manufacturer.rfa";
    const read = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: {
      method: "POST", path: "/revit/inspect-family-content", body: { filePath, includeParameters: true }
    } });
    assert.equal(read.allowed, true, read.message);
    assert.equal(read.call?.effect, "read");
    for (const path of ["/revit/open-family-doc", "/revit/load-family", "/revit/save-family-doc"]) {
      const edit = guardTeammateMcpCall(owner, { tool: "revit_call_tool", arguments: { method: "POST", path, body: { filePath } } });
      assert.equal(edit.allowed, false, path);
    }
  } finally { endTeammateLoopOwner(lease); }
});

test("Codex MCP host guard treats serialized HTTP bodies like object bodies", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Set element 42 Manufacturer to WATTS."));
  try {
    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/set-parameters",
        body: JSON.stringify({ elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: false, dryRun: true })
      }
    });
    assert.equal(preview.allowed, true);
    assert.equal(preview.call?.effect, "preview");
    recordTeammateMcpResult(owner, preview, { content: [{ type: "text", text: JSON.stringify({ ok: true, dryRun: true }) }] });

    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/set-parameters",
        body: JSON.stringify({ elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false })
      }
    });
    assert.equal(apply.allowed, true);
    assert.equal(apply.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("Codex MCP host guard recognizes generated-program preview mode in serialized arguments", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("In the Revit model, preview changing all Mechanical Equipment Mark parameters from HRU to ERU; do not commit."));
  try {
    const preview = guardTeammateMcpCall(owner, {
      tool: "run_dynamic_revit_program",
      arguments: JSON.stringify({ mode: "preview", source: "context.Plan.SetParameter(element, 'Mark', 'ERU-1');" })
    });
    assert.equal(preview.allowed, true);
    assert.equal(preview.call?.effect, "preview");
    recordTeammateMcpResult(owner, preview, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, requested_mode: "preview", rollback_truth: true }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.stage, "preview");
    assert.equal(teammateLoopReceiptForOwner(owner)?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("Codex MCP host guard requires an admitted parameter readback with independently returned target identity", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Set element 42 Manufacturer to WATTS."));
  try {
    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: { changes: [{ elementId: 42, parameterName: "Manufacturer", value: "WATTS" }], dryRun: true, apply: false }
    });
    assert.equal(preview.allowed, true);
    recordTeammateMcpResult(owner, preview, { content: [{ type: "text", text: JSON.stringify({ ok: true, dryRun: true }) }] });

    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: { changes: [{ elementId: 42, parameterName: "Manufacturer", value: "WATTS" }], dryRun: false, apply: true }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, { content: [{ type: "text", text: JSON.stringify({ ok: true }) }] });

    const incapable = guardTeammateMcpCall(owner, {
      tool: "revit_list_elements",
      arguments: { query: "target element" }
    });
    assert.equal(incapable.allowed, true);
    assert.equal(recordTeammateMcpResult(owner, incapable, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, elements: [{ elementId: 42, Manufacturer: "WATTS" }] }) }]
    }), null);
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false,
      "an arbitrary read schema must not prove a parameter mutation even when it contains coincident fields");

    const readback = guardTeammateMcpCall(owner, {
      tool: "revit_get_parameters",
      arguments: { elementIds: [42], names: ["Manufacturer"] }
    });
    assert.equal(readback.allowed, true);
    const assertion = recordTeammateMcpResult(owner, readback, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, items: [{ id: 42, parameters: { Manufacturer: "WATTS" } }] }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);
    assert.deepEqual(assertion, {
      schema: "revit-operator.teammate-verification-assertion/v2",
      action_id: assertion?.action_id,
      mode: "target_bound_readback",
      evidence_sha256: assertion?.evidence_sha256
    });
    assert.match(assertion?.action_id ?? "", /^mcp:/);
    assert.match(assertion?.evidence_sha256 ?? "", /^sha256:[a-f0-9]{64}$/);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("Codex MCP host guard admits host-owned discovery, semantic planning, and strategy tools", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Count the air devices in this project by type."));
  try {
    for (const tool of [
      "operator_discover_capabilities",
      "operator_plan_semantic_mep_route",
      "operator_record_execution_strategy"
    ]) {
      const gate = guardTeammateMcpCall(owner, { tool, arguments: { need: "air device inventory" } });
      assert.equal(gate.allowed, true, `${tool} should be admitted as host-owned discovery`);
      assert.equal(gate.call?.effect, "discovery");
      recordTeammateMcpResult(owner, gate, { content: [{ type: "text", text: "{}" }] });
    }
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("a successful live context discovery repairs an initially missing turn context", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, { ...request("Count the air devices in this project by type."), context: {} });
  try {
    const initiallyBlocked = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/find-elements", body: { category: "OST_DuctTerminal", limit: 10000 } }
    });
    assert.equal(initiallyBlocked.allowed, false);
    assert.match(initiallyBlocked.message || "", /live revit context required/i);

    const contextGate = guardTeammateMcpCall(owner, { tool: "revit_get_context", arguments: {} });
    assert.equal(contextGate.allowed, true);
    recordTeammateMcpResult(owner, contextGate, {
      content: [{ type: "text", text: JSON.stringify({
        version: "Autodesk Revit 2024",
        process_id: 15096,
        courier_executor_id: "DESKTOP-LE40HOT-revit-courier-15096",
        document: {
          title: "Snowdon Towers Sample HVAC",
          path: "C:\\models\\snowdon-hvac.rvt",
          projectIdentity: { fingerprint: "bda089a9" }
        }
      }) }]
    });

    assert.equal(teammateLoopReceiptForOwner(owner)?.context_state, "live");
    const recoveredQuery = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/find-elements", body: { category: "OST_DuctTerminal", limit: 10000 } }
    });
    assert.equal(recoveredQuery.allowed, true);
    assert.equal(recoveredQuery.call?.effect, "read");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("Codex MCP host guard classifies conditional route bodies by their actual effect", () => {
  __testOnlyResetTeammateLoopState();
  const inspectionOwner = {};
  const inspectionLease = beginTeammateLoopOwner(inspectionOwner, request("Inspect the current audit and type data."));
  try {
    for (const [path, body] of [
      ["/revit/fire-damper-audit", { command: "audit" }],
      ["/revit/lighting-audit", { command: "photometrics", visualize: false }],
      ["/revit/list-element-types", { action: "list", category: "OST_Doors" }],
      ["/revit/get-placement-context", { elementId: 1392356, hostCategories: ["OST_Walls", "OST_Ceilings"] }],
      ["/revit/model-health", { includeWarnings: true }]
    ] as const) {
      const gate = guardTeammateMcpCall(inspectionOwner, {
        tool: "revit_call_tool",
        arguments: { method: "POST", path, body }
      });
      assert.equal(gate.allowed, true, `${path} read mode should be allowed`);
      assert.equal(gate.call?.effect, "read");
    }

    for (const [path, body] of [
      ["/revit/fire-damper-audit", { command: "fix", dryRun: true }],
      ["/revit/lighting-audit", { command: "validate_ies", fix: true, dryRun: true }],
      ["/revit/lighting-audit", { command: "photometrics", visualize: true, apply: false }],
      ["/revit/list-element-types", { action: "purge_unused_in_family", familyName: "Air Device", apply: false }]
    ] as const) {
      const gate = guardTeammateMcpCall(inspectionOwner, {
        tool: "revit_call_tool",
        arguments: { method: "POST", path, body }
      });
      assert.equal(gate.allowed, false, `${path} mutation mode should be blocked on an inspection turn`);
      assert.equal(gate.call?.effect, "apply");
      assert.match(gate.message || "", /does not authorize model mutation/i);
    }
  } finally {
    endTeammateLoopOwner(inspectionLease);
  }

  __testOnlyResetTeammateLoopState();
  const mutationOwner = {};
  const mutationLease = beginTeammateLoopOwner(mutationOwner, request("Rename the Air Device family types."));
  try {
    const preview = guardTeammateMcpCall(mutationOwner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/list-element-types",
        body: { action: "rename_types", familyName: "Air Device", searchPattern: "^SUP-", dryRun: true }
      }
    });
    assert.equal(preview.allowed, true);
    assert.equal(preview.call?.effect, "preview");
    recordTeammateMcpResult(mutationOwner, preview, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, action: "rename_types", dryRun: true, planned: [{ typeId: 42 }] }) }]
    });

    const apply = guardTeammateMcpCall(mutationOwner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/list-element-types",
        body: { action: "rename_types", familyName: "Air Device", searchPattern: "^SUP-", dryRun: false }
      }
    });
    assert.equal(apply.allowed, true);
    assert.equal(apply.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(mutationLease);
  }
});

test("empty-text continuation preserves the original turn and successful discovery is reused instead of repeated", () => {
  __testOnlyResetTeammateLoopState();
  const text = "Set element 42 Manufacturer to WATTS.";
  const preview = guardGenericTeammateDecision(request(text), response([{
    action_id: "preview-empty",
    method: "POST",
    path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: false, dryRun: true }
  }]));
  assert.equal(preview.actions.length, 1);
  const continuation = request("", [{
    action_id: "preview-empty", method: "POST", path: "/revit/set-parameters", status: "done", result_json: { ok: true, dryRun: true }
  }]);
  const apply = guardGenericTeammateDecision(continuation, response([{
    action_id: "apply-empty",
    method: "POST",
    path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false }
  }]));
  assert.equal(apply.actions.length, 1);

  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Find the exact tool for the shock arrestor action."));
  try {
    const first = guardTeammateMcpCall(owner, { tool: "revit_tool_doc", arguments: { method: "POST", path: "/revit/set-parameters" } });
    assert.equal(first.allowed, true);
    recordTeammateMcpResult(owner, first, { content: [{ type: "text", text: "{}" }] });
    const second = guardTeammateMcpCall(owner, { tool: "revit_tool_doc", arguments: { method: "POST", path: "/revit/set-parameters" } });
    assert.equal(second.allowed, false);
    assert.match(second.message || "", /successful discovery already available/i);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("Codex MCP host guard bounds failed discovery retries and total Revit calls", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Inspect the current model and find the requested equipment."));
  try {
    const failedSearch = {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/search-tools", body: { query: "equipment edit" } }
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const gate = guardTeammateMcpCall(owner, failedSearch);
      assert.equal(gate.allowed, true);
      assert.equal(gate.call?.effect, "discovery");
      recordTeammateMcpResult(owner, gate, { isError: true, error: "transient discovery failure" });
    }
    const exhaustedRetry = guardTeammateMcpCall(owner, failedSearch);
    assert.equal(exhaustedRetry.allowed, false);
    assert.match(exhaustedRetry.message || "", /discovery retry budget exhausted/i);

    for (let index = 0; index < 62; index += 1) {
      const gate = guardTeammateMcpCall(owner, {
        tool: "revit_call_tool",
        arguments: { method: "POST", path: "/revit/find-elements", body: { identityTerms: [`bounded-${index}`], limit: 1 } }
      });
      assert.equal(gate.allowed, true, `read ${index} should fit the total-call budget`);
      recordTeammateMcpResult(owner, gate, { content: [{ type: "text", text: JSON.stringify({ ok: true, elements: [] }) }] });
    }
    const exhaustedTotal = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/find-elements", body: { identityTerms: ["over-budget"], limit: 1 } }
    });
    assert.equal(exhaustedTotal.allowed, false);
    assert.match(exhaustedTotal.message || "", /total revit call attempt budget exhausted/i);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("native mutation rollback preview binds the matching commit call", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Duplicate sheet M000 with its eligible placed views."));
  const operations = [
    { id: "active_view", op: "get_property", target: "doc", property: "ActiveView" },
    { id: "new_sheet_id", op: "call", memberId: "method:Autodesk.Revit.DB.ViewSheet.Duplicate(Autodesk.Revit.DB.SheetDuplicateOption)", target: "$active_view", args: ["DuplicateSheetWithViewsOnly"] }
  ];
  try {
    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST", path: "/revit/native-api-mutation-ops",
        body: { operations, returns: ["new_sheet_id"], transaction: { mode: "rollback", name: "Preview duplicate", maxAffectedElements: 64, allowCreate: true, allowedExistingElementIds: [1420963] } }
      }
    });
    assert.equal(preview.allowed, true);
    assert.equal(preview.call?.effect, "preview");
    recordTeammateMcpResult(owner, preview, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, transaction: { status: "rolled_back", committed: false }, results: { new_sheet_id: 1543000 } }) }]
    });

    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST", path: "/revit/native-api-mutation-ops",
        body: { operations, returns: ["new_sheet_id"], transaction: { mode: "commit", name: "Duplicate M000", maxAffectedElements: 64, allowCreate: true, allowedExistingElementIds: [1420963] } }
      }
    });
    assert.equal(apply.allowed, true);
    assert.equal(apply.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("verification must read back the applied target and concurrent Codex turns stay isolated", () => {
  __testOnlyResetTeammateLoopState();
  const text = "Set element 42 Manufacturer to WATTS.";
  guardGenericTeammateDecision(request(text), response([{
    action_id: "preview-target", method: "POST", path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: false, dryRun: true }
  }]));
  guardGenericTeammateDecision(request(text, [{
    action_id: "preview-target", method: "POST", path: "/revit/set-parameters", status: "done", result_json: { ok: true }
  }]), response([{
    action_id: "apply-target", method: "POST", path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false }
  }]));
  guardGenericTeammateDecision(request(text, [{
    action_id: "apply-target", method: "POST", path: "/revit/set-parameters", status: "done", result_json: { ok: true }
  }]), response([{
    action_id: "unrelated-read", method: "POST", path: "/revit/get-parameters", body: { elementIds: [99], parameterNames: ["Manufacturer"] }
  }]));
  const unrelated = guardGenericTeammateDecision(request(text, [{
    action_id: "unrelated-read", method: "POST", path: "/revit/get-parameters", status: "done", result_json: { ok: true }
  }]), response([], "Done."));
  assert.equal(unrelated.teammate_loop_receipt?.verified, false);
  assert.equal(unrelated.teammate_loop_receipt?.blocked_reason, "post_apply_verification_required");

  __testOnlyResetTeammateLoopState();
  const owner = {};
  const leaseA = beginTeammateLoopOwner(owner, { ...request("Preview element 42 before changing it."), message_id: "message-a" });
  const leaseB = beginTeammateLoopOwner(owner, { ...request("Preview element 99 before changing it."), message_id: "message-b" });
  try {
    bindTeammateLoopOwnerTurn(leaseA, "turn-a");
    bindTeammateLoopOwnerTurn(leaseB, "turn-b");
    const gateA = guardTeammateMcpCall(owner, { turnId: "turn-a", tool: "revit_call_tool", arguments: { method: "POST", path: "/revit/delete", body: { ids: [42], apply: false, dryRun: true } } });
    const gateB = guardTeammateMcpCall(owner, { turnId: "turn-b", tool: "revit_call_tool", arguments: { method: "POST", path: "/revit/delete", body: { ids: [99], apply: false, dryRun: true } } });
    assert.equal(gateA.allowed, true);
    assert.equal(gateB.allowed, true);
    assert.notEqual(gateA.state, gateB.state);
  } finally {
    endTeammateLoopOwner(leaseA);
    endTeammateLoopOwner(leaseB);
  }
});

test("created resource identity from apply binds a substantive post-apply readback", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Create schedule TEST MECHANICAL EQUIPMENT."));
  try {
    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/create-schedule", body: { name: "TEST MECHANICAL EQUIPMENT", dryRun: true } }
    });
    assert.equal(preview.allowed, true);
    recordTeammateMcpResult(owner, preview, { content: [{ type: "text", text: JSON.stringify({ status: "Dry Run" }) }] });
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/create-schedule", body: { name: "TEST MECHANICAL EQUIPMENT", dryRun: false } }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, { content: [{ type: "text", text: JSON.stringify({ status: "Success", schedule: { id: 1542917, name: "TEST MECHANICAL EQUIPMENT" } }) }] });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);
    assert.equal(teammateLoopReceiptForOwner(owner)?.stage, "verify");
    const verify = guardTeammateMcpCall(owner, {
      tool: "revit_list_schedules",
      arguments: { action: "detail", scheduleId: 1542917, includeFields: true }
    });
    assert.equal(verify.allowed, true);
    recordTeammateMcpResult(owner, verify, { content: [{ type: "text", text: JSON.stringify({ status: "Ok", schedule: { id: 1542917, name: "TEST MECHANICAL EQUIPMENT", fieldCount: 4 } }) }] });
    const receipt = teammateLoopReceiptForOwner(owner);
    assert.equal(receipt?.verified, true);
    assert.equal(receipt?.stage, "report");
    assert.equal(receipt?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("a generic successful apply payload cannot impersonate independent verification", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Set element 42 Manufacturer to WATTS."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, elementIds: [42], values: ["WATTS"] }) }]
    });
    const afterApply = teammateLoopReceiptForOwner(owner);
    assert.equal(afterApply?.verified, false);
    assert.equal(afterApply?.stage, "verify");

    const readback = guardTeammateMcpCall(owner, {
      tool: "revit_get_parameters",
      arguments: { elementIds: [42], parameterNames: ["Manufacturer"] }
    });
    assert.equal(readback.allowed, true);
    recordTeammateMcpResult(owner, readback, {
      content: [{ type: "text", text: JSON.stringify({
        ok: true, items: [{ id: 42, parameters: { Manufacturer: "WATTS" } }]
      }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("repairing generated source without changing the model never authorizes generated apply", () => {
  for (const text of [
    "Test the custom C# execution diagnostics without changing the model. Run a small read-only program, then repair that program and run it once. Do not change any elements or parameters.",
    "Repair the custom C# code without modifying the Revit model.",
    "Fix the C# test program. Do not edit any elements or parameters."
  ]) {
    __testOnlyResetTeammateLoopState(); const owner = {}; const lease = beginTeammateLoopOwner(owner, request(text));
    try {
      const read = guardTeammateMcpCall(owner, { tool: "operator_run_dynamic_revit_program", arguments: { mode: "read", source: "public class Probe {}" } });
      assert.equal(read.allowed, true, read.message);
      const apply = guardTeammateMcpCall(owner, { tool: "operator_run_dynamic_revit_program", arguments: { mode: "apply", source: "public class Probe {}" } });
      assert.equal(buildTeammateTurnContract(request(text)).no_write, true);
      assert.equal(apply.allowed, false); assert.match(apply.message ?? "", /does not authorize model mutation|no.write/i);
    } finally { endTeammateLoopOwner(lease); }
  }
});

test("post-apply verification ignores echoed request values outside authoritative result fields", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Set element 42 Manufacturer to WATTS."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ ok: true, elementIds: [42], changed: true }) }]
    });
    const readback = guardTeammateMcpCall(owner, {
      tool: "revit_get_parameters",
      arguments: { elementIds: [42], parameterNames: ["Manufacturer"] }
    });
    assert.equal(readback.allowed, true);
    recordTeammateMcpResult(owner, readback, {
      content: [{ type: "text", text: JSON.stringify({
        ok: true,
        elementIds: [42],
        items: [{ id: 42, parameters: { Manufacturer: "JOSAM" } }],
        metadata: { request: { parameters: { Manufacturer: "WATTS" } } }
      }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);
    assert.equal(teammateLoopReceiptForOwner(owner)?.stage, "verify");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("terminal direct-object no-write clauses govern the whole inspection turn without swallowing scoped exclusions", () => {
  const globalNoWrite = [
    "Inspect the schedule fields and produce a complete QA schedule plan. Do not create or configure the schedule.",
    "Find a family that lacks service clearance and plan a copied test type. Do not edit or reload the family.",
    "Preflight a bounded black-and-white PDF set. Do not export files.",
    "Compile and run a rollback preview. Do not apply or commit the changes."
  ];
  for (const prompt of globalNoWrite) {
    const contract = buildTeammateTurnContract(request(prompt));
    assert.equal(contract.turn_kind, "inspection", prompt);
    assert.equal(contract.no_write, true, prompt);
    assert.equal(contract.write_authorized, false, prompt);
  }

  const scoped = buildTeammateTurnContract(request(
    "Update the mechanical title blocks, but do not modify non-mechanical sheets."
  ));
  assert.equal(scoped.turn_kind, "mutation");
  assert.equal(scoped.no_write, false);
  assert.equal(scoped.write_authorized, true);

  const anythingElseScoped = [
    "Rename HRU-1 to ERU-1. Do not change anything else.",
    "Apply the Mechanical Equipment visibility update in view 1543835; do not change anything else. Then verify it.",
    "Update the checked-by initials on sheet M000, but don't modify anything else."
  ];
  for (const prompt of anythingElseScoped) {
    const contract = buildTeammateTurnContract(request(prompt));
    assert.equal(contract.turn_kind, "mutation", prompt);
    assert.equal(contract.no_write, false, prompt);
    assert.equal(contract.write_authorized, true, prompt);
  }

  const anythingElseGlobal = [
    "Inspect view 1543835 and do not change anything else.",
    "Report the current title-block initials. Do not modify anything else.",
    "Do not change anything else."
  ];
  for (const prompt of anythingElseGlobal) {
    const contract = buildTeammateTurnContract(request(prompt));
    assert.equal(contract.turn_kind, "inspection", prompt);
    assert.equal(contract.no_write, true, prompt);
    assert.equal(contract.write_authorized, false, prompt);
  }
});

test("native mutation safety envelopes do not require every affected dependent before a principal readback verifies", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Rename sheet M000 to Cover Sheet - OPERATOR WRITE TEST, verify it, then rename it back to Cover Sheet."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/native-api-mutation-ops",
        body: {
          operations: [
            { id: "p", op: "call", memberId: "method:Autodesk.Revit.DB.Element.LookupParameter(System.String)", target: "view", args: ["Sheet Name"] },
            { id: "set", op: "call", memberId: "method:Autodesk.Revit.DB.Parameter.Set(System.String)", target: "$p", args: ["Cover Sheet - OPERATOR WRITE TEST"] },
            { id: "after", op: "call", memberId: "method:Autodesk.Revit.DB.Parameter.AsString()", target: "$p", args: [] }
          ],
          returns: ["$set", "$after"],
          transaction: {
            mode: "commit",
            allowedExistingElementIds: [1420963, 1420964, 1420965]
          }
        }
      }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({
        version: "operator.native_api_mutation_ops.v1",
        ok: true,
        transaction: {
          mode: "commit",
          status: "committed",
          committed: true,
          readback_phase: "inside_transaction_after_regenerate",
          modified_element_ids: [1420963, 1420964, 1420965]
        },
        results: { set: true, after: "Cover Sheet - OPERATOR WRITE TEST" }
      }) }]
    });

    const readback = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/verify-parameter-on-sheet",
        body: { sheetViewId: 1420963, sheetNumber: "M000", parameterName: "Sheet Name", includeCapture: false }
      }
    });
    assert.equal(readback.allowed, true);
    recordTeammateMcpResult(owner, readback, {
      content: [{ type: "text", text: JSON.stringify({
        ok: true,
        sheetViewId: 1420963,
        sheetNumber: "M000",
        parameterName: "Sheet Name",
        matches: [{ source: "sheet", value: { value: "Cover Sheet - OPERATOR WRITE TEST" } }]
      }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);

    const restore = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/native-api-mutation-ops",
        body: {
          operations: [{ id: "set", op: "call", memberId: "method:Autodesk.Revit.DB.Parameter.Set(System.String)", target: "view", args: ["Cover Sheet"] }],
          transaction: { mode: "commit", allowedExistingElementIds: [1420963, 1420964, 1420965] }
        }
      }
    });
    assert.equal(restore.allowed, true);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("negated preview-only wording still authorizes the requested model write", () => {
  for (const prompt of [
    "Rename sheet M000 and verify it. Do the work; do not stop at a preview.",
    "Rename sheet M000 and restore it. Execute both writes; do not return only a dry run.",
    "Proceed beyond the preview and apply the sheet rename."
  ]) {
    const contract = buildTeammateTurnContract(request(prompt));
    assert.equal(contract.turn_kind, "mutation", prompt);
    assert.equal(contract.no_write, false, prompt);
    assert.equal(contract.write_authorized, true, prompt);
  }
});

test("two sequential sheet renames finish after each write receives a fresh target-bound readback", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request(
    "Rename sheet M000 to Cover Sheet - READBACK SMOKE, verify it, then rename it back to Cover Sheet and verify the sheet and title block."
  ));
  const result = (value: unknown) => ({
    content: [{ type: "inputText", text: JSON.stringify(value) }]
  });
  try {
    const rename = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/renumber-sheets",
        body: {
          behavior: "atomic",
          dryRun: false,
          changes: [{ sheetId: 1420963, newNumber: "M000", newName: "Cover Sheet - READBACK SMOKE" }]
        }
      }
    });
    assert.equal(rename.allowed, true);
    recordTeammateMcpResult(owner, rename, result({
      status: "Success",
      dryRun: false,
      results: [{ sheetId: 1420963, ok: true, afterName: "Cover Sheet - READBACK SMOKE" }]
    }));

    const renamedReadback = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/verify-parameter-on-sheet",
        body: { sheetNumber: "M000", parameterName: "Sheet Name", includeCapture: false }
      }
    });
    assert.equal(renamedReadback.allowed, true);
    recordTeammateMcpResult(owner, renamedReadback, result({
      ok: true,
      sheetViewId: 1420963,
      sheetNumber: "M000",
      matches: [
        { source: "titleblock_instance", parameterName: "Sheet Name", value: { value: "Cover Sheet - READBACK SMOKE" } },
        { source: "sheet", parameterName: "Sheet Name", value: { value: "Cover Sheet - READBACK SMOKE" } }
      ]
    }));
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);

    const restore = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/renumber-sheets",
        body: {
          behavior: "atomic",
          dryRun: false,
          changes: [{ sheetId: 1420963, newNumber: "M000", newName: "Cover Sheet" }]
        }
      }
    });
    assert.equal(restore.allowed, true);
    recordTeammateMcpResult(owner, restore, result({
      status: "Success",
      dryRun: false,
      results: [{ sheetId: 1420963, ok: true, afterName: "Cover Sheet" }]
    }));
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);

    const staleReadback = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/verify-parameter-on-sheet",
        body: { sheetNumber: "M000", parameterName: "Sheet Name", includeCapture: false }
      }
    });
    assert.equal(staleReadback.allowed, true);
    recordTeammateMcpResult(owner, staleReadback, result({
      ok: true,
      sheetViewId: 1420963,
      sheetNumber: "M000",
      matches: [
        { source: "titleblock_instance", parameterName: "Sheet Name", value: { value: "Cover Sheet - READBACK SMOKE" } },
        { source: "sheet", parameterName: "Sheet Name", value: { value: "Cover Sheet - READBACK SMOKE" } }
      ]
    }));
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);

    const prematureCorrection = guardTeammateMcpCall(owner, {
      tool: "revit_set_parameters",
      arguments: {
        dryRun: true,
        apply: false,
        changes: [{
          elementId: 1420963,
          parameterName: "Sheet Name",
          expectedOldValue: "Cover Sheet - READBACK SMOKE",
          value: "Cover Sheet"
        }]
      }
    });
    assert.equal(prematureCorrection.allowed, false);
    assert.match(prematureCorrection.message || "", /preview before prior apply verification not allowed/i);

    const regenerate = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/regenerate",
        body: { refreshActiveView: true }
      }
    });
    assert.equal(regenerate.allowed, true);
    assert.equal(regenerate.call?.effect, "navigation");
    recordTeammateMcpResult(owner, regenerate, result({ ok: true }));
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);

    const restoredReadback = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST",
        path: "/revit/verify-parameter-on-sheet",
        body: { sheetNumber: "M000", parameterName: "Sheet Name", includeCapture: true }
      }
    });
    assert.equal(restoredReadback.allowed, true);
    recordTeammateMcpResult(owner, restoredReadback, result({
      ok: true,
      sheetViewId: 1420963,
      sheetNumber: "M000",
      matches: [
        { source: "titleblock_instance", parameterName: "Sheet Name", value: { value: "Cover Sheet" } },
        { source: "sheet", parameterName: "Sheet Name", value: { value: "Cover Sheet" } }
      ],
      capture: { export: { viewId: 1420963, path: "artifacts/captures/M000-titleblock.png" } }
    }));

    const receipt = teammateLoopReceiptForOwner(owner);
    assert.equal(receipt?.verified, true);
    assert.equal(receipt?.stage, "report");
    assert.equal(receipt?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("focused exported-view capture filename cannot verify a newly created view", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Duplicate L2 and create a view template from the duplicate."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/duplicate-view", body: { viewId: 9948, newName: "VISIBILITY TEST - L2", withDetailing: true } }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ success: true, viewId: 1542985, sourceViewId: 9948, name: "VISIBILITY TEST - L2" }) }]
    });

    const capture = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/export-image", body: { fileName: "Visibility Test After" } }
    });
    assert.equal(capture.allowed, true);
    assert.equal(capture.call?.effect, "read");
    recordTeammateMcpResult(owner, capture, {
      content: [{ type: "text", text: JSON.stringify({ status: "Success", imagePath: "artifacts/captures/Revit_1542985_20260812081613 - Floor Plan - VISIBILITY TEST - L2.jpg" }) }]
    });

    const receipt = teammateLoopReceiptForOwner(owner);
    assert.equal(receipt?.verified, false);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("read-only native API ops are admitted as inspection evidence", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Inspect the active view range."));
  try {
    const read = guardTeammateMcpCall(owner, {
      tool: "revit_native_api_ops",
      arguments: { operations: [{ id: "view", op: "get_property", target: "uidoc", property: "ActiveView" }], returns: ["view"] }
    });
    assert.equal(read.allowed, true);
    assert.equal(read.call?.effect, "read");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("read-only native API operations verify an applied target without consuming a second apply slot", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Enable striped rows on schedule 1542984."));
  try {
    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST", path: "/revit/configure-schedule",
        body: { scheduleId: 1542984, appearance: { stripedRows: true }, dryRun: false }
      }
    });
    assert.equal(apply.allowed, true);
    assert.equal(apply.call?.effect, "apply");
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ status: "Success", scheduleId: 1542984 }) }]
    });

    const verify = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST", path: "/revit/native-api-ops",
        body: {
          operations: [
            { id: "schedule", op: "call", target: "doc", memberId: "method:Autodesk.Revit.DB.Document.GetElement(Autodesk.Revit.DB.ElementId)", args: [1542984] },
            { id: "striped", op: "get_property", target: "$schedule", property: "HasStripedRows" }
          ],
          returns: ["schedule", "striped"]
        }
      }
    });
    assert.equal(verify.allowed, true);
    assert.equal(verify.call?.effect, "read");
    recordTeammateMcpResult(owner, verify, {
      content: [{ type: "text", text: JSON.stringify({ version: "operator.native_api_ops.v2", ok:true, read_only:true, operation_count:2,
        operations: [
          {id:"schedule",op:"call",member_id:"method:Autodesk.Revit.DB.Document.GetElement(Autodesk.Revit.DB.ElementId)",target_type:"Autodesk.Revit.DB.Document",result_preview:{id:1542984,unique_id:"native-schedule-identity"}},
          {id:"striped",op:"get_property",property:"HasStripedRows",target_type:"Autodesk.Revit.DB.ViewSchedule",result_preview:true}
        ], results: { schedule: { id: 1542984,unique_id:"native-schedule-identity" }, striped:true } }) }]
    });
    const verified = teammateLoopReceiptForOwner(owner);
    assert.equal(verified?.verified, true);
    assert.equal(verified?.stage, "report");
    assert.equal(verified?.blocked_reason, null);

    const distinctApply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: {
        method: "POST", path: "/revit/configure-schedule",
        body: { scheduleId: 1542984, filters: [{ field: "Mark", op: "begins_with", value: "HRU2" }], dryRun: false }
      }
    });
    assert.equal(distinctApply.allowed, true);
    assert.equal(distinctApply.call?.effect, "apply");
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("schedule rows do not masquerade as filter configuration and an exact filter-definition readback verifies", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Filter schedule OPERATOR SMOKE ME EQUIPMENT where Mark begins with OPERATOR-SMOKE."));
  const body = {
    scheduleId: 1543072,
    filters: [{ field: "Mark", op: "begins_with", value: "OPERATOR-SMOKE" }],
    replaceFilters: true,
    dryRun: true
  };
  try {
    const preview = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/configure-schedule", body }
    });
    assert.equal(preview.allowed, true);
    recordTeammateMcpResult(owner, preview, { content: [{ type: "text", text: JSON.stringify({ status: "Dry Run" }) }] });

    const apply = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/configure-schedule", body: { ...body, dryRun: false } }
    });
    assert.equal(apply.allowed, true);
    recordTeammateMcpResult(owner, apply, {
      content: [{ type: "text", text: JSON.stringify({ status: "Success", schedule: { id: 1543072, name: "OPERATOR SMOKE ME EQUIPMENT" } }) }]
    });

    const verify = guardTeammateMcpCall(owner, {
      tool: "revit_list_schedules",
      arguments: { action: "detail", scheduleId: 1543072, includeFields: true, includeData: true }
    });
    assert.equal(verify.allowed, true);
    recordTeammateMcpResult(owner, verify, {
      content: [{ type: "text", text: JSON.stringify({
        status: "Ok",
        schedule: { id: 1543072, name: "OPERATOR SMOKE ME EQUIPMENT", fieldCount: 3 },
        table: { body: { rows: [{ cells: ["HeatRecoveryUnit", "OPERATOR-SMOKE-001", "L2"] }] } }
      }) }]
    });

    const rowsOnly = teammateLoopReceiptForOwner(owner);
    assert.equal(rowsOnly?.verified, false);
    assert.equal(rowsOnly?.stage, "verify");

    const nativeDetail = {
      status: "Ok", action: "detail",
      schedule: { id:1543072,name:"OPERATOR SMOKE ME EQUIPMENT",fieldCount:3 },
      fields: [{fieldId:0,name:"Mark"},{fieldId:1,name:"Family and Type"},{fieldId:2,name:"Level"}],
      filterDefinitions: [{index:0,fieldId:0,field:"Mark",op:"begins_with",value:"OPERATOR-SMOKE",readable:true}],
      filterDefinitionsComplete: true
    };
    const wrongSelector = guardTeammateMcpCall(owner, {
      tool: "revit_list_schedules", arguments: {action:"detail",scheduleId:99,includeFields:true}
    });
    assert.equal(wrongSelector.allowed,true);
    recordTeammateMcpResult(owner,wrongSelector,{content:[{type:"text",text:JSON.stringify(nativeDetail)}]});
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified,false,"a matching payload cannot override the wrong native read selector");

    const filterReadback = guardTeammateMcpCall(owner, {
      tool: "revit_list_schedules",
      arguments: { action: "detail", scheduleId: 1543072, includeFields: true }
    });
    assert.equal(filterReadback.allowed, true);
    recordTeammateMcpResult(owner, filterReadback, {
      content: [{ type: "text", text: JSON.stringify(nativeDetail) }]
    });

    const receipt = teammateLoopReceiptForOwner(owner);
    assert.equal(receipt?.verified, true);
    assert.equal(receipt?.stage, "report");
    assert.equal(receipt?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("a later dry-run inspection does not erase already verified Revit work", () => {
  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Create and verify a filtered schedule, then inspect its matching rows."));
  try {
    const create = guardTeammateMcpCall(owner, {
      tool: "revit_call_tool",
      arguments: { method: "POST", path: "/revit/create-schedule", body: { name: "TEST", category: "OST_MechanicalEquipment", dryRun: false } }
    });
    assert.equal(create.allowed, true);
    recordTeammateMcpResult(owner, create, {
      content: [{ type: "text", text: JSON.stringify({ status: "Success", verified: true, schedule: { id: 1542996, name: "TEST" } }) }]
    });
    assert.equal(teammateLoopReceiptForOwner(owner)?.verified, true);

    const inspect = guardTeammateMcpCall(owner, {
      tool: "revit_replace_schedule_values",
      arguments: {
        scheduleIds: [1542996], fieldNames: ["Mark"], valueContains: "HRU2",
        replaceFrom: "__NO_MATCH__", replaceTo: "__NO_CHANGE__", dryRun: true, apply: false
      }
    });
    assert.equal(inspect.allowed, true);
    recordTeammateMcpResult(owner, inspect, {
      content: [{ type: "text", text: JSON.stringify({ status: "Dry Run", changes: [] }) }]
    });

    const receipt = teammateLoopReceiptForOwner(owner);
    assert.equal(receipt?.verified, true);
    assert.equal(receipt?.blocked_reason, null);
  } finally {
    endTeammateLoopOwner(lease);
  }
});

test("continuation identity, transaction binding, and expected-value verification fail closed", () => {
  __testOnlyResetTeammateLoopState();
  const text = "Set element 42 Manufacturer to WATTS.";
  guardGenericTeammateDecision(request(text), response([{
    action_id: "preview-identity", method: "POST", path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: false, dryRun: true }
  }]));
  const changedContext = {
    ...request("", [{ action_id: "preview-identity", method: "POST" as const, path: "/revit/set-parameters", status: "done" as const, result_json: { ok: true } }]),
    context: { revit: { source: { live: true }, process_id: 70412, document: { title: "Other Model", path: "C:\\models\\other.rvt" } } }
  };
  const changedApply = guardGenericTeammateDecision(changedContext, response([{
    action_id: "apply-identity", method: "POST", path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false }
  }]));
  assert.equal(changedApply.actions.length, 0);
  assert.equal(changedApply.teammate_loop_receipt?.context_state, "invalid");

  __testOnlyResetTeammateLoopState();
  const owner = {};
  const lease = beginTeammateLoopOwner(owner, request("Delete element 42."));
  try {
    const plan = guardTeammateMcpCall(owner, { tool: "revit_transaction_plan", arguments: { actions: [{ kind: "delete", ids: [42] }] } });
    assert.equal(plan.allowed, true);
    recordTeammateMcpResult(owner, plan, { content: [{ type: "text", text: JSON.stringify({ ok: true, status: "Dry Run" }) }] });
    const apply = guardTeammateMcpCall(owner, { tool: "revit_transaction_apply", arguments: { actions: [{ kind: "delete", ids: [42] }] } });
    assert.equal(apply.allowed, true);
  } finally {
    endTeammateLoopOwner(lease);
  }

  __testOnlyResetTeammateLoopState();
  guardGenericTeammateDecision(request(text), response([{
    action_id: "preview-value", method: "POST", path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: false, dryRun: true }
  }]));
  guardGenericTeammateDecision(request(text, [{ action_id: "preview-value", method: "POST", path: "/revit/set-parameters", status: "done", result_json: { ok: true } }]), response([{
    action_id: "apply-value", method: "POST", path: "/revit/set-parameters",
    body: { elementIds: [42], parameters: { Manufacturer: "WATTS" }, apply: true, dryRun: false }
  }]));
  guardGenericTeammateDecision(request(text, [{ action_id: "apply-value", method: "POST", path: "/revit/set-parameters", status: "done", result_json: { ok: true } }]), response([{
    action_id: "wrong-value", method: "POST", path: "/revit/get-parameters", body: { elementIds: [42], parameterNames: ["Manufacturer"] }
  }]));
  const wrongValue = guardGenericTeammateDecision(request(text, [{
    action_id: "wrong-value", method: "POST", path: "/revit/get-parameters", status: "done",
    result_json: { ok: true, items: [{ id: 42, parameters: { Manufacturer: "JOSAM", Comments: "WATTS" } }] }
  }]), response([], "Verified."));
  assert.equal(wrongValue.teammate_loop_receipt?.verified, false);
});

test("leading read-only qualification keeps PDF registration as inspection", () => {
  for (const prompt of [
    "Read-only qualification. Interpret the attached PDF, validate source marks, and register three matching landmarks to the model. Do not modify Revit.",
    "Read-only validation: inspect the PDF and register its native view-frame evidence.",
    "Read-only existing-conditions qualification. Inspect the PDF, register three landmarks, and report its evidence ID. Do not create, delete, or alter Revit elements."
  ]) {
    const contract = buildTeammateTurnContract(request(prompt));
    assert.equal(contract.turn_kind, "inspection", prompt);
    assert.equal(contract.no_write, true, prompt);
    assert.equal(contract.write_authorized, false, prompt);
  }
});
test("visibility MCP host guard verifies only successful independent scale readback from the affected view", () => {
  for (const variant of ["exact", "wrong_view", "wrong_scale", "echo", "failed"] as const) {
    __testOnlyResetTeammateLoopState();
    const owner = {};
    const lease = beginTeammateLoopOwner(owner, request("Set view 42 scale to 96 and verify it."));
    try {
      const call = (body: Record<string, unknown>) => guardTeammateMcpCall(owner, { tool: "revit_call_tool",
        arguments: { method: "POST", path: "/revit/visibility", body } });
      const record = (gate: ReturnType<typeof call>, body: unknown) => recordTeammateMcpResult(owner, gate,
        { content: [{ type: "text", text: JSON.stringify(body) }] });
      const preview = call({ action: "set_scale", viewId: 42, scale: 96, dryRun: true });
      assert.equal(preview.allowed, true);
      record(preview, { status: "Success", dryRun: true });
      const apply = call({ action: "set_scale", viewId: 42, scale: 96, dryRun: false });
      assert.equal(apply.allowed, true);
      record(apply, { status: "Success", action: "set_scale", dryRun: false, view: { id: 42, scale: 96 } });
      assert.equal(teammateLoopReceiptForOwner(owner)?.verified, false);
      const read = call({ action: "get", viewId: 42 });
      assert.equal(read.allowed, true);
      const assertion = record(read, { status: variant === "failed" ? "Failed" : "Ok", action: "get", dryRun: false,
        view: variant === "echo" ? undefined : { id: variant === "wrong_view" ? 99 : 42, scale: variant === "wrong_scale" ? 48 : 96 },
        request: { view: { id: 42, scale: 96 } } });
      assert.equal(teammateLoopReceiptForOwner(owner)?.verified, variant === "exact");
      assert.equal(assertion?.mode === "target_bound_readback", variant === "exact");
    } finally { endTeammateLoopOwner(lease); }
  }
});


test("state questions inspect Revit while explicit combined edits keep their mutation contract", () => {
  for (const prompt of ["Is Revit connected?", "Are these ducts connected?", "Does this model contain mechanical equipment?", "Has Revit finished opening?"])
    assert.equal(classifyAgentTurn(prompt), "inspection", prompt);
  for (const prompt of ["Is Revit connected? Then delete the selected duct.", "Are these ducts connected? If not, connect them.", "12x10 SUPPLY DUCT at the marked branch"])
    assert.equal(classifyAgentTurn(prompt), "mutation", prompt);
});

for(const body of [{action:'list',scheduleId:1542917},{action:'detail',scheduleId:1542917,includeFields:false}])
 test('schedule readback admission retains the actual action and field selector '+JSON.stringify(body),()=>{
  __testOnlyResetTeammateLoopState();const owner={};
  const lease=beginTeammateLoopOwner(owner,request('Create schedule TEST MECHANICAL EQUIPMENT.'));
  try{
   const apply=guardTeammateMcpCall(owner,{tool:'revit_call_tool',arguments:{method:'POST',path:'/revit/create-schedule',body:{name:'TEST MECHANICAL EQUIPMENT',dryRun:false}}});
   assert(apply.allowed);recordTeammateMcpResult(owner,apply,{content:[{type:'text',text:JSON.stringify({status:'Success',schedule:{id:1542917,name:'TEST MECHANICAL EQUIPMENT'}})}]});
   const read=guardTeammateMcpCall(owner,{tool:'revit_call_tool',arguments:{method:'POST',path:'/revit/schedules',body}});
   assert(read.allowed);recordTeammateMcpResult(owner,read,{content:[{type:'text',text:JSON.stringify({status:'Ok',schedule:{id:1542917,name:'TEST MECHANICAL EQUIPMENT',fieldCount:4}})}]});
   assert.equal(teammateLoopReceiptForOwner(owner)?.verified,false);
  }finally{endTeammateLoopOwner(lease);}
 });
