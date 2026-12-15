import {checkedTeammateVerificationAssertionV2,type TeammateVerificationAssertionV2} from "./teammate_verification_assertion.js";
import { resultSucceeded, mcpResultSucceeded } from "./teammate_result_status.js";
import {createDesktopHelperCallLeaseV1,type DesktopHelperCallLeaseV1} from './brains/desktop_helper_budget.js';
import {getAssignmentKernelSnapshotV2} from './assignments/assignment_kernel_v2_store.js';
import { reviewedTeammateNativeAliasRequest } from './teammate_native_aliases.js';
import { formatTeammateTurnContractValue, requestedPreviewOperation } from "./teammate_turn_contract_format.js";
import { clearVerification, clearKnownNoEffectApply, markVerified, reconcileCanonicalFinalVerification, reconcileCanonicalOutstandingVerification, retainApplyArtifactReceipt } from "./teammate_verification_state.js";
import type { OperationV2 } from "./domain/assignment-kernel/operation.js";
import type { AssignmentSnapshotV2 } from "./domain/assignment-kernel/snapshot.js";
import { canonicalNativeNoChangeForTeammate } from "./teammate_canonical_settlement.js";
import { createHash } from "node:crypto";
import { revitRouteEffect } from "./action_path_mutability.js";
import type { ActionCall, ChatRequest, ChatResponse, ToolResult } from "./contracts.js";
import { hasExplicitMutationVerb, hasAffirmativeMutationVerb } from "./revit_mutation_intent.js";
import { authorizedArtifactExportPath, requestedArtifactExportPaths } from "./artifact_export_intent.js";
import { COORDINATED_GLOBAL_NO_WRITE, hasAuthoritativeLeadingNoWriteFraming, hasEffectiveNoWriteFraming, hasNoncommittingChangePreviewRequest, previewIntentText } from "./no_write_intent.js";
import { activeHostVersionYear, evidenceIsKnownNoEffectFailure, openModelActiveHostMismatch } from "./revit_host_model_inventory.js";
import { buildTeammateLoopReceipt, successfulPreviewReceipt, type SuccessfulPreviewReceipt } from "./teammate_loop_receipt.js";
import { gateTeammateLoopAttempt, isTeammateDiscoveryPath, isTeammateDiscoveryTool, newTeammateLoopAttemptBudget, recordSuccessfulTeammateDiscovery, recordTeammateEvidenceResult, registerTeammateLoopAttempt, type TeammateLoopAttemptBudget } from "./teammate_loop_attempt_budget.js";
import { missingOpaqueMutationInputs, mutationIntentBlockReason } from "./teammate_mutation_intent_binding.js";
import { canonicalTeammateInputs, canonicalTeammateOperationScope, normalizedTeammateUserText as normalizedUserText, type TeammateTaskRequest } from "./teammate_assignment_inputs.js";
import { expectedPostconditionValuesV2, observedPostconditionValuesV2, observedReadbackCallValuesV2 } from "./postcondition_verification_v2.js";
import { createdViewIdsFromIdentitiesV2, duplicatedViewDetailingSatisfiedV2 } from "./verification/view_owned_detailing_v2.js";
import {isReservedVectorPageContinuationV2} from './brains/committed_readback_reservations_v2.js';
import type {CodexServerRequest} from './codex/app_server.js';
import { nativeArtifactPostconditionV2 } from "./verification/native_artifact_contract_v2.js";
import { hasRevitTurnContext } from "./revit_context_policy.js";
import { isStandaloneAssistantRequest } from "./goals/standalone_assistant_request.js";
import { familySessionOpenedV1, familySessionReloadedV1, familySessionSavedV1, familySessionClosedV1 } from "./verification/family_session_open_v1.js";
import {
  explicitTargetAbsenceV2,
  explicitVerificationV2,
  substantiveReadbackV2,
  verificationObservationPayloadV2
} from "./teammate_verification_evidence.js";
import { operationTargetSelectorV2, verificationCapabilityAdmissionForPathsV2 } from "./verification/verification_capability_admission_v2.js";
import { isRedundantEvidenceItemRange, recordSuccessfulEvidenceItemRange, type SuccessfulEvidenceItemRange } from "./teammate_evidence_range_guard.js";

export type AgentTurnKind = "conversation" | "inspection" | "navigation" | "mutation";
export type TeammateContextState = "not_required" | "live" | "missing" | "invalid";
export type TeammateLoopStage = "answer" | "clarify" | "ground" | "discover" | "preview" | "apply" | "verify" | "report" | "blocked";

export type TeammateTurnContract = {
  schema: "revit-operator.teammate-loop.v1";
  turn_kind: AgentTurnKind;
  intent_summary: string;
  ambiguity: "none" | "low" | "material";
  context_state: TeammateContextState;
  stage: TeammateLoopStage;
  no_write: boolean;
  model_effect_limit?: "read" | "preview" | "apply";
  write_authorized: boolean;
  file_export_paths?: readonly string[];
  preview_required: boolean;
  max_apply_attempts: 32;
  verification_required: boolean;
  required_user_inputs: string[];
  user_text_sha256: string;
  document_signature: string | null;
};

export type TeammateMcpEffect = "read" | "evidence_read" | "interaction" | "completion_claim" | "navigation" | "discovery" | "preview" | "apply" | "unknown";
export type TeammatePendingCall = {
  effect: TeammateMcpEffect;
  signature: string;
  path: string;
  target_tokens: string[];
  principal_target_tokens: string[];
  expected_values: string[];
  operation: string;
  raw_body: unknown;
};
type Effect = TeammateMcpEffect;
type PendingCall = TeammatePendingCall;
type DocumentedToolRoute = { method: "GET" | "POST"; path: string };

export type TeammateLoopState = {
  desktop_helper_scope?:unknown;
  desktop_helper_call_lease?:DesktopHelperCallLeaseV1|null;
  canonical_supervision_only?: boolean;
  key: string;
  contract: TeammateTurnContract;
  attached_pdf_requires_registered_route: boolean;
  expires_at_ms: number;
  successful_preview_signatures: Set<string>;
  successful_preview_operations: Set<string>;
  pending: Map<string, PendingCall>;
  preview_action_ids: string[];
  preview_receipts: SuccessfulPreviewReceipt[];
  preview_restoration_required: boolean;
  preview_restoration_target_tokens: Set<string>;
  apply_action_id: string | null;
  apply_operation_id: string | null;
  verification_action_ids: string[];
  stage_verification_start_index: number;
  apply_attempts: number;
  stage_apply_attempts: number;
  apply_succeeded: boolean;
  apply_signature: string;
  completed_apply_signatures: Set<string>;
  apply_target_tokens: Set<string>;
  apply_target_tokens_inferred: boolean;
  apply_expected_values: Set<string>;
  verification_observed_target_tokens: Set<string>;
  verification_observed_values: Set<string>;
  verification_has_substantive_readback: boolean;
  apply_call: PendingCall | null;
  apply_artifact_receipt?: unknown;
  verified: boolean;
  verification_mode: "none" | "explicit_apply_receipt" | "target_bound_readback" | "trusted_dynamic_program_receipt";
  verification_action_id: string | null;
  verification_evidence_sha256: string | null;
  tool_doc_calls: number;
  documented_tool_routes: Map<string, DocumentedToolRoute>;
  successful_evidence_item_ranges: SuccessfulEvidenceItemRange[];
  attempt_budget: TeammateLoopAttemptBudget;
  blocked_reason: string | null;
  active_host_version_year: string;
  authoritative_user_text: string;
  authenticated_replacement_text?: string;
};

export type TeammateLoopOwnerLease = { owner: object; state: TeammateLoopState; turn_id: string | null };
export type TeammateMcpGate = { allowed: boolean; message?: string; call?: PendingCall; state?: TeammateLoopState };
export type {TeammateVerificationAssertionV2} from "./teammate_verification_assertion.js";

const statesByTurn = new Map<string, TeammateLoopState>();
const statesByOwner = new WeakMap<object, { unbound: Set<TeammateLoopOwnerLease>; by_turn: Map<string, TeammateLoopOwnerLease> }>();
const MAX_STATE_AGE_MS = 5 * 60_000;
const MAX_POST_APPLY_VERIFICATION_ACTIONS = 6;
// Transient UI/derived-state POSTs must not replace the last persistent mutation's verification target.
const NAVIGATION_PATHS = new Set(["/revit/activate-view", "/revit/regenerate"]);
const DEFAULT_PREVIEW_TOOLS = new Set(["revit_update_schedule_cell", "revit_replace_schedule_values", "revit_set_parameters"]);

function objectValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function structuredActionBody(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 1_000_000 || !/^[\[{]/.test(trimmed)) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function boundedString(value: unknown, max: number): string {
  return typeof value === "string" && value.length <= max ? value.trim() : "";
}

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function isConceptualQuestion(text: string): boolean {
  const liveCue = /\b(?:current|active|selected|this (?:model|view|sheet|schedule)|in (?:the|this) (?:model|view|sheet|schedule)|room number|element id)\b/i.test(text);
  return !liveCue && /\b(?:explain|what (?:does|is|are)|how (?:does|do|is|are|can|could|should|would)|why (?:does|do|is|are)|should (?:i|we)|tell me about)\b/i.test(text);
}

function containsMutationVerb(text: string): boolean {
  return hasExplicitMutationVerb(text);
}

function hasRevitWorkSubject(text: string): boolean {
  return /\b(?:revit|model|project|element|equipment|device|fixture|terminal|duct|pipe|fitting|accessor|connector|family|type|parameter|mark|comment|note|tag|dimension|annotation|room|space|level|view|template|sheet|schedule|title\s*block|viewport|plan|section|elevation|detail|crop|scale|visibility|graphics|filter|workset|phase|system|circuit|panel|print|pdf)\w*\b/.test(text);
}

function withoutAdjectivalOpenDocumentState(text: string): string {
  // "the open Revit model" and "the open Snowdon Towers Sample HVAC model"
  // describe the current model; neither is an imperative to open another
  // document. Likewise, "which model is open" and "the project is already
  // open" describe or ask about state rather than authorizing a lifecycle
  // mutation. Strip both forms before applying the deliberately broad
  // lifecycle-command grammar.
  return text
    .replace(
      /\b(?:the|this|that|an?|current(?:ly)?|already|presently)\s+open\s+(?:revit\s+)?(?:model|project|document)\b/gi,
      " "
    )
    .replace(
      /\b(?:the|this|that|an?|current(?:ly)?|already|presently)\s+open\s+(?:(?:(?!\b(?:open|reopen|close|save)\b)[^.!?;\n]){0,120}?\s+)?(?:model|project|document)\b/gi,
      " "
    )
    .replace(
      /\b(?:(?:which|what|the|this|that|current|active)\s+)?(?:(?:revit\s+)?(?:model|project|document))\s+(?:is|was|remains?|appears?|looks?)\s+(?:already\s+|currently\s+|presently\s+)?open\b/gi,
      " "
    );
}

function containsDocumentLifecycleMutation(text: string): boolean {
  const commandText = withoutAdjectivalOpenDocumentState(text);
  return /\b(?:open|reopen|close|save)\b[^.!?\n]{0,180}(?:\b(?:revit\s+)?(?:model|project|document)\b|\.rvt\b)/i.test(commandText)
    || /(?:\b(?:revit\s+)?(?:model|project|document)\b|\.rvt\b)[^.!?\n]{0,180}\b(?:open|reopen|close|save)\b/i.test(commandText)
    || /\brevit_open_model\b|\/revit\/open-model\b/i.test(commandText);
}

function deniesDocumentLifecycleMutation(text: string): boolean {
  const directDenial = /\b(?:do not|don't|dont|never)\s+(?:(?:actually|ever)\s+|(?:attempt|try)\s+to\s+)?(?:open|reopen|close|save)\b/i;
  const deferredInspection = /\bbefore\s+(?:opening|reopening|closing|saving)\b[^.!?;\n]{0,100}\b(?:inspect|show|preview|check|confirm)\b/i;
  const inspectionWithoutLifecycle = /\b(?:inspect|show|preview|check|confirm)\b[^.!?;\n]{0,100}\bwithout\s+(?:first\s+)?(?:opening|reopening|closing|saving)\b/i;
  const previewOnly = /\b(?:preview|inspect|show)\s+only\b[^.!?;\n]{0,100}\b(?:open|reopen|close|save)\b/i;
  if (!directDenial.test(text) && !COORDINATED_GLOBAL_NO_WRITE.test(text) && !deferredInspection.test(text) && !inspectionWithoutLifecycle.test(text) && !previewOnly.test(text)) return false;

  // A lifecycle turn can authorize one application-state change while denying
  // another (for example, "open it, then close without saving"). Strip only
  // the denied/inspection clauses and keep the turn writable when an
  // affirmative lifecycle command remains.
  const affirmativeText = text
    .replace(new RegExp(directDenial.source, "gi"), " ")
    .replace(new RegExp(COORDINATED_GLOBAL_NO_WRITE.source, "gi"), " ")
    .replace(new RegExp(deferredInspection.source, "gi"), " ")
    .replace(new RegExp(inspectionWithoutLifecycle.source, "gi"), " ")
    .replace(new RegExp(previewOnly.source, "gi"), " ");
  return !containsDocumentLifecycleMutation(affirmativeText);
}

export function isAffirmativeDocumentLifecycleMutation(userText: string | null | undefined): boolean {
  const text = `${userText || ""}`.replace(/\s+/g, " ").trim();
  return !!text && containsDocumentLifecycleMutation(text) && !deniesDocumentLifecycleMutation(text);
}

export function classifyAgentTurn(userText: string | null | undefined, context?: unknown): AgentTurnKind {
  const text = `${userText || ""}`.replace(/\s+/g, " ").trim().toLowerCase();
  if (!text) return "conversation";
  if (isStandaloneAssistantRequest(text)) return "conversation";
  const documentLifecycleMutation = containsDocumentLifecycleMutation(text);
  // A scoped persistence constraint such as "make the edit, but do not save"
  // must not downgrade the model edit to an inspection. Lifecycle denial is
  // turn-defining only when the turn actually asks to change document
  // lifecycle state (for example, "do not save the Revit model").
  const documentLifecycleDenied = documentLifecycleMutation && deniesDocumentLifecycleMutation(text);
  const previewOnly = hasEffectiveNoWriteFraming(text) || hasNoncommittingChangePreviewRequest(text);
  const authoritativeLeadingNoWrite = hasAuthoritativeLeadingNoWriteFraming(text);
  const explicitMutation = hasAffirmativeMutationVerb(text);
  // Opening/saving/closing a Revit document changes authoritative application
  // state even when the user correctly says not to edit model elements.
  if (authoritativeLeadingNoWrite) return "inspection";
  if (documentLifecycleMutation && !documentLifecycleDenied) return "mutation";
  if (previewOnly || documentLifecycleDenied) return "inspection";
  const explicitlyConceptualFraming = /^(?:please\s+)?(?:for planning\b|explain\b|(?:can|could|would) you explain\b|what\b|how\b|why\b|should\s+(?:i|we)\b|tell me about\b)/.test(text);
  if (isConceptualQuestion(text)
      && !(hasRevitTurnContext(context) && /\b(?:this|that|these|those|it)\b/.test(text.split(/[.!?]/, 1)[0]!))
      && (!explicitMutation || explicitlyConceptualFraming)
      && !/\b(?:then|and|also|otherwise)\s+(?:add|fix|change|modify|edit|create|delete|remove|move|place|set|update|replace)\b/.test(text)) return "conversation";
  if (explicitMutation) return "mutation";
  if (!/^\s*(?:why|what|how|is|are|does|do|can you tell|could you tell)\b/.test(text) &&
      /\b(?:wrong|incorrect|needs? to be|should be|too (?:large|small|high|low|big))\b/.test(text)) return "mutation";
  if (/\b(?:only\s+show|show\s+only)\b/.test(text) && hasRevitWorkSubject(text)) return "mutation";
  if (/\bshow\b[^.!?;\n]{0,140}\bin\s+(?:red|blue|green|gray|grey|black|white|halftone)\b/.test(text)) return "mutation";
  const navigationText = withoutAdjectivalOpenDocumentState(text);
  if (/\b(?:open|show|activate|take me to|go to|zoom to|select|highlight)\b/.test(navigationText)) return "navigation";
  if (/^(?:please\s+)?(?:can|could|do) you (?:see|access|read)\b/.test(text) && hasRevitWorkSubject(text)) return "inspection";
  if (/\b(?:ping|probe|status|find|locate|where|which|how many|count|list|inspect|check|verify|identify|report|compare|audit|summarize|describe|csv|inventory|current|active|selected)\b/.test(text)) return "inspection";
  // Delegated Revit work is commonly written as a terse redline or noun phrase
  // (for example, "12x10 SUPPLY DUCT at the marked branch"). Once a turn has a
  // concrete Revit subject and is neither a question nor explicitly read-only,
  // default to doing the work instead of requiring a magic mutation verb.
  if (hasRevitWorkSubject(text) && /^(?:please\s+)?(?:is|are|was|were|does|do|did|has|have|had|should)\b/.test(text)) return "inspection";
  if (hasRevitWorkSubject(text)) return "mutation";
  return hasRevitTurnContext(context) ? "inspection" : "conversation";
}

function hasNoWriteAuthority(text: string): boolean {
  if (hasAuthoritativeLeadingNoWriteFraming(text)) return true;
  if (containsDocumentLifecycleMutation(text)) {
    return deniesDocumentLifecycleMutation(text)
      || /\b(?:preview|read[ -]?only|analysis)\s+only\b/i.test(text);
  }
  return hasEffectiveNoWriteFraming(text);
}

// Keep durable assignment effect classification and the host-enforced teammate
// loop on one no-write grammar. Scoped exclusions such as "do not modify
// non-mechanical sheets" constrain an authorized mutation; they do not turn the
// entire request into a read-only task.
export function isExplicitNoWriteRequest(userText: string | null | undefined): boolean {
  const text = `${userText || ""}`.replace(/\s+/g, " ").trim();
  return !!text && hasNoWriteAuthority(text);
}

function writeAuthorized(text: string, kind: AgentTurnKind, noWrite: boolean): boolean {
  if (kind !== "mutation" || noWrite) return false;
  if (/\b(?:should|can|could|would)\s+(?:i|we)\b/i.test(text)) return false;
  return true;
}

function explicitlyRequestsExecutablePreview(text: string, kind: AgentTurnKind): boolean {
  text = previewIntentText(text);
  if (kind === "conversation") return false;
  if (hasNoncommittingChangePreviewRequest(text)) return true;
  if (/\b(?:preflight|dry[ -]?run|simulation|simulate(?:d)?)\b/i.test(text)) return true;
  return /\bpreview\b/i.test(text) && containsMutationVerb(text.toLowerCase());
}

function ambiguityFor(text: string, kind: AgentTurnKind): "none" | "low" | "material" {
  if (kind !== "mutation") return "none";
  if (/^(?:please\s+)?(?:fix|change|update|move|delete|remove|replace)\s+(?:it|that|this|those|them)\.?$/i.test(text)) return "material";
  if (text.length < 18) return "material";
  return /\b(?:some|something|whatever|one of them|as needed)\b/i.test(text) ? "low" : "none";
}

function contextIdentity(contextValue: unknown, kind: AgentTurnKind): { state: TeammateContextState; signature: string | null } {
  if (kind === "conversation") return { state: "not_required", signature: null };
  const context = objectValue(contextValue);
  if (Object.prototype.hasOwnProperty.call(context, "revit")) {
    const revit = objectValue(context.revit);
    const source = objectValue(revit.source);
    const document = objectValue(revit.document);
    const title = boundedString(document.title, 260);
    const path = boundedString(document.path, 1000);
    const projectIdentity = objectValue(document.projectIdentity ?? document.project_identity);
    const fingerprint = boundedString(projectIdentity.fingerprint ?? document.project_fingerprint, 256).toLowerCase();
    const executor = boundedString(revit.courier_executor_id, 200);
    const processId = Number.isInteger(revit.process_id) && Number(revit.process_id) > 0 ? Number(revit.process_id) : 0;
    if (source.live !== true || boundedString(source.error, 200) || !title || !processId || (!path && !fingerprint)) {
      return { state: "invalid", signature: null };
    }
    return { state: "live", signature: sha256(JSON.stringify({ title: title.toLowerCase(), path: path.toLowerCase(), fingerprint, processId, executor })) };
  }
  const ui = objectValue(context.ui);
  if (Object.prototype.hasOwnProperty.call(ui, "revit_document")) {
    const document = objectValue(ui.revit_document);
    const title = boundedString(document.title, 260);
    const path = boundedString(document.path, 1000);
    const fingerprint = boundedString(document.project_fingerprint, 256).toLowerCase();
    const executor = boundedString(document.courier_executor_id, 200);
    const processId = Number.isInteger(document.process_id) && Number(document.process_id) > 0 ? Number(document.process_id) : 0;
    if (boundedString(document.error, 200) || !title || !processId || (!path && !fingerprint)) return { state: "invalid", signature: null };
    return { state: "live", signature: sha256(JSON.stringify({ title: title.toLowerCase(), path: path.toLowerCase(), fingerprint, processId, executor })) };
  }
  return { state: "missing", signature: null };
}

export function buildTeammateTurnContract(req: TeammateTaskRequest): TeammateTurnContract {
  const text = normalizedUserText(req);
  const scope=canonicalTeammateOperationScope(req);
  const savedInputs = canonicalTeammateInputs(req);
  const pendingPrerequisites=scope?.prerequisites.filter(p=>!Object.hasOwn(savedInputs,p.variable_id)||(p.kind==="approval"&&savedInputs[p.variable_id]!==true))??[];
  const fileExportPaths = requestedArtifactExportPaths(text);
  const turnKind:AgentTurnKind = scope?(scope.requested_effect==="read"?"inspection":"mutation"):fileExportPaths.length > 0 ? "mutation" : classifyAgentTurn(text, req.context);
  const identity = contextIdentity(req.context, turnKind);
  const ambiguity = scope?(pendingPrerequisites.length?"material":"none"):ambiguityFor(text, turnKind);
  const noWrite = scope?scope.model_effect!=="apply":hasNoWriteAuthority(text);
  const authorized = scope?scope.requested_effect==="apply"&&!pendingPrerequisites.length:writeAuthorized(text, turnKind, noWrite);
  const opaqueMutationInputs = missingOpaqueMutationInputs(text).filter(key => !(typeof savedInputs[key] === "string" && (savedInputs[key] as string).trim())); const previewRequired = explicitlyRequestsExecutablePreview(text, turnKind) || (/\bpreview\b/i.test(text) && opaqueMutationInputs.length > 0);
  const requiredUserInputs = [...new Set([...(turnKind === "mutation" || previewRequired ? opaqueMutationInputs : []),...pendingPrerequisites.map(p=>p.variable_id)])];
  const stage: TeammateLoopStage = ambiguity === "material"
    ? "clarify"
    : requiredUserInputs.length > 0 && identity.state === "live"
      ? "ground"
    : identity.state === "missing" || identity.state === "invalid"
      ? "ground"
      : turnKind === "conversation" ? "answer" : previewRequired || turnKind === "mutation" ? "preview" : "discover";
  return {
    schema: "revit-operator.teammate-loop.v1",
    turn_kind: turnKind,
    intent_summary: text.slice(0, 260),
    ambiguity,
    context_state: identity.state,
    stage,
    no_write: noWrite,
    ...(scope?{model_effect_limit:scope.model_effect}:{}),
    write_authorized: authorized,
    ...(fileExportPaths.length > 0 ? { file_export_paths: fileExportPaths } : {}),
    preview_required: previewRequired,
    max_apply_attempts: 32,
    verification_required: turnKind === "mutation",
    required_user_inputs: requiredUserInputs,
    user_text_sha256: sha256(text),
    document_signature: identity.signature
  };
}

export function formatTeammateTurnContract(req: TeammateTaskRequest): string {
  return formatTeammateTurnContractValue(buildTeammateTurnContract(req));
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value as Record<string, unknown>)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, item]) => [key, stableValue(item)]));
}

