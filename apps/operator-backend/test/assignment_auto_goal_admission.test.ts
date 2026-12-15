import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { prepareAssignmentTurn, bindPreparedAssignmentToRequest } from "../src/assignments/turn_preparation.js";
import { classifyAutoGoalRequest } from "../src/goals/auto_goal.js";
import { getAssignmentKernelSnapshotV2 } from "../src/assignments/assignment_kernel_v2_store.js";
import { __testOnlyResetGoalListCache } from "../src/goals/service.js";
import { createOperatorBackendAuth } from "../src/operator_backend_auth.js";
import { runWithRequestContext } from "../src/request_context.js";
import { beginTeammateLoopOwner, endTeammateLoopOwner } from "../src/teammate_loop_runtime.js";
import { handleCodexDynamicToolCall } from "../src/brains/codex_dynamic_tool_handler.js";
import { OPERATOR_BACKEND_CONTRACT_VERSION } from "../src/contracts.js";
import { normalizeExternalAssignmentRequest, startExternalAssignmentRun } from "../src/assignments/external_assignment_start.js";
import { setAgentGoal } from "../src/goals/service.js";
import { buildTeammateTurnContract } from "../src/teammate_loop_runtime.js";
import { navigationPreservationRequests, scopedFurtherChangeRequests } from "./navigation_preservation.fixtures.js";

