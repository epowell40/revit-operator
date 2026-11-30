import {mergeEvaluation,projectWorkUnitCriteria} from './criterion_projection.js';
import {DESKTOP_PDF_SAVE,DESKTOP_PDF_READBACK,desktopPdfCapability,validDesktopPdfIntent,validDesktopPdfReceipt,pendingDesktopPdfSaves} from './desktop_pdf_save.js';
import {validateNewDocumentHandoff} from './new_document_handoff.js';
import { isCanonicalNativeAffectedTargetSetV2, isProviderServiceTierV1 } from '@revitoperator/assignment-kernel-v2-contracts';
import { defaultAssignmentWorkBudgetV2, allocateAuthenticatedFollowupV1 } from "./effective_work_budget.js";
import { USER_FOLLOWUP_ALLOCATION_V1 } from './user_followup_allocation.js';
import { familyCapacityRetryV2 } from "./family_capacity_retry.js";
import { preDispatchReadRetryV2 } from './pre_dispatch_read_retry.js';
import { committedReadRefreshV2,committedDocumentReadRefreshV2 } from './committed_read_refresh.js';
import { recordWorkPlanLocationV2 } from './work_plan_location.js';
import { retainAdvisoryFollowupsV2, dispositionAdvisoryFollowupV2 } from "./advisory_followups.js";
import { applyAssignmentExecutionControlV2, assertProviderUsageOperationAdmissionV1, validateProviderUsageHoldV1 } from "./provider_usage_hold.js";
import { validLocalAdvisoryPolicyV1, validAdvisoryProposalV1 } from "./execution_policy.js";
import { deriveNativeFailureContextV1 } from "./native_failure_context.js";
import {deriveNativeInventoryWorkloadV1} from './native_inventory_workload.js';
import { committedTargetChangeRetryV2 } from "./committed_target_retry.js";
import { documentCheckpointContinuationV2 } from "./document_checkpoint.js";
import { deriveNativeTemplateStateV1, templateReassignmentV1 } from "./template_reassignment.js";
import { deriveNativeScheduleFilterStateV1, scheduleFilterRestorationV1 } from './schedule_filter_restoration.js';
import { validBoundOperationScope, prerequisiteValueSatisfied } from "./operation_scope.js";
import { advisoryVerificationV2 } from "./execution_policy.js";
import { appendDiscoveredInputV2, assignmentInputVariablesV2, workUnitInputVariableIdsV2 } from "./input_registry.js";
import { invalidateDependentInputResultsV2 } from "./input_result_freshness.js";
import { canonicalJsonV2 } from "./canonical.js";
import { isDeepStrictEqual } from "node:util";
import { nativeFailureDependencyLinksV1, nativeArtifactResultEffectV2, nativeLifecycleResultEffectV2, nativeLifecycleActionMatchesV1, nativeDocumentCheckpointResultV2, operationInputSchemaGapErrorV2, nativeCompletionReconciliationEffectV1 } from "@revitoperator/assignment-kernel-v2-contracts";
import { validateResultDeliveryV2 } from "./result_delivery.js";
import { declareWorkPlanV2, completeWorkPlanItemV2, workPlanPendingV2, deferWorkPlanItemV2, workPlanItemDeferredV2,pendingWorkPlanArtifactsV2 } from "./work_plan.js";
import type { AssignmentEventV2, AdvisoryCheckpointContinuationV1 } from "./events.js";
import { assignmentActiveExecutionTimeMsV2 } from "./progress/execution_time.js";
import { kernelAssertV2 } from "./errors.js";
import { sameAssignmentBindingV2 } from "./identity.js";
import { validWorkPlanScopeV1 } from './work_plan_scope.js';
import type { CriterionEvaluationV2 } from "./criteria.js";
import { deriveAssignmentOutcomeV2 } from "./outcome.js";
import { OPERATION_RESULT_SEMANTIC_GAP_V2_SCHEMA, type OperationResultV2, type OperationV2 } from "./operation.js";
import { operationMatchesTargetIdentityV2 } from "./operation_target_identity.js";
import { ASSIGNMENT_SNAPSHOT_V2_SCHEMA, type AssignmentSnapshotV2 } from "./snapshot.js";
import { PROVIDER_CALL_V2_SCHEMA, type ProviderCallStateV2, type ProviderCallV2 } from "./progress/provider_call.js";
import { ASSIGNMENT_EXECUTION_FAILURE_V2_SCHEMA, executionFailureCodeV2 } from "./progress/execution_failure.js";
import { criteriaPendingEvaluationV2, deriveProgressGapsV2, operationProgressIdentityV2 } from "./progress/controller.js";
import {
  CRITERION_EVIDENCE_POLICY_V2_SCHEMA,
  SEMANTIC_EVIDENCE_CONTRACT_V2,
  evidenceClassForFulfillmentRoleV2,
  fulfillmentRoleCanCarryTaskCriteriaV2,
  observationAdmissibilityForCriterionV2,
  operationEffectAdmissibleForCriterionV2
} from "./semantic_admissibility.js";

const EFFECT_RANK = { read: 0, preview: 1, apply: 2 } as const;

/** Rechecked under the journal lock. Saving a direction may precede resolution;
 * only that command's own pending input may survive a crash-prefix preflight. */
export function assertAdvisoryCheckpointContinuationV1(snapshot: AssignmentSnapshotV2, reviewId: string,
  continuation: AdvisoryCheckpointContinuationV1, now: string, preparingDirection = false, allocateNewWork = false): void {
  kernelAssertV2(advisoryVerificationV2(snapshot) && !snapshot.terminal, "advisory_continuation_not_enabled", "An open advisory task is required.");
  kernelAssertV2(Boolean(continuation) && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/.test(continuation.command_id)
    && typeof continuation.direction_text === "string" && continuation.direction_text.trim().length > 0 && continuation.direction_text.length <= 8000
    && /^user_direction_[a-f0-9]{32}$/.test(continuation.direction_variable_id), "advisory_continuation_invalid", "A bounded saved user direction is required.");
  kernelAssertV2(snapshot.completion_proposal?.review_id === reviewId && snapshot.pending_review_ids.length === 1
    && snapshot.pending_review_ids[0] === reviewId, "advisory_continuation_review_stale", "Only the current checkpoint can be continued.");
  kernelAssertV2(continuation.expected_control_command_id === (snapshot.execution_control?.command_id ?? null),
    "assignment_control_stale", "Execution control changed since this continuation was prepared.");
  kernelAssertV2(Boolean(continuation.document_fingerprint) && continuation.document_fingerprint === snapshot.spec.binding.document_fingerprint
    && continuation.document_fingerprint === snapshot.current_binding.document_fingerprint,
    "advisory_continuation_document_mismatch", "Continuation retains the exact task document.");
  kernelAssertV2(snapshot.quiescent && snapshot.in_flight_operation_ids.length === 0 && snapshot.in_flight_provider_call_ids.length === 0,
    "advisory_continuation_not_quiescent", "Admitted work must settle first.");
  kernelAssertV2(snapshot.unresolved_unknown_operation_ids.length === 0, "advisory_continuation_reconciliation_required", "Unknown effects cannot be released by a follow-up.");
  kernelAssertV2(snapshot.pending_input_variable_ids.every(id => preparingDirection && id === continuation.direction_variable_id),
    "advisory_continuation_input_pending", "Other execution-critical answers are still required.");
  kernelAssertV2(!snapshot.progress_blocker && !snapshot.provider_budget_exhausted && !snapshot.provider_usage_hold && snapshot.execution_failure_ids.length === 0,
    "advisory_continuation_execution_blocked", "A checkpoint cannot clear execution failure or budget stops.");
  kernelAssertV2(continuation.resource_renewal===undefined||allocateNewWork,'advisory_resource_renewal_decision_invalid',
    'Explicit resource renewal requires an authenticated work-allocation decision.');
  const candidate = allocateNewWork ? allocateAuthenticatedFollowupV1(snapshot,continuation.command_id,now,continuation.resource_renewal) : snapshot;
  const budget = advisoryWorkBudget(candidate);
  kernelAssertV2(Object.keys(snapshot.provider_calls).length < budget.max_provider_calls
    && Object.keys(snapshot.operations).length < budget.max_operations
    && Object.values(snapshot.provider_calls).reduce((sum, call) => sum + (call.usage?.total_tokens ?? 0), 0) < budget.max_total_tokens
    && assignmentActiveExecutionTimeMsV2(snapshot, now) < budget.max_wall_clock_ms,
    "advisory_continuation_budget_exhausted", "Continuation retains the original usage limits.");
  if (!preparingDirection) {
    const input = snapshot.clarifications[continuation.command_id];
    kernelAssertV2(input?.variable_id === continuation.direction_variable_id && Boolean(input.resolved_at)
      && snapshot.input_values[continuation.direction_variable_id] === continuation.direction_text,
      "advisory_continuation_direction_not_saved", "The authenticated follow-up must be saved before releasing its checkpoint.");
    kernelAssertV2(deriveAssignmentOutcomeV2({ ...candidate, completion_proposal: undefined, pending_review_ids: [] }) === "active",
      "advisory_continuation_execution_blocked", "The task still has unresolved execution prerequisites.");
  }
}

function advisoryWorkBudget(snapshot: AssignmentSnapshotV2) {
  const policy = snapshot.spec.execution_policy!;
  return defaultAssignmentWorkBudgetV2(snapshot, {
    ...policy, max_reasoning_turns: policy.max_provider_calls, max_equivalent_operations: 0,
    max_no_progress_epochs: 0, max_reconciliation_attempts: 0
  });
}
const PROVIDER_STATE_RANK: Readonly<Record<ProviderCallStateV2, number>> = {
  admitted: 0,
  dispatched: 1,
  response_started: 2,
  usage_received: 3,
  completed: 4,
  response_transport_completed: 5
};

function providerTimestampField(state: ProviderCallStateV2): keyof ProviderCallV2 {
  return ({
    admitted: "admitted_at",
    dispatched: "dispatched_at",
    response_started: "response_started_at",
    usage_received: "usage_received_at",
    completed: "completed_at",
    response_transport_completed: "response_transport_completed_at"
  } as const)[state];
}