function actionSignature(path: string, body: unknown): string {
  const normalizedPath = path.trim().toLowerCase().replace(/^\/revit\/transaction-(?:plan|apply)$/, "/revit/transaction").replace(/^revit_transaction_(?:plan|apply)$/, "revit_transaction");
  const source = objectValue(body);
  const ignored = new Set(["apply", "dryRun", "dry_run", "preview", "commit", "execute", "expectedPlanHash", "expected_plan_hash", "confirmationToken", "confirmation_token", "confirm", "confirmed"]);
  if (normalizedPath === "operator_retrieve_evidence") ignored.add("purpose");
  const envelope = Object.fromEntries(Object.entries(source).filter(([key]) => !ignored.has(key)));
  if (normalizedPath === "/revit/native-api-mutation-ops") {
    const transaction = objectValue(envelope.transaction);
    envelope.transaction = Object.fromEntries(Object.entries(transaction)
      .filter(([key]) => !["mode", "name", "commit", "execute", "confirm", "confirmed"].includes(key)));
  }
  return sha256(JSON.stringify({ path: normalizedPath, body: stableValue(envelope) }));
}

function targetTokens(value: unknown): string[] {
  const tokens = new Set<string>();
  const scopeEnvelopeKeys = new Set([
    "allowedexistingelementids",
    "commitallowedexistingelementids",
    "unexpectedexistingelementids",
    "transientcreatedids"
  ]);
  const visit = (node: unknown, key = "", depth = 0): void => {
    if (depth > 8 || tokens.size >= 64) return;
    const normalizedKey = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
    // These IDs fence the maximum native transaction scope; they are not all
    // principal targets that a verification read must independently observe.
    if (scopeEnvelopeKeys.has(normalizedKey)) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, key, depth + 1);
      return;
    }
    if (node && typeof node === "object") {
      for (const [childKey, child] of Object.entries(node as Record<string, unknown>)) {
        if (normalizedKey === "parameters") tokens.add(`parameter:${childKey.trim().toLowerCase()}`);
        visit(child, childKey, depth + 1);
      }
      return;
    }
    if (node === null || node === undefined) return;
    if (typeof node === "string" && /^[\[{]/.test(node.trim())) {
      try { visit(JSON.parse(node), key, depth + 1); return; } catch {}
    }
    const scalar = `${node}`.trim().toLowerCase();
    if (!scalar || scalar.length > 260) return;
    const exportedViewMatch = scalar.match(/(?:^|[\\/])revit_(\d+)_/i);
    if (exportedViewMatch) tokens.add(`id:${exportedViewMatch[1]}`);
    // Native program step IDs (for example "set" or "after") are local
    // handles, not Revit element identities. Bare id/ids fields bind only
    // canonical numeric Revit element IDs; named element/view/sheet fields are
    // handled by the more specific rule below.
    if ((normalizedKey === "id" || normalizedKey === "ids") && /^\d+$/.test(scalar)) tokens.add(`id:${scalar}`);
    if (/(?:element|schedule|view|sheet|room|space|type|family|target|source|host|main).*ids?$/.test(normalizedKey)) {
      tokens.add(`${normalizedKey.replace(/s$/, "")}:${scalar}`);
      tokens.add(`id:${scalar}`);
    }
    if (/(?:parameter|field).*names?$/.test(normalizedKey) || normalizedKey === "parameter" || normalizedKey === "field") tokens.add(`parameter:${scalar}`);
    if (normalizedKey === "mark") tokens.add(`mark:${scalar}`);
    if (["filepath", "documentpath", "path"].includes(normalizedKey) && /^(?:[a-z]:[\\/]|\\\\|\/)/i.test(scalar)) {
      tokens.add(`path:${scalar.replace(/\\/g, "/")}`);
    }
  };
  visit(value);
  return [...tokens].sort();
}

