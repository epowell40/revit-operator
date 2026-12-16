import { win32 } from "node:path";
import { payloadDigestV2 } from "@revitoperator/payload-digest-v2";
import { compactParameterReadResultForPrompt } from "../tool_result_compaction.js";
import type { EvidenceProjectionV1 } from "../evidence/evidence_ref.js";
import type { OperationResultStatusV2, OperationV2 } from "../domain/assignment-kernel/operation.js";
import { rawEvidenceItemBudget, modelEvidenceEnvelope } from "../evidence/model_context_budget.js";
import { projectAssignmentStatusForModel } from "./assignment_status_projection.js";
import { assignmentBudgetForPrompt } from "./assignment_budget_prompt.js";

// Only host-attached block objects may be consolidated. A native/source result
// that happens to resemble an index must never acquire host provenance.
const attachedObservationContexts = new WeakSet<object>();
function combineAttachedObservationContext(response: ReturnType<typeof adaptMcpToolCallResultToDynamicResponse>, text: string): boolean {
  try {
    const incoming = JSON.parse(text);
    if (!["revit-operator.model-observation-index/v2", "revit-operator.advisory-observation-index/v1"].includes(incoming?.schema)
      || !Array.isArray(incoming.observations)) return false;
    const { observations, ...metadata } = incoming;
    for (const item of response.contentItems) {
      if (item.type !== "inputText" || !attachedObservationContexts.has(item)) continue;
      const prior = JSON.parse(item.text);
      const { observations: previous, ...priorMetadata } = prior;
      // Budget, warnings, coverage, unknown effects and pending checks must all
      // agree exactly. Differing control snapshots remain separate and visible.
      if (!Array.isArray(previous) || JSON.stringify(metadata) !== JSON.stringify(priorMetadata)) continue;
      const seen = new Set<string>();
      item.text = JSON.stringify({ ...metadata, observations: [...previous, ...observations].filter(observation => {
        const key = JSON.stringify(observation);
        if (seen.has(key)) return false;
        seen.add(key); return true;
      }) });
      return true;
    }
  } catch { /* Unfamiliar/malformed context is preserved verbatim. */ }
  return false;
}

/** Code mode joins text blocks with newlines. Keep a retrieved JSON selection
 * and its host observation metadata in one parseable object. Never change the
 * selection itself or turn a plain error / image response into a success. */
export function attachDynamicObservationContext(
  response: ReturnType<typeof adaptMcpToolCallResultToDynamicResponse>,
  tool: unknown,
  observationContext: string | null
): void {
  if (!observationContext) return;
  // Nested execution/readback responses can already carry this exact index.
  // Keep one byte-identical text block; never merge or discard a newer index,
  // source text containing a quoted index, images, or the underlying result.
  if (response.contentItems.some(item => item.type === "inputText" && item.text === observationContext)) return;
  if (combineAttachedObservationContext(response, observationContext)) return;
  if (tool === "operator_retrieve_evidence" && response.success && response.contentItems.length === 1) {
    const item = response.contentItems[0]!;
    if (item.type === "inputText") {
      try {
        const payload = JSON.parse(item.text);
        const index = JSON.parse(observationContext);
        const field = index?.schema === "revit-operator.model-observation-index/v2" ? "model_observation_index"
          : index?.schema === "revit-operator.advisory-observation-index/v1" ? "advisory_observation_index" : null;
        if (payload?.ok === true && payload?.result?.schema === "revit-operator.evidence-retrieval.v1"
          && field) {
          item.text = JSON.stringify({ ...payload, [field]: index });
          return;
        }
      } catch { /* Preserve the original correction contract below. */ }
    }
  }
  const item = { type: "inputText" as const, text: observationContext };
  attachedObservationContexts.add(item);
  response.contentItems.push(item);
}