function applyProviderState(snapshot: AssignmentSnapshotV2, event: Extract<AssignmentEventV2, { event_type: "provider_call_state_recorded" }>): AssignmentSnapshotV2 {
  const previous = snapshot.provider_calls[event.call_id];
  kernelAssertV2(event.call_id.trim().length > 0, "provider_call_identity_missing", "Provider call requires a stable identity.");
  if (!previous) {
    kernelAssertV2(!snapshot.provider_usage_hold, "assignment_provider_usage_held", "A provider usage hold admits no new provider request.");
    kernelAssertV2(!snapshot.completion_proposal, "assignment_completion_proposal_pending", "An unverified checkpoint cannot start another provider call.");
    kernelAssertV2(snapshot.execution_control?.state !== "paused", "assignment_execution_paused", "Paused work cannot admit another provider request.");
    kernelAssertV2(event.state === "admitted", "provider_call_not_admitted", "The first provider-call state must be admitted.");
    kernelAssertV2(Boolean(event.provider?.trim()) && Boolean(event.model?.trim()), "provider_call_route_missing", "Provider admission requires the selected provider and model.");
    kernelAssertV2(advisoryVerificationV2(snapshot) || ((event.gap_ids?.length ?? 0) > 0 && (event.criterion_ids?.length ?? 0) > 0), "provider_call_progress_binding_missing", "Provider admission requires unresolved gap and criterion bindings.");
    kernelAssertV2((event.expected_information?.length ?? 0) > 0, "provider_call_expected_information_missing", "Provider admission must state expected information.");
    const call: ProviderCallV2 = {
      schema: PROVIDER_CALL_V2_SCHEMA,
      call_id: event.call_id,
      binding: structuredClone(snapshot.current_binding),
      state: "admitted",
      provider: event.provider!,
      model: event.model!,
      reasoning_effort: event.reasoning_effort ?? null,
      gap_ids: [...new Set(event.gap_ids)].sort(),
      criterion_ids: [...new Set(event.criterion_ids)].sort(),
      expected_information: [...new Set(event.expected_information)].sort(),
      admitted_at: event.occurred_at
    };
    return { ...snapshot, provider_calls: { ...snapshot.provider_calls, [call.call_id]: call }, provider_call_ids: [...new Set([...snapshot.provider_call_ids, call.call_id])].sort() };
  }
  kernelAssertV2(event.state !== "admitted", "provider_call_duplicate_admission", "Provider admission is unique.");
  if (event.state === "usage_received") kernelAssertV2(Boolean(event.usage), "provider_call_usage_missing", "Usage state requires provider usage data.");
  if (event.state === "completed") kernelAssertV2(typeof event.success === "boolean", "provider_call_completion_missing", "Provider completion requires success truth.");
  if (event.state === "response_transport_completed") kernelAssertV2(Boolean(previous.completed_at), "provider_transport_before_completion", "Downstream response transport cannot complete before provider completion.");
  if (event.upstream_receipt) {
    const receipt = event.upstream_receipt;
    const bounded = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f]/.test(value);
    kernelAssertV2(event.state === "usage_received" && receipt.route === "desktop_computer"
      && bounded(receipt.call_id) && bounded(receipt.model) && bounded(receipt.requested_model)
      && bounded(receipt.started_at_utc) && Number.isFinite(Date.parse(receipt.started_at_utc))
      && (receipt.duration_ms === null || Number.isSafeInteger(receipt.duration_ms) && receipt.duration_ms >= 0)
      && (receipt.service_tier === undefined || isProviderServiceTierV1(receipt.service_tier)),
      "provider_upstream_receipt_invalid", "Upstream receipt requires bounded host-observed identity and timing.");
    kernelAssertV2(!previous.upstream_receipt || canonicalJsonV2(previous.upstream_receipt) === canonicalJsonV2(receipt),
      "provider_upstream_receipt_conflict", "Upstream receipt identity is immutable.");
    kernelAssertV2(!Object.values(snapshot.provider_calls).some(call => call.call_id !== event.call_id
      && call.upstream_receipt?.call_id === receipt.call_id), "provider_upstream_receipt_reused", "One upstream receipt cannot settle two provider calls.");
  }
  const timestamp = providerTimestampField(event.state);
  if (event.state === "usage_received" && previous.usage) {
    kernelAssertV2(canonicalJsonV2(previous.usage) === canonicalJsonV2(event.usage), "provider_call_usage_conflict", "Replayed provider usage must agree with retained usage.");
  }
  if (event.state === "completed" && previous.completed_at) {
    kernelAssertV2(previous.success === event.success && (!event.error_class || previous.error_class === event.error_class), "provider_call_completion_conflict", "Replayed provider completion must agree with retained completion.");
  }
  const nextState = PROVIDER_STATE_RANK[event.state] > PROVIDER_STATE_RANK[previous.state]
    ? event.state
    : previous.state;
  const next = {
    ...previous,
    state: nextState,
    [timestamp]: previous[timestamp] ?? event.occurred_at,
    ...(event.usage ? { usage: structuredClone(event.usage) } : {}),
    ...(event.upstream_receipt ? { upstream_receipt: structuredClone(event.upstream_receipt) } : {}),
    ...(event.success !== undefined ? { success: event.success } : {}),
    ...(event.error_class ? { error_class: event.error_class } : {})
  } as ProviderCallV2;
  return { ...snapshot, provider_calls: { ...snapshot.provider_calls, [event.call_id]: next } };
}

interface ReducerStateV2 {
  snapshot?: AssignmentSnapshotV2;
  superseded: boolean;
  clarificationByVariable: Map<string, string>;
  providerUsageHoldIds: Set<string>;
}

function current(state: ReducerStateV2): AssignmentSnapshotV2 {
  kernelAssertV2(state.snapshot, "assignment_not_created", "The first V2 event must create the Assignment.");
  return state.snapshot;
}

function withDerivedState(snapshot: AssignmentSnapshotV2): AssignmentSnapshotV2 {
  const inFlight = Object.values(snapshot.operations)
    .filter((operation) => ["open", "awaiting_result", "retaining_observation"].includes(operation.settlement_state))
    .map((operation) => operation.operation_id)
    .sort();
  const unknown = Object.values(snapshot.operations)
    .filter((operation) => operation.persistent_effect === "unknown")
    .map((operation) => operation.operation_id)
    .sort();
  const inFlightProviders = Object.values(snapshot.provider_calls)
    .filter((call) => !call.completed_at)
    .map((call) => call.call_id)
    .sort();
  const operationChildren: Record<string, string[]> = {};
  for (const operation of Object.values(snapshot.operations)) {
    if (!operation.parent_operation_id) continue;
    operationChildren[operation.parent_operation_id] = [
      ...(operationChildren[operation.parent_operation_id] ?? []),
      operation.operation_id
    ];
  }
  for (const children of Object.values(operationChildren)) children.sort();
  const blockingChildren = Object.values(snapshot.operations)
    .filter((operation) => Boolean(operation.parent_operation_id)
      && operation.blocks_parent_settlement !== false
      && operation.settlement_state !== "settled")
    .map((operation) => operation.operation_id)
    .sort();
  const next = projectWorkUnitCriteria({
    ...snapshot,
    in_flight_operation_ids: inFlight,
    in_flight_provider_call_ids: inFlightProviders,
    operation_children: operationChildren,
    blocking_child_operation_ids: blockingChildren,
    unresolved_unknown_operation_ids: unknown,
    quiescent: inFlight.length === 0 && inFlightProviders.length === 0
  });
  return { ...next, outcome: deriveAssignmentOutcomeV2(next) };
}

function validateVersion(state: ReducerStateV2, event: AssignmentEventV2): void {
  const expected = state.snapshot ? state.snapshot.assignment_version + 1 : 1;
  kernelAssertV2(event.assignment_version === expected, "assignment_event_out_of_order", `Expected Assignment version ${expected}.`);
  kernelAssertV2(event.binding.assignment_id === event.assignment_id, "assignment_event_binding_mismatch", "Event Assignment identity disagrees with its binding.");
}

function requireCurrentBinding(snapshot: AssignmentSnapshotV2, event: AssignmentEventV2): void {
  kernelAssertV2(sameAssignmentBindingV2(snapshot.current_binding, event.binding), "assignment_event_stale_binding", "Event does not bind to the current Assignment run and generation.");
}