function operationFor(path: string, body: unknown): string {
  const normalizedPath = path.toLowerCase();
  const serialized = JSON.stringify(body ?? null).toLowerCase();
  if (/(?:create|duplicate|place|add)/.test(normalizedPath) || /"kind":"(?:create|duplicate|place|add)/.test(serialized)) return "create";
  if (normalizedPath.includes("delete") || /"kind":"delete"/.test(serialized)) return "delete";
  if (normalizedPath.includes("parameter") || /"kind":"setparameters"/.test(serialized) || /"parameters"/.test(serialized)) return "set_parameters";
  if (normalizedPath.includes("type")) return "change_type";
  if (normalizedPath.includes("move") || normalizedPath.includes("route")) return "geometry";
  return "mutation";
}

function previewFlags(value: unknown): { preview: boolean; apply: boolean } {
  const body = objectValue(value);
  const transactionMode = (boundedString(objectValue(body.transaction).mode, 40) || boundedString(body.mode, 40)).toLowerCase();
  const preview = body.dryRun === true || body.dry_run === true || body.preview === true || body.apply === false
    || ["rollback", "preview", "dry_run", "dry-run"].includes(transactionMode);
  const apply = body.apply === true || body.dryRun === false || body.dry_run === false || body.commit === true || body.execute === true
    || ["commit", "apply", "execute"].includes(transactionMode);
  return { preview: preview && !apply, apply: apply && !preview };
}

function classifyPathCall(method: unknown, pathValue: unknown, body: unknown): PendingCall {
  const methodName = `${method || ""}`.trim().toUpperCase();
  const path = `${pathValue || ""}`.trim().toLowerCase();
  // MCP adapters may carry an HTTP request body as serialized JSON. Classify
  // that wire form identically to an object body so dry-runs are not mistaken
  // for applies and preview/apply signatures remain comparable.
  const normalizedBody = structuredActionBody(body);
  const signature = actionSignature(path, normalizedBody);
  const target_tokens = targetTokens(normalizedBody);
  const principal_target_tokens = [...operationTargetSelectorV2({
    operation: { capability_id: "revit_call_tool", method: methodName, path },
    value: normalizedBody,
    fallback_target_tokens: target_tokens
  }).principal_target_tokens];
  const operation = operationFor(path, normalizedBody);
  const expected_values = [...expectedPostconditionValuesV2(normalizedBody, operation !== "create", { path })];
  const call = (effect: Effect): PendingCall => ({ effect, signature, path, target_tokens, principal_target_tokens, expected_values, operation, raw_body: normalizedBody });
  if (NAVIGATION_PATHS.has(path)) return call("navigation");
  if (isTeammateDiscoveryPath(path)) return call("discovery");
  if (methodName === "GET") return call("read");
  if (methodName === "POST" && !path.startsWith("/revit/")) return call("unknown");
  if (methodName !== "POST" || !path.startsWith("/revit/")) return call("unknown");
  return call(revitRouteEffect(path, methodName, normalizedBody));
}

function classifyMcpCall(toolValue: unknown, argsValue: unknown): PendingCall {
  const tool = `${toolValue || ""}`.trim();
  const args = objectValue(structuredActionBody(argsValue));
  if (tool === "revit_call_tool") return classifyPathCall(args.method, args.path, args.body);
  const nativeRequest = reviewedTeammateNativeAliasRequest(tool, args);
  if (nativeRequest) return classifyPathCall("POST", nativeRequest.path, nativeRequest.body);
  const target_tokens = targetTokens(args);
  const principal_target_tokens = [...operationTargetSelectorV2({
    operation: { capability_id: tool, tool },
    value: args,
    fallback_target_tokens: target_tokens
  }).principal_target_tokens];
  const operation = operationFor(tool, args);
  const expected_values = [...expectedPostconditionValuesV2(args, operation !== "create", { tool })];
  const call = (effect: Effect, signaturePath = tool): PendingCall => ({ effect, signature: actionSignature(signaturePath, args), path: tool, target_tokens, principal_target_tokens, expected_values, operation, raw_body: args });
  if (tool === "operator_analyze_power" || tool === "operator_design_study" || isTeammateDiscoveryTool(tool)) return call("discovery");
  // Durable EvidenceRef expansion is a bounded certified host read. It neither
  // calls Revit nor creates fresh truth or consumes the Revit discovery budget.
  if (tool === "operator_retrieve_evidence") return call("evidence_read");
  if (tool === "operator_validate_existing_conditions_interpretation"
      || tool === "operator_register_existing_conditions_interpretation"
      || tool === "operator_resume_existing_conditions_registration"
      || tool === "operator_plan_existing_conditions_duct_continuation") return call("read");
  if (tool === "operator_request_clarification") return call("interaction");
  if (tool === "operator_manage_work_plan") return call("interaction");
  if (tool === "operator_request_assignment_input") return call("interaction"); if (tool === "operator_evaluate_assignment_criteria") return call("completion_claim");
  if (tool === "operator_submit_noop_completion") return call("completion_claim");
  if (tool === "operator_submit_read_completion") return call("completion_claim");
  if (tool === "web_fetch_evidence") return call("read");
  // Exact composite aliases have native read contracts; their names are not HTTP routes.
  if (tool === "revit_observe_model" || tool === "revit_read_move_targets_certified") return call("read");
  if (/^revit_(?:ping|get_|list_|query_|find_|search_|tool_|write_grant_status|resolve_|trace_|measure_|analyze_|audit_|quantify_|capture_|export_|native_api_(?:ops|policy|catalog|search)|transaction_validate)/.test(tool)) {
    return call("read");
  }
  if (/^revit_(?:activate_|highlight_)/.test(tool)) return call("navigation");
  if (tool === "revit_transaction_plan") return call("preview", "revit_transaction");
  if (tool === "revit_transaction_apply") return call("apply", "revit_transaction");
  const flags = previewFlags(args);
  if (tool === "operator_run_dynamic_revit_program") {
    return call(args.mode === "read" ? "read" : args.mode === "preview" ? "preview" : args.mode === "apply" ? "apply" : "unknown");
  }
  if (tool === "run_dynamic_revit_program") {
    return call(flags.preview ? "preview" : flags.apply ? "apply" : "unknown", "revit_dynamic_program");
  }
  if (flags.preview || (DEFAULT_PREVIEW_TOOLS.has(tool) && !flags.apply)) return call("preview");
  if (/^revit_(?:set_|update_|replace_|delete_|move_|rotate_|create_|place_|route_|connect_|disconnect_|transaction_apply|open_|close_|save_|sync_)/.test(tool) || flags.apply) {
    return call("apply");
  }
  return call("unknown");
}

function canonicalTypedAliasForRoute(pathValue: unknown): string | null {
  const path = `${pathValue || ""}`.trim().toLowerCase();
  if (!path.startsWith("/revit/") || path.length <= "/revit/".length) return null;
  const suffix = path.slice("/revit/".length);
  if (!/^[a-z0-9][a-z0-9/-]*$/.test(suffix)) return null;
  return `revit_${suffix.replace(/[/-]+/g, "_")}`;
}

function documentedToolRouteFromResult(result: unknown): { alias: string; route: DocumentedToolRoute } | null {
  const root = objectValue(result);
  const content = Array.isArray(root.content) ? root.content : [];
  for (const item of content) {
    const text = boundedString(objectValue(item).text, 2_000_000);
    if (!text || !text.startsWith("{")) continue;
    try {
      const doc = objectValue(JSON.parse(text));
      const method = `${doc.method || ""}`.trim().toUpperCase();
      const path = `${doc.path || ""}`.trim().toLowerCase();
      const alias = canonicalTypedAliasForRoute(path);
      if ((method === "GET" || method === "POST") && alias) {
        return { alias, route: { method, path } as DocumentedToolRoute };
      }
    } catch {}
  }
  return null;
}

function classifyDocumentedMcpCall(state: TeammateLoopState, toolValue: unknown, argsValue: unknown): PendingCall {
  const direct = classifyMcpCall(toolValue, argsValue);
  if (direct.effect !== "unknown") return direct;
  const tool = `${toolValue || ""}`.trim();
  const documented = state.documented_tool_routes.get(tool);
  return documented
    ? classifyPathCall(documented.method, documented.path, structuredActionBody(argsValue))
    : direct;
}

function turnKey(req: Pick<ChatRequest, "session_id" | "message_id">): string {
  return `${req.session_id || ""}::${req.message_id || ""}`;
}

function stateFor(req: ChatRequest): TeammateLoopState {
  const now = Date.now();
  for (const [key, state] of statesByTurn) if (state.expires_at_ms <= now) statesByTurn.delete(key);
  const key = turnKey(req);
  const incomingText = normalizedUserText(req);
  const exactExisting = statesByTurn.get(key);
  if (!incomingText && exactExisting) {
    exactExisting.expires_at_ms = now + MAX_STATE_AGE_MS;
    const currentIdentity = contextIdentity(req.context, exactExisting.contract.turn_kind);
    const identityMatches = exactExisting.contract.turn_kind === "conversation" || (
      currentIdentity.state === "live" &&
      currentIdentity.signature === exactExisting.contract.document_signature
    );
    if (!identityMatches) {
      exactExisting.contract.context_state = currentIdentity.state === "live" ? "invalid" : currentIdentity.state;
      exactExisting.contract.stage = "blocked";
      exactExisting.blocked_reason = "document_identity_changed_or_unavailable";
    }
    return exactExisting;
  }
  const contract = buildTeammateTurnContract(req);
  const existing = exactExisting;
  if (existing && existing.contract.user_text_sha256 === contract.user_text_sha256 && existing.contract.document_signature === contract.document_signature) {
    existing.expires_at_ms = now + MAX_STATE_AGE_MS;
    return existing;
  }
  const replacementInput = canonicalTeammateInputs(req).replacement_text;
  const state: TeammateLoopState = {
    key,
    contract,
    attached_pdf_requires_registered_route: (req.user_attachments ?? []).some(attachment =>
      attachment.mime?.toLowerCase() === "application/pdf" || /\.pdf$/i.test(attachment.filename ?? "")),
    expires_at_ms: now + MAX_STATE_AGE_MS,
    successful_preview_signatures: new Set(),
    successful_preview_operations: new Set(),
    pending: new Map(),
    preview_action_ids: [],
    preview_receipts: [],
    preview_restoration_required: false,
    preview_restoration_target_tokens: new Set(),
    apply_action_id: null,
    apply_operation_id: null,
    verification_action_ids: [],
    stage_verification_start_index: 0,
    apply_attempts: 0,
    stage_apply_attempts: 0,
    apply_succeeded: false,
    apply_signature: "",
    completed_apply_signatures: new Set(),
    apply_target_tokens: new Set(),
    apply_target_tokens_inferred: false,
    apply_expected_values: new Set(),
    verification_observed_target_tokens: new Set(),
    verification_observed_values: new Set(),
    verification_has_substantive_readback: false,
    apply_call: null,
    verified: false,
    verification_mode: "none",
    verification_action_id: null,
    verification_evidence_sha256: null,
    tool_doc_calls: 0,
    documented_tool_routes: new Map(),
    successful_evidence_item_ranges: [],
    attempt_budget: newTeammateLoopAttemptBudget(),
    blocked_reason: null,
    active_host_version_year: activeHostVersionYear(req.context),
    authoritative_user_text: incomingText,
    ...(typeof replacementInput === "string" ? { authenticated_replacement_text: replacementInput } : {})
  };
  statesByTurn.set(key, state);
  return state;
}

function isContextFreeDocumentBootstrapCall(call: PendingCall): boolean {
  return call.effect === "apply" && (call.path === "revit_open_model" || call.path === "/revit/open-model");
}

function gateCall(state: TeammateLoopState, call: PendingCall, sameVerificationCohortPage=false): string | null {
  const contract = state.contract;
  if (call.effect === "interaction") return null;
  if(call.effect==="preview"&&contract.model_effect_limit==="read"
    &&!authorizedArtifactExportPath(state.authoritative_user_text,call.path))return "user_no_write_limit";
  // A PDF carried by the same user turn is source evidence, not an XYZ write
  // authorization. Generic route endpoints cannot bind points to that source;
  // the registered existing-conditions workflow owns that proof.
  if (state.attached_pdf_requires_registered_route && call.effect === "apply" && new Set([
    "/revit/mep-route-workflow", "/revit/create-mep-route", "/revit/create-duct",
    "/revit/create-pipe", "/revit/mep-branch-network-workflow"
  ]).has(call.path.toLowerCase())) return "pdf_route_requires_registered_source_workflow";
  if (isRedundantEvidenceItemRange(state.successful_evidence_item_ranges, call)) return "evidence_selection_already_available";
  const mutationIntentReason = mutationIntentBlockReason(call.effect, call.path, call.raw_body, state.authoritative_user_text, state.authenticated_replacement_text); if (mutationIntentReason) return mutationIntentReason;
  const attemptBudgetReason = gateTeammateLoopAttempt(state.attempt_budget, call.effect, call.signature);
  if (attemptBudgetReason) return attemptBudgetReason;
  if (contract.ambiguity === "material") return "material_ambiguity_requires_clarification";
  if (call.effect === "unknown") return "unknown_revit_contract_requires_one_tool_doc_lookup";
  if (contract.turn_kind === "conversation") return "conceptual_turn_does_not_require_revit";
  // Opening the first document is the one exact mutation that must be able to
  // establish live document context. All ordinary reads, navigation, previews,
  // and model writes remain fail-closed until a document identity is live.
  if (call.effect !== "discovery" && call.effect !== "evidence_read" && call.effect !== "completion_claim"
      && contract.context_state !== "live" && !isContextFreeDocumentBootstrapCall(call)) {
    return "live_revit_context_required";
  }
  if (isContextFreeDocumentBootstrapCall(call) && openModelActiveHostMismatch(state.active_host_version_year, call.target_tokens)) {
    return "open_model_sample_year_mismatch";
  }
  if (call.effect === "apply") {
    const fileExportAuthorized = authorizedArtifactExportPath(state.authoritative_user_text, call.path);
    if (call.path === "/revit/export-elements-xlsx" && !fileExportAuthorized) return "explicit_workbook_export_authority_required";
    if (contract.turn_kind !== "mutation") return "turn_does_not_authorize_model_mutation";
    if (contract.no_write && !fileExportAuthorized) return "user_no_write_limit";
    if (!contract.write_authorized && !fileExportAuthorized) return "explicit_write_authority_required";
    if (state.apply_attempts >= contract.max_apply_attempts) return "apply_attempt_budget_exhausted";
    if (state.stage_apply_attempts >= 1) {
      if (!state.apply_succeeded || !state.verified) return "prior_apply_verification_required";
      if (state.completed_apply_signatures.has(call.signature)) return "completed_apply_may_not_be_retried";
      state.successful_preview_signatures.clear();
      state.successful_preview_operations.clear();
      state.apply_action_id = null;
      state.apply_operation_id = null;
      state.stage_apply_attempts = 0;
      state.apply_succeeded = false;
      state.apply_signature = "";
      state.apply_target_tokens.clear();
      state.apply_target_tokens_inferred = false;
      state.apply_expected_values.clear();
      state.apply_call = null;
      clearVerification(state);
      state.blocked_reason = null;
    }
  }
  if (call.effect === "preview" && state.stage_apply_attempts > 0) {
    if (!state.apply_succeeded || !state.verified) return "preview_before_prior_apply_verification_not_allowed";
    if (state.completed_apply_signatures.has(call.signature)) return "completed_apply_may_not_be_retried";
    state.successful_preview_signatures.clear();
    state.successful_preview_operations.clear();
    state.apply_action_id = null;
    state.apply_operation_id = null;
    state.stage_apply_attempts = 0;
    state.apply_succeeded = false;
    state.apply_signature = "";
    state.apply_target_tokens.clear();
    state.apply_target_tokens_inferred = false;
    state.apply_expected_values.clear();
    state.apply_call = null;
    state.blocked_reason = null;
  }
  if ((call.effect === "read" || call.effect === "navigation")
      && state.stage_apply_attempts > 0
      && !state.verified
      && !sameVerificationCohortPage
      && state.verification_action_ids.length - state.stage_verification_start_index >= MAX_POST_APPLY_VERIFICATION_ACTIONS) {
    return "post_apply_verification_attempt_budget_exhausted";
  }
  return null;
}

function registerPending(state: TeammateLoopState, actionId: string, call: PendingCall): void {
  if (state.blocked_reason !== "apply_failed_or_outcome_unknown_no_retry") state.blocked_reason = null;
  registerTeammateLoopAttempt(state.attempt_budget, call.effect, call.signature);
  state.pending.set(actionId, call);
  if (call.effect === "discovery" && /(?:tool-doc|revit_tool_doc)$/.test(call.path)) state.tool_doc_calls += 1;
  if (call.effect === "preview") state.preview_action_ids.push(actionId);
  if (call.effect === "apply") {
    // Keep cumulative read/action history, but bound verification of this
    // admitted apply independently from earlier, already verified stages.
    state.stage_verification_start_index = state.verification_action_ids.length;
    clearVerification(state);
    state.apply_artifact_receipt = undefined;
    state.apply_operation_id = null;
    state.apply_attempts += 1;
    state.stage_apply_attempts += 1;
    state.apply_action_id = actionId;
    state.apply_signature = call.signature;
    state.apply_target_tokens = new Set(call.principal_target_tokens);
    state.apply_target_tokens_inferred = call.principal_target_tokens.filter(token => token.startsWith("id:")).length === 0;
    state.apply_expected_values = new Set(call.expected_values);
    state.apply_call = call;
    state.contract.stage = "apply";
  } else if ((state.stage_apply_attempts > 0 || state.preview_restoration_required)
      && (call.effect === "read" || call.effect === "navigation")) {
    state.verification_action_ids.push(actionId);
    state.contract.stage = "verify";
  } else if (call.effect === "preview") state.contract.stage = "preview";
  else if ((call.effect === "read" || call.effect === "navigation" || call.effect === "discovery")
      && state.successful_preview_signatures.size === 0
      && state.contract.stage !== "report") state.contract.stage = "discover";
}

function verificationMatches(state: TeammateLoopState, evidence: unknown, requireExplicit: boolean): boolean {
  if (requireExplicit && !explicitVerificationV2(evidence)) return false;
  const observed = observedPostconditionValuesV2(evidence, { path: state.apply_call?.path });
  if (state.apply_expected_values.size > 0) return [...state.apply_expected_values].every(value => observed.has(value));
  return explicitVerificationV2(evidence) || (!requireExplicit && substantiveReadbackV2(evidence));
}

function accumulatedReadbackMatches(state: TeammateLoopState, evidence: unknown): boolean {
  if (!state.verification_has_substantive_readback) return false;
  if (state.apply_call?.path === "/revit/duplicate-view") {
    const request = objectValue(state.apply_call.raw_body);
    if (request.withDetailing === true
        && !duplicatedViewDetailingSatisfiedV2(Number(request.viewId), String(request.newName ?? ""), evidence,
          createdViewIdsFromIdentitiesV2([...state.apply_target_tokens]))) return false;
  }
  if (state.apply_expected_values.size > 0
      && ![...state.apply_expected_values].every(value => state.verification_observed_values.has(value))) return false;
  const applyIds = [...state.apply_target_tokens].filter(token => token.startsWith("id:"));
  const applyIdentityTokens = applyIds.length > 0
    ? applyIds
    : [...state.apply_target_tokens].filter(token => !token.startsWith("parameter:"));
  if (applyIdentityTokens.length > 0) {
    if (state.apply_target_tokens_inferred) {
      const inferredMatch = applyIdentityTokens.some(token => state.verification_observed_target_tokens.has(token));
      if (!inferredMatch) return false;
      if (state.apply_expected_values.size > 0 || state.apply_call?.operation === "create") return true;
      if (state.apply_call?.operation === "delete") return explicitTargetAbsenceV2(evidence);
      return explicitVerificationV2(evidence);
    }
    const identityMatches = state.apply_call?.operation === "create"
      ? applyIdentityTokens.some(token => state.verification_observed_target_tokens.has(token))
      : applyIdentityTokens.every(token => state.verification_observed_target_tokens.has(token));
    if (!identityMatches) return false;
    if (state.apply_expected_values.size > 0 || state.apply_call?.operation === "create") return true;
    if (state.apply_call?.operation === "delete") return explicitTargetAbsenceV2(evidence);
    return explicitVerificationV2(evidence);
  }
  const targetMatches = [...state.apply_target_tokens].some(token => state.verification_observed_target_tokens.has(token));
  if (!targetMatches) return false;
  if (state.apply_expected_values.size > 0 || state.apply_call?.operation === "create") return true;
  if (state.apply_call?.operation === "delete") return explicitTargetAbsenceV2(evidence);
  return explicitVerificationV2(evidence);
}

function explicitDocumentOpenCompletion(call: PendingCall, evidence: unknown): boolean {
  if (call.path !== "revit_open_model" && call.path !== "/revit/open-model") return false;
  const requestedPaths = new Set(call.target_tokens.filter(token => token.startsWith("path:")));
  if (requestedPaths.size === 0) return false;
  let matched = false;
  const visit = (value: unknown, depth = 0): void => {
    if (matched || value === null || value === undefined || depth > 8) return;
    if (typeof value === "string" && /^[\[{]/.test(value.trim())) {
      try { visit(JSON.parse(value), depth + 1); } catch {}
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item, depth + 1);
      return;
    }
    if (typeof value !== "object") return;
    const row = value as Record<string, unknown>;
    const status = `${row.status || ""}`.trim().toLowerCase();
    const title = `${row.title || ""}`.trim();
    const resultPaths = targetTokens({ path: row.path }).filter(token => token.startsWith("path:"));
    if (["success", "already active", "reopened and activated", "unloaded link and activated"].includes(status)
        && title && resultPaths.some(token => requestedPaths.has(token))) {
      matched = true;
      return;
    }
    for (const child of Object.values(row)) visit(child, depth + 1);
  };
  visit(evidence);
  return matched;
}

function recordResult(state: TeammateLoopState, actionId: string, succeeded: boolean, evidence?: unknown): void {
  const pending = state.pending.get(actionId);
  if (!pending) return;
  state.pending.delete(actionId);
  if (pending.effect === "discovery" && succeeded) recordSuccessfulTeammateDiscovery(state.attempt_budget, pending.signature);
  if (pending.effect === "evidence_read") {
    recordTeammateEvidenceResult(state.attempt_budget, succeeded);
    if (succeeded) recordSuccessfulEvidenceItemRange(state.successful_evidence_item_ranges, pending, evidence);
  }
  if (pending.effect === "preview" && succeeded) {
    state.successful_preview_signatures.add(pending.signature);
    state.successful_preview_operations.add(pending.operation);
    state.preview_receipts.push(successfulPreviewReceipt(actionId, pending.path, sha256(JSON.stringify(stableValue(evidence)))));
    if (state.contract.no_write && pending.operation === "delete") {
      clearVerification(state);
      state.preview_restoration_required = true;
      state.preview_restoration_target_tokens = new Set(pending.target_tokens.filter(token => !token.startsWith("parameter:")));
      state.contract.stage = "verify";
    }
  }
  if (pending.effect === "apply") {
    state.apply_succeeded = succeeded;
    retainApplyArtifactReceipt(state, succeeded, evidence, pending.path);
    if (!succeeded) {
      if (evidenceIsKnownNoEffectFailure(evidence, {
        firstDocumentOpen: isContextFreeDocumentBootstrapCall(pending),
        contextIsLive: state.contract.context_state === "live"
      })) clearKnownNoEffectApply(state);
      else {
        state.blocked_reason = "apply_failed_or_outcome_unknown_no_retry";
        state.contract.stage = "blocked";
      }
    } else {
      const resultTargets = operationTargetSelectorV2({
        operation: { path: pending.path },
        value: evidence,
        fallback_target_tokens: targetTokens(evidence)
      });
      for (const token of resultTargets.principal_target_tokens) state.apply_target_tokens.add(token);
      // An apply response is execution evidence, not an independent observation.
      // Admit same-call verification only when the primitive returns an explicit
      // verified/complete receipt (and, when present, the requested values). A
      // generic non-empty success payload must advance to a target-bound readback.
      const detailedDuplicate = pending.path === "/revit/duplicate-view"
        && objectValue(pending.raw_body).withDetailing === true;
      if ((!detailedDuplicate && verificationMatches(state, evidence, true))
          || explicitDocumentOpenCompletion(pending, evidence)
          || familySessionOpenedV1(pending.path, pending.raw_body, verificationObservationPayloadV2(evidence))
          || familySessionReloadedV1(pending.path, pending.raw_body, verificationObservationPayloadV2(evidence))
          || familySessionSavedV1(pending.path, pending.raw_body, verificationObservationPayloadV2(evidence))
          || familySessionClosedV1(pending.path, pending.raw_body, verificationObservationPayloadV2(evidence))) {
        markVerified(state, "explicit_apply_receipt", actionId, evidence);
      } else state.contract.stage = "verify";
    }
  }
  const verificationPayload = verificationObservationPayloadV2(evidence);
  const verificationAdmission = verificationCapabilityAdmissionForPathsV2(
    state.apply_call?.path ?? "", pending.path, state.apply_call?.raw_body, pending.raw_body);
  if (state.apply_succeeded && succeeded && pending.effect === "read"
      && verificationAdmission.admissible && state.apply_artifact_receipt
      && nativeArtifactPostconditionV2(state.apply_artifact_receipt, verificationPayload)) {
    markVerified(state, "target_bound_readback", actionId, verificationPayload);
  }
  const verificationResultTargets = operationTargetSelectorV2({
    operation: { path: pending.path },
    value: verificationPayload,
    fallback_target_tokens: targetTokens(verificationPayload)
  });
  const verificationIdentityTokens = [...new Set([
    ...pending.principal_target_tokens,
    ...verificationResultTargets.principal_target_tokens
  ])]
    .filter(token => !token.startsWith("parameter:"));
  const applyIdentityTokens = [...state.apply_target_tokens].filter(token => !token.startsWith("parameter:"));
  const targetBound = applyIdentityTokens.length > 0
    ? verificationIdentityTokens.some(token => state.apply_target_tokens.has(token))
    : pending.principal_target_tokens.some(token => state.apply_target_tokens.has(token));
  if (state.apply_succeeded && succeeded && targetBound && pending.effect === "read"
      && verificationAdmission.admissible && substantiveReadbackV2(verificationPayload)) {
    for (const token of verificationIdentityTokens) {
      state.verification_observed_target_tokens.add(token);
    }
    for (const value of observedReadbackCallValuesV2(verificationPayload, state.apply_call, pending)) state.verification_observed_values.add(value);
    state.verification_has_substantive_readback = true;
    if (accumulatedReadbackMatches(state, verificationPayload)) {
      markVerified(state, "target_bound_readback", actionId, verificationPayload);
    }
  }
  if (state.preview_restoration_required && succeeded && pending.effect === "read" && substantiveReadbackV2(evidence)) {
    const restorationResultTargets = operationTargetSelectorV2({
      operation: { path: pending.path },
      value: evidence,
      fallback_target_tokens: targetTokens(evidence)
    });
    const observedTargetTokens = [...new Set([
      ...pending.principal_target_tokens,
      ...restorationResultTargets.principal_target_tokens
    ])]
      .filter(token => !token.startsWith("parameter:"));
    const restorationTargetBound = observedTargetTokens.some(token => state.preview_restoration_target_tokens.has(token));
    if (restorationTargetBound) markVerified(state, "target_bound_readback", actionId, evidence);
  }
}

function ingestToolResults(state: TeammateLoopState, results: ToolResult[] | undefined): void {
  for (const result of results || []) recordResult(state, result.action_id, resultSucceeded(result), result);
}

function receipt(state: TeammateLoopState): NonNullable<ChatResponse["teammate_loop_receipt"]> {
  const requiredOperation = requestedPreviewOperation(state.contract.intent_summary);
  if (state.contract.preview_required
      && state.preview_receipts.length > 0
      && requiredOperation
      && !state.successful_preview_operations.has(requiredOperation)) {
    state.contract.stage = "blocked";
    state.blocked_reason = "requested_preview_operation_not_completed";
  }
  return buildTeammateLoopReceipt(state);
}

function assistantClaimsExecutedPreview(text: string): boolean {
  return /\b(?:preview|preflight|dry[ -]?run)\b[^.!?\n]{0,80}\b(?:complete(?:d)?|successful|passed|receipt|done|ready|generated|created|produced)\b/i.test(text)
    || /\b(?:complete(?:d)?|successful|passed|done|generated|created|produced)\b[^.!?\n]{0,80}\b(?:preview|preflight|dry[ -]?run)\b/i.test(text);
}

function assistantReportsNoPreviewCandidate(text: string): boolean {
  return /\b(?:no|not any|zero)\b[^.!?\n]{0,100}\b(?:eligible|matching|writable|preview-capable|candidate|target)s?\b/i.test(text)
    || /\b(?:already|currently)\b[^.!?\n]{0,100}\b(?:matches|complies|satisfies|complete|correct)\b/i.test(text)
    || /\bno (?:change|rename|edit|update|action)s? (?:is|are|was|were) (?:needed|required|necessary)\b/i.test(text);
}

export function reconcileTeammateReceiptWithAssistant(
  value: ChatResponse["teammate_loop_receipt"] | undefined,
  _assistantText: string
): ChatResponse["teammate_loop_receipt"] | undefined {
  if (!value) return value;
  // The Codex turn finishes before the outer generic-decision guard performs
  // its final stage promotion. At this boundary a successful rollback receipt
  // is already terminal evidence: no apply was attempted, no blocker remains,
  // and every accepted row is action/path/status/digest bound. Promote that
  // exact state before durable Assignment settlement. A bare intermediate
  // `stage:"preview"` receipt remains non-final when passed directly to the
  // Assignment observer.
  const hasSuccessfulPreviewReceipt = Array.isArray(value.preview_receipts)
    && value.preview_receipts.some(row => {
      const actionId = `${row?.action_id || ""}`.trim();
      const path = `${row?.path || ""}`.trim().toLowerCase();
      const status = `${row?.status || ""}`.trim().toLowerCase();
      const digest = `${row?.evidence_sha256 || ""}`.trim().toLowerCase();
      return actionId.length > 0
        && actionId.length <= 300
        && Array.isArray(value.preview_action_ids)
        && value.preview_action_ids.includes(actionId)
        && /^\/revit\/[a-z0-9][a-z0-9/_-]*$/.test(path)
        && status === "success"
        && /^sha256:[a-f0-9]{64}$/.test(digest);
    });
  if (value.schema === "revit-operator.teammate-loop-receipt.v1"
      && value.stage === "preview"
      && value.context_state === "live"
      && value.apply_attempts === 0
      && !value.blocked_reason
      && hasSuccessfulPreviewReceipt) {
    return { ...value, stage: "report" };
  }
  return value;
}

export function guardGenericTeammateDecision(req: ChatRequest, decision: ChatResponse): ChatResponse {
  const state = stateFor(req);
  ingestToolResults(state, req.tool_results);
  if (!(decision.actions?.length)) reconcileCanonicalFinalVerification(state, req);
  const requiredPreviewOperation = requestedPreviewOperation(state.contract.intent_summary);
  const dynamicReceipt = decision.dynamic_program_execution_receipt;
  if (dynamicReceipt) {
    if (dynamicReceipt.status === "completed") {
      state.blocked_reason = null;
      if (dynamicReceipt.apply_requested) {
        state.apply_attempts = 1;
        state.apply_succeeded = true;
        state.verified = true;
        state.verification_mode = "trusted_dynamic_program_receipt";
        state.verification_action_id = "dynamic_program";
        state.verification_evidence_sha256 = `sha256:${sha256(JSON.stringify(stableValue(dynamicReceipt)))}`;
        state.contract.stage = "report";
      } else {
        state.contract.stage = "preview";
      }
    } else {
      state.blocked_reason = dynamicReceipt.failure || `dynamic_program_${dynamicReceipt.status}`;
      state.contract.stage = "blocked";
    }
    return { ...decision, actions: [], teammate_loop_receipt: receipt(state) };
  }
  const actions: ActionCall[] = [];
  const blocked: string[] = [];
  for (const action of Array.isArray(decision.actions) ? decision.actions : []) {
    const call = classifyPathCall(action.method, action.path, action.body);
    const reason = gateCall(state, call);
    if (reason) blocked.push(`${action.action_id}:${reason}`);
    else {
      registerPending(state, action.action_id, call);
      actions.push(action);
    }
  }
  if (blocked.length) {
    state.blocked_reason = blocked[0].split(":").slice(1).join(":");
    state.contract.stage = "blocked";
  } else if (state.apply_succeeded && !state.verified && actions.length === 0) {
    state.blocked_reason = "post_apply_verification_required";
    state.contract.stage = "blocked";
  } else if (state.preview_restoration_required && !state.verified && actions.length === 0) {
    state.blocked_reason = "post_preview_restoration_verification_required";
    state.contract.stage = "blocked";
  } else if (actions.length === 0
      && state.contract.preview_required
      && requiredPreviewOperation
      && !state.successful_preview_operations.has(requiredPreviewOperation)) {
    state.blocked_reason = "requested_preview_operation_not_completed";
    state.contract.stage = "blocked";
  } else if (actions.length === 0
      && state.contract.preview_required
      && state.successful_preview_signatures.size === 0
      && assistantClaimsExecutedPreview(decision.assistant_message || "")
      && !assistantReportsNoPreviewCandidate(decision.assistant_message || "")) {
    state.blocked_reason = "executable_preview_not_completed";
    state.contract.stage = "blocked";
  } else if (actions.length === 0 && !state.blocked_reason) {
    const completedSafePreview = state.apply_attempts === 0 && state.preview_receipts.length > 0;
    state.contract.stage = state.verified || state.contract.turn_kind !== "mutation" || completedSafePreview
      ? "report"
      : state.contract.stage;
  }
  const teammateReceipt = receipt(state);
  const suffix = teammateReceipt.blocked_reason
    ? `\n\nI stopped before an unsafe or unverified Revit step (${teammateReceipt.blocked_reason.replace(/_/g, " ")}). No blocked action was executed.`
    : "";
  return { ...decision, assistant_message: `${decision.assistant_message || ""}${suffix}`.trim(), actions, teammate_loop_receipt: teammateReceipt };
}

export function beginTeammateLoopOwner(owner: object, req: ChatRequest, options?: { canonicalSupervisionOnly: boolean }): TeammateLoopOwnerLease {
  const state = stateFor(req);
  if (options?.canonicalSupervisionOnly && (!req.assignment_id || !req.assignment_run_id || !req.assignment_generation)) {
    throw new Error("Canonical-only supervision requires a bound V2 assignment.");
  }
  state.canonical_supervision_only = options?.canonicalSupervisionOnly === true;
  state.desktop_helper_scope=objectValue(req.context).desktop_helper_scope_v1;
  const helperSnapshot=req.assignment_id?getAssignmentKernelSnapshotV2(req.assignment_id):null;
  if(helperSnapshot&&helperSnapshot.current_binding.session_id===req.session_id
    &&helperSnapshot.current_binding.run_id===req.assignment_run_id&&helperSnapshot.current_binding.generation===req.assignment_generation)
    state.desktop_helper_call_lease=createDesktopHelperCallLeaseV1(helperSnapshot,state.desktop_helper_scope);
  ingestToolResults(state, req.tool_results);
  const lease = { owner, state, turn_id: null };
  const registry = statesByOwner.get(owner) ?? { unbound: new Set<TeammateLoopOwnerLease>(), by_turn: new Map<string, TeammateLoopOwnerLease>() };
  registry.unbound.add(lease);
  statesByOwner.set(owner, registry);
  return lease;
}

export function bindTeammateLoopOwnerTurn(lease: TeammateLoopOwnerLease, turnIdValue: unknown): void {
  const turnId = boundedString(turnIdValue, 300);
  if (!turnId) throw new Error("A teammate-loop owner lease requires a bounded Codex turn id.");
  const registry = statesByOwner.get(lease.owner);
  if (!registry || !registry.unbound.has(lease)) throw new Error("The teammate-loop owner lease is not active.");
  const existing = registry.by_turn.get(turnId);
  if (existing && existing !== lease) throw new Error(`Codex turn ${turnId} already has a teammate-loop owner lease.`);
  registry.unbound.delete(lease);
  lease.turn_id = turnId;
  registry.by_turn.set(turnId, lease);
}

export function endTeammateLoopOwner(lease: TeammateLoopOwnerLease | null | undefined): void {
  if (!lease) return;
  const registry = statesByOwner.get(lease.owner);
  if (!registry) return;
  registry.unbound.delete(lease);
  if (lease.turn_id && registry.by_turn.get(lease.turn_id) === lease) registry.by_turn.delete(lease.turn_id);
  if (registry.unbound.size === 0 && registry.by_turn.size === 0) statesByOwner.delete(lease.owner);
}

function ownerState(owner: object, turnIdValue: unknown): TeammateLoopState | undefined {
  const registry = statesByOwner.get(owner);
  if (!registry) return undefined;
  const turnId = boundedString(turnIdValue, 300);
  if (turnId) {
    const bound = registry.by_turn.get(turnId);
    if (bound) return bound.state;
    if (registry.unbound.size === 1) return [...registry.unbound][0].state;
    return undefined;
  }
  const leases = [...registry.unbound, ...registry.by_turn.values()];
  return leases.length === 1 ? leases[0].state : undefined;
}

export function teammateLoopSessionIdForOwner(owner: object, turnIdValue: unknown): string | null {
  const state = ownerState(owner, turnIdValue);
  if (!state) return null;
  const separator = state.key.lastIndexOf("::");
  return separator >= 0 ? state.key.slice(0, separator) : null;
}

/** The pure planning boundary may not borrow an unbound or adjacent turn. */
export function teammateLoopHasBoundTurn(owner:object, turn:unknown):boolean {
  return typeof turn==="string" && !!statesByOwner.get(owner)?.by_turn.has(turn);
}

export function teammateLoopIsConversationForOwner(owner: object, turnId: unknown): boolean { return ownerState(owner, turnId)?.contract.turn_kind === "conversation"; }
export function teammateDesktopHelperScopeForOwner(owner:object,turnId:unknown):unknown {return ownerState(owner,turnId)?.desktop_helper_scope;}
export function teammateDesktopHelperCallLeaseForOwner(owner:object,turnId:unknown):DesktopHelperCallLeaseV1|null {return ownerState(owner,turnId)?.desktop_helper_call_lease??null;}

export function guardTeammateMcpCall(owner: object, params: { tool?: unknown; arguments?: unknown; turnId?: unknown },
  canonicalSnapshot?: AssignmentSnapshotV2 | null, hostReadback?:{token:unknown;request:CodexServerRequest}): TeammateMcpGate {
  const state = ownerState(owner, params.turnId);
  if (!state) return { allowed: false, message: "[teammate_loop_missing] No active host teammate-loop contract exists for this Revit call." };
  if (state.canonical_supervision_only && !canonicalSnapshot) return { allowed: false, message: "[assignment_kernel_v2_missing] Canonical-only supervision requires a current V2 snapshot." };
  if (canonicalSnapshot && !state.canonical_supervision_only) reconcileCanonicalOutstandingVerification(state, canonicalSnapshot);
  const call = classifyDocumentedMcpCall(state, params.tool, params.arguments);
  const continuation=call.effect==='read'&&hostReadback
    ?isReservedVectorPageContinuationV2(hostReadback.token,owner,hostReadback.request,canonicalSnapshot??null):false;
  const reason = state.canonical_supervision_only ? null : gateCall(state, call,continuation);
  if (reason) {
    const recoverableEvidenceRead = reason === "evidence_selection_already_available"
      || reason === "identical_evidence_retrieval_must_be_corrected";
    if (!recoverableEvidenceRead) state.blocked_reason = reason;
    const needsInput = reason.startsWith("desired_postcondition_");
    if (!recoverableEvidenceRead) state.contract.stage = needsInput ? "clarify" : "blocked";
    const remedy = needsInput
      ? " Grounding reads remain available. Call operator_request_clarification with missingFields=[\"replacement_text\"] and ask for the exact replacement wording; do not preview or apply a guessed value."
      : reason === "pdf_route_requires_registered_source_workflow"
        ? " Register the PDF against authoritative model landmarks and use the registered existing-conditions drafting workflow; generic XYZ routing cannot prove source alignment."
      : recoverableEvidenceRead
        ? " Use the retained result and continue to the bounded completion. Request pagination.next_start only when pagination.has_more is true."
      : "";
    return { allowed: false, message: `[teammate_loop_blocked] ${reason.replace(/_/g, " ")}.${remedy}`, call, state };
  }
  const actionId = `mcp:${state.pending.size + state.preview_action_ids.length + state.apply_attempts + state.verification_action_ids.length + 1}`;
  registerPending(state, actionId, call);
  return { allowed: true, call: { ...call, path: `${actionId}|${call.path}` }, state };
}

function recoveredLiveContextIdentity(result: unknown): { state: TeammateContextState; signature: string | null } | null {
  const root = objectValue(result);
  const content = Array.isArray(root.content) ? root.content : [];
  for (const item of content) {
    const text = boundedString(objectValue(item).text, 2_000_000);
    if (!text || !text.startsWith("{")) continue;
    try {
      const context = objectValue(JSON.parse(text));
      const identity = contextIdentity({ revit: { ...context, source: { live: true } } }, "inspection");
      if (identity.state === "live" && identity.signature) return identity;
    } catch {}
  }
  return null;
}

/** Reconcile the compatibility guard only after the V2 authority has settled this exact call. */
export function reconcileTeammateCanonicalSettlementV2(gate: TeammateMcpGate, operation: OperationV2 | undefined): boolean {
  const state = gate.state;
  const call = gate.call;
  // Raw MCP success is provisional: a status-only Blocked response can look
  // successful to the compatibility parser. The exact settled native receipt
  // below is authoritative for whether this attempt left a persistent effect.
  if (!gate.allowed || !state || !call || call.effect !== "apply") return false;
  const separator = call.path.indexOf("|");
  if (separator < 0 || state.apply_action_id !== call.path.slice(0, separator)
    || state.apply_signature !== call.signature) return false;
  const sessionId = state.key.slice(0, state.key.lastIndexOf("::"));
  if (!canonicalNativeNoChangeForTeammate(operation, sessionId, call.path.slice(separator + 1))) return false;
  const canonicalInput = operation!.input;
  const canonicalBody = Object.prototype.hasOwnProperty.call(canonicalInput, "body") ? canonicalInput.body : canonicalInput;
  if (actionSignature(call.path.slice(separator + 1), structuredActionBody(canonicalBody)) !== call.signature) return false;
  clearKnownNoEffectApply(state); // Keep cumulative attempt/budget accounting; do not mark work verified.
  return true;
}

export function recordTeammateMcpResult(owner: object, gate: TeammateMcpGate, result: unknown): TeammateVerificationAssertionV2 | null {
  const state = gate.state;
  if (!state || !gate.allowed || !gate.call) return null;
  const [actionId] = gate.call.path.split("|", 1);
  const succeeded = mcpResultSucceeded(result);
  const separator = gate.call.path.indexOf("|");
  const observedPath = separator >= 0 ? gate.call.path.slice(separator + 1) : gate.call.path;
  if (succeeded && observedPath === "revit_tool_doc") {
    const documented = documentedToolRouteFromResult(result);
    if (documented) state.documented_tool_routes.set(documented.alias, documented.route);
  }
  if (state.canonical_supervision_only) {
    state.pending.delete(actionId);
    return null;
  }
  if (succeeded && (observedPath === "revit_get_context" || observedPath === "/revit/context")) {
    const identity = recoveredLiveContextIdentity(result);
    if (identity) {
      state.contract.context_state = "live";
      state.contract.document_signature = identity.signature;
      if (state.blocked_reason === "live_revit_context_required" || state.blocked_reason === "document_identity_changed_or_unavailable") {
        state.blocked_reason = null;
      }
      if (state.contract.stage === "blocked") state.contract.stage = "ground";
    }
  }
  recordResult(state, actionId, succeeded, result);
  return checkedTeammateVerificationAssertionV2(state,actionId);
}

export function teammateLoopReceiptForOwner(owner: object): NonNullable<ChatResponse["teammate_loop_receipt"]> | undefined {
  const state = ownerState(owner, undefined);
  return state ? receipt(state) : undefined;
}

export function teammateLoopReceiptForLease(lease: TeammateLoopOwnerLease | null | undefined): NonNullable<ChatResponse["teammate_loop_receipt"]> | undefined {
  return lease ? receipt(lease.state) : undefined;
}

export function __testOnlyResetTeammateLoopState(): void {
  statesByTurn.clear();
}