function parseToolArguments(value: unknown): any {
  if (typeof value !== "string") return value && typeof value === "object" ? value : {};
  try {
    const parsed = JSON.parse(value);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function compactDynamicMcpTextForCodex(tool: unknown, rawArguments: unknown, text: string): string {
  if (tool === "operator_manage_work_plan") {
    try {
      const payload = JSON.parse(text);
      const budget = payload?.budget_status;
      if (payload?.ok !== false && budget?.resources && budget?.allocation && budget?.cost_estimate && budget?.token_breakdown) {
        return JSON.stringify({ ...payload, budget_status: assignmentBudgetForPrompt(budget) });
      }
    } catch { /* Preserve failure or unfamiliar contracts unchanged. */ }
    return text;
  }
  if (tool === "operator_evaluate_assignment_criteria" || tool === "operator_request_assignment_input") {
    try {
      const projected = projectAssignmentStatusForModel(JSON.parse(text));
      return projected ? JSON.stringify(projected) : text;
    } catch { return text; }
  }
  if (typeof tool !== "string" || tool.trim() !== "revit_call_tool") return text;
  const args = parseToolArguments(rawArguments);
  const path = typeof args.path === "string" ? args.path.trim().toLowerCase() : "";
  if (path !== "/revit/get-parameters") return text;
  try {
    const parsed = JSON.parse(text);
    // A schema/transport rejection is a correction contract, not a parameter
    // result. The success-only compactor otherwise erases its error and issues.
    if (parsed?.error || parsed?.isError === true || parsed?.ok === false || parsed?.success === false) return text;
    const body = parseToolArguments(args.body);
    const requestedNames = Array.isArray(body.names)
      ? body.names.filter((name: unknown): name is string => typeof name === "string" && Boolean(name.trim()))
      : [];
    const requestedElementCount = Array.isArray(body.elementIds) ? body.elementIds.length : 0;
    const maxEvidence = requestedNames.length > 0 && requestedElementCount > 0
      ? Math.max(16, Math.min(100, requestedNames.length * requestedElementCount))
      : 16;
    return JSON.stringify(compactParameterReadResultForPrompt(parsed, {
      maxEvidence,
      maxElementIds: 64,
      preferredParameterNames: requestedNames
    }), null, 2);
  } catch {
    return text;
  }
}

/** The fixed link route returns a plan before entering a transaction. Explain
 * this precise diagnostic without promoting it to a successful preview. */
function linkPlanNotice(op: OperationV2 | undefined, payload: unknown): string | null {
  const r = op?.result, route = "/revit/link-revit";
  if (!op || !r || op.capability_id !== "revit_call_tool" || op.requested_effect !== "preview"
      || op.settlement_state !== "settled" || op.dispatch_authority !== "native" || op.persistent_effect !== "none"
      || op.input.method !== "POST" || op.input.path !== route || r.operation_id !== op.operation_id
      || r.request_identity?.method !== "POST" || r.request_identity.path !== route
      || r.request_identity.request_signature !== op.request_identity?.request_signature
      || r.authority !== "native-host" || r.status !== "failed_after_dispatch" || r.dispatch_state !== "dispatched"
      || r.result_schema_id !== "operator-native/POST:/revit/link-revit/v2" || r.error_code !== "native_preview_execution_unproven"
      || r.native_transaction_state !== "not_started" || r.persistent_effect !== "none" || r.affected_target_identities?.length
      || !r.raw_payload_hash || !r.observation_required || !op.observation_ids.length || r.native_artifact_receipt || r.native_lifecycle_receipt)
    return null;
  const b = op.input.body as Record<string, unknown> | undefined;
  const full = (payload as { plan?: { sourceFullPath?: unknown } } | null)?.plan?.sourceFullPath;
  if (!b || b.dryRun !== true || (b.action ?? "link") !== "link"
      || Object.keys(b).some(k => !["action", "sourcePath", "dryRun", "x", "y", "z", "pin"].includes(k))
      || typeof b.sourcePath !== "string" || !/\.rvt$/i.test(b.sourcePath.trim()) || typeof full !== "string" || !win32.isAbsolute(full)
      || typeof (b.pin ?? false) !== "boolean" || ![b.x ?? 0, b.y ?? 0, b.z ?? 0].every(Number.isFinite)) return null;
  const sourcePath = b.sourcePath.trim(), offset = { x: b.x ?? 0, y: b.y ?? 0, z: b.z ?? 0 }, pin = b.pin ?? false;
  const requested = win32.normalize(sourcePath).toLowerCase(), resolved = win32.normalize(full).toLowerCase();
  if (win32.isAbsolute(requested) ? resolved !== requested : !resolved.endsWith("\\" + requested)) return null;
  // Bind both the supplied bytes and the exact C# shape to the settled digest.
  // Additional flags, conflicting aliases and any changed IDs suppress the notice.
  const expected = { status: "Dry Run", dryRun: true,
    plan: { sourcePath, sourceFullPath: full, dryRun: true, placement: "origin", offset, pin },
    transaction: { status: "not_started", committed: false,
      modified_element_ids: [], affected_element_ids: [], added_element_ids: [], deleted_element_ids: [] } };
  try {
    if (payloadDigestV2(expected).digest !== r.raw_payload_hash || payloadDigestV2(payload).digest !== r.raw_payload_hash) return null;
  } catch { return null; }
  return "[link_plan_only] Revit returned the origin placement plan (offset " + JSON.stringify(offset) + ", pin " + pin
    + "). No link transaction ran. Loading and rollback remain untested. This route creates new link types with absolute paths."
    + " Repeating this dry run cannot prove execution. Respect the current authorization and any required preview checks. Verify any actual link independently.";
}

export function adaptMcpToolCallResultToDynamicResponse(
  result: any,
  context?: {
    tool?: unknown; arguments?: unknown; projections?: EvidenceProjectionV1[]; omitted?: number;
    canonicalStatus?: OperationResultStatusV2;
    canonicalOperation?: OperationV2;
  }
): { contentItems: Array<{ type: "inputText"; text: string } | { type: "inputImage"; imageUrl: string }>; success: boolean } {
  const contentItems: Array<{ type: "inputText"; text: string } | { type: "inputImage"; imageUrl: string }> = [];
  const content = Array.isArray(result?.content) ? result.content : [];
  // operator_retrieve_evidence is the reviewed, byte-bounded expansion edge.
  // Its selection must reach the model directly; projecting the retrieval
  // result itself creates an evidence-reference recursion in which the model
  // can never consume the requested fields. The V2 settlement path still
  // retains the retrieval result and its projection durably for audit/recovery.
  // Discovery data is control information, already filtered by the tool handler.
  // Keep complete small instructions visible instead of requiring a retrieval
  // just to learn how to call a tool. Reserve space for the observation index;
  // omitted or oversized results must still use the supplied projection budget.
  const registryProjection = context?.projections?.length === 1 ? context.projections[0] : undefined;
  const registryDiscovery = context?.tool === "revit_tool_registry"
    && registryProjection?.source === "assignment_kernel_v2:revit_tool_registry"
    && registryProjection.trust_level === "host_observed"
    && registryProjection.tool_documentation?.kind === "catalog";
  const discovery = registryDiscovery || context?.tool === "revit_search_tools" || context?.tool === "revit_tool_doc" || context?.tool === "operator_discover_capabilities";
  const textOnly = content.length === 1 && content[0]?.type === "text" && typeof content[0].text === "string";
  const exposeBoundedDiscovery = discovery && textOnly && (context?.omitted ?? 0) === 0
    && Buffer.byteLength(content[0].text, "utf8") <= Math.max(0, rawEvidenceItemBudget() - 2048);
  const exposeFocusedRetrieval = context?.tool === "operator_retrieve_evidence" || result?.isError === true || exposeBoundedDiscovery;
  const hasProjectionContext = Array.isArray(context?.projections)
    && (context!.projections!.length > 0 || (context?.omitted ?? 0) > 0) && !exposeFocusedRetrieval;
  if (hasProjectionContext) {
    contentItems.push({
      type: "inputText",
      text: JSON.stringify(modelEvidenceEnvelope(context!.projections!, context!.omitted ?? 0))
    });
  }
  let attachedImages = 0;
  for (const item of content) {
    if (hasProjectionContext && item?.type !== "image") continue;
    if (item?.type === "text" && typeof item.text === "string") {
      contentItems.push({ type: "inputText", text: result?.isError === true ? item.text : compactDynamicMcpTextForCodex(context?.tool, context?.arguments, item.text) });
      continue;
    }
    if (item?.type === "image" && typeof item.data === "string" && typeof item.mimeType === "string") {
      if (attachedImages < 3) {
        contentItems.push({ type: "inputImage", imageUrl: `data:${item.mimeType};base64,${item.data}` });
        attachedImages += 1;
      }
      continue;
    }
    try {
      contentItems.push({ type: "inputText", text: JSON.stringify(item) });
    } catch {
      contentItems.push({ type: "inputText", text: String(item) });
    }
  }
  if (contentItems.length === 0 && result?.structuredContent !== undefined) {
    const text = JSON.stringify(result.structuredContent);
    contentItems.push({ type: "inputText", text: result?.isError === true ? text : compactDynamicMcpTextForCodex(context?.tool, context?.arguments, text) });
  }
  if (contentItems.length === 0) contentItems.push({ type: "inputText", text: result?.isError ? "MCP tool failed without an error body." : "MCP tool completed without output." });
  // A successfully delivered MCP envelope can carry a refused native operation.
  // Keep the evidence while using the host-settled status for the tool outcome.
  const status = context?.canonicalStatus;
  const canonicalSuccess = status === undefined || status === "succeeded" || status === "completed_without_native_dispatch";
  if (context?.tool === "revit_call_tool" && status === "failed_after_dispatch" && result?.isError !== true) {
    const raw = (result?.structuredContent ?? result?.structured_content)?.observation?.raw_payload;
    const notice = linkPlanNotice(context.canonicalOperation, raw);
    if (notice) contentItems.push({ type: "inputText", text: notice });
  }
  return { contentItems, success: result?.isError !== true && canonicalSuccess };
}