function validateOperationAdmission(snapshot: AssignmentSnapshotV2, operation: OperationV2): void {
  assertProviderUsageOperationAdmissionV1(snapshot, operation);
  kernelAssertV2(operation.native_failure_context === undefined, "operation_native_failure_context_forbidden", "Failure context is derived only from retained native evidence.");
  kernelAssertV2(operation.native_inventory_workload === undefined,'operation_native_inventory_workload_forbidden','Source workload is derived only from retained native evidence.');
  kernelAssertV2(operation.native_template_state === undefined, "operation_native_template_state_forbidden", "Template state is derived only from retained native evidence.");
  kernelAssertV2(operation.native_schedule_filter_state === undefined, 'operation_native_filter_state_forbidden', 'Filter state is derived only from retained native evidence.');
  const advisory = advisoryVerificationV2(snapshot);
  kernelAssertV2(!advisory || Object.keys(snapshot.operations).length < advisoryWorkBudget(snapshot).max_operations,
    "operation_budget_exhausted", "The retained local operation allowance is exhausted.");
  kernelAssertV2(!snapshot.completion_proposal || Boolean(operation.parent_operation_id), "assignment_completion_proposal_pending", "A proposed checkpoint admits no new root work.");
  kernelAssertV2(advisory || operation.requested_effect !== "apply" || !snapshot.spec.work_plan_required || Boolean(snapshot.work_plan),
    "assignment_kernel_v2_declare_work_plan_before_apply", "Multi-part editing requires a declared scope before native admission.");
  kernelAssertV2(snapshot.execution_control?.state !== "paused" || Boolean(operation.parent_operation_id),
    "assignment_execution_paused", "Paused work cannot admit another root operation; admitted children may settle.");
  kernelAssertV2(sameAssignmentBindingV2(snapshot.current_binding, operation.binding), "operation_binding_mismatch", "Operation binding is not current.");
  kernelAssertV2(!snapshot.operations[operation.operation_id], "operation_duplicate", "Operation identity already exists.");
  // Discovery and native readbacks are needed to investigate an uncertain
  // effect. Admitting them does not resolve it. A purpose label must never
  // authorize another preview or write while the native effect is unknown.
  kernelAssertV2(snapshot.unresolved_unknown_operation_ids.length === 0 || operation.requested_effect === "read",
    "operation_unknown_effect_requires_reconciliation", "Unknown-effect work must be reconciled before another preview or write is admitted.");
  const workUnit = snapshot.spec.work_units.find((candidate) => candidate.work_unit_id === operation.work_unit_id);
  kernelAssertV2(workUnit, "operation_work_unit_unknown", "Operation work unit is not in AssignmentSpecV2.");
  if (snapshot.spec.semantic_evidence_contract === SEMANTIC_EVIDENCE_CONTRACT_V2) {
    kernelAssertV2(Boolean(operation.fulfillment_role) && Array.isArray(operation.eligible_criterion_ids),
      "operation_fulfillment_contract_missing", "A semantic-evidence Assignment requires an explicit operation fulfillment contract.");
    const eligible = operation.eligible_criterion_ids ?? [];
    if (!fulfillmentRoleCanCarryTaskCriteriaV2(operation.fulfillment_role!)) {
      kernelAssertV2(eligible.length === 0, "operation_support_criterion_forbidden", "Supporting, prerequisite, reconciliation, and telemetry work cannot satisfy task criteria.");
    }
    if (operation.fulfillment_role === "delegated_task_execution") {
      kernelAssertV2(operation.purpose === "work", "operation_delegated_purpose_invalid", "Delegated task execution requires work purpose.");
    } else if (operation.fulfillment_role === "verification") {
      kernelAssertV2(operation.purpose === "verification", "operation_verification_fulfillment_invalid", "Verification fulfillment requires verification purpose.");
    } else if (operation.fulfillment_role === "reconciliation") {
      kernelAssertV2(operation.purpose === "reconciliation", "operation_reconciliation_fulfillment_invalid", "Reconciliation fulfillment requires reconciliation purpose.");
    } else if (operation.fulfillment_role === "prerequisite") {
      kernelAssertV2(operation.purpose === "discovery" && operation.operation_role === "prerequisite",
        "operation_prerequisite_fulfillment_invalid", "Prerequisite fulfillment requires prerequisite topology and discovery purpose.");
    } else if (operation.fulfillment_role === "telemetry") {
      kernelAssertV2(false, "operation_telemetry_admission_invalid", "Telemetry is retained in the provider ledger, not admitted as task execution.");
    }
    if ((operation.operation_role ?? "root") === "root" && fulfillmentRoleCanCarryTaskCriteriaV2(operation.fulfillment_role!)) {
      kernelAssertV2(Boolean(operation.delegation_authority_id), "operation_delegation_authority_missing", "A criterion-fulfillment root must issue one delegation authority.");
    }
    for (const criterionId of eligible) {
      const criterion = snapshot.spec.criteria.find((candidate) => candidate.criterion_id === criterionId);
      kernelAssertV2(Boolean(criterion) && operationEffectAdmissibleForCriterionV2({
        assignment_requested_effect: snapshot.spec.requested_effect,
        operation_requested_effect: operation.requested_effect,
        criterion: criterion!,
        ...((criterion!.desired_state_comparisons?.length ?? 0) > 0
          ? { basis: "desired_state_equivalence" as const }
          : {})
      }), "operation_eligible_criterion_effect_mismatch",
      "Criterion eligibility requires the Assignment effect or an explicit desired-state-equivalence contract.");
      kernelAssertV2(workUnit.criterion_ids.includes(criterionId), "operation_eligible_criterion_unbound", "Operation criterion eligibility is outside its admitted work unit.");
      kernelAssertV2(operation.advances_criterion_ids.includes(criterionId), "operation_eligible_criterion_progress_unbound", "Eligible criterion must retain its progress binding.");
    }
    if ((operation.operation_role ?? "root") === "prerequisite") {
      kernelAssertV2(operation.fulfillment_role === "prerequisite", "operation_prerequisite_fulfillment_invalid", "Prerequisite topology requires prerequisite fulfillment semantics.");
    }
  }
  const role = operation.operation_role ?? "root";
  kernelAssertV2(advisory || role !== "root" || Object.keys(criteriaPendingEvaluationV2(snapshot)).length === 0,
    "operation_criterion_evaluation_pending", "Retained authoritative evidence must be evaluated before another root operation is admitted.");
  kernelAssertV2(advisory || role !== "root" || operation.advances_criterion_ids.length > 0 || operation.resolves_gap_ids.length > 0,
    "operation_progress_binding_missing", "A root operation must bind to unresolved criterion or gap work; nested work binds through its parent.");
  for (const criterionId of operation.advances_criterion_ids) {
    kernelAssertV2(workUnit.criterion_ids.includes(criterionId), "operation_progress_criterion_unbound", "Operation criterion is not admitted by its work unit.");
  }
  const currentGapIds = new Set(deriveProgressGapsV2(snapshot).map((gap) => gap.gap_id));
  for (const gapId of operation.resolves_gap_ids) kernelAssertV2(advisory || currentGapIds.has(gapId), "operation_progress_gap_stale", "Operation gap is no longer unresolved.");
  const checkpoint = operation.checkpoint_of_operation_id || operation.checkpoint_after_operation_id
    ? documentCheckpointContinuationV2(snapshot, operation, nativeDocumentCheckpointResultV2) : null;
  if (operation.checkpoint_of_operation_id !== undefined || operation.checkpoint_after_operation_id !== undefined) {
    kernelAssertV2(Boolean(checkpoint) && checkpoint!.checkpoint_of_operation_id === operation.checkpoint_of_operation_id
      && checkpoint!.checkpoint_after_operation_id === operation.checkpoint_after_operation_id,
    "operation_document_checkpoint_invalid", "A checkpoint requires an unused complete native save and a later committed change to the same document.");
  }
  const reassignment = operation.reassignment_of_operation_id || operation.reassignment_after_operation_id
    ? templateReassignmentV1(snapshot, operation) : null;
  if (operation.reassignment_of_operation_id !== undefined || operation.reassignment_after_operation_id !== undefined) {
    kernelAssertV2(!!reassignment && reassignment.reassignment_of_operation_id === operation.reassignment_of_operation_id
      && reassignment.reassignment_after_operation_id === operation.reassignment_after_operation_id,
    "operation_template_reassignment_invalid", "Reassignment requires an unused native committed counter-state on the exact view.");
  }
  const restoration = operation.filter_restoration_of_operation_id || operation.filter_restoration_after_operation_id
    ? scheduleFilterRestorationV1(snapshot, operation) : null;
  if (operation.filter_restoration_of_operation_id !== undefined || operation.filter_restoration_after_operation_id !== undefined) {
    kernelAssertV2(!!restoration && restoration.filter_restoration_of_operation_id === operation.filter_restoration_of_operation_id
      && restoration.filter_restoration_after_operation_id === operation.filter_restoration_after_operation_id,
    'operation_filter_restoration_invalid', 'Restoration requires an unused native committed counter-state on the exact schedule.');
  }
  const equivalent = Object.values(snapshot.operations).find((candidate) => operationProgressIdentityV2(candidate) === operationProgressIdentityV2(operation));
  kernelAssertV2((advisory && operation.requested_effect === "read") || !equivalent || Boolean(operation.retry_of_operation_id) || Boolean(checkpoint) || Boolean(reassignment) || Boolean(restoration) || operation.purpose === "reconciliation",
    "operation_progress_equivalent_repeat", "Equivalent operation requires a typed retry or reconciliation basis.");
  if (advisory && operation.requested_effect === "apply" && operation.request_identity) {
    const duplicateWrite = Object.values(snapshot.operations).some(prior => prior.requested_effect === "apply"
      && prior.operation_id !== operation.parent_operation_id && prior.operation_id !== operation.root_operation_id
      && prior.request_identity?.method === operation.request_identity!.method
      && prior.request_identity?.path === operation.request_identity!.path
      && prior.request_identity?.request_signature === operation.request_identity!.request_signature
      && (prior.persistent_effect !== "none" || prior.settlement_state !== "settled"));
    kernelAssertV2(!duplicateWrite || Boolean(checkpoint) || Boolean(reassignment) || Boolean(restoration), "operation_native_write_repeat_unsafe", "Applied or unsettled native requests cannot be replayed by changing semantic metadata.");
  }
  kernelAssertV2(operation.requested_effect === workUnit.requested_effect, "operation_effect_mismatch", "Operation effect must come from its admitted work unit.");
  kernelAssertV2(EFFECT_RANK[operation.requested_effect] <= EFFECT_RANK[snapshot.spec.requested_effect], "operation_effect_exceeds_assignment", "Operation effect exceeds the Assignment effect envelope.");
  for (const dependencyId of workUnit.dependency_ids) kernelAssertV2(["complete", "retained"].includes(snapshot.work_unit_states[dependencyId] ?? ""), "operation_dependency_incomplete", "Operation dependencies must be complete or retained.");
  for (const variableId of workUnitInputVariableIdsV2(snapshot, workUnit.work_unit_id)) kernelAssertV2(Object.prototype.hasOwnProperty.call(snapshot.input_values, variableId), "operation_input_missing", "Operation requires a known stable input variable.");
  if(operation.requested_effect!=="read")for(const p of snapshot.spec.interpreted_scope?.scope.prerequisites??[]) {
    kernelAssertV2(Object.hasOwn(snapshot.input_values,p.variable_id),"operation_input_missing","The interpreted user prerequisite remains unanswered.");
    kernelAssertV2(prerequisiteValueSatisfied(p.kind,snapshot.input_values[p.variable_id]),"operation_prerequisite_unresolved","The prerequisite requires authenticated information or explicit approval.");
  }
  if (role === "root") {
    kernelAssertV2(!operation.parent_operation_id && !operation.root_operation_id,
      "operation_root_relation_invalid", "A root operation cannot cite a parent or another root operation.");
    kernelAssertV2(operation.blocks_parent_settlement === undefined || operation.blocks_parent_settlement === false,
      "operation_root_blocking_invalid", "Only a child operation can block parent settlement.");
  } else {
    const parent = operation.parent_operation_id ? snapshot.operations[operation.parent_operation_id] : undefined;
    kernelAssertV2(parent && ["open", "awaiting_result", "retaining_observation"].includes(parent.settlement_state),
      "operation_parent_invalid", "A child operation requires one current unsettled parent operation.");
    kernelAssertV2(sameAssignmentBindingV2(parent.binding, operation.binding),
      "operation_parent_binding_mismatch", "Parent and child operations must share one Assignment binding.");
    const expectedRoot = parent.root_operation_id ?? parent.operation_id;
    kernelAssertV2(operation.root_operation_id === expectedRoot,
      "operation_root_identity_mismatch", "A child operation must retain the deterministic root operation identity.");
    kernelAssertV2(operation.operation_id !== parent.operation_id,
      "operation_child_identity_collision", "A child operation must have its own immutable identity.");
    if (snapshot.spec.semantic_evidence_contract === SEMANTIC_EVIDENCE_CONTRACT_V2) {
      const parentEligible = new Set(parent.eligible_criterion_ids ?? []);
      for (const criterionId of operation.eligible_criterion_ids ?? []) {
        kernelAssertV2(parentEligible.has(criterionId), "operation_delegated_criterion_widening", "A child cannot widen its parent's criterion eligibility.");
      }
      if (fulfillmentRoleCanCarryTaskCriteriaV2(operation.fulfillment_role!)) {
        kernelAssertV2(Boolean(parent.delegation_authority_id)
          && operation.delegation_authority_id === parent.delegation_authority_id,
        "operation_delegation_authority_invalid", "A fulfillment child requires the exact parent-issued delegation authority.");
      } else {
        kernelAssertV2(!operation.delegation_authority_id,
          "operation_support_delegation_forbidden", "Supporting children cannot retain task-fulfillment delegation authority.");
      }
    }
  }
  if (operation.request_identity) {
    kernelAssertV2(operation.request_identity.capability_id === operation.capability_id,
      "operation_request_capability_mismatch", "Operation request identity must preserve its admitted capability.");
    kernelAssertV2(Boolean(operation.request_identity.request_signature.trim()),
      "operation_request_signature_missing", "Operation request identity requires a stable signature.");
  }
  if (operation.retry_of_operation_id) {
    const prior = snapshot.operations[operation.retry_of_operation_id];
    kernelAssertV2(prior?.settlement_state === "settled" && prior.persistent_effect === "none", "operation_retry_unsafe", "A retry requires a settled no-effect predecessor.");
    kernelAssertV2(Boolean(operation.retry_basis), "operation_retry_basis_missing", "A retry must state the material correction that permits it.");
    if(operation.retry_basis==='native_pre_dispatch_read'){
      const correction=preDispatchReadRetryV2(snapshot,operation);
      kernelAssertV2(correction?.retry_of_operation_id===operation.retry_of_operation_id,
        'operation_pre_dispatch_read_retry_invalid','Retry requires an unused, settled native non-dispatch of the same verification read and unchanged committed subject.');
    }
    if(operation.retry_basis==='committed_target_read'){
      const refresh=committedReadRefreshV2(snapshot,operation);
      kernelAssertV2(refresh?.retry_of_operation_id===operation.retry_of_operation_id
        &&refresh?.retry_after_operation_id===operation.retry_after_operation_id,
        'operation_committed_read_refresh_invalid','Inspection refresh requires an unused later native commit on an exact declared target.');
    }
    if(operation.retry_basis==='committed_document_read'){
      const refresh=committedDocumentReadRefreshV2(snapshot,operation);
      kernelAssertV2(refresh?.retry_of_operation_id===operation.retry_of_operation_id
        &&refresh?.retry_after_operation_id===operation.retry_after_operation_id,
        'operation_committed_document_read_refresh_invalid','Read refresh requires an unused later native commit to the same bound document. It is not write or completion authority.');
    }
    if (operation.retry_basis === "family_session_capacity_released") {
      const correction = familyCapacityRetryV2(snapshot, operation);
      kernelAssertV2(correction?.retry_of_operation_id === operation.retry_of_operation_id
        && correction?.retry_after_operation_id === operation.retry_after_operation_id,
        "operation_family_capacity_retry_invalid", "Retry requires a retained native capacity refusal and an unused later confirmed no-save close.");
    }
    if (operation.retry_basis === "committed_target_change") {
      const correction = committedTargetChangeRetryV2(snapshot, operation);
      kernelAssertV2(correction?.retry_of_operation_id === operation.retry_of_operation_id
        && correction?.retry_after_operation_id === operation.retry_after_operation_id,
      "operation_committed_target_retry_invalid", "Retry requires an unused, later committed native change on an exact target or retained native failure dependency.");
    }
    if (operation.retry_basis === "corrected_input") {
      const gap = prior?.result?.input_schema_gap;
      kernelAssertV2(Boolean(gap)
        && operation.capability_id === prior?.capability_id
        && operation.request_identity?.method === gap?.method
        && operation.request_identity?.path === gap?.path
        && operation.request_identity?.request_signature !== gap?.request_signature,
      "operation_corrected_input_retry_invalid", "Corrected-input retry must bind to the exact schema-rejected capability and route with materially changed input.");
    }
  } else {
    kernelAssertV2(!operation.retry_basis, "operation_retry_basis_unbound", "Retry basis requires a predecessor operation.");
  }
  kernelAssertV2(!operation.retry_after_operation_id || operation.retry_basis === "committed_target_change" || operation.retry_basis === "family_session_capacity_released" || operation.retry_basis === "committed_target_read" || operation.retry_basis === 'committed_document_read',
    "operation_retry_change_unbound", "A committed-change reference requires its typed retry basis.");
  if (operation.purpose === "verification") {
    const subject = operation.verification_of_operation_id
      ? snapshot.operations[operation.verification_of_operation_id]
      : undefined;
    kernelAssertV2(subject?.requested_effect === "apply"
      && subject.persistent_effect === "applied"
      && subject.settlement_state === "settled",
    "operation_verification_subject_invalid", "Verification must bind to one settled applied operation.");
    const verificationTargets = [operation.target.target_id, ...Object.values(operation.target.semantic_scope ?? {})]
      .filter((value): value is string => typeof value === "string" && value.length > 0);
    kernelAssertV2(verificationTargets.length > 0
      && verificationTargets.every(target => operationMatchesTargetIdentityV2(subject, [target]))
      && operation.target.document_fingerprint === subject.target.document_fingerprint,
    "operation_verification_target_mismatch", "Verification must inspect the exact applied target in the same document.");
  } else {
    kernelAssertV2(!operation.verification_of_operation_id,
      "operation_verification_relation_unbound", "Only a verification operation may cite an applied operation.");
  }
  kernelAssertV2(operation.admission_state === "admitted" && operation.dispatch_state === "not_dispatched", "operation_admission_shape_invalid", "A newly admitted operation must not already claim dispatch.");
  kernelAssertV2(operation.persistent_effect === "none" && operation.settlement_state === "open" && !operation.settled_at && !operation.result && !operation.native_completion_reconciliation, "operation_admission_effect_invalid", "A newly admitted operation cannot claim a result, persistent effect, or settlement.");
}