test("multiline engineering briefs survive normal admission, provider binding and a fresh process", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-multiline-brief-"));
  const previousRoot = process.env.OPERATOR_WORKSPACE_ROOT;
  const previousV2 = process.env.OPERATOR_ASSIGNMENT_KERNEL_V2;
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  process.env.OPERATOR_ASSIGNMENT_KERNEL_V2 = "1";
  __testOnlyResetGoalListCache();
  const prompt = [
    "Prepare a source-checked workbook for these spaces. Do not change Revit.",
    "", "| Space | Supply CFM | Return CFM |", "| --- | ---: | ---: |",
    "| 301 | 600 | 600 |", "| 307 | Ask me | Ask me |", "",
    "Preserve this literal example when recording the review note:",
    "```text", "  Supply:  0", "    Exhaust: 75", "```", "",
    "Ask for missing flows. Keep the original instructions when I answer.",
    ...Array.from({ length: 100 }, (_, index) => `Review item ${index + 1}: preserve missing or conflicting space information.`),
    "Final constraint after 5,000 characters: do not infer the missing flows."
  ].join("\n");
  try {
    runWithRequestContext({ operator_backend_auth: createOperatorBackendAuth("shared_token", "test-token") }, () => {
      assert.equal(classifyAutoGoalRequest(prompt).objective, prompt);
      const prepared = prepareAssignmentTurn({ sessionId: "multiline-ui", messageId: "brief", userText: prompt,
        toolResults: [], source: "chat", createdBy: null,
        requestContext: { revit: { document: { projectIdentity: { fingerprint: "test-model" } } } } });
      assert.equal(prepared?.kernelVersion, 2);
      const snapshot = getAssignmentKernelSnapshotV2(prepared!.assignmentId)!;
      assert.equal(snapshot.spec.source_user_request, prompt);
      assert.equal(snapshot.spec.requested_effect, "apply", "exporting the requested workbook is an artifact write");
      const bound = bindPreparedAssignmentToRequest({ session_id: "multiline-ui", user_text: prompt } as any, prepared);
      assert.equal((bound.context as { ui: { authoritative_user_text: string } }).ui.authoritative_user_text, prompt);
      const storeUrl = new URL("../src/assignments/assignment_kernel_v2_store.js", import.meta.url).href;
      const child = spawnSync(process.execPath, ["--import", import.meta.resolve("tsx"), "--input-type=module", "-e", `
        import { getAssignmentKernelSnapshotV2 } from ${JSON.stringify(storeUrl)};
        const snapshot = getAssignmentKernelSnapshotV2(${JSON.stringify(prepared!.assignmentId)});
        console.log(JSON.stringify({ source: snapshot.spec.source_user_request, terminal: snapshot.terminal }));
      `], { encoding: "utf8", timeout: 20_000 });
      assert.equal(child.status, 0, child.stderr || child.error?.message);
      assert.deepEqual(JSON.parse(child.stdout), { source: prompt, terminal: false });
    });
  } finally {
    if (previousRoot === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
    else process.env.OPERATOR_WORKSPACE_ROOT = previousRoot;
    if (previousV2 === undefined) delete process.env.OPERATOR_ASSIGNMENT_KERNEL_V2;
    else process.env.OPERATOR_ASSIGNMENT_KERNEL_V2 = previousV2;
    __testOnlyResetGoalListCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

for (const [effect, prompt, facts] of [
  ["apply", "In this disposable Snowdon model, find every mechanical-equipment instance whose Mark begins with HRU and change only that prefix to ERU. Preserve every remaining character exactly, preflight collisions and read-only/grouped targets, apply the complete bounded set, then query all affected IDs and prove the HRU count is zero and the ERU replacement count equals the original HRU count.", ["task.result_available"]],
  ["apply", "Change every supply device Mark prefix from OLD to NEW, preserve the suffix, and count the updated devices by type to verify the change.", ["task.result_available"]],
  ["preview", "Preview changing every equipment Mark prefix from OLD to NEW and report the count by type. Do not apply any changes.", ["task.preview_valid"]],
  ...navigationPreservationRequests.map(prompt => ["read", prompt, ["task.result_available"]] as const),
  ...scopedFurtherChangeRequests.map(prompt => ["apply", prompt, ["task.result_available"]] as const),
  ["apply", "This is a software acceptance exercise using synthetic airflows, not a project HVAC design. For the 12 spaces below, prepare a source-checked input workbook, a proposed device quantity schedule, and a short missing-input/review schedule. Do not change Revit.", ["task.result_available"]],
  ["read", "Review the Heat Recovery Unit Summary schedule in the open model. Tell me how many equipment rows it contains, identify rows with missing Space Number or Space Name, and give me a brief prioritized assessment of what needs attention. Distinguish an actual blank schedule field from information a tool could not read. Do not change the model.", ["task.result_available"]],
  ["read", "Count the rows in the equipment schedule and identify blank fields. Do not change the model.", ["task.result_available"]],
  ["read", "Read-only qualification. The attached PDF is the M104 existing-conditions source for Level 4. Do not modify Revit. Interpret the whole sheet, validate its geometry, and register it to the open model only if three landmarks match. Report native_write_allowed:false.", ["task.result_available"]],
  ["read", "Read-only existing-conditions qualification. Inspect the PDF and register three landmarks to the open model. Do not create, delete, or alter Revit elements. Stop after registration and report the evidence ID and ambiguity.", ["task.result_available"]],
  ["read", "Read-only existing-conditions qualification. The attached M104 PDF is the record drawing for Level 4 of this disposable sample. Focus on rooms 403–409 and the visible ducts around room 406. First inspect the PDF page and necessary detail crops, then validate a structured interpretation from the actual marks. Identify at least three matching architectural landmarks in the current model and register the PDF to the L4 plan. Do not create, delete, or alter Revit elements. Do not complete the task or infer model coordinates from the PDF until registration succeeds. Stop after registration and report its evidence ID, fit/residual, a few source-bound duct primitives, and unresolved size/elevation or symbol ambiguity. If a crop or landmark is insufficient, say exactly what is missing.", ["task.result_available"]],
  ["read", "Read-only validation: inspect the attached PDF and the Level 4 plan in the open Revit model. Register matching source landmarks as evidence and report ambiguity.", ["task.result_available"]],
  ["read", "Audit all air terminals and count the missing airflow values. Give me a prioritized gap list. Do not change the model.", ["task.result_available"]],
  ["read", "Is Revit connected?", ["task.result_available"]],
  // The documented first prompt must be read-only even without semantic intake.
  ...[
    "What model and view are open?",
    "What model and view are open? Do not change anything.",
    "Which project and active view are open?",
    "What model do I have open in Revit?",
    "Is there a model open in Revit?",
    "What type is this duct?",
    "What is the Mark of the selected door?",
    "What is the scale of this view?",
    "What is the view's scale?",
    "What is the current filter on this view?",
    "Can you check for duplicate door marks?",
    "Can you explain how to rename this sheet?",
    "Find the selected duct and tell me its size. Do not make any changes.",
    "Inspect this duct. Don’t change anything."
  ].map(prompt => ["read", prompt, ["task.result_available"]] as const),
  ...[
    "Check if open, if missing create it.",
    "Which room is this? Move the tag.",
    "What changed? Correct the error.",
    "What is this? Correct the error.",
    "What model and view are open? Then delete the selected duct.",
    "Which model and view are open? Then save the model.",
    "Is there a model open? If not, open the template model.",
    "Please check for duplicate door marks and fix them.",
    "What is the current filter on this view? Turn it off.",
    "What is the view scale? Please set it to 1:100.",
    "Could you explain how to rename this sheet, then please rename it to Test?",
    "Please lay out the diffusers in room 405."
  ].map(prompt => ["apply", prompt, ["task.result_available"]] as const),
  ["preview", "Dry run only: rename sheet M101 to Pilot Test.", ["task.preview_valid"]],
  ["preview", "Preview moving this duct 6 inches east. Do not commit.", ["task.preview_valid"]],
  ["read", "Are these ducts connected?", ["task.result_available"]],
  ["read", "Does this model contain mechanical equipment?", ["task.result_available"]],
  ["apply", "Is Revit connected? Then delete the selected duct.", ["task.result_available"]],
  ["read", "Please check the drafting view we just created. Keep the existing view and report its name and scale.", ["task.result_available"]],
  ["read", "Inspect the current view scale.", ["task.result_available"]],
  ["read", "Use custom C# to count a sample of up to twenty ducts by type. Make no model changes.", ["task.result_available"]],
  ["read", "Exercise C# compile repair and group the sampled ducts by TypeName. Use snapshot_limit 20. Make no model changes.", ["task.result_available"]],
  ["read", "Count all ducts by type in this sample model.", ["inventory.complete", "inventory.total", "inventory.group"]],
  ["read", "Verify the existing PDF. The print already happened: do not print again, launch Revit, modify the PDF, or change a model. Inspect the file and its visible contents, confirm whether it contains the Snowdon Towers M000 cover sheet, and report its page count and actual file size. Refresh the PDF viewer if it still shows an error from opening the file before printing finished.", ["task.result_available"]],
  ["read", "Verify the existing PDF. Do not print again, launch Revit, modify the PDF, or change a model. Report its page count and actual file size.", ["task.result_available"]],
  ["apply", "Do not modify the PDF, but change the selected duct Mark to TEST.", ["task.result_available"]],
  ["apply", "Do not print again; change the selected duct Mark to TEST.", ["task.result_available"]],
  ["read", "Count the pages in the existing PDF and report the file size. Do not modify anything.", ["task.result_available"]],
  ["read", "Report the PDF page count, then count all ducts by type in the Revit model. Do not change anything.", ["inventory.complete", "inventory.total", "inventory.group"]],
  ["read", "Inspect a sample, then count all ducts in the model by type.", ["inventory.complete", "inventory.total", "inventory.group"]],
  ["apply", "Check the view scale, then set it to 100.", ["task.result_available"]],
  ["apply", "Report its name and scale the view to 100.", ["task.result_available"]],
  ["read", "Count all air devices in the project and break the total down by family and type. Do not change the model.", ["inventory.complete", "inventory.total", "inventory.group"]],
  ["read", "Tell me what is selected in Revit, its size, and which system it belongs to. Leave the model unchanged.", ["task.result_available"]],
  ["read", "What size is this?", ["task.result_available"]],
  ["read", "What is the diameter of the selected duct?", ["task.result_available"]],
  ["read", "Which system does this belong to?", ["task.result_available"]],
  ["read", "Give me a CSV of the Level 4 equipment: name, family/type, level, and location in feet.", ["task.result_available"]],
  ["read", "First prepare a proposed zoning schedule for one floor and identify rooms where you need my input. Do not draw the zones or place VAVs yet.", ["task.result_available"]],
  ["apply", "Prepare a proposed layout, then place the devices.", ["task.result_available"]],
  ["read", "Our Revit add-in uses ElementId.IntegerValue. Find out what needs to change for Revit 2026 while keeping Revit 2023 support. Explain the fix; do not edit the add-in.", ["task.result_available"]],
  ["preview", "Run a rollback preview moving the selected device one foot east. Do not commit.", ["task.preview_valid"]],
  ["preview", "Pick an accessory on this plan and show me what would be removed or disconnected if we deleted it. Leave it in place for now.", ["task.preview_valid"]],
  ["preview", "Show me what would change if we moved this equipment. Leave it unchanged.", ["task.preview_valid"]],
  ["apply", "Turn off the architectural room stuff on the Level 4 mechanical plans. Leave the MEP spaces alone.", ["task.result_available"]],
  ["apply", "Put QA REVIEW in Comments for this pipe.", ["task.result_available"]],
  ["apply", 'Local development qualification: duplicate the existing M000 cover sheet with its views and detailing. Use POST /revit/duplicate-sheet with {"sourceSheetNumber":"M000","option":"views_and_detailing","newNumber":"TEMP-M000-CHECK","newName":"Cover Sheet - Working Copy","dryRun":false,"verify":true}. M000 exists and TEMP-M000-CHECK was just confirmed available. Then read back the created sheet to verify its identity and contents.', ["task.result_available"]],
  ["apply", "Duplicate sheet M000 with dryRun=false.", ["task.result_available"]],
  ["preview", 'Preview only: duplicate sheet M000. The example includes {"dryRun":false}; do not commit.', ["task.preview_valid"]],
  ["preview", 'Duplicate sheet M000 with {"dryRun":true}. Do not commit.', ["task.preview_valid"]],
  ["read", 'Read-only: inspect sheet M000. The sample request uses {"dryRun":false}. Do not change the model.', ["task.result_available"]],
  ["apply", "Show the supply ducts in red on this plan.", ["task.result_available"]],
  ["apply", "Center this device between the two next to it.", ["task.result_available"]],
  ["apply", "Save the settings from this plan as TEST COORDINATION TEMPLATE.", ["task.result_available"]],
  ["apply", "Tidy up the crowded tags without changing what they label.", ["task.result_available"]],
  ["apply", "Show me what would change if we moved this equipment, then apply the move.", ["task.result_available"]],
  ["apply", "On this disposable Level 4 sample, reconstruct the first source-bound 8-inch duct segment in the now-cleared Unit 403 area from the M104 PDF we registered earlier in this chat. First rebind that verified registration using a fresh complete L4 grid observation. Inspect the cleared model and nearby like ducts to justify system, type, size, and an assumed elevation. Stage a dry run; if it is safe and faithfully follows one registered source primitive, create only that first duct segment with both ends open and record which source continuations remain unresolved. Independently verify its native geometry and both physical connectors. Do not invent branches, do not use hidden fixture IDs, and do not claim the multi-room network is complete.", ["task.result_available"]],
  ["apply", "Dry-run the proposed duct; if the geometry and system are supported, create it and independently verify both ends.", ["task.result_available"]],
  ["apply", "Preview the proposed duct, then draw it in the disposable model and verify it.", ["task.result_available"]],
  ["apply", "Continue drafting the existing HVAC for Studio Unit 404 on L4 from the attached original M104 record drawing and the open disposable Revit model with Architectural background loaded. The previous task placed HRU404 (1543471), a connected east Return Air run (1543498, 1543501, 1543504, 1543507, 1543509), and a verified 8-inch west-side Supply Air starter duct (1543517). Do not recreate these or change Unit 403. From the open construction end of 1543517, follow the drawing-supported Supply Air path through Unit 404 toward its visible far end. Do the actual drafting in connected chunks, including required bends or size transitions if the drawing supports them; verify service, size, level, geometry, and physical connectors after each chunk. Keep working through the route until the source-visible path is covered or a material ambiguity prevents a defensible edit. If blocked, preserve what is already connected and say exactly what remains. A single dry run or one more starter does not complete this requested route. Use drawing and model landmarks rather than hidden truth. Do not infer sizes or devices where the source is illegible.", ["task.result_available"]],
  ["apply", "Draw the connected duct route in the model. A dry run alone does not complete the task.", ["task.result_available"]],
  ["apply", "Continue laying out the supply duct until it reaches the final device. One preview would be insufficient.", ["task.result_available"]],
  ["preview", "Dry-run the proposed duct and tell me if it is safe to create. Do not create it yet.", ["task.preview_valid"]],
  ["preview", "Stage a dry run; if it is safe, report the proposed duct geometry. Leave the model unchanged.", ["task.preview_valid"]],
  ["apply", "Replace the selected note text with the exact literal 'Issued for Construction'.", ["task.result_available"]]
] as const) {
  test(`normal chat admits ${effect} auto-goals with a native evidence contract under V2`, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-auto-admission-"));
    const previousRoot = process.env.OPERATOR_WORKSPACE_ROOT;
    const previousV2 = process.env.OPERATOR_ASSIGNMENT_KERNEL_V2;
    process.env.OPERATOR_WORKSPACE_ROOT = root;
    process.env.OPERATOR_ASSIGNMENT_KERNEL_V2 = "1";
    __testOnlyResetGoalListCache();
    try {
      runWithRequestContext({ operator_backend_auth: createOperatorBackendAuth("shared_token", "test-token") }, () => {
        // Same admission edge as /chat and /chat/stream; no hand-made Goal or
        // benchmark-only acceptance criteria bypass the normal UI producer.
        const prepared = prepareAssignmentTurn({
          sessionId: "normal-ui-session", messageId: "normal-ui-message",
          userText: prompt, toolResults: [], source: "chat", createdBy: null,
          requestContext: { revit: { document: { projectIdentity: { fingerprint: "test-model" } } } }
        });
        assert.equal(prepared?.kernelVersion, 2);
        const snapshot = getAssignmentKernelSnapshotV2(prepared!.assignmentId)!;
        assert.equal(snapshot.spec.requested_effect, effect, prompt);
        if (prompt.startsWith("Continue drafting the existing HVAC for Studio Unit 404")) {
          assert.equal(snapshot.spec.work_plan_required, true, "the multi-chunk route must retain scope beyond one preview or edit");
          assert.equal(snapshot.spec.work_units.some(unit => unit.requested_effect === "apply"), true);
        }
        if (prompt.startsWith("Read-only existing-conditions qualification.")) {
          assert.equal(snapshot.spec.result_delivery_required, true, "read-only registration must permit a verified answer");
          assert.equal(snapshot.spec.work_units.some(unit => unit.requested_effect === "apply"), false);
        }
        if (navigationPreservationRequests.includes(prompt as any)) {
          assert.equal(snapshot.spec.result_delivery_required, true, "navigation must accept a verified read result");
          assert.equal(snapshot.spec.work_units.some(unit => unit.requested_effect === "apply"), false);
        }
        assert.equal(snapshot.current_binding.principal_id, "local:shared-token");
        assert.equal(snapshot.current_binding.document_fingerprint, "test-model");
        assert.equal(snapshot.spec.source_user_request, prompt);
        assert.equal(snapshot.spec.criteria.length, 1);
        assert.deepEqual(snapshot.spec.criteria[0]!.semantic_fact_requirements, facts);
        assert.equal(snapshot.spec.criteria[0]!.evidence_policy?.require_native_dispatch, true);
        assert.equal(snapshot.spec.criteria[0]!.evidence_policy?.require_current_generation, true);
        assert.equal(snapshot.terminal, false, "admission must not certify completion");
        assert.deepEqual(snapshot.criteria, {}, "no criterion passes before native evidence");
        const bound = bindPreparedAssignmentToRequest({ session_id: "normal-ui-session", user_text: prompt } as any, prepared);
        assert.equal(bound.assignment_id, snapshot.current_binding.assignment_id);
        assert.equal(bound.assignment_run_id, snapshot.current_binding.run_id);
        assert.equal(bound.assignment_generation, snapshot.current_binding.generation);
        assert.throws(() => prepareAssignmentTurn({ sessionId: "different-session", messageId: "foreign",
          userText: prompt, toolResults: [], source: "chat", createdBy: null, suppliedBinding: bound }), /stale_or_mismatched/);
        const external = normalizeExternalAssignmentRequest({ objective: prompt, start_assignment_run: true,
          success_criteria: ["Return the requested result with evidence."], work_budget: {
            mode: "sidecar_computer", source: "operator_desktop", source_user_request: prompt,
            requested_effect: effect === "apply" ? "read" : "apply", document_fingerprint: "test-model"
          } });
        const externalGoal = setAgentGoal("external-session", external as any);
        const externalRun = startExternalAssignmentRun({ goal: externalGoal, sessionId: "external-session", actor: "test" });
        assert.equal(getAssignmentKernelSnapshotV2(externalRun.assignmentId)!.spec.requested_effect, effect,
          "external controller and ordinary chat must create the same immutable effect contract");
        if (/page count|count the pages/i.test(prompt)) {
          const externalSnapshot = getAssignmentKernelSnapshotV2(externalRun.assignmentId)!;
          assert.deepEqual(externalSnapshot.spec.criteria[0]!.semantic_fact_requirements, facts,
            "Sidecar artifact inspection must not acquire unrelated Revit inventory requirements");
          assert.equal(externalSnapshot.terminal, false);
          assert.deepEqual(externalSnapshot.criteria, {}, "correct intake does not prove the file result");
        }
        const guard = buildTeammateTurnContract(bound);
        assert.equal(guard.write_authorized, effect === "apply", prompt);
        if (effect === "preview") assert.equal(guard.preview_required, true, prompt);
      });
    } finally {
      if (previousRoot === undefined) delete process.env.OPERATOR_WORKSPACE_ROOT;
      else process.env.OPERATOR_WORKSPACE_ROOT = previousRoot;
      if (previousV2 === undefined) delete process.env.OPERATOR_ASSIGNMENT_KERNEL_V2;
      else process.env.OPERATOR_ASSIGNMENT_KERNEL_V2 = previousV2;
      __testOnlyResetGoalListCache();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

test("context admission does not turn empty input, tool continuations, or unrelated conversation into new work", () => {
  const base = { sessionId: "no-admission", messageId: "no-admission", toolResults: [], source: "chat", createdBy: null };
  assert.equal(classifyAutoGoalRequest("What size is this?").shouldStart, false, "the regression requires contextual admission");
  assert.equal(prepareAssignmentTurn({ ...base, userText: "What size is this?" }), null);
  assert.equal(prepareAssignmentTurn({ ...base, userText: "", requestContext: { revit: {} } }), null);
  assert.equal(prepareAssignmentTurn({ ...base, userText: "What size is this?", toolResults: [{}] as any, requestContext: { revit: {} } }), null);
});

test("external source/objective mismatch is rejected while explicit structured assignments keep their contract", () => {
  const structured = { objective: "Structured work", work_budget: { requested_effect: "preview" }, start_assignment_run: true };
  assert.equal(normalizeExternalAssignmentRequest(structured), structured);
  assert.throws(() => normalizeExternalAssignmentRequest({ objective: "Read only", start_assignment_run: true,
    work_budget: { mode: "sidecar_computer", source: "operator_desktop", source_user_request: "Delete the branch" } }), /source_request_mismatch/);
});

test("a short UI read reaches the MCP boundary only with its admitted canonical binding", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "operator-context-mcp-"));
  const previous = [process.env.OPERATOR_WORKSPACE_ROOT, process.env.OPERATOR_ASSIGNMENT_KERNEL_V2];
  process.env.OPERATOR_WORKSPACE_ROOT = root;
  process.env.OPERATOR_ASSIGNMENT_KERNEL_V2 = "1";
  __testOnlyResetGoalListCache();
  try {
    await runWithRequestContext({ operator_backend_auth: createOperatorBackendAuth("shared_token", "test-token") }, async () => {
      const prompt = "What size is this?";
      const context = { revit: { source: { live: true }, document: { title: "Disposable", projectIdentity: { fingerprint: "model" } } } };
      const prepared = prepareAssignmentTurn({ sessionId: "short-read", messageId: "read", userText: prompt,
        toolResults: [], source: "chat_stream", createdBy: null, requestContext: context })!;
      let calls = 0;
      let binding = prepared.bindingV2;
      const runtime = { assignmentKernelV2Binding: () => binding, queueAssignmentKernelV2TurnStop: () => {},
        callTool: async (_tool: unknown, _args: unknown, callContext: any) => {
          calls += 1;
          assert.equal(callContext.assignmentKernelV2.binding.assignment_id, prepared.assignmentId);
          throw new Error("MCP test boundary reached before native dispatch");
        } };
      const owner = beginTeammateLoopOwner(runtime, bindPreparedAssignmentToRequest({ version: OPERATOR_BACKEND_CONTRACT_VERSION,
        session_id: "short-read", message_id: "read", user_text: prompt, context }, prepared));
      try {
        const request = { id: "context-read", method: "item/tool/call", params: { namespace: "revit_operator",
          turnId: "short-read-turn", tool: "revit_get_context", arguments: {} } } as any;
        const result = await handleCodexDynamicToolCall(runtime as any, request) as any;
        assert.equal(calls, 1, JSON.stringify(result));
        assert.match(JSON.stringify(result), /MCP test boundary reached/);
        assert.equal(getAssignmentKernelSnapshotV2(prepared.assignmentId)!.terminal, false);
        binding = undefined;
        const denied = await handleCodexDynamicToolCall(runtime as any, { ...request, id: "unbound-read" }) as any;
        assert.equal(calls, 1);
        assert.equal(denied.success, false);
      } finally { endTeammateLoopOwner(owner); }
    });
  } finally {
    for (const [index, key] of ["OPERATOR_WORKSPACE_ROOT", "OPERATOR_ASSIGNMENT_KERNEL_V2"].entries()) {
      if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index];
    }
    __testOnlyResetGoalListCache();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