function validateResult(snapshot: AssignmentSnapshotV2, operation: OperationV2, result: OperationResultV2): void {
  const desktop=desktopPdfCapability(operation.capability_id);
  if(desktop){
    kernelAssertV2(result.authority==='desktop-host'&&result.native_transaction_state==='not_applicable'
      &&!result.native_artifact_receipt&&!result.native_lifecycle_receipt,'desktop_pdf_authority_invalid','Desktop save/readback is never native authority.');
    if(result.status==='succeeded')kernelAssertV2(validDesktopPdfReceipt(operation,result),'desktop_pdf_proof_required','Current save and independent readback require positive host proof.');
  }else kernelAssertV2(!result.desktop_pdf_receipt&&result.authority!=='desktop-host','desktop_pdf_capability_required','Desktop receipts belong only to reserved host capabilities.');
  kernelAssertV2(result.operation_id === operation.operation_id, "operation_result_identity_mismatch", "Result operation identity is incorrect.");
  kernelAssertV2(sameAssignmentBindingV2(operation.binding, result.binding), "operation_result_binding_mismatch", "Result binding is incorrect.");
  const unresolvedBlockingChildren = Object.values(snapshot.operations).filter((candidate) =>
    candidate.parent_operation_id === operation.operation_id
    && candidate.blocks_parent_settlement !== false
    && candidate.settlement_state !== "settled");
  kernelAssertV2(unresolvedBlockingChildren.length === 0,
    "operation_parent_blocked_by_child", "A parent operation cannot settle while a blocking child operation is unresolved.");
  if (operation.request_identity) {
    kernelAssertV2(Boolean(result.request_identity)
      && canonicalJsonV2(result.request_identity) === canonicalJsonV2(operation.request_identity),
    "operation_result_request_identity_mismatch", "Result request identity does not match the exact admitted operation.");
  }
  if (result.status === "completed_without_native_dispatch") {
    kernelAssertV2(result.dispatch_state === "not_dispatched" && result.persistent_effect === "none"
      && result.native_transaction_state === "not_applicable" && result.observation_required === false
      && !result.authority.startsWith("native"),
    "operation_result_non_native_invalid", "A controller-only result cannot claim native dispatch, persistent effect, or authoritative Observation truth.");
  } else if (result.status === "failed_before_dispatch") {
    kernelAssertV2(operation.dispatch_state !== "dispatched" && result.dispatch_state === "not_dispatched" && result.persistent_effect === "none", "operation_result_predispatch_invalid", "Pre-dispatch failure must prove no effect and cannot contradict durable native dispatch.");
  } else if (result.dispatch_state === "dispatching") {
    kernelAssertV2(operation.dispatch_state === "dispatching", "operation_result_dispatch_unproven", "An indeterminate dispatch result requires an operation at the MCP dispatch boundary.");
    kernelAssertV2(result.status !== "succeeded" && result.persistent_effect === (operation.requested_effect === "apply" ? "unknown" : "none"),
      "operation_result_dispatch_indeterminate_invalid", "Indeterminate dispatch may be unknown only for apply and cannot claim success.");
  } else {
    kernelAssertV2(operation.dispatch_state === "dispatched" && result.dispatch_state === "dispatched", "operation_result_dispatch_unproven", "A post-dispatch result requires an explicit native dispatch event.");
  }
  if (operation.requested_effect === "read") {
    kernelAssertV2(result.persistent_effect === "none" && result.native_transaction_state !== "committed", "operation_read_effect_invalid", "Read result cannot claim a persistent effect.");
  }
  if (result.native_transaction_state === "not_started") {
    kernelAssertV2(result.authority === "native-host" && result.dispatch_state === "dispatched"
      && result.persistent_effect === "none" && !(result.affected_target_identities?.length),
    "operation_native_preflight_invalid", "A native preflight result must prove no model effect or affected targets.");
  }
  const nativeArtifactEffect = nativeArtifactResultEffectV2(result);
  const lifecycleEffect = nativeLifecycleResultEffectV2(result);
  if (result.native_lifecycle_receipt !== undefined) kernelAssertV2(lifecycleEffect === "applied",
    "operation_lifecycle_authority_invalid", "Lifecycle effects require exact native route and returned API evidence.");
  if (result.native_artifact_receipt !== undefined) {
    kernelAssertV2(nativeArtifactEffect !== null && result.native_artifact_receipt.phase === operation.requested_effect,
      "operation_artifact_authority_invalid", "Artifact effects require a native, exact-route, current-invocation file receipt.");
  }
  if (result.persistent_effect === "applied") {
    kernelAssertV2(operation.requested_effect === "apply" && (result.native_transaction_state === "committed" || nativeArtifactEffect === "applied" || lifecycleEffect === "applied" || (desktop&&operation.dispatch_authority==='desktop_host'&&validDesktopPdfReceipt(operation,result))), "operation_apply_authority_invalid", "Applied effect requires native proof or an exact admitted desktop PDF save receipt.");
  }
  if (operation.requested_effect === "preview" && result.status === "succeeded") {
    kernelAssertV2(result.persistent_effect === "none" && (result.native_transaction_state === "rolled_back" || nativeArtifactEffect === "none"), "operation_preview_settlement_invalid", "Successful preview requires authoritative rollback or a native export plan that did not write files.");
  }
  if (result.input_schema_gap !== undefined) {
    const error = operationInputSchemaGapErrorV2(result.input_schema_gap, result);
    if (error) kernelAssertV2(false, error.code, error.message);
  }
  if (result.affected_target_identities !== undefined) {
    kernelAssertV2(isCanonicalNativeAffectedTargetSetV2(result.affected_target_identities)
      && (result.affected_target_identities.length === 0
        || (result.dispatch_state === "dispatched" && ["native-host", "dynamic-runtime"].includes(result.authority))),
    "operation_result_affected_targets_invalid", "Affected targets require a bounded, unique, ordinal native settlement identity set.");
  }
  if (result.result_semantic_gap) {
    const gap = result.result_semantic_gap;
    kernelAssertV2(operation.requested_effect === "preview"
      && operation.fulfillment_role === "delegated_task_execution"
      && result.status === "failed_after_dispatch"
      && result.dispatch_state === "dispatched"
      && result.persistent_effect === "none"
      && (result.native_transaction_state === "rolled_back" || nativeArtifactEffect === "none")
      && result.observation_required === true,
    "operation_result_semantic_gap_effect_invalid", "A result-semantic gap is valid only for a safely rolled-back task preview with durable native evidence.");
    kernelAssertV2(gap.schema === OPERATION_RESULT_SEMANTIC_GAP_V2_SCHEMA
      && gap.gap_id === `result-semantics:${operation.operation_id}`
      && gap.operation_id === operation.operation_id
      && gap.capability_id === operation.capability_id
      && gap.result_schema_id === result.result_schema_id
      && gap.reason_code === result.error_code
      && ["preview_semantic_adapter_missing", "preview_result_contract_invalid"].includes(gap.reason_code)
      && gap.retryable === false
      && gap.provider_correctable === false
      && gap.native_replay_allowed === false,
    "operation_result_semantic_gap_invalid", "A result-semantic gap must bind the exact operation/result contract and prohibit provider correction or native replay.");
  }
}

function validateCriterionEvaluation(snapshot: AssignmentSnapshotV2, evaluation: CriterionEvaluationV2): void {
  const criterion = snapshot.spec.criteria.find((candidate) => candidate.criterion_id === evaluation.criterion_id);
  kernelAssertV2(criterion, "criterion_unknown", "Criterion is not in AssignmentSpecV2.");
  kernelAssertV2(!(evaluation.status === "pass" && snapshot.spec.requested_effect === "apply"
    && workPlanPendingV2(snapshot) && criterion.semantic_fact_requirements.length === 1
    && criterion.semantic_fact_requirements[0] === "task.result_available"),
  "criterion_work_plan_pending", "Complete and verify declared work before passing the overall result criterion.");
  kernelAssertV2(criterion.accepted_evaluator_authority_ids.includes(evaluation.evaluator_authority), "criterion_evaluator_untrusted", "Criterion evaluator authority is not admitted by AssignmentSpecV2.");
  const citedFacts = new Set<string>();
  for (const operationId of evaluation.supporting_operation_ids) {
    const operation = snapshot.operations[operationId];
    kernelAssertV2(operation?.settlement_state === "settled", "criterion_operation_unsettled", "Criterion cites an unknown or unsettled operation.");
  }
  for (const fact of evaluation.supporting_facts) {
    const observation = snapshot.observations[fact.observation_id];
    kernelAssertV2(observation && criterion.accepted_observation_authority_ids.includes(observation.authority), "criterion_observation_untrusted", "Criterion cites an unknown or untrusted observation.");
    kernelAssertV2(evaluation.supporting_operation_ids.includes(observation.operation_id), "criterion_fact_operation_unbound", "Criterion fact must bind to a cited operation.");
    kernelAssertV2(observation.facts.some((candidate) => candidate.fact_id === fact.fact_id), "criterion_fact_unknown", "Criterion cites an unknown semantic fact.");
    citedFacts.add(fact.fact_id);
  }
  if (snapshot.spec.semantic_evidence_contract === SEMANTIC_EVIDENCE_CONTRACT_V2) {
    const citedObservationIds = [...new Set(evaluation.supporting_facts.map((fact) => fact.observation_id))];
    for (const observationId of citedObservationIds) {
      const observation = snapshot.observations[observationId]!;
      const admission = observationAdmissibilityForCriterionV2({
        snapshot,
        criterion,
        observation,
        evaluated_at: evaluation.evaluated_at,
        basis: evaluation.basis
      });
      kernelAssertV2(admission.admissible, "criterion_evidence_not_admissible", `Criterion cites inadmissible evidence: ${admission.reason}.`);
    }
  }
  if (evaluation.status === "pass") {
    for (const requirement of criterion.semantic_fact_requirements) kernelAssertV2(citedFacts.has(requirement), "criterion_required_fact_missing", "Passing criterion omits a required semantic fact.");
    kernelAssertV2(evaluation.supporting_facts.length > 0 || ["user_input", "policy"].includes(evaluation.basis), "criterion_pass_unsupported", "Passing criterion requires semantic fact support.");
  }
  if (evaluation.basis === "desired_state_equivalence") {
    kernelAssertV2(snapshot.spec.requested_effect === "apply", "criterion_noop_not_apply", "Desired-state equivalence is only meaningful for an apply Assignment.");
    const requiredVariables = new Set(snapshot.spec.work_units.flatMap((unit) => workUnitInputVariableIdsV2(snapshot, unit.work_unit_id)));
    for (const variableId of requiredVariables) kernelAssertV2(Object.prototype.hasOwnProperty.call(snapshot.input_values, variableId), "criterion_noop_desired_state_missing", "Desired-state equivalence requires every admitted desired-state input.");
  }
}

function applyEvent(state: ReducerStateV2, event: AssignmentEventV2): void {
  validateVersion(state, event);
  if (event.event_type === "assignment_created") {
    kernelAssertV2(!state.snapshot, "assignment_already_created", "Assignment creation is unique.");
    kernelAssertV2(validLocalAdvisoryPolicyV1(event.spec), "assignment_execution_policy_invalid", "Local experiment policy must be bounded and bound at creation.");
    kernelAssertV2(event.spec.interpreted_scope===undefined||validBoundOperationScope(event.spec),"assignment_interpreted_scope_invalid","Interpreted scope must bind the exact source and required inputs at creation.");
    kernelAssertV2(event.assignment_id === event.spec.binding.assignment_id && sameAssignmentBindingV2(event.binding, event.spec.binding), "assignment_spec_binding_mismatch", "Creation event and spec binding disagree.");
    if (event.spec.semantic_evidence_contract === SEMANTIC_EVIDENCE_CONTRACT_V2) {
      for (const criterion of event.spec.criteria) {
        const policy = criterion.evidence_policy;
        kernelAssertV2(Boolean(policy), "criterion_evidence_policy_missing", "Semantic-evidence criteria require one explicit evidence policy.");
        kernelAssertV2(policy?.schema === CRITERION_EVIDENCE_POLICY_V2_SCHEMA,
          "criterion_evidence_policy_schema_invalid", "Criterion evidence policy schema must be the current shared contract.");
        kernelAssertV2(canonicalJsonV2([...(policy?.required_fact_ids ?? [])].sort())
          === canonicalJsonV2([...criterion.semantic_fact_requirements].sort()),
        "criterion_evidence_policy_fact_mismatch", "Criterion fact requirements and evidence-policy requirements must be identical.");
        kernelAssertV2((policy?.allowed_evidence_classes.length ?? 0) > 0
          && (policy?.allowed_fulfillment_roles.length ?? 0) > 0
          && (policy?.allowed_fact_classes.length ?? 0) > 0,
        "criterion_evidence_policy_empty", "Criterion evidence policy must declare evidence, fulfillment, and fact classes.");
        kernelAssertV2(!(policy?.allowed_fact_classes.includes("control")),
          "criterion_control_fact_forbidden", "User-task criteria cannot admit control facts as acceptance evidence.");
        for (const values of [
          policy?.allowed_evidence_classes ?? [], policy?.allowed_fulfillment_roles ?? [],
          policy?.allowed_fact_classes ?? [], policy?.allowed_capability_ids ?? [],
          policy?.allowed_result_schema_ids ?? [], policy?.required_fact_ids ?? []
        ]) {
          kernelAssertV2(new Set(values).size === values.length,
            "criterion_evidence_policy_duplicate", "Criterion evidence policy entries must be unique.");
        }
      }
    }
    const inputValues = Object.fromEntries(event.spec.input_variables.filter((input) => input.value_state === "known").map((input) => [input.variable_id, input.value]));
    state.snapshot = withDerivedState({
      schema: ASSIGNMENT_SNAPSHOT_V2_SCHEMA,
      assignment_version: event.assignment_version,
      spec: structuredClone(event.spec),
      current_binding: structuredClone(event.binding),
      input_values: inputValues,
      pending_input_variable_ids: event.spec.input_variables.filter((input) => input.required && input.value_state !== "known").map((input) => input.variable_id).sort(),
      clarifications: {},
      work_unit_states: Object.fromEntries(event.spec.work_units.map((unit) => [unit.work_unit_id, "pending"])),
      pending_review_ids: [],
      provider_call_ids: [], provider_calls: {}, in_flight_provider_call_ids: [], provider_budget_exhausted: false,
      execution_failure_ids: [], execution_failures: {},
      progress_epochs: [],
      operations: {}, observations: {}, observation_versions: {}, criteria: {}, criterion_evaluation_versions: {}, outcome: "active", terminal: false,
      operation_children: {}, blocking_child_operation_ids: [],
      in_flight_operation_ids: [], unresolved_unknown_operation_ids: [], quiescent: true
    });
    return;
  }

  let snapshot = current(state);
  kernelAssertV2(!snapshot.terminal, "assignment_terminal_immutable", "A terminal V2 Assignment cannot accept another event.");
  if (event.event_type === "run_started") {
    kernelAssertV2(state.superseded, "assignment_run_not_superseded", "A new run requires explicit supersession.");
    kernelAssertV2(event.binding.assignment_id === snapshot.current_binding.assignment_id
      && event.binding.session_id === snapshot.current_binding.session_id
      && event.binding.principal_id === snapshot.current_binding.principal_id
      && event.binding.document_fingerprint === snapshot.current_binding.document_fingerprint
      && event.binding.generation > snapshot.current_binding.generation,
    "assignment_run_binding_invalid", "New run must preserve trusted scope and advance generation.");
    snapshot = { ...snapshot, current_binding: structuredClone(event.binding), assignment_version: event.assignment_version };
    state.superseded = false;
  } else {
    kernelAssertV2(!state.superseded, "assignment_run_superseded", "Only a new trusted run may follow run supersession.");
    requireCurrentBinding(snapshot, event);
    snapshot = { ...snapshot, assignment_version: event.assignment_version };
    switch (event.event_type) {
      case 'new_document_handoff':
        validateNewDocumentHandoff(snapshot,event.handoff,event.actor,event.occurred_at);
        snapshot={...snapshot,document_handoff:structuredClone(event.handoff),
          execution_control:{state:'paused',command_id:'document:'+event.handoff.command_id,changed_at:event.occurred_at}};
        break;
      case "execution_control_requested":
        kernelAssertV2(!snapshot.document_handoff||event.action==='pause','document_phase_handed_off',
          'This phase is retained as history. Continue its linked document phase in this chat.');
        snapshot = applyAssignmentExecutionControlV2(snapshot, event);
        break;
      case "provider_usage_hold_recorded":
        validateProviderUsageHoldV1(snapshot, event);
        kernelAssertV2(!state.providerUsageHoldIds.has(event.hold.hold_id), "provider_usage_hold_identity_reused", "A retired hold identity cannot be resurrected.");
        state.providerUsageHoldIds.add(event.hold.hold_id);
        snapshot = { ...snapshot, provider_usage_hold: structuredClone(event.hold) };
        break;
      case "run_superseded":
        kernelAssertV2(!snapshot.provider_usage_hold, "assignment_provider_usage_held", "A usage hold must be explicitly resumed before replacing its run.");
        kernelAssertV2(event.superseded_by_generation > event.binding.generation, "assignment_generation_not_advanced", "Supersession must advance generation.");
        kernelAssertV2(snapshot.quiescent, "assignment_run_not_quiescent", "A run cannot be superseded while operations are unresolved.");
        state.superseded = true;
        break;
      case "work_unit_state_changed":
        kernelAssertV2(Object.prototype.hasOwnProperty.call(snapshot.work_unit_states, event.work_unit_id), "work_unit_unknown", "Work unit is not in AssignmentSpecV2.");
        snapshot = { ...snapshot, work_unit_states: { ...snapshot.work_unit_states, [event.work_unit_id]: event.state } };
        break;
      case "input_requested": {
        if (event.work_summary !== undefined) kernelAssertV2(typeof event.work_summary === "string" && event.work_summary.trim().length > 0 && event.work_summary.length <= 4000, "input_summary_invalid", "Reported work must be a bounded nonempty string.");
        if (event.declaration) {
          kernelAssertV2(event.declaration.variable?.variable_id === event.variable_id, "input_declaration_binding_invalid", "Question and declared variable must agree.");
          snapshot = appendDiscoveredInputV2(snapshot, event.declaration);
        }
        const input = assignmentInputVariablesV2(snapshot).find((candidate) => candidate.variable_id === event.variable_id);
        kernelAssertV2(input, "input_variable_unknown", "Input variable is not in AssignmentSpecV2.");
        kernelAssertV2(!state.clarificationByVariable.has(event.variable_id), "input_clarification_already_pending", "Input variable already has an unresolved clarification.");
        state.clarificationByVariable.set(event.variable_id, event.clarification_id);
        snapshot = {
          ...snapshot,
          pending_input_variable_ids: [...new Set([...snapshot.pending_input_variable_ids, event.variable_id])].sort(),
          clarifications: { ...snapshot.clarifications, [event.clarification_id]: {
            clarification_id: event.clarification_id, variable_id: event.variable_id,
            question: event.question, ...(event.work_summary ? {work_summary: event.work_summary} : {}), requested_at: event.occurred_at
          } }
        };
        break;
      }
      case "input_supplied":
        if(snapshot.spec.interpreted_scope?.scope.prerequisites.some(p=>p.variable_id===event.variable_id)) {
          kernelAssertV2(event.actor==="authenticated-user","input_prerequisite_authority_invalid","Only an authenticated user can resolve a interpreted prerequisite.");
          kernelAssertV2(snapshot.spec.interpreted_scope.scope.prerequisites.filter(p=>p.variable_id===event.variable_id).every(p=>prerequisiteValueSatisfied(p.kind,event.value)),
            "input_prerequisite_unresolved","A prerequisite requires information or explicit approval, not an empty or arbitrary value.");
        }
        kernelAssertV2(event.result_freshness === undefined || event.result_freshness === "invalidate_dependent_results_v1", "input_result_freshness_invalid", "Input result freshness must use the host contract.");
        kernelAssertV2(state.clarificationByVariable.get(event.variable_id) === event.clarification_id, "clarification_binding_invalid", "Input does not resolve the current clarification.");
        state.clarificationByVariable.delete(event.variable_id);
        snapshot = {
          ...snapshot,
          input_values: { ...snapshot.input_values, [event.variable_id]: structuredClone(event.value) },
          pending_input_variable_ids: snapshot.pending_input_variable_ids.filter((id) => id !== event.variable_id),
          clarifications: {
            ...snapshot.clarifications,
            [event.clarification_id]: { ...snapshot.clarifications[event.clarification_id]!, resolved_at: event.occurred_at }
          }
        };
        // Explicit event version preserves historical replay while all newly
        // authenticated answers invalidate dependent pre-answer results.
        if (event.result_freshness === "invalidate_dependent_results_v1") snapshot = invalidateDependentInputResultsV2(snapshot, event.variable_id);
        break;
      case "provider_call_recorded":
        kernelAssertV2(event.call_id.trim().length > 0, "provider_call_identity_missing", "Provider-call telemetry requires a stable call identity.");
        snapshot = {
          ...snapshot,
          provider_call_ids: [...new Set([...snapshot.provider_call_ids, event.call_id])].sort(),
          provider_calls: snapshot.provider_calls[event.call_id] ? snapshot.provider_calls : {
            ...snapshot.provider_calls,
            [event.call_id]: {
              schema: PROVIDER_CALL_V2_SCHEMA,
              call_id: event.call_id,
              binding: structuredClone(snapshot.current_binding),
              state: "completed",
              provider: event.provider,
              model: event.model,
              reasoning_effort: event.reasoning_effort,
              gap_ids: [], criterion_ids: [], expected_information: [],
              admitted_at: event.occurred_at,
              completed_at: event.occurred_at,
              success: event.success
            }
          }
        };
        break;
      case "provider_call_state_recorded":
        snapshot = applyProviderState(snapshot, event);
        break;
      case "provider_call_receipt_recorded":
        kernelAssertV2(sameAssignmentBindingV2(snapshot.current_binding, event.call.binding), "provider_call_binding_mismatch", "Provider receipt binding is not current.");
        kernelAssertV2(event.call.state === "completed" && Boolean(event.call.completed_at), "provider_call_receipt_incomplete", "Provider receipt must represent a completed upstream call.");
        kernelAssertV2(event.call.provider_duration_ms === undefined || event.call.provider_duration_ms === null
          || (Number.isSafeInteger(event.call.provider_duration_ms) && event.call.provider_duration_ms >= 0),
        "provider_call_duration_invalid", "Provider receipt duration must be an exact non-negative integer or unknown.");
        kernelAssertV2((advisoryVerificationV2(snapshot) || (event.call.gap_ids.length > 0 && event.call.criterion_ids.length > 0)) && event.call.expected_information.length > 0,
          "provider_call_progress_binding_missing", "Provider receipt must retain its admission justification.");
        kernelAssertV2(!snapshot.provider_calls[event.call.call_id], "provider_call_duplicate_admission", "Provider call identity is already retained.");
        snapshot = {
          ...snapshot,
          provider_calls: { ...snapshot.provider_calls, [event.call.call_id]: structuredClone(event.call) },
          provider_call_ids: [...new Set([...snapshot.provider_call_ids, event.call.call_id])].sort()
        };
        break;
      case "execution_failure_recorded": {
        const failure = event.failure;
        kernelAssertV2(failure.schema === ASSIGNMENT_EXECUTION_FAILURE_V2_SCHEMA,
          "execution_failure_schema_invalid", "Execution failure requires the shared V2 schema.");
        kernelAssertV2(sameAssignmentBindingV2(snapshot.current_binding, failure.binding),
          "execution_failure_binding_mismatch", "Execution failure binding is not current.");
        kernelAssertV2(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/.test(failure.failure_id),
          "execution_failure_identity_invalid", "Execution failure requires one bounded stable identity.");
        kernelAssertV2(["provider", "transport", "runtime", "canceled", "resource_exhausted"].includes(failure.error_class),
          "execution_failure_class_invalid", "Execution failure requires one recognized typed class.");
        kernelAssertV2(["request_validation", "runtime_setup", "provider_start", "provider_turn", "response_handoff"].includes(failure.phase),
          "execution_failure_phase_invalid", "Execution failure requires one recognized boundary phase.");
        kernelAssertV2(failure.code === executionFailureCodeV2(failure.error_class),
          "execution_failure_code_invalid", "Execution failure code must be derived from its typed class.");
        kernelAssertV2(!snapshot.execution_failures[failure.failure_id],
          "execution_failure_duplicate", "Execution failure identity is already retained.");
        kernelAssertV2(!["complete", "complete_with_issues", "verified_noop"].includes(snapshot.outcome),
          "execution_failure_after_success_forbidden", "An execution failure cannot replace already-derived successful work.");
        snapshot = {
          ...snapshot,
          execution_failure_ids: [...snapshot.execution_failure_ids, failure.failure_id],
          execution_failures: { ...snapshot.execution_failures, [failure.failure_id]: structuredClone(failure) }
        };
        break;
      }
      case "provider_budget_exhausted":
        kernelAssertV2(event.limit > 0 && snapshot.provider_call_ids.length >= event.limit,
          "provider_budget_exhaustion_invalid", "Provider budget exhaustion requires the durable call count to reach the configured limit.");
        snapshot = { ...snapshot, provider_budget_exhausted: true };
        break;
      case "progress_epoch_recorded":
        kernelAssertV2(sameAssignmentBindingV2(snapshot.current_binding, event.epoch.binding), "progress_epoch_binding_mismatch", "Progress epoch binding is not current.");
        kernelAssertV2(event.epoch.before_assignment_version < event.epoch.after_assignment_version && event.epoch.after_assignment_version < event.assignment_version, "progress_epoch_version_invalid", "Progress epoch must describe an earlier bounded snapshot transition.");
        kernelAssertV2(!snapshot.progress_epochs.some((epoch) => epoch.epoch_id === event.epoch.epoch_id), "progress_epoch_duplicate", "Progress epoch identity already exists.");
        snapshot = { ...snapshot, progress_epochs: [...snapshot.progress_epochs, structuredClone(event.epoch)] };
        break;
      case "progress_blocked":
        kernelAssertV2(snapshot.quiescent, "progress_blocked_not_quiescent", "Progress can be blocked only at a quiescent checkpoint.");
        kernelAssertV2(event.code.trim().length > 0, "progress_blocker_code_missing", "Progress blocker requires a stable code.");
        snapshot = { ...snapshot, progress_blocker: { code: event.code, gap_ids: [...new Set(event.gap_ids)].sort(), recorded_at: event.occurred_at } };
        break;
      case "operation_admitted":
        validateOperationAdmission(snapshot, event.operation);
        snapshot = {
          ...snapshot,
          operations: { ...snapshot.operations, [event.operation.operation_id]: { ...structuredClone(event.operation),
            admitted_assignment_version: event.assignment_version, settled_assignment_version: undefined } },
          work_unit_states: { ...snapshot.work_unit_states, [event.operation.work_unit_id]: "active" }
        };
        break;
      case "operation_dispatch_started": {
        const operation = snapshot.operations[event.operation_id];
        kernelAssertV2(operation && operation.settlement_state === "open" && operation.dispatch_state === "not_dispatched", "operation_dispatch_start_invalid", "Dispatch start requires one newly admitted operation.");
        snapshot = { ...snapshot, operations: { ...snapshot.operations, [operation.operation_id]: {
          ...operation, dispatch_state: "dispatching", settlement_state: "awaiting_result",
          dispatch_started_at: event.occurred_at
        } } };
        break;
      }
      case "native_dispatch_recorded": {
        const operation = snapshot.operations[event.operation_id];
        kernelAssertV2(!operation||!desktopPdfCapability(operation.capability_id),'desktop_pdf_native_dispatch_forbidden','Desktop save cannot borrow native dispatch authority.');
        kernelAssertV2(operation && operation.settlement_state !== "settled"
          && (operation.dispatch_state === "not_dispatched" || operation.dispatch_state === "dispatching"),
        "operation_dispatch_invalid", "Native dispatch requires one admitted, unsettled operation.");
        const unresolvedBlockingChildren = Object.values(snapshot.operations).filter((candidate) =>
          candidate.parent_operation_id === operation.operation_id
          && candidate.blocks_parent_settlement !== false
          && candidate.settlement_state !== "settled");
        kernelAssertV2(unresolvedBlockingChildren.length === 0,
          "operation_parent_blocked_by_child", "A parent operation cannot dispatch while a blocking child operation is unresolved.");
        const persistentEffect = operation.requested_effect === "read" ? "none" : "unknown";
        snapshot = { ...snapshot, operations: { ...snapshot.operations, [operation.operation_id]: {
          ...operation,
          dispatch_state: "dispatched",
          dispatch_authority: "native",
          persistent_effect: persistentEffect,
          settlement_state: "awaiting_result",
          dispatch_started_at: operation.dispatch_started_at ?? event.occurred_at,
          dispatched_at: operation.dispatch_started_at ?? event.occurred_at
        } } };
        break;
      }
      case "desktop_pdf_save_dispatch_started": {
        const operation=snapshot.operations[event.operation_id];
        kernelAssertV2(event.actor==='desktop-pdf-host'&&operation?.capability_id===DESKTOP_PDF_SAVE
          &&operation.requested_effect==='apply'&&operation.dispatch_state==='dispatching'&&!operation.result
          &&validDesktopPdfIntent(operation.input.desktop_pdf_intent),'desktop_pdf_dispatch_invalid','Desktop input requires one host-admitted PDF save operation.');
        kernelAssertV2(snapshot.execution_control?.state!=='paused'&&!snapshot.terminal,'desktop_pdf_control_held','Pause and terminal state forbid save input.');
        snapshot={...snapshot,operations:{...snapshot.operations,[operation.operation_id]:{...operation,
          dispatch_state:'dispatched',dispatch_authority:'desktop_host',persistent_effect:'unknown',settlement_state:'awaiting_result',dispatched_at:event.occurred_at}}};
        break;
      }
      case "operation_dispatch_recorded": {
        const operation = snapshot.operations[event.operation_id];
        kernelAssertV2(operation && operation.settlement_state !== "settled"
          && (operation.dispatch_state === "not_dispatched" || operation.dispatch_state === "dispatching"),
        "operation_dispatch_invalid", "Operation dispatch requires one admitted, unsettled operation.");
        const unresolvedBlockingChildren = Object.values(snapshot.operations).filter((candidate) =>
          candidate.parent_operation_id === operation.operation_id
          && candidate.blocks_parent_settlement !== false
          && candidate.settlement_state !== "settled");
        kernelAssertV2(unresolvedBlockingChildren.length === 0,
          "operation_parent_blocked_by_child", "A parent operation cannot dispatch while a blocking child operation is unresolved.");
        kernelAssertV2(operation.requested_effect === "read", "operation_non_native_mutation_dispatch_forbidden", "A mutation cannot establish dispatch without native or dynamic-runtime authority.");
        snapshot = { ...snapshot, operations: { ...snapshot.operations, [operation.operation_id]: {
          ...operation, dispatch_state: "dispatched", dispatch_authority: event.authority,
          persistent_effect: "none", settlement_state: "awaiting_result",
          dispatch_started_at: operation.dispatch_started_at ?? event.occurred_at,
          dispatched_at: operation.dispatch_started_at ?? event.occurred_at
        } } };
        break;
      }
      case "operation_result_recorded": {
        const operation = snapshot.operations[event.result.operation_id];
        kernelAssertV2(operation && operation.settlement_state !== "settled" && !operation.result, "operation_result_unmatched", "Result requires one unsettled admitted operation without a prior result.");
        validateResult(snapshot, operation, event.result);
        if(event.result.desktop_pdf_receipt)kernelAssertV2(canonicalJsonV2((event.observation_commit?.raw_payload as any)?.desktop_pdf_receipt)
          ===canonicalJsonV2(event.result.desktop_pdf_receipt),'desktop_pdf_payload_mismatch','Receipt must match retained host evidence.');
        if (event.result.native_lifecycle_receipt !== undefined) {
          const raw = event.observation_commit?.raw_payload as Record<string, unknown> | undefined;
          kernelAssertV2(canonicalJsonV2(raw?.lifecycle_receipt ?? null) === canonicalJsonV2(event.result.native_lifecycle_receipt),
            "lifecycle_receipt_payload_mismatch", "Lifecycle settlement must match the retained native receipt.");
          const body = operation.input.body as Record<string, unknown> | undefined;
          kernelAssertV2(nativeLifecycleActionMatchesV1(event.result.native_lifecycle_receipt, operation.request_identity?.path, body),
            "lifecycle_action_mismatch", "Lifecycle receipt must describe the admitted action.");
        }
        if (event.result.native_artifact_receipt !== undefined) {
          const raw = event.observation_commit?.raw_payload;
          const receipt = raw && typeof raw === "object" && !Array.isArray(raw)
            ? (raw as Record<string, unknown>).artifact_receipt : undefined;
          kernelAssertV2(canonicalJsonV2(receipt ?? null) === canonicalJsonV2(event.result.native_artifact_receipt),
            "artifact_receipt_payload_mismatch", "Artifact settlement must match the exact retained native payload receipt.");
        }
        const settlementState = event.result.observation_required ? "retaining_observation" : "settled";
        snapshot = { ...snapshot, operations: { ...snapshot.operations, [operation.operation_id]: {
          ...operation,
          dispatch_state: event.result.dispatch_state,
          persistent_effect: event.result.persistent_effect,
          settlement_state: settlementState,
          result: structuredClone(event.result),
          ...(event.observation_commit ? {
            observation_commit: structuredClone(event.observation_commit),
            observation_commit_attempts: 0
          } : {}),
          settled_at: settlementState === "settled" ? event.result.completed_at : undefined,
          settled_assignment_version: settlementState === "settled" ? event.assignment_version : undefined
        } } };
        break;
      }
      case "observation_retained": {
        const operation = snapshot.operations[event.observation.operation_id];
        kernelAssertV2(operation && operation.settlement_state === "retaining_observation" && operation.result, "observation_operation_unsettled", "Observation requires an operation awaiting authoritative retention.");
        kernelAssertV2(operation.result.result_schema_id === event.observation.result_schema_id && operation.result.raw_payload_hash === event.observation.raw_payload_hash, "observation_result_mismatch", "Observation must describe the exact recorded operation result.");
        kernelAssertV2(operation.result.authority === event.observation.authority, "observation_authority_mismatch", "Observation authority must match the exact native result authority.");
        kernelAssertV2(sameAssignmentBindingV2(snapshot.current_binding, event.observation.binding), "observation_binding_mismatch", "Observation binding is not current.");
        kernelAssertV2(!snapshot.observations[event.observation.observation_id], "observation_duplicate", "Observation identity already exists.");
        if (snapshot.spec.semantic_evidence_contract === SEMANTIC_EVIDENCE_CONTRACT_V2) {
          kernelAssertV2(Boolean(operation.fulfillment_role) && event.observation.fulfillment_role === operation.fulfillment_role,
            "observation_fulfillment_role_mismatch", "Observation must retain the admitted operation fulfillment role.");
          kernelAssertV2(Boolean(event.observation.evidence_class)
            && event.observation.evidence_class === evidenceClassForFulfillmentRoleV2(operation.fulfillment_role!),
          "observation_evidence_class_mismatch", "Observation evidence class must be derived from the admitted operation.");
          kernelAssertV2(event.observation.capability_id === operation.capability_id,
            "observation_capability_mismatch", "Observation must retain the admitted capability identity.");
          kernelAssertV2(canonicalJsonV2(event.observation.eligible_criterion_ids ?? []) === canonicalJsonV2(operation.eligible_criterion_ids ?? []),
            "observation_criterion_eligibility_mismatch", "Observation criterion eligibility must equal the immutable operation contract.");
        }
        const nativeFailureContext = deriveNativeFailureContextV1(operation, nativeFailureDependencyLinksV1(
          operation.observation_commit?.raw_payload, [operation.target.target_id, ...Object.values(operation.target.semantic_scope ?? {})]));
        const nativeTemplateState = deriveNativeTemplateStateV1(operation);
        const nativeFilterState = deriveNativeScheduleFilterStateV1(operation);
        const nativeInventoryWorkload=deriveNativeInventoryWorkloadV1(operation);
        const settledOperation = {
          ...operation,
          settlement_state: "settled" as const,
          settled_at: event.occurred_at,
          settled_assignment_version: event.assignment_version,
          observation_retention_error: undefined,
          ...(nativeFailureContext ? { native_failure_context: nativeFailureContext } : {}),
          ...(nativeTemplateState ? { native_template_state: nativeTemplateState } : {}),
          ...(nativeFilterState ? { native_schedule_filter_state: nativeFilterState } : {}),
          ...(nativeInventoryWorkload?{native_inventory_workload:nativeInventoryWorkload}:{}),
          // The exact payload remains in the immutable result event and the
          // authoritative evidence store. Only pending retention needs another
          // in-memory copy; settled duplicate delivery rehydrates the evidence.
          observation_commit: undefined,
          observation_ids: [...operation.observation_ids, event.observation.observation_id]
        };
        const operations = { ...snapshot.operations, [operation.operation_id]: settledOperation };
        if (operation.verification_of_operation_id) {
          const subject = operations[operation.verification_of_operation_id];
          kernelAssertV2(subject, "operation_verification_subject_missing", "Verification subject disappeared before settlement.");
          operations[subject.operation_id] = {
            ...subject,
            verification_operation_ids: [...new Set([...subject.verification_operation_ids, operation.operation_id])].sort()
          };
        }
        snapshot = {
          ...snapshot,
          observations: { ...snapshot.observations, [event.observation.observation_id]: structuredClone(event.observation) },
          observation_versions: { ...snapshot.observation_versions, [event.observation.observation_id]: event.assignment_version },
          operations,
          work_unit_states: {
            ...snapshot.work_unit_states,
            ...(snapshot.spec.work_units.find(unit => unit.work_unit_id === operation.work_unit_id)?.independently_useful
              ? { [operation.work_unit_id]: "retained" as const }
              : {})
          }
        };
        break;
      }
      case "observation_commit_retry_recorded": {
        const operation = snapshot.operations[event.operation_id];
        kernelAssertV2(operation && operation.settlement_state === "retaining_observation" && operation.result && operation.observation_commit,
          "observation_commit_operation_invalid", "Observation commit retry requires one durable result awaiting authoritative retention.");
        kernelAssertV2(operation.result.result_id === event.result_id && operation.observation_commit.result_id === event.result_id,
          "observation_commit_result_mismatch", "Observation commit retry must remain bound to the exact durable result.");
        kernelAssertV2(event.attempt === (operation.observation_commit_attempts ?? 0) + 1,
          "observation_commit_attempt_out_of_order", "Observation commit attempts must be monotonic.");
        snapshot = { ...snapshot, operations: { ...snapshot.operations, [operation.operation_id]: {
          ...operation,
          observation_commit_attempts: event.attempt,
          observation_retention_error: event.error_code.slice(0, 240)
        } } };
        break;
      }
      case "observation_commit_failed": {
        const operation = snapshot.operations[event.operation_id];
        kernelAssertV2(operation && operation.settlement_state === "retaining_observation" && operation.result,
          "observation_commit_operation_invalid", "Observation commit failure requires one durable result awaiting authoritative retention.");
        kernelAssertV2(operation.result.result_id === event.result_id
          && (!operation.observation_commit || operation.observation_commit.result_id === event.result_id),
          "observation_commit_result_mismatch", "Observation commit failure must remain bound to the exact durable result.");
        kernelAssertV2(event.attempt === (operation.observation_commit_attempts ?? 0) + 1,
          "observation_commit_attempt_out_of_order", "Observation commit attempts must be monotonic.");
        snapshot = {
          ...snapshot,
          progress_blocker: { code: "observation_commit_failed", gap_ids: [...operation.resolves_gap_ids], recorded_at: event.occurred_at },
          operations: { ...snapshot.operations, [operation.operation_id]: {
            ...operation,
            settlement_state: "observation_commit_failed",
            observation_commit_attempts: event.attempt,
            observation_retention_error: event.error_code.slice(0, 240)
          } }
        };
        break;
      }
      case "observation_retention_failed": {
        const operation = snapshot.operations[event.operation_id];
        kernelAssertV2(operation && operation.settlement_state === "retaining_observation" && operation.result,
          "observation_retention_operation_invalid", "Observation-retention failure requires an operation awaiting authoritative retention.");
        kernelAssertV2(event.error_code.trim().length > 0, "observation_retention_error_missing", "Observation-retention failure requires a bounded error code.");
        snapshot = { ...snapshot, operations: { ...snapshot.operations, [operation.operation_id]: {
          ...operation,
          settlement_state: "settled",
          settled_at: event.occurred_at,
          settled_assignment_version: event.assignment_version,
          observation_retention_error: event.error_code.slice(0, 240)
        } } };
        break;
      }
      case "criterion_evaluated": {
        validateCriterionEvaluation(snapshot, event.evaluation);
        snapshot = projectWorkUnitCriteria({
          ...snapshot,
          criteria: { ...snapshot.criteria, [event.evaluation.criterion_id]: mergeEvaluation(snapshot.criteria[event.evaluation.criterion_id], structuredClone(event.evaluation)) },
          criterion_evaluation_versions: { ...snapshot.criterion_evaluation_versions, [event.evaluation.criterion_id]: event.assignment_version }
        });
        break;
      }
      case "result_delivered":
        kernelAssertV2(event.actor === "operator-result-delivery", "assignment_result_delivery_authority_invalid", "Only the trusted evidence presentation boundary can retain a result.");
        validateResultDeliveryV2(snapshot, event.delivery);
        kernelAssertV2(!snapshot.result_delivery, "assignment_result_delivery_duplicate", "Result delivery is immutable.");
        snapshot = { ...snapshot, result_delivery: structuredClone(event.delivery) };
        break;
      case "advisory_followup_disposition_recorded":
        kernelAssertV2(advisoryVerificationV2(snapshot) && event.actor === "operator-work-plan", "advisory_followup_not_enabled", "Unverified followups use the existing trusted work-plan boundary.");
        kernelAssertV2(snapshot.execution_control?.state !== "paused" && !snapshot.completion_proposal,
          "advisory_followup_not_active", "A new disposition cannot resume a paused task or release a checkpoint.");
        kernelAssertV2(event.event_id === "advisory-followup:" + event.disposition?.command_id,
          "advisory_followup_command_invalid", "Disposition retries must retain their command identity.");
        snapshot = { ...snapshot, advisory_followups: dispositionAdvisoryFollowupV2(snapshot.advisory_followups, event.disposition, event.assignment_version) };
        break;
      case "work_plan_item_deferred":
        kernelAssertV2(event.actor === "operator-work-plan" && (event.action === "defer" || event.action === "resume_item"), "work_plan_authority_invalid", "Work plans use the trusted assignment boundary.");
        snapshot = {...snapshot,work_plan:deferWorkPlanItemV2(snapshot,event.item_id,event.action,event.reason,event.occurred_at)};
        break;
      case 'work_plan_scope_requested':
        kernelAssertV2(event.actor==='operator-work-plan' && validWorkPlanScopeV1(event.scope)
          && Boolean(snapshot.work_plan?.items.some(item=>item.item_id===event.item_id))
          && (event.read_selection===undefined||event.read_selection==='current_native_reads_v1')
          && Array.isArray(event.operation_ids)&&(event.operation_ids.length>0||event.read_selection==='current_native_reads_v1')&&event.operation_ids.length<=128
          &&new Set(event.operation_ids).size===event.operation_ids.length
          &&event.operation_ids.every(id=>snapshot.operations[id]?.requested_effect==='read')
          &&(snapshot.work_plan_scope_requests?.length??0)<256,
          'work_plan_scope_request_invalid','A scope check retains a bounded selector and native read references; it cannot mark work complete.');
        snapshot={...snapshot,work_plan_scope_requests:[...(snapshot.work_plan_scope_requests??[]),
          {item_id:event.item_id,scope:event.scope,operation_ids:[...event.operation_ids],requested_at:event.occurred_at,
            ...(event.read_selection?{read_selection:event.read_selection}:{})}]};
        break;
      case "work_plan_item_claimed":
        kernelAssertV2(!snapshot.work_plan?.items.find(item=>item.item_id===event.item_id)?.artifact,
          'work_plan_artifact_claim_not_proof','Artifact obligations require current host save and independent readback; an advisory claim is not proof.');
        kernelAssertV2(advisoryVerificationV2(snapshot) && event.actor === "operator-work-plan", "advisory_claim_not_enabled", "Unverified checklist claims require the trusted experimental boundary.");
        kernelAssertV2(Boolean(snapshot.work_plan?.items.some(item => item.item_id === event.item_id))
          && Array.isArray(event.operation_ids) && event.operation_ids.length <= 128
          && event.operation_ids.every(id => Boolean(snapshot.operations[id])), "advisory_claim_invalid", "A claim must identify an existing item and retained operations.");
        kernelAssertV2(!workPlanItemDeferredV2(snapshot.work_plan!.items.find(item=>item.item_id===event.item_id)!), "work_plan_item_deferred", "Resume a deferred item before claiming its work.");
        snapshot = { ...snapshot, work_plan_claims: [...(snapshot.work_plan_claims ?? []), { item_id: event.item_id, operation_ids: [...event.operation_ids], claimed_at: event.occurred_at, verified: false }] };
        break;
      case "work_plan_declared":
      case "work_plan_location_recorded":
      case "work_plan_item_completed":
        kernelAssertV2(event.actor === "operator-work-plan", "work_plan_authority_invalid", "Work plans use the trusted assignment boundary.");
        snapshot = { ...snapshot, work_plan: event.event_type === "work_plan_declared"
          ? declareWorkPlanV2(snapshot, event.declaration, event.occurred_at)
          : event.event_type === 'work_plan_location_recorded' ? recordWorkPlanLocationV2(snapshot,event.item_id,event.location_hint,event.occurred_at)
          : completeWorkPlanItemV2(snapshot, event.item_id, event.operation_ids, event.occurred_at, event.inspection) };
        break;
      case "review_requested":
        if (event.completion_proposal) {
          kernelAssertV2(!pendingWorkPlanArtifactsV2(snapshot).length,'work_plan_artifact_pending','Required artifacts remain unverified; retain a partial progress report without claiming final completion.');
          kernelAssertV2(!pendingDesktopPdfSaves(snapshot).length,'desktop_pdf_readback_pending','A desktop save without current independent readback cannot close out.');
          kernelAssertV2(advisoryVerificationV2(snapshot) && event.actor === "operator-work-plan", "advisory_proposal_not_enabled", "Only the local advisory work-plan boundary can propose an unverified checkpoint.");
          kernelAssertV2(!snapshot.completion_proposal && validAdvisoryProposalV1(event.completion_proposal), "advisory_proposal_invalid", "Only one bounded checkpoint may be pending.");
          kernelAssertV2(snapshot.execution_control?.state !== "paused" && snapshot.in_flight_operation_ids.length === 0
            && snapshot.unresolved_unknown_operation_ids.length === 0 && snapshot.pending_input_variable_ids.length === 0, "advisory_proposal_unsafe", "Pause, missing inputs, unsettled operations and unknown effects must be resolved first.");
          snapshot = { ...snapshot, advisory_followups: retainAdvisoryFollowupsV2(snapshot.advisory_followups, event.completion_proposal, event.assignment_version),
            completion_proposal: { ...structuredClone(event.completion_proposal), review_id: event.review_id, proposed_at: event.occurred_at, verified: false } };
        }
        for (const workUnitId of event.work_unit_ids) kernelAssertV2(Object.prototype.hasOwnProperty.call(snapshot.work_unit_states, workUnitId), "review_work_unit_unknown", "Review cites an unknown work unit.");
        snapshot = { ...snapshot, pending_review_ids: [...new Set([...snapshot.pending_review_ids, event.review_id])].sort() };
        break;
      case "review_resolved":
        kernelAssertV2(snapshot.pending_review_ids.includes(event.review_id), "review_resolution_unknown", "Review resolution does not match a pending review.");
        if (event.decision === "continue_advisory_checkpoint_v1" || event.decision === USER_FOLLOWUP_ALLOCATION_V1) {
          kernelAssertV2(event.actor === "authenticated-user", "advisory_continuation_authority_invalid", "Only an authenticated user can continue a checkpoint.");
          const allocateNewWork = event.decision === USER_FOLLOWUP_ALLOCATION_V1;
          assertAdvisoryCheckpointContinuationV1(snapshot, event.review_id, event.continuation!, event.occurred_at, false, allocateNewWork);
          // The immutable proposal remains in its original review_requested event.
          // Only the pending projection changes; identity, controls and usage do not.
          snapshot = { ...(allocateNewWork ? allocateAuthenticatedFollowupV1(snapshot,event.continuation!.command_id,event.occurred_at,event.continuation!.resource_renewal) : snapshot), completion_proposal: undefined };
        } else kernelAssertV2(event.continuation === undefined, "advisory_continuation_decision_invalid", "Continuation requires its versioned decision.");
        snapshot = { ...snapshot, pending_review_ids: snapshot.pending_review_ids.filter((id) => id !== event.review_id) };
        break;
      case "native_completion_reconciled": {
        const operation = snapshot.operations[event.operation_id];
        kernelAssertV2(event.actor === "native-completion-recovery" && operation?.persistent_effect === "unknown"
          && !operation.native_completion_reconciliation, "native_completion_operation_invalid", "Only an exact unknown native operation may acquire a late receipt.");
        const effect = nativeCompletionReconciliationEffectV1(event.completion, operation);
        kernelAssertV2(effect !== null, "native_completion_receipt_invalid", "The late receipt must prove the exact admitted native request and known effect.");
        snapshot = { ...snapshot, operations: { ...snapshot.operations, [operation.operation_id]: {
          ...operation, persistent_effect: effect, native_completion_reconciliation: structuredClone(event.completion)
        } } };
        break;
      }
      case "reconciliation_recorded": {
        const operation = snapshot.operations[event.operation_id];
        kernelAssertV2(operation?.persistent_effect === "unknown", "reconciliation_operation_invalid", "Reconciliation requires an unknown-effect operation.");
        for (const observationId of event.observation_ids) kernelAssertV2(snapshot.observations[observationId], "reconciliation_observation_unknown", "Reconciliation cites an unknown observation.");
        if(operation.capability_id===DESKTOP_PDF_SAVE){
          kernelAssertV2(event.actor==='desktop-pdf-host'&&event.resolved_effect==='applied'&&event.observation_ids.some(id=>{
            const read=snapshot.operations[snapshot.observations[id]?.operation_id];
            return read?.capability_id===DESKTOP_PDF_READBACK&&read.input.save_operation_id===operation.operation_id
              &&read.settlement_state==='settled'&&read.result&&validDesktopPdfReceipt(read,read.result)
              &&canonicalJsonV2(read.input.desktop_pdf_intent)===canonicalJsonV2(operation.input.desktop_pdf_intent);
          }),'desktop_pdf_reconciliation_proof_required','A file existence check cannot resolve a desktop save effect.');
        }
        snapshot = { ...snapshot, operations: { ...snapshot.operations, [operation.operation_id]: { ...operation, persistent_effect: event.resolved_effect } } };
        break;
      }
      case "outcome_derived": {
        const derived = deriveAssignmentOutcomeV2(withDerivedState(snapshot));
        kernelAssertV2(event.outcome === derived, "assignment_outcome_claim_invalid", "Outcome event contradicts the pure criterion projection.");
        break;
      }
      case "assignment_terminal": {
        const derivedSnapshot = withDerivedState(snapshot);
        kernelAssertV2(derivedSnapshot.quiescent, "assignment_terminal_not_quiescent", "Terminal settlement requires quiescence.");
        kernelAssertV2(event.outcome === derivedSnapshot.outcome, "assignment_terminal_outcome_invalid", "Terminal outcome contradicts the pure criterion projection.");
        snapshot = { ...derivedSnapshot, terminal: true, terminal_reason: event.reason, finished_at: event.occurred_at };
        break;
      }
    }
  }
  state.snapshot = withDerivedState(snapshot);
}

export function reduceAssignmentEventsV2(events: readonly AssignmentEventV2[]): AssignmentSnapshotV2 {
  const state: ReducerStateV2 = { superseded: false, clarificationByVariable: new Map(), providerUsageHoldIds: new Set() };
  for (const event of events) applyEvent(state, structuredClone(event));
  return structuredClone(current(state));
}

export class AssignmentJournalV2 {
  readonly #events: AssignmentEventV2[] = [];
  readonly #byId = new Map<string, AssignmentEventV2>();
  #state: ReducerStateV2 = { superseded: false, clarificationByVariable: new Map(), providerUsageHoldIds: new Set() };

  constructor(events: readonly AssignmentEventV2[] = []) {
    for (const event of events) {
      const existing = this.#byId.get(event.event_id);
      if (existing) {
        kernelAssertV2(canonicalJsonV2(existing) === canonicalJsonV2(event), "assignment_event_id_conflict", "Event identity was reused with different content.");
        continue;
      }
      const retained = structuredClone(event);
      applyEvent(this.#state, retained);
      this.#byId.set(retained.event_id, retained);
      this.#events.push(retained);
    }
  }

  /** Isolated continuation of already validated history; never accepts raw state. */
  fork(): AssignmentJournalV2 {
    const fork = new AssignmentJournalV2();
    // Accepted snapshots and retained events stay private. append clones the
    // snapshot before reducing; public access always clones. Only bookkeeping
    // needs a separate mutable container for this continuation.
    for (const event of this.#events) {
      fork.#events.push(event);
      fork.#byId.set(event.event_id, event);
    }
    fork.#state = {
      ...this.#state,
      clarificationByVariable: new Map(this.#state.clarificationByVariable),
      providerUsageHoldIds: new Set(this.#state.providerUsageHoldIds)
    };
    return fork;
  }

  append(event: AssignmentEventV2): AssignmentSnapshotV2 {
    const existing = this.#byId.get(event.event_id);
    if (existing) {
      kernelAssertV2(canonicalJsonV2(existing) === canonicalJsonV2(event), "assignment_event_id_conflict", "Event identity was reused with different content.");
      return this.snapshot();
    }
    // A rejected event must not mutate accepted state, including clarification
    // and supersession bookkeeping. Commit the candidate state only on success.
    const next: ReducerStateV2 = {
      ...this.#state,
      ...(this.#state.snapshot ? { snapshot: structuredClone(this.#state.snapshot) } : {}),
      clarificationByVariable: new Map(this.#state.clarificationByVariable),
      providerUsageHoldIds: new Set(this.#state.providerUsageHoldIds)
    };
    const retained = structuredClone(event);
    applyEvent(next, retained);
    this.#state = next;
    this.#byId.set(retained.event_id, retained);
    this.#events.push(retained);
    return this.snapshot();
  }

  events(): readonly AssignmentEventV2[] { return structuredClone(this.#events); }
  /** Compare every retained field against freshly read history without encoding
   * it again. Returns no mutable references or trusted state. Object property
   * order is immaterial; event order, values, types and unknown fields are not. */
  matchesHistoryPrefix(events: readonly AssignmentEventV2[]): boolean {
    return events.length >= this.#events.length
      && this.#events.every((event, index) => isDeepStrictEqual(event, events[index]));
  }
  snapshot(): AssignmentSnapshotV2 { return structuredClone(current(this.#state)); }
  /** Immutable serialized projection for cache accounting; never exposes state. */
  serializedSnapshot(): string { return JSON.stringify(current(this.#state)); }
}
