import {exhaustedPlanScouting, repeatedDiscoveryReads, REPEATED_READ_GUIDANCE} from './advisory_read_pacing.js';
import {verifiedDeliverableTargetGroupsV2} from "../verification/verified_deliverable_targets_v2.js";
import {desktopPdfCapability,validDesktopPdfIntent} from '../domain/assignment-kernel/desktop_pdf_save.js';
import {assertDesktopPdfHost} from './desktop_pdf_host_authority.js';
import {nativeObservedPhysicalTargetsV1} from '../verification/native_observed_work_v1.js';
import {NATIVE_OBSERVED_PHYSICAL_TARGETS_V1} from '../domain/assignment-kernel/progress/native_work_progress.js';
import { drawingSpecImportPostconditionSatisfiedV2 } from "../verification/drawing_spec_import_v2.js";
import {excelTableImportPostconditionSatisfiedV2} from '../verification/excel_table_import_v2.js';
import {vectorDetailImportPostconditionSatisfiedV2,VECTOR_DETAIL_SOURCE_FACT_V2,vectorDetailReadSubjectMatchesV2} from '../verification/vector_detail_import_v2.js';
import {vectorSourceProofRecordV2,type PreparedVectorSourceProofV2} from '../verification/vector_detail_source_proof_v2.js';
import {vectorStrokeCadPostconditionSatisfiedV2,isVectorStrokeCadSourcePathV2,vectorStrokeCadReadSubjectMatchesV2} from '../verification/vector_stroke_cad_readback_v2.js';
import { operationNeedsReadbackV2 } from '../verification/regular_schedule_recheck_v2.js';
import {createdSchedulePostconditionSatisfiedV2,isNativeScheduleDuplicateV2} from '../verification/created_schedule_postcondition_v2.js';
import {NATIVE_PROPERTY_COMPARISON_FACT_V2}from '../verification/native_property_comparison_v2.js';
import { isRegularSchedulePresentationEditV2, regularSchedulePresentationPostconditionSatisfiedV2 } from "../verification/regular_schedule_presentation_v2.js";
import { projectParameterBindingPostconditionSatisfiedV2 } from "../verification/project_parameter_binding_v2.js";
import {operationEffect,operationPurpose,admittedWorkUnit} from './assignment_operation_purpose.js';
import {scheduleCellReadIsFreshNativeV2,parameterReadIsFreshNativeV2,nativePropertyReadIsFreshNativeV2,circuitReadIsFreshNativeV2,scheduleFilterReadIsFreshNativeV2,validateFacts,evidenceInput,explicitMcpEnvelope,observationCommitLimit,nativePropertyComparisonControlFactV2,type AssignmentKernelMcpResultV2} from './native_observation_inputs_v2.js';
import { familyCapacityRetryV2 } from "../domain/assignment-kernel/family_capacity_retry.js";
import { COMPLETE_NATIVE_CHANGE_INVENTORY_FACT_V2, nativeChangeInventoryCompleteV2 } from "../verification/native_change_inventory_v2.js";
import { validBoundOperationScope } from "../domain/assignment-kernel/operation_scope.js";
import { committedTargetChangeRetryV2 } from "../domain/assignment-kernel/committed_target_retry.js";
import { nativeCommittedReadRefreshV2 } from './native_committed_read_refresh_v2.js';
import { templateReassignmentV1 } from "../domain/assignment-kernel/template_reassignment.js";
import { scheduleFilterRestorationV1 } from '../domain/assignment-kernel/schedule_filter_restoration.js';
import { documentCheckpointContinuationV2 } from "../domain/assignment-kernel/document_checkpoint.js";
import { isDetachedFamilyLabelEditV2, nativeDocumentCheckpointResultV2 } from "@revitoperator/assignment-kernel-v2-contracts";
import {assertTaskExecutionHost} from './task_review_policy.js';
import { advisoryVerificationV2 } from "../domain/assignment-kernel/execution_policy.js";
import { openDuctPostconditionSatisfiedV2 } from "../verification/open_duct_postcondition_v2.js";
import { existingMepConnectionPostconditionSatisfiedV2,existingMepConnectionReadRequestMatchesV2 } from "../verification/existing_mep_connection_readback_v2.js";
import {inlineAccessoryIncomingPostconditionV2,inlineAccessoryReadRequestMatchesV2} from '../verification/inline_accessory_evidence_v2.js';
import {NATIVE_ACCESSORY_BRANCH_COMPARISON_V2,nativeAccessoryIncomingAssessmentV2,nativeAccessoryReadRequestMatchesV2} from '../verification/native_accessory_evidence_v2.js';
import {teeTakeoffIncomingPostconditionV2,teeTakeoffReadRequestMatchesV2} from '../verification/tee_takeoff_evidence_v2.js';
import { familyPlacementPostconditionSatisfiedV2 } from "../verification/family_placement_postcondition_v2.js";
import { sheetMovePostconditionSatisfiedV2 } from "../verification/sheet_move_postcondition_v2.js";
import { nativeAnnotationPostconditionSatisfiedV2 } from "../verification/native_annotation_postcondition_v2.js";
import {isNativeDetailLineGraphEditV2,nativeDetailLinePostconditionSatisfiedV2}from'../verification/native_detail_line_graph_v2.js';
import { scheduleCellBackgroundPostconditionSatisfiedV2, isScheduleCellBackgroundEditV2 } from "../verification/schedule_cell_appearance_v2.js";
import { isNativeSchedulePresentationEditV2, nativeSchedulePresentationPostconditionSatisfiedV2 } from "../verification/native_schedule_presentation_v2.js";
import {isNativePhaseFilterEditV2,nativePhaseFilterPostconditionSatisfiedV2}from '../verification/native_phase_filter_v2.js';
import {deletionRequestV2}from '../verification/deletion_contract_v2.js';
import {deletedElementsPostconditionSatisfiedV2}from '../verification/deleted_elements_postcondition_v2.js';
import {isVisibilityPhasingEditV2,isVisibilityTemplateEditV2}from '../verification/visibility_view_contract_v2.js';
import { modelPointMovePostconditionSatisfiedV2 } from "../verification/model_point_move_postcondition_v2.js";
import { VERIFIED_DELIVERABLE_TARGETS_FACT_V2 } from "../domain/assignment-kernel/verified_work_targets.js";
import { workPlanPendingV2 } from "../domain/assignment-kernel/work_plan.js";
import { createHash } from "node:crypto";
import { authorizedArtifactExportPath } from "../artifact_export_intent.js";
import { reviewedTeammateNativeAliasRequest } from "../teammate_native_aliases.js";
import { isExplicitNoWriteRequest } from "../teammate_loop_runtime.js";
import { completionRecoveryOrderV2 } from "./assignment_kernel_v2_recovery_order.js";
import {
  OPERATION_RESULT_V2_SCHEMA,
  OPERATION_V2_SCHEMA,
  OBSERVATION_COMMIT_INPUT_V2_SCHEMA,
  appliedOperationHasVerifiedPostconditionV2,
  affectedOperationTargetIdentitiesV2,
  assertOperationDoesNotRepeatSchemaRejectedInputV2,
  canonicalJsonV2,
  criteriaPendingEvaluationV2,
  deriveProgressGapsV2,
  evidenceClassForFulfillmentRoleV2,
  fulfillmentRoleCanCarryTaskCriteriaV2,
  normalizeSemanticFactsForEvidenceV2,
  operationEffectAdmissibleForCriterionV2,
  operationMatchesTargetIdentityV2,
  operationTargetIdentityAliasesV2,
  operationProposalCanResolveInputSchemaGapV2,
  operationFulfillmentRoleForAdmissionV2,
  sameAssignmentBindingV2,
  type AssignmentBindingV2,
  type AssignmentSnapshotV2,
  type ObservationV2,
  type OperationPurposeV2,
  type OperationFulfillmentRoleV2,
  type OperationRequestIdentityV2,
  type OperationRoleV2,
  type OperationResultV2,
  type OperationV2,
  type ObservationCommitInputV2,
  type PersistentEffectV2,
  type RequestedEffectV2,
  type SemanticFactV2
} from "../domain/assignment-kernel/index.js";
import {
  operationTargetSelectorV2,
  verificationCapabilityAdmissionV2
} from "../verification/verification_capability_admission_v2.js";
import { assertEvidenceStoreInputSafe, readAuthoritativeEvidence, readEvidenceRef, storeEvidence } from "../evidence/evidence_store.js";
import { projectEvidence } from "../evidence/evidence_projection.js";
import type { EvidenceStoreInput, EvidenceStoreResult } from "../evidence/evidence_ref.js";
import type { EvidenceProjectionV1, EvidenceRefV1 } from "../evidence/evidence_ref.js";
import { getEvidenceContextBudget } from "../evidence/model_context_budget.js";
import {
  ObservationDecoderRegistryV2,
  observationFromOperationResultV2,
  unwrapOperationResultV2
} from "../execution_truth/assignment_kernel_v2_result_adapter.js";
import {
  appendCurrentAssignmentKernelEventV2,
  appendAssignmentKernelObservationSettlementV2,
  getAssignmentKernelSnapshotV2
} from "./assignment_kernel_v2_store.js";
import { deriveAndSettleAssignmentKernelV2 } from "./assignment_kernel_v2_lifecycle.js";
import {familySessionPostconditionSatisfiedV2} from '../verification/family_session_verification_v2.js';
import { postconditionSatisfiedByPayloadV2 } from "../postcondition_verification_v2.js";
import { existingTagRepairRequestV2 } from "../verification/tag_property_readback_v2.js";
import { preDispatchReadRetryV2 } from '../domain/assignment-kernel/pre_dispatch_read_retry.js';

import {dynamicProgramParameterPostconditionSatisfiedV2} from '../verification/native_program_parameter_postcondition_v2.js';
import { duplicatedTypePostconditionSatisfiedV2 } from "../verification/duplicated_type_postcondition_v2.js";
import { createdTagPostconditionSatisfiedV2 } from "../verification/created_tag_postcondition_v2.js";

export const ASSIGNMENT_KERNEL_OPERATION_CONTEXT_V2_SCHEMA = "revit-operator.assignment-kernel-operation-context/v2" as const;
export { ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA } from "./native_observation_inputs_v2.js";
export type { AssignmentKernelMcpResultV2 } from "./native_observation_inputs_v2.js";

export type AssignmentKernelTrustedVerificationV2 = Readonly<{
  schema: "revit-operator.teammate-verification-assertion/v2";
  operation_id: string;
  action_id: string;
  mode: "target_bound_readback";
  evidence_sha256: string;
}>;

export type AssignmentKernelOperationLeaseV2 = Readonly<{
  schema: typeof ASSIGNMENT_KERNEL_OPERATION_CONTEXT_V2_SCHEMA;
  assignment_id: string;
  binding: AssignmentBindingV2;
  operation_id: string;
  capability_id: string;
  requested_effect: RequestedEffectV2;
  purpose: OperationPurposeV2;
  operation_role: OperationRoleV2;
  parent_operation_id?: string;
  root_operation_id: string;
  blocks_parent_settlement: boolean;
  fulfillment_role: OperationFulfillmentRoleV2;
  delegation_authority_id?: string;
  eligible_criterion_ids: readonly string[];
  request_identity: OperationRequestIdentityV2;
  opened_at: string;
  deadline_at: string;
}>;

export type AssignmentKernelOperationSettlementV2 = Readonly<{
  snapshot: AssignmentSnapshotV2;
  result: OperationResultV2;
  observation: ObservationV2 | null;
  evidence_refs: readonly EvidenceRefV1[];
  evidence_projections: readonly EvidenceProjectionV1[];
}>;

export type AssignmentKernelRecoveryRuntimeV2 = Readonly<{
  recoverCompletion?(lease: AssignmentKernelOperationLeaseV2): unknown | null;
  callTool(tool: string, args: Record<string, unknown>, binding: Readonly<{
    sessionId: string;
    assignmentKernelV2: AssignmentKernelOperationLeaseV2;
  }>): Promise<unknown>;
}>;

export type AssignmentKernelObservationCommitRuntimeV2 = Readonly<{
  storeEvidence(input: EvidenceStoreInput, projectionMaxBytes?: number): EvidenceStoreResult;
}>;

const DEFAULT_OBSERVATION_COMMIT_RUNTIME: AssignmentKernelObservationCommitRuntimeV2 = { storeEvidence };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function stableHash(value: unknown): string {
  return createHash("sha256").update(canonicalJsonV2(value), "utf8").digest("hex");
}

function boundedDeadline(openedAt: string): string {
  const parsed = Number.parseInt(process.env.OPERATOR_MCP_TOOL_TIMEOUT_MS ?? "", 10);
  const timeout = Number.isFinite(parsed) ? Math.max(1_000, Math.min(30 * 60_000, parsed)) : 240_000;
  return new Date(Date.parse(openedAt) + timeout).toISOString();
}

function canonicalInput(value: unknown): Record<string, unknown> {
  const source = object(value);
  const forbidden = new Set([
    "assignmentId", "assignment_id", "runId", "run_id", "generation", "sessionId", "session_id",
    "principalId", "principal_id", "operationId", "operation_id"
  ]);
  return Object.fromEntries(Object.entries(source).filter(([key]) => !forbidden.has(key)));
}

function canonicalMethod(value: unknown): "GET" | "POST" | undefined {
  const method = String(value ?? "").trim().toUpperCase();
  return method === "GET" || method === "POST" ? method : undefined;
}

function requestIdentity(input: Readonly<{
  capability_id: string;
  arguments: unknown;
  method?: unknown;
  path?: unknown;
}>): OperationRequestIdentityV2 {
  const args = canonicalInput(input.arguments);
  const method = canonicalMethod(input.method ?? args.method);
  const path = String(input.path ?? args.path ?? "").trim() || undefined;
  const signatureInput = input.capability_id === "revit_call_tool"
    ? { capability_id: input.capability_id, method, path, body: args.body ?? null }
    : { capability_id: input.capability_id, input: args };
  return {
    capability_id: input.capability_id,
    ...(method ? { method } : {}),
    ...(path ? { path } : {}),
    request_signature: stableHash(signatureInput)
  };
}

function anticipatedResultSchemaIds(capabilityId: string, identity: OperationRequestIdentityV2): readonly string[] {
  if (capabilityId === "revit_call_tool" && identity.method && identity.path) {
    return [`operator-native/${identity.method}:${identity.path}/v2`];
  }
  return [`operator-capability/${capabilityId}/v2`];
}

function criterionIdsAdmittedForOperationV2(input: Readonly<{
  snapshot: AssignmentSnapshotV2;
  criterion_ids: readonly string[];
  capability_id: string;
  operation_effect: RequestedEffectV2;
  request_identity: OperationRequestIdentityV2;
}>): readonly string[] {
  const nativeCapabilityId = input.request_identity.method && input.request_identity.path
    ? `native:${input.request_identity.method}:${input.request_identity.path}`
    : undefined;
  const resultSchemas = anticipatedResultSchemaIds(input.capability_id, input.request_identity);
  return input.criterion_ids.filter((criterionId) => {
    // Generic read truth may already be established while the answer still
    // needs additional native data. Keep those reads in the same task-evidence
    // contract; otherwise their results become control evidence and cannot be
    // delivered. Effect and capability/schema policy checks still apply.
    const assemblingReadAnswer = input.snapshot.spec.result_delivery_required
      && !input.snapshot.result_delivery
      && input.snapshot.spec.requested_effect === "read"
      && input.operation_effect === "read";
    const continuingPlan = input.operation_effect === "apply" && Boolean(input.snapshot.work_plan) && workPlanPendingV2(input.snapshot);
    if (input.snapshot.criteria[criterionId]?.status === "pass" && !assemblingReadAnswer && !continuingPlan) return false;
    const criterion = input.snapshot.spec.criteria.find(candidate => candidate.criterion_id === criterionId);
    const policy = criterion?.evidence_policy;
    if (!policy) return false;
    if (!operationEffectAdmissibleForCriterionV2({
      assignment_requested_effect: input.snapshot.spec.requested_effect,
      operation_requested_effect: input.operation_effect,
      criterion
    })) return false;
    const capabilityAllowed = policy.allowed_capability_ids.length === 0
      || policy.allowed_capability_ids.includes(input.capability_id)
      || Boolean(nativeCapabilityId && policy.allowed_capability_ids.includes(nativeCapabilityId));
    const resultSchemaAllowed = policy.allowed_result_schema_ids.length === 0
      || resultSchemas.some(schemaId => policy.allowed_result_schema_ids.includes(schemaId));
    return capabilityAllowed && resultSchemaAllowed;
  }).sort();
}

function canonicalTargetId(targetTokens: readonly string[]): string | undefined {
  const exactIds = [...new Set(targetTokens.filter(token => /^id:[^\s]{1,240}$/.test(token)))];
  if (exactIds.length === 1) return exactIds[0];
  return targetTokens.length === 1 ? targetTokens[0] : undefined;
}

function verificationSubject(snapshot: AssignmentSnapshotV2, targetTokens: readonly string[],
  identity: OperationRequestIdentityV2, args: unknown): OperationV2 | null {
  return Object.values(snapshot.operations)
    .filter(operation => operation.requested_effect === "apply"
      && operation.persistent_effect === "applied"
      && operation.settlement_state === "settled"
      && sameAssignmentBindingV2(operation.binding, snapshot.current_binding)
      && operationNeedsReadbackV2(snapshot,operation)
      && vectorDetailReadSubjectMatchesV2(snapshot,operation,args)
      && vectorStrokeCadReadSubjectMatchesV2(snapshot,operation,args)
      && (operation.request_identity?.path==='/revit/place-mep-accessory-interactively'
        ?nativeAccessoryReadRequestMatchesV2(snapshot,operation,args)
        :object(operation.input.body).connectionMode==='insert_inline_accessory'&&operation.request_identity?.path==='/revit/connect-existing-mep-branch'
        ?inlineAccessoryReadRequestMatchesV2(snapshot,operation,args)
        :object(operation.input.body).connectionMode==='replace_tee_with_takeoff'&&operation.request_identity?.path==='/revit/connect-existing-mep-branch'
          ?teeTakeoffReadRequestMatchesV2(snapshot,operation,args)
        :object(operation.input.body).connectionMode==='air_terminal_on_duct'&&operation.request_identity?.path==='/revit/connect-existing-mep-branch'
          ?existingMepConnectionReadRequestMatchesV2(snapshot,operation,args):verificationReadTargetsCovered(operation, targetTokens, identity))
      && verificationCapabilityAdmissionV2({
        apply: { capability_id: operation.capability_id, method: operation.request_identity?.method,
          path: operation.request_identity?.path, tool: operation.input.tool, arguments: operation.input },
        verification: { capability_id: identity.capability_id, method: identity.method,
          path: identity.path, tool: object(args).tool, arguments: args }
      }).admissible)
    .sort((left, right) => `${right.settled_at ?? right.opened_at}:${right.operation_id}`
      .localeCompare(`${left.settled_at ?? left.opened_at}:${left.operation_id}`))[0] ?? null;
}

function verificationReadTargetsCovered(operation: OperationV2, targetTokens: readonly string[],
  identity: OperationRequestIdentityV2): boolean {
  if (targetTokens.length === 0) return false;
  if (operation.request_identity?.path === "/revit/assign-electrical-circuit"
      && identity.path === "/revit/get-element-summary"
      && Number.isSafeInteger(object(operation.input.body).sourceElementId)) {
    const sourceAliases = new Set(operationTargetIdentityAliasesV2(
      `element_id:${object(operation.input.body).sourceElementId}`));
    return targetTokens.some(token => verificationTargetMatchesAppliedOperation(operation, [token]))
      && targetTokens.every(token => verificationTargetMatchesAppliedOperation(operation, [token])
        || operationTargetIdentityAliasesV2(token).some(alias => sourceAliases.has(alias)));
  }
  // A comparison of a duplicated view includes its exact source as context.
  // Every other target must belong to the native-created set; an arbitrary
  // aggregate read must not acquire verification ownership by partial overlap.
  if (operation.request_identity?.path === "/revit/duplicate-view" && identity.path === "/revit/view-owned-detailing") {
    const source = operationTargetSelectorV2({ operation: { ...operation.request_identity, capability_id: operation.capability_id },
      value: { viewId: object(operation.input.body).viewId } }).contextual_scope_tokens;
    const sourceAliases = new Set(source.flatMap(operationTargetIdentityAliasesV2));
    return targetTokens.some(token => verificationTargetMatchesAppliedOperation(operation, [token]))
      && targetTokens.every(token => verificationTargetMatchesAppliedOperation(operation, [token])
        || operationTargetIdentityAliasesV2(token).some(alias => sourceAliases.has(alias)));
  }
  return targetTokens.every(token => verificationTargetMatchesAppliedOperation(operation, [token]));
}

function verificationTargetMatchesAppliedOperation(operation: OperationV2, targetTokens: readonly string[]): boolean {
  if (operation.request_identity?.path !== "/revit/duplicate-view") {
    return operationMatchesTargetIdentityV2(operation, targetTokens);
  }
  // The admitted duplicate request names its source view. Only the native
  // affected set can identify the new view that needs post-apply verification.
  const requested = new Set(targetTokens.flatMap(operationTargetIdentityAliasesV2));
  return (operation.result?.affected_target_identities ?? [])
    .flatMap(operationTargetIdentityAliasesV2)
    .some(identity => requested.has(identity));
}

function assertInterpretedModelEffect(snapshot:AssignmentSnapshotV2,effect:RequestedEffectV2,path:string|undefined):void {
  if(!validBoundOperationScope(snapshot.spec)||effect==="read")return;
  const modelEffect=snapshot.spec.interpreted_scope!.scope.model_effect;
  if((effect==="apply"&&modelEffect!=="apply")||(effect==="preview"&&modelEffect==="read")) {
    if(!authorizedArtifactExportPath(snapshot.spec.source_user_request,path))throw Error("assignment_kernel_v2_user_no_model_write_limit");
  }
}

export function openAssignmentKernelOperationV2(input: Readonly<{
  snapshot: AssignmentSnapshotV2;
  controller_request_id: string | number;
  provider_turn_id: string;
  capability_id: string;
  classified_effect: string;
  target_tokens?: readonly string[];
  arguments: unknown;
  opened_at?: string;
  model_discovery?: boolean;
}>, desktopHost?:object): AssignmentKernelOperationLeaseV2 {
  if(desktopPdfCapability(input.capability_id)){
    const host=assertDesktopPdfHost(desktopHost,input.snapshot.current_binding);
    const intent=object(input.arguments).desktop_pdf_intent;
    if(!validDesktopPdfIntent(intent)||intent.host_id!==host.host_id||intent.scope_id!==host.scope_id||(host.scope_revision!==undefined&&intent.scope_revision!==host.scope_revision))throw Error('desktop_pdf_intent_invalid');
  }
  const snapshot = getAssignmentKernelSnapshotV2(input.snapshot.current_binding.assignment_id);
  if (!snapshot || !sameAssignmentBindingV2(snapshot.current_binding, input.snapshot.current_binding)) {
    throw new Error("assignment_kernel_v2_binding_stale_or_mismatched");
  }
  assertTaskExecutionHost(snapshot.spec);
  if (snapshot.terminal || snapshot.outcome !== "active") {
    throw new Error("assignment_kernel_v2_operation_admission_after_terminal_outcome");
  }
  const suggestedEffect = operationEffect(input.classified_effect);
  // Resolve a reviewed wrapper's destination only for authority checks. Keep
  // its persisted request identity unchanged: native children own dispatch
  // identity and existing retry/reassignment evidence depends on that split.
  const admissionPath = reviewedTeammateNativeAliasRequest(input.capability_id, canonicalInput(input.arguments))?.path
    ?? requestIdentity({ capability_id: input.capability_id, arguments: input.arguments }).path;
  assertInterpretedModelEffect(snapshot, suggestedEffect, admissionPath);
  if (suggestedEffect === "apply" && !advisoryVerificationV2(snapshot) && snapshot.spec.work_plan_required && !snapshot.work_plan)
    throw new Error("assignment_kernel_v2_declare_work_plan_before_apply");
  if (suggestedEffect === "apply" && admissionPath === "/revit/export-elements-xlsx"
      && !authorizedArtifactExportPath(snapshot.spec.source_user_request, "/revit/export-elements-xlsx")) {
    throw new Error("assignment_kernel_v2_explicit_workbook_export_authority_required");
  }
  if (suggestedEffect === "apply" && !validBoundOperationScope(snapshot.spec) && isExplicitNoWriteRequest(snapshot.spec.source_user_request)
      && !authorizedArtifactExportPath(snapshot.spec.source_user_request, admissionPath)) {
    throw new Error("assignment_kernel_v2_user_no_model_write_limit");
  }
  const targetTokens = [...new Set((input.target_tokens ?? []).map(String).filter(Boolean))].sort();
  const currentIdentity = requestIdentity({ capability_id: input.capability_id, arguments: input.arguments });
  const suggestedPurpose = operationPurpose(input.classified_effect, snapshot);
  const verifies = suggestedPurpose === "verification"
    ? verificationSubject(snapshot, targetTokens, currentIdentity, input.arguments) : null;
  // Pending postconditions constrain proof credit, not the ability to inspect
  // the model. Only a compatible read owned by one exact subject verifies it.
  const purpose = suggestedPurpose === "verification" && !verifies ? "discovery" : suggestedPurpose;
  if (snapshot.unresolved_unknown_operation_ids.length > 0 && suggestedEffect !== "read") {
    throw new Error("assignment_kernel_v2_unknown_effect_requires_reconciliation");
  }
  if (!advisoryVerificationV2(snapshot) && purpose !== "reconciliation"
      && Object.keys(criteriaPendingEvaluationV2(snapshot)).length > 0) {
    throw new Error("assignment_kernel_v2_criterion_evaluation_pending");
  }
  const unit = admittedWorkUnit(snapshot, suggestedEffect, purpose);
  const effect = unit.requested_effect;
  const openedAt = input.opened_at ?? new Date().toISOString();
  const operationId = `opv2_${stableHash({
    assignment_id: snapshot.spec.binding.assignment_id,
    generation: snapshot.current_binding.generation,
    provider_turn_id: input.provider_turn_id,
    controller_request_id: String(input.controller_request_id),
    capability_id: input.capability_id
  })}`;
  // A view, circuit, or native placement preservation read also inspects the admitted
  // source as context. Keep that full request in the input, while binding only
  // changed targets as the verification subject. The semantic comparator
  // separately checks the exact source relationship.
  const comparisonIncludesReference = verifies?.request_identity?.path === "/revit/duplicate-view"
    && currentIdentity.path === "/revit/view-owned-detailing"
    || verifies?.request_identity?.path === "/revit/assign-electrical-circuit"
      && currentIdentity.path === "/revit/get-element-summary"
      && Number.isSafeInteger(object(verifies.input.body).sourceElementId)
    || verifies?.request_identity?.path === "/revit/place-mep-accessory-interactively"
      && nativeAccessoryReadRequestMatchesV2(snapshot, verifies, input.arguments)
    || verifies?.request_identity?.path === '/revit/connect-existing-mep-branch'
      && object(verifies.input.body).connectionMode==='air_terminal_on_duct'
      && existingMepConnectionReadRequestMatchesV2(snapshot,verifies,input.arguments);
  const boundTargetTokens = comparisonIncludesReference
    ? targetTokens.filter(token => verificationTargetMatchesAppliedOperation(verifies, [token]))
    : targetTokens;
  const targetId = canonicalTargetId(boundTargetTokens);
  const correctedPredecessor = Object.values(snapshot.operations)
    .filter(candidate => candidate.settlement_state === "settled"
      && candidate.persistent_effect === "none"
      && Boolean(candidate.result?.input_schema_gap)
      && operationProposalCanResolveInputSchemaGapV2({
        rejected: candidate,
        capability_id: input.capability_id,
        request_identity: currentIdentity
      })
      && candidate.capability_id === input.capability_id
      && !Object.values(snapshot.operations).some(retry => retry.retry_of_operation_id === candidate.operation_id))
    .sort((left, right) => `${right.settled_at ?? right.opened_at}:${right.operation_id}`
      .localeCompare(`${left.settled_at ?? left.opened_at}:${left.operation_id}`))[0];
  const proposedFulfillmentRole = operationFulfillmentRoleForAdmissionV2({
    purpose,
    capability_id: input.capability_id
  });
  const admittedCriterionIds = criterionIdsAdmittedForOperationV2({
    snapshot,
    criterion_ids: unit.criterion_ids,
    capability_id: input.capability_id,
    operation_effect: effect,
    request_identity: currentIdentity
  });
  const fulfillmentRole = proposedFulfillmentRole === "delegated_task_execution" && admittedCriterionIds.length === 0
    ? "supporting_control"
    : proposedFulfillmentRole;
  const advancesCriterionIds = fulfillmentRoleCanCarryTaskCriteriaV2(fulfillmentRole)
    ? admittedCriterionIds
    : [];
  const eligibleCriterionIds = fulfillmentRoleCanCarryTaskCriteriaV2(fulfillmentRole)
    ? advancesCriterionIds
    : [];
  const delegationAuthorityId = fulfillmentRoleCanCarryTaskCriteriaV2(fulfillmentRole)
    ? `delegation:${operationId}`
    : undefined;
  const currentGaps = deriveProgressGapsV2(snapshot);
  const resolvesGapIds = currentGaps
    .filter((gap) => {
      if (gap.kind === "verification_required") {
        // Verification may need tool/schema discovery or retrieval of the
        // retained edit receipt after task criteria already pass. Bind those
        // read-only helpers to the outstanding gap without granting them
        // verification authority; only the linked native readback settles it.
        if (effect === "read" && fulfillmentRole === "supporting_control"
            && (purpose === "discovery" || purpose === "evidence_read")) return true;
        return purpose === "verification"
          && Boolean(verifies)
          && gap.gap_id === `verification:${verifies!.operation_id}`;
      }
      const generallyRelevant = gap.work_unit_ids.includes(unit.work_unit_id)
        || gap.criterion_ids.some((criterionId) => advancesCriterionIds.includes(criterionId))
        || (purpose === "reconciliation" && gap.kind === "effect_unknown");
      // Exact schema help can belong to discovery while the rejected request
      // belongs to verification. Its route binding, not work-unit equality,
      // establishes relevance to this correction gap.
      if (gap.kind !== "operation_input_schema_invalid") return generallyRelevant;
      const rejected = Object.values(snapshot.operations)
        .find(candidate => candidate.result?.input_schema_gap?.gap_id === gap.gap_id);
      return Boolean(rejected && operationProposalCanResolveInputSchemaGapV2({
        rejected,
        capability_id: input.capability_id,
        request_identity: currentIdentity
      }));
    })
    .map((gap) => gap.gap_id)
    .sort();
  const relevantInputSchemaGaps = currentGaps.filter((gap) => gap.kind === "operation_input_schema_invalid"
    && gap.work_unit_ids.includes(unit.work_unit_id));
  if (!advisoryVerificationV2(snapshot) && fulfillmentRole === "supporting_control"
      && relevantInputSchemaGaps.length > 0
      && !resolvesGapIds.some((gapId) => relevantInputSchemaGaps.some((gap) => gap.gap_id === gapId))) {
    throw new Error("assignment_kernel_v2_input_schema_gap_requires_corrected_operation_or_exact_schema_docs");
  }
  const operation: OperationV2 = {
    schema: OPERATION_V2_SCHEMA,
    operation_id: operationId,
    binding: structuredClone(snapshot.current_binding),
    work_unit_id: unit.work_unit_id,
    capability_id: input.capability_id,
    requested_effect: effect,
    purpose,
    operation_role: "root",
    fulfillment_role: fulfillmentRole,
    ...(delegationAuthorityId ? { delegation_authority_id: delegationAuthorityId } : {}),
    blocks_parent_settlement: false,
    request_identity: currentIdentity,
    advances_criterion_ids: advancesCriterionIds,
    eligible_criterion_ids: eligibleCriterionIds,
    resolves_gap_ids: resolvesGapIds,
    target: {
      ...(targetId ? { target_id: targetId } : {}),
      ...(snapshot.current_binding.document_fingerprint ? { document_fingerprint: snapshot.current_binding.document_fingerprint } : {}),
      ...(boundTargetTokens.length > 1 ? { semantic_scope: Object.fromEntries(boundTargetTokens.map((token, index) => [`target_${index}`, token])) } : {})
    },
    input: canonicalInput(input.arguments),
    admission_state: "admitted",
    dispatch_state: "not_dispatched",
    persistent_effect: "none",
    settlement_state: "open",
    observation_ids: [], verification_operation_ids: [],
    ...(correctedPredecessor ? {
      retry_of_operation_id: correctedPredecessor.operation_id,
      retry_basis: "corrected_input" as const
    } : {}),
    ...(verifies ? { verification_of_operation_id: verifies.operation_id } : {}),
    ...(purpose === "reconciliation" ? {
      reconciliation_of_operation_id: snapshot.unresolved_unknown_operation_ids[0]
    } : {}),
    opened_at: openedAt,
    deadline_at: boundedDeadline(openedAt)
  };
  assertOperationDoesNotRepeatSchemaRejectedInputV2({ snapshot, operation });
  if (!operation.retry_of_operation_id) {
    const correction = preDispatchReadRetryV2(snapshot, operation) ?? nativeCommittedReadRefreshV2(snapshot, operation) ?? familyCapacityRetryV2(snapshot, operation) ?? committedTargetChangeRetryV2(snapshot, operation);
    if (correction) Object.assign(operation, correction);
    const checkpoint = documentCheckpointContinuationV2(snapshot, operation, nativeDocumentCheckpointResultV2);
    if (checkpoint) Object.assign(operation, checkpoint);
    const reassignment = templateReassignmentV1(snapshot, operation);
    if (reassignment) Object.assign(operation, reassignment);
    const restoration = scheduleFilterRestorationV1(snapshot, operation);
    if (restoration) Object.assign(operation, restoration);
  }
  if (input.model_discovery && exhaustedPlanScouting(snapshot,operation))
    throw Error("advisory_inspection_tail: The checklist has no open independent items after 12 or more exploratory reads. Stop searching and report the retained results and specific gaps now. If a requested deliverable is genuinely missing, record that work or perform the direct check. No completion has been inferred.");
  if (input.model_discovery && repeatedDiscoveryReads(snapshot,operation) >= 3)
    throw Error("repeated_unchanged_read: " + REPEATED_READ_GUIDANCE);
  appendCurrentAssignmentKernelEventV2({
    goal_id: snapshot.spec.binding.assignment_id,
    binding: snapshot.current_binding,
    event_id: `operation-admitted:${operationId}`,
    actor: "codex-app-server",
    occurred_at: openedAt,
    body: { event_type: "operation_admitted", operation }
  });
  return {
    schema: ASSIGNMENT_KERNEL_OPERATION_CONTEXT_V2_SCHEMA,
    assignment_id: snapshot.spec.binding.assignment_id,
    binding: structuredClone(snapshot.current_binding),
    operation_id: operationId,
    capability_id: input.capability_id,
    requested_effect: effect,
    purpose,
    operation_role: "root",
    fulfillment_role: fulfillmentRole,
    ...(delegationAuthorityId ? { delegation_authority_id: delegationAuthorityId } : {}),
    eligible_criterion_ids: eligibleCriterionIds,
    root_operation_id: operationId,
    blocks_parent_settlement: false,
    request_identity: structuredClone(operation.request_identity!),
    opened_at: openedAt,
    deadline_at: operation.deadline_at
  };
}

export function openAssignmentKernelChildOperationV2(input: Readonly<{
  binding: AssignmentBindingV2;
  parent_operation_id: string;
  child_ordinal: number;
  operation_role: Exclude<OperationRoleV2, "root">;
  capability_id: string;
  classified_effect: string;
  method?: "GET" | "POST";
  path?: string;
  arguments: unknown;
  blocks_parent_settlement?: boolean;
  fulfillment_role?: OperationFulfillmentRoleV2;
  delegation_authority_id?: string;
  eligible_criterion_ids?: readonly string[];
  opened_at?: string;
}>): AssignmentKernelOperationLeaseV2 {
  const snapshot = getAssignmentKernelSnapshotV2(input.binding.assignment_id);
  if(desktopPdfCapability(input.capability_id))throw Error('desktop_pdf_child_dispatch_forbidden');
  if (!snapshot || !sameAssignmentBindingV2(snapshot.current_binding, input.binding)) {
    throw new Error("assignment_kernel_v2_binding_stale_or_mismatched");
  }
  assertTaskExecutionHost(snapshot.spec);
  if (snapshot.terminal || snapshot.outcome !== "active") {
    throw new Error("assignment_kernel_v2_operation_admission_after_terminal_outcome");
  }
  const parent = snapshot.operations[input.parent_operation_id];
  if (!parent || !["open", "awaiting_result", "retaining_observation"].includes(parent.settlement_state)) {
    throw new Error("assignment_kernel_v2_parent_operation_invalid");
  }
  if (!Number.isSafeInteger(input.child_ordinal) || input.child_ordinal < 0) {
    throw new Error("assignment_kernel_v2_child_ordinal_invalid");
  }
  const suggestedEffect = operationEffect(input.classified_effect);
  const fulfillmentRole = input.operation_role === "prerequisite"
    ? "prerequisite"
    : input.fulfillment_role ?? "supporting_control";
  // Documentation/registry children remain supporting reads after an apply.
  // Their chronology cannot promote them into target-bound verification.
  const purpose = !fulfillmentRoleCanCarryTaskCriteriaV2(fulfillmentRole)
    ? "discovery" : operationPurpose(input.classified_effect, snapshot);
  const unit = admittedWorkUnit(snapshot, suggestedEffect, purpose);
  const identity = requestIdentity({
    capability_id: input.capability_id,
    arguments: input.arguments,
    method: input.method,
    path: input.path
  });
  assertInterpretedModelEffect(snapshot,suggestedEffect,identity.path);
  const operationId = `opv2_${stableHash({
    assignment_id: input.binding.assignment_id,
    generation: input.binding.generation,
    parent_operation_id: parent.operation_id,
    child_ordinal: input.child_ordinal,
    operation_role: input.operation_role,
    request_identity: identity
  })}`;
  const existing = snapshot.operations[operationId];
  if (existing) {
    if (existing.parent_operation_id !== parent.operation_id
        || existing.request_identity?.request_signature !== identity.request_signature
        || existing.fulfillment_role !== (input.operation_role === "prerequisite" ? "prerequisite" : input.fulfillment_role ?? "supporting_control")
        || canonicalJsonV2(existing.eligible_criterion_ids ?? []) !== canonicalJsonV2([...new Set(input.eligible_criterion_ids ?? [])].sort())
        || existing.delegation_authority_id !== input.delegation_authority_id) {
      throw new Error("assignment_kernel_v2_child_operation_identity_conflict");
    }
    return leaseFromOperation(existing);
  }
  const openedAt = input.opened_at ?? new Date().toISOString();
  // Topology never grants semantic fulfillment. Ordinary children default to
  // supporting control with no criterion eligibility; only the trusted edge
  // may explicitly delegate a parent-approved criterion subset.
  const requestedEligible = [...new Set(input.eligible_criterion_ids ?? [])].sort();
  if (!fulfillmentRoleCanCarryTaskCriteriaV2(fulfillmentRole) && requestedEligible.length > 0) {
    throw new Error("assignment_kernel_v2_support_operation_criterion_forbidden");
  }
  const parentEligible = new Set(parent.eligible_criterion_ids ?? []);
  if (requestedEligible.some((criterionId) => !parentEligible.has(criterionId))) {
    throw new Error("assignment_kernel_v2_delegated_criterion_widening");
  }
  if (fulfillmentRoleCanCarryTaskCriteriaV2(fulfillmentRole)
      && (!parent.delegation_authority_id || input.delegation_authority_id !== parent.delegation_authority_id)) {
    throw new Error("assignment_kernel_v2_delegation_authority_invalid");
  }
  const eligibleCriterionIds = fulfillmentRoleCanCarryTaskCriteriaV2(fulfillmentRole)
    ? requestedEligible
    : [];
  const advancesCriterionIds = [...eligibleCriterionIds];
  const resolvesGapIds = eligibleCriterionIds.length > 0
    ? [...new Set(parent.resolves_gap_ids)].sort()
    : [];
  const operation: OperationV2 = {
    schema: OPERATION_V2_SCHEMA,
    operation_id: operationId,
    binding: structuredClone(snapshot.current_binding),
    work_unit_id: unit.work_unit_id,
    capability_id: input.capability_id,
    requested_effect: unit.requested_effect,
    purpose,
    operation_role: input.operation_role,
    fulfillment_role: fulfillmentRole,
    ...(input.delegation_authority_id ? { delegation_authority_id: input.delegation_authority_id } : {}),
    parent_operation_id: parent.operation_id,
    root_operation_id: parent.root_operation_id ?? parent.operation_id,
    blocks_parent_settlement: input.blocks_parent_settlement !== false,
    request_identity: identity,
    advances_criterion_ids: advancesCriterionIds,
    eligible_criterion_ids: eligibleCriterionIds,
    resolves_gap_ids: resolvesGapIds,
    target: structuredClone(parent.target),
    input: canonicalInput(input.arguments),
    admission_state: "admitted",
    dispatch_state: "not_dispatched",
    persistent_effect: "none",
    settlement_state: "open",
    observation_ids: [],
    verification_operation_ids: [],
    // A native child of a verification operation is still verifying the exact
    // settled apply selected by the kernel. Preserve that immutable subject
    // across the MCP/native seam; topology must not erase verification
    // causality or force the adapter to rediscover it from payload data.
    ...(purpose === "verification" && parent.verification_of_operation_id
      ? { verification_of_operation_id: parent.verification_of_operation_id }
      : {}),
    opened_at: openedAt,
    deadline_at: boundedDeadline(openedAt)
  };
  const reassignment = templateReassignmentV1(snapshot, operation);
  if (reassignment) Object.assign(operation, reassignment);
  appendCurrentAssignmentKernelEventV2({
    goal_id: snapshot.spec.binding.assignment_id,
    binding: snapshot.current_binding,
    event_id: `operation-admitted:${operationId}`,
    actor: "assignment-kernel-v2-child-edge",
    occurred_at: openedAt,
    body: { event_type: "operation_admitted", operation }
  });
  return leaseFromOperation(operation);
}

export function markAssignmentKernelOperationDispatchStartedV2(lease: AssignmentKernelOperationLeaseV2): void {
  appendCurrentAssignmentKernelEventV2({
    goal_id: lease.assignment_id, binding: lease.binding,
    event_id: `operation-dispatch-started:${lease.operation_id}`,
    actor: "mcp-client", body: { event_type: "operation_dispatch_started", operation_id: lease.operation_id }
  });
}

function commitInput(
  envelope: AssignmentKernelMcpResultV2,
  result: OperationResultV2,
  lease: AssignmentKernelOperationLeaseV2,
  trustedVerification?: AssignmentKernelTrustedVerificationV2 | null,
  sourceProof?: PreparedVectorSourceProofV2 | null
): ObservationCommitInputV2 | undefined {
  if (!result.observation_required) return undefined;
  if (!envelope.observation) throw new Error("assignment_kernel_v2_observation_payload_missing");
  if (result.native_lifecycle_receipt !== undefined) {
    const raw = envelope.observation.raw_payload as Record<string, unknown>;
    if (canonicalJsonV2(raw?.lifecycle_receipt ?? null) !== canonicalJsonV2(result.native_lifecycle_receipt))
      throw new Error("assignment_kernel_v2_lifecycle_receipt_payload_mismatch");
  }
  if (result.native_artifact_receipt !== undefined) {
    const raw = envelope.observation.raw_payload;
    const receipt = raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>).artifact_receipt : undefined;
    if (canonicalJsonV2(receipt ?? null) !== canonicalJsonV2(result.native_artifact_receipt)) {
      throw new Error("assignment_kernel_v2_artifact_receipt_payload_mismatch");
    }
  }
  // Proof and inventory completeness are host-derived, never producer claims.
  const semanticFacts = [...validateFacts(envelope.observation.semantic_facts)]
    .filter(f => f.fact_id !== NATIVE_OBSERVED_PHYSICAL_TARGETS_V1 && f.fact_id !== COMPLETE_NATIVE_CHANGE_INVENTORY_FACT_V2 && f.fact_id !== VERIFIED_DELIVERABLE_TARGETS_FACT_V2
      && f.fact_id !== NATIVE_PROPERTY_COMPARISON_FACT_V2 && f.fact_id !== NATIVE_ACCESSORY_BRANCH_COMPARISON_V2
      && f.fact_id !== VECTOR_DETAIL_SOURCE_FACT_V2 && f.fact_id !== 'verification.postcondition_satisfied')
    // Retain the actual child effect and its independent verification, while
    // refusing a producer claim that it already fulfills the project task.
    .filter(f => !isDetachedFamilyLabelEditV2(lease.request_identity.method, lease.request_identity.path)
      || !['task.result_available','task.preview_valid'].includes(f.fact_id));
  const snapshot = getAssignmentKernelSnapshotV2(lease.assignment_id);
  const operation = snapshot?.operations[lease.operation_id];
  const observedPhysicalTargets=nativeObservedPhysicalTargetsV1(snapshot??undefined,operation,result,envelope.observation.raw_payload);
  if(observedPhysicalTargets.length)semanticFacts.push({fact_id:NATIVE_OBSERVED_PHYSICAL_TARGETS_V1,fact_class:'control',
    value:observedPhysicalTargets,cardinality:'many'});
  if (nativeChangeInventoryCompleteV2(operation, result, envelope.observation.raw_payload)) {
    semanticFacts.push({ fact_id: COMPLETE_NATIVE_CHANGE_INVENTORY_FACT_V2, fact_class: 'control', value: true });
  }
  const verificationSubject = operation?.verification_of_operation_id
    ? snapshot?.operations[operation.verification_of_operation_id]
    : undefined;
  const observedTarget = operationTargetSelectorV2({
    operation: {
      capability_id: operation?.capability_id,
      method: operation?.request_identity?.method,
      path: operation?.request_identity?.path,
      tool: operation?.input.tool,
      arguments: operation?.input
    },
    value: envelope.observation.raw_payload
  });
  const detailedDuplicate = verificationSubject?.request_identity?.path === "/revit/duplicate-view";
  const duplicateCreatedTargets = detailedDuplicate && verificationSubject
    ? new Set(affectedOperationTargetIdentitiesV2(verificationSubject).flatMap(operationTargetIdentityAliasesV2))
    : null;
  // A detailed-view read reports both source and copy. The source was the
  // admitted request target, but only a native-created identity can bind the
  // duplicate's postcondition. Never let the unchanged source satisfy it.
  const deterministicallyTargetBound = detailedDuplicate
    ? Boolean(duplicateCreatedTargets?.size
      && observedTarget.principal_target_tokens.some(token =>
        operationTargetIdentityAliasesV2(token).some(alias => duplicateCreatedTargets.has(alias))))
    : observedTarget.source !== "reviewed_capability_contract"
      || Boolean(verificationSubject
        && observedTarget.principal_target_tokens.length > 0
        && operationMatchesTargetIdentityV2(verificationSubject, observedTarget.principal_target_tokens));
  const accessoryAssessment=snapshot&&lease.purpose==='verification'&&lease.fulfillment_role==='verification'
    &&deterministicallyTargetBound&&verificationSubject?.request_identity?.path==='/revit/place-mep-accessory-interactively'
    ?nativeAccessoryIncomingAssessmentV2(snapshot,verificationSubject,result,envelope.observation.raw_payload):null;
  const deterministicallySatisfied = Boolean(
    lease.purpose === "verification"
      && lease.fulfillment_role === "verification"
      && verificationSubject?.requested_effect === "apply"
      && verificationSubject.persistent_effect === "applied"
      && deterministicallyTargetBound
      && (verificationSubject.request_identity?.path !== '/revit/set-family-label-style'
        || (nativePropertyReadIsFreshNativeV2(verificationSubject, operation, result, '/revit/inspect-family-label-styles')
          && Boolean(result.receipt_id && result.native_correlation_id)
          && !snapshot?.unresolved_unknown_operation_ids.length
          && !snapshot?.input_invalidated_operation_ids?.some(id => id === verificationSubject.operation_id || id === operation?.operation_id)))
      && (verificationSubject.request_identity?.path!=='/revit/visibility'||!(isVisibilityPhasingEditV2(verificationSubject.input)||isVisibilityTemplateEditV2(verificationSubject.input))
        || (nativePropertyReadIsFreshNativeV2(verificationSubject,operation,result,'/revit/visibility')
          && result.native_transaction_state==='not_applicable'&&Boolean(result.receipt_id&&result.native_correlation_id)
          && !snapshot?.unresolved_unknown_operation_ids.length
          && !snapshot?.input_invalidated_operation_ids?.some(id=>id===verificationSubject.operation_id||id===operation?.operation_id)))
      && (!isVisibilityTemplateEditV2(verificationSubject.input)
        || object(verificationSubject.input.body).templateName?.toString().trim()===''
        || (verificationSubject.native_template_state?.result_id===verificationSubject.result?.result_id
          && verificationSubject.native_template_state?.raw_payload_hash===verificationSubject.result?.raw_payload_hash
          && verificationSubject.native_template_state?.view_id===object(object(envelope.observation.raw_payload).view).id
          && verificationSubject.native_template_state?.template_id===object(object(envelope.observation.raw_payload).view).viewTemplateId))
      && (verificationSubject.request_identity?.path !== "/revit/update-schedule-cell" || scheduleCellReadIsFreshNativeV2(verificationSubject, operation, result))
      && (verificationSubject.request_identity?.path !== "/revit/set-parameter" || parameterReadIsFreshNativeV2(verificationSubject, operation, result))
      && (verificationSubject.request_identity?.path !== "/revit/change-element-type" || parameterReadIsFreshNativeV2(verificationSubject, operation, result))
      && (verificationSubject.request_identity?.path !== "/revit/assign-electrical-circuit" || circuitReadIsFreshNativeV2(verificationSubject, operation, result))
      && (verificationSubject.request_identity?.path !== '/revit/configure-schedule' || !Object.hasOwn(object(verificationSubject.input.body),'filters')
        || scheduleFilterReadIsFreshNativeV2(verificationSubject,operation,result))
      && (verificationSubject.request_identity?.path !== "/revit/configure-schedule" || result.request_identity?.path !== "/revit/native-api-ops"
        || nativePropertyReadIsFreshNativeV2(verificationSubject, operation, result))
      && (verificationSubject.request_identity?.path !== "/revit/tag-elements" || !existingTagRepairRequestV2(verificationSubject.input)
        || nativePropertyReadIsFreshNativeV2(verificationSubject, operation, result))
      && (verificationSubject.capability_id === "operator_run_dynamic_revit_program"
        ? dynamicProgramParameterPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/duplicate-type-and-swap-instance"
          ? duplicatedTypePostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/tag-elements" && !existingTagRepairRequestV2(verificationSubject.input)
          ? createdTagPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/create-family-instance"
          ? familyPlacementPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/configure-schedule" && isScheduleCellBackgroundEditV2(verificationSubject.input)
          ? scheduleCellBackgroundPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/configure-schedule" && isRegularSchedulePresentationEditV2(verificationSubject.input)
          ? regularSchedulePresentationPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === '/revit/import-drawing-spec'
          ? drawingSpecImportPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === '/revit/import-excel-output'
          ? excelTableImportPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : ['/revit/import-vector-detail','/revit/import-vector-annotations'].includes(verificationSubject.request_identity?.path??'')
          ? vectorDetailImportPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload, sourceProof)
        : verificationSubject.request_identity?.path==='/revit/link-cad'&&isVectorStrokeCadSourcePathV2(object(verificationSubject.input.body).sourcePath)
          ? vectorStrokeCadPostconditionSatisfiedV2(snapshot!,verificationSubject,result,envelope.observation.raw_payload,vectorSourceProofRecordV2(sourceProof,result))
        : deletionRequestV2(verificationSubject.input)
          ? deletedElementsPostconditionSatisfiedV2(snapshot!,verificationSubject,result,envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/project-parameters"
          ? projectParameterBindingPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === '/revit/native-api-mutation-ops' && isNativeDetailLineGraphEditV2(verificationSubject.input)
          ? nativeDetailLinePostconditionSatisfiedV2(snapshot!,verificationSubject,result,envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/native-api-mutation-ops" && isNativeSchedulePresentationEditV2(verificationSubject.input)
          ? nativeSchedulePresentationPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === '/revit/create-schedule' || isNativeScheduleDuplicateV2(snapshot!,verificationSubject)
          ? createdSchedulePostconditionSatisfiedV2(snapshot!,verificationSubject,result,envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === '/revit/native-api-mutation-ops' && isNativePhaseFilterEditV2(verificationSubject.input)
          ? nativePhaseFilterPostconditionSatisfiedV2(snapshot!,verificationSubject,result,envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/move-elements" && result.request_identity?.path === "/revit/sheets"
          ? sheetMovePostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : ["/revit/place-view", "/revit/create-text"].includes(verificationSubject.request_identity?.path ?? "")
          ? nativeAnnotationPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === "/revit/move-elements"
          ? modelPointMovePostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : verificationSubject.request_identity?.path === '/revit/place-mep-accessory-interactively'
          ? accessoryAssessment?.preservation
        : verificationSubject.request_identity?.path === "/revit/connect-existing-mep-branch"
          ? (object(verificationSubject.input.body).connectionMode==='insert_inline_accessory'
            ?inlineAccessoryIncomingPostconditionV2(snapshot!,verificationSubject,result,envelope.observation.raw_payload)
            :object(verificationSubject.input.body).connectionMode==='replace_tee_with_takeoff'
              ?teeTakeoffIncomingPostconditionV2(snapshot!,verificationSubject,result,envelope.observation.raw_payload)
            :existingMepConnectionPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload))
        : ["/revit/mep-route-workflow", "/revit/create-duct", "/revit/create-mep-route", "/revit/existing-conditions-mep-draft-workflow"].includes(verificationSubject.request_identity?.path ?? "")
          ? openDuctPostconditionSatisfiedV2(snapshot!, verificationSubject, result, envelope.observation.raw_payload)
        : ['/revit/save-family-doc','/revit/load-family-doc','/revit/reload-family-edit-session','/revit/load-family'].includes(verificationSubject.request_identity?.path ?? '')
          ? familySessionPostconditionSatisfiedV2(snapshot!,verificationSubject,result,envelope.observation.raw_payload)
        : postconditionSatisfiedByPayloadV2(
        verificationSubject.input,
        envelope.observation.raw_payload,
        { capability_id: verificationSubject.capability_id, path: verificationSubject.request_identity?.path,
          native_artifact_receipt: verificationSubject.result?.native_artifact_receipt,
          verification_input: operation?.request_identity?.path === "/revit/native-api-ops"
            ? {...operation.input,path:operation.request_identity.path} : operation?.input,
          affected_target_identities: verificationSubject.result?.affected_target_identities }
      ))
  );
  const comparisonFact = nativePropertyComparisonControlFactV2(snapshot, operation, verificationSubject, result,
    lease, envelope.observation.raw_payload, deterministicallyTargetBound, deterministicallySatisfied);
  if (comparisonFact) semanticFacts.push(comparisonFact);
  if(!deterministicallySatisfied&&accessoryAssessment?.connectedBranch)semanticFacts.push({fact_id:NATIVE_ACCESSORY_BRANCH_COMPARISON_V2,
    fact_class:'control',value:JSON.stringify({state:'branch_connected',preservation_state:'not_established',...accessoryAssessment.connectedBranch})});
  const originalSourceComparison = vectorSourceProofRecordV2(sourceProof,result);
  if (originalSourceComparison && sourceProof) semanticFacts.push({fact_id:VECTOR_DETAIL_SOURCE_FACT_V2,fact_class:'control',
    value:JSON.stringify({state:originalSourceComparison.matches?'matched':'mismatch',evidence_id:sourceProof.evidence.evidence_id,
      content_hash:sourceProof.evidence.content_hash,scope:originalSourceComparison.scope,...(originalSourceComparison.error?{error:originalSourceComparison.error}:{})})});
  if (trustedVerification) {
    if (lease.purpose !== "verification"
        || lease.fulfillment_role !== "verification"
        || trustedVerification.operation_id !== lease.operation_id
        || trustedVerification.schema !== "revit-operator.teammate-verification-assertion/v2"
        || trustedVerification.mode !== "target_bound_readback"
        || !/^sha256:[a-f0-9]{64}$/.test(trustedVerification.evidence_sha256)) {
      throw new Error("assignment_kernel_v2_trusted_verification_invalid");
    }
    if (trustedVerification.evidence_sha256 !== `sha256:${result.raw_payload_hash}`) {
      throw new Error("assignment_kernel_v2_trusted_verification_evidence_mismatch");
    }
    if (!deterministicallySatisfied) {
      throw new Error("assignment_kernel_v2_trusted_verification_postcondition_not_satisfied");
    }
  }
  if (deterministicallySatisfied) {
    semanticFacts.push({
      fact_id: "verification.postcondition_satisfied",
      fact_class: "verification",
      value: true
    });
    for(const targets of verifiedDeliverableTargetGroupsV2(snapshot!,verificationSubject,result)){
      semanticFacts.push({fact_id:VERIFIED_DELIVERABLE_TARGETS_FACT_V2,fact_class:'verification',value:targets,cardinality:'many'});
    }
  }
  return {
    schema: OBSERVATION_COMMIT_INPUT_V2_SCHEMA,
    result_id: result.result_id,
    raw_payload: structuredClone(envelope.observation.raw_payload),
    semantic_facts: semanticFacts,
    ...(envelope.observation.target_scope ? { target_scope: structuredClone(envelope.observation.target_scope) } : {}),
    ...(envelope.observation.verification_relevance ? { verification_relevance: [...envelope.observation.verification_relevance] } : {})
  };
}

function recordNativeDispatchIfNeeded(lease: AssignmentKernelOperationLeaseV2, result: OperationResultV2): void {
  if (result.dispatch_state !== "dispatched") return;
  if(result.authority==='desktop-host'&&lease.requested_effect==='apply')return; // already durable BEFORE desktop input
  const native = result.authority === "native-host" || result.authority === "dynamic-runtime";
  appendCurrentAssignmentKernelEventV2({
    goal_id: lease.assignment_id, binding: lease.binding,
    event_id: `${native ? "native" : "operation"}-dispatch:${lease.operation_id}`,
    actor: result.authority,
    body: native
      ? { event_type: "native_dispatch_recorded", operation_id: lease.operation_id, ...(result.native_correlation_id ? { native_correlation_id: result.native_correlation_id } : {}) }
      : { event_type: "operation_dispatch_recorded", operation_id: lease.operation_id, authority: result.authority==='desktop-host'?'desktop_host':"mcp", ...(result.native_correlation_id ? { correlation_id: result.native_correlation_id } : {}) }
  });
}

export function settleAssignmentKernelOperationV2(
  lease: AssignmentKernelOperationLeaseV2,
  rawResult: unknown,
  observationCommitRuntime: AssignmentKernelObservationCommitRuntimeV2 = DEFAULT_OBSERVATION_COMMIT_RUNTIME,
  trustedVerification?: AssignmentKernelTrustedVerificationV2 | null,
  sourceProof?: PreparedVectorSourceProofV2 | null,
  desktopHost?:object
): AssignmentKernelOperationSettlementV2 {
  const envelope = explicitMcpEnvelope(rawResult);
  const result = unwrapOperationResultV2({ transport: "typed_mcp", structured_content: { operation_result_v2: envelope.operation_result_v2 } });
  if(desktopPdfCapability(lease.capability_id)||result.authority==='desktop-host'||result.desktop_pdf_receipt){
    const host=assertDesktopPdfHost(desktopHost,lease.binding,result.status==='succeeded');
    const intent=getAssignmentKernelSnapshotV2(lease.assignment_id)?.operations[lease.operation_id]?.input.desktop_pdf_intent;
    if(!validDesktopPdfIntent(intent)||intent.host_id!==host.host_id||intent.scope_id!==host.scope_id||(host.scope_revision!==undefined&&intent.scope_revision!==host.scope_revision))throw Error('desktop_pdf_intent_invalid');
  }
  if (result.operation_id !== lease.operation_id || !sameAssignmentBindingV2(result.binding, lease.binding)) {
    throw new Error("assignment_kernel_v2_result_binding_mismatch");
  }
  const commit = commitInput(envelope, result, lease, trustedVerification, sourceProof);
  if (commit) assertEvidenceStoreInputSafe(evidenceInput(lease, result, commit));
  recordNativeDispatchIfNeeded(lease, result);
  const resultEvent = {
    goal_id: lease.assignment_id, binding: lease.binding,
    event_id: `operation-result:${result.result_id}`,
    actor: result.authority,
    occurred_at: result.completed_at,
    body: { event_type: "operation_result_recorded" as const, result, ...(commit ? { observation_commit: commit } : {}) }
  };
  const pending = result.observation_required && commit
    ? getAssignmentKernelSnapshotV2(lease.assignment_id)?.operations[lease.operation_id] : undefined;
  if (pending && !pending.result && commit) {
    // Evidence preparation is synchronous and outside the goal lock. Dispatch
    // is already durable if this process stops here; no native effect is inferred.
    let prepared: ReturnType<typeof prepareAssignmentKernelObservationV2>;
    try {
      prepared = prepareAssignmentKernelObservationV2(lease, result, commit, pending, observationCommitRuntime);
    } catch (error) {
      appendCurrentAssignmentKernelEventV2(resultEvent);
      return recordAssignmentKernelObservationFailureV2(lease, result, 1, error);
    }
    try {
      const settled = appendAssignmentKernelObservationSettlementV2({ result_event: resultEvent,
        observation_event: observationEvent(lease, prepared.observation) });
      return { snapshot: settled.snapshot, result, observation: prepared.observation,
        evidence_refs: [prepared.stored.ref], evidence_projections: [prepared.stored.projection] };
    } catch (error) {
      const retained = getAssignmentKernelSnapshotV2(lease.assignment_id)?.operations[lease.operation_id];
      // Only observation failure after this exact result became durable is an
      // observation retry. Conflicting/stale result delivery remains rejected.
      if (retained?.settlement_state === "retaining_observation" && retained.result
        && canonicalJsonV2(retained.result) === canonicalJsonV2(result)) {
        return recordAssignmentKernelObservationFailureV2(lease, result, (retained.observation_commit_attempts ?? 0) + 1, error);
      }
      throw error;
    }
  }
  // Duplicate delivery keeps existing event identity/conflict and read-only
  // evidence rehydration behavior; never run the evidence writer twice.
  appendCurrentAssignmentKernelEventV2(resultEvent);
  if (!result.observation_required) {
    return {
      snapshot: getAssignmentKernelSnapshotV2(lease.assignment_id)!, result,
      observation: null, evidence_refs: [], evidence_projections: []
    };
  }
  return commitAssignmentKernelObservationV2(lease, observationCommitRuntime);
}

/**
 * Completes only the durable Observation stage for an already recorded native
 * result. It cannot dispatch native work or create another OperationV2.
 */
export function commitAssignmentKernelObservationV2(
  lease: AssignmentKernelOperationLeaseV2,
  runtime: AssignmentKernelObservationCommitRuntimeV2 = DEFAULT_OBSERVATION_COMMIT_RUNTIME
): AssignmentKernelOperationSettlementV2 {
  const snapshot = getAssignmentKernelSnapshotV2(lease.assignment_id);
  const operation = snapshot?.operations[lease.operation_id];
  if (!snapshot || !operation || !operation.result || !sameAssignmentBindingV2(snapshot.current_binding, lease.binding)) {
    throw new Error("assignment_kernel_v2_observation_commit_operation_missing");
  }
  if (operation.settlement_state === "settled") {
    const observation = operation.observation_ids.length > 0
      ? snapshot.observations[operation.observation_ids[operation.observation_ids.length - 1]!]
      : undefined;
    if (!observation) return { snapshot, result: operation.result, observation: null, evidence_refs: [], evidence_projections: [] };
    // Native/MCP settlement can precede model delivery. Rehydrate the exact
    // retained observation so duplicate delivery cannot bypass context budgets.
    // This reads only: no new evidence, journal event, operation or native call.
    if (!observation.raw_payload_ref.startsWith("evidence:")) throw new Error("assignment_kernel_v2_retained_evidence_reference_invalid");
    const ref = readEvidenceRef(observation.raw_payload_ref.slice("evidence:".length));
    if (ref.source !== `assignment_kernel_v2:${lease.capability_id}`
      || ref.trust_level !== (operation.result.authority === "native-host" ? "authoritative_native" : "host_observed")) {
      throw new Error("Evidence retained native provenance mismatch.");
    }
    const raw = JSON.parse(readAuthoritativeEvidence(ref, {
      session_id: lease.binding.session_id, assignment_id: lease.assignment_id,
      run_id: lease.binding.run_id, generation: lease.binding.generation,
      attempt_id: lease.operation_id
    }).toString("utf8"));
    if (stableHash(raw) !== operation.result.raw_payload_hash) throw new Error("Evidence retained native payload hash mismatch.");
    return { snapshot, result: operation.result, observation, evidence_refs: [ref],
      evidence_projections: [projectEvidence(ref, raw, getEvidenceContextBudget().item_bytes)] };
  }
  if (operation.settlement_state !== "retaining_observation" || !operation.observation_commit) {
    throw new Error("assignment_kernel_v2_observation_commit_not_pending");
  }
  const result = operation.result;
  const commit = operation.observation_commit;
  const attempt = (operation.observation_commit_attempts ?? 0) + 1;
  try {
    const { stored, observation } = prepareAssignmentKernelObservationV2(lease, result, commit, operation, runtime);
    appendCurrentAssignmentKernelEventV2(observationEvent(lease, observation));
    return {
      snapshot: getAssignmentKernelSnapshotV2(lease.assignment_id)!, result, observation,
      evidence_refs: [stored.ref], evidence_projections: [stored.projection]
    };
  } catch (error) {
    return recordAssignmentKernelObservationFailureV2(lease, result, attempt, error);
  }
}


function prepareAssignmentKernelObservationV2(
  lease: AssignmentKernelOperationLeaseV2, result: OperationResultV2, commit: ObservationCommitInputV2,
  operation: OperationV2, runtime: AssignmentKernelObservationCommitRuntimeV2
) {
  const stored = runtime.storeEvidence(evidenceInput(lease, result, commit), getEvidenceContextBudget().item_bytes);
  const fulfillmentRole = operation.fulfillment_role
    ?? operationFulfillmentRoleForAdmissionV2({
      purpose: operation.purpose,
      capability_id: operation.capability_id,
      prerequisite: operation.operation_role === "prerequisite"
    });
  const evidenceClass = evidenceClassForFulfillmentRoleV2(fulfillmentRole);
  const semanticFacts = normalizeSemanticFactsForEvidenceV2(evidenceClass, commit.semantic_facts);
  const registry = new ObservationDecoderRegistryV2();
  registry.register(result.result_schema_id, () => semanticFacts);
  const observation = observationFromOperationResultV2({
    result,
    expected_binding: lease.binding,
    observation_id: `obsv2_${stableHash({ operation_id: lease.operation_id, evidence_id: stored.ref.evidence_id })}`,
    raw_payload_ref: `evidence:${stored.ref.evidence_id}`,
    raw_payload: commit.raw_payload,
    target_scope: commit.target_scope,
    verification_relevance: commit.verification_relevance,
    fulfillment_role: fulfillmentRole,
    evidence_class: evidenceClass,
    capability_id: operation.capability_id,
    eligible_criterion_ids: operation.eligible_criterion_ids ?? [],
    registry
  });
  return { stored, observation };
}

function observationEvent(lease: AssignmentKernelOperationLeaseV2, observation: ObservationV2) {
  return { goal_id: lease.assignment_id, binding: lease.binding,
    event_id: `observation-retained:${observation.observation_id}`, actor: "operator-evidence-store",
    occurred_at: observation.observed_at, body: { event_type: "observation_retained" as const, observation } };
}

function recordAssignmentKernelObservationFailureV2(
  lease: AssignmentKernelOperationLeaseV2, result: OperationResultV2, attempt: number, error: unknown
): never {
  const errorCode = (error instanceof Error ? error.message : String(error)).slice(0, 240) || "observation_commit_failed";
  const terminal = attempt >= observationCommitLimit();
  appendCurrentAssignmentKernelEventV2({
    goal_id: lease.assignment_id, binding: lease.binding,
    event_id: `${terminal ? "observation-commit-failed" : "observation-commit-retry"}:${result.result_id}:${attempt}`,
    actor: "operator-evidence-store",
    body: terminal
      ? { event_type: "observation_commit_failed", operation_id: lease.operation_id, result_id: result.result_id, attempt, error_code: errorCode }
      : { event_type: "observation_commit_retry_recorded", operation_id: lease.operation_id, result_id: result.result_id, attempt, error_code: errorCode }
  });
  if (terminal) deriveAndSettleAssignmentKernelV2(lease.binding, "observation_commit_failed");
  throw error;
}

export function failAssignmentKernelOperationV2(
  lease: AssignmentKernelOperationLeaseV2,
  error: unknown,
  dispatch: "not_dispatched" | "dispatching" | "dispatched"
): AssignmentSnapshotV2 {
  const current = getAssignmentKernelSnapshotV2(lease.assignment_id)?.operations[lease.operation_id];
  if (!current || current.settlement_state === "settled" || current.result) return getAssignmentKernelSnapshotV2(lease.assignment_id)!;
  const effectiveDispatch = current.dispatch_state === "dispatched" ? "dispatched" : dispatch;
  const effect: PersistentEffectV2 = lease.requested_effect === "apply" && effectiveDispatch !== "not_dispatched" ? "unknown" : "none";
  if (effectiveDispatch === "dispatched" && current.dispatch_state !== "dispatched") {
    appendCurrentAssignmentKernelEventV2({
      goal_id: lease.assignment_id, binding: lease.binding,
      event_id: `native-dispatch:${lease.operation_id}`,
      actor: "mcp-client",
      body: { event_type: "native_dispatch_recorded", operation_id: lease.operation_id }
    });
  }
  const completedAt = new Date().toISOString();
  const result: OperationResultV2 = {
    schema: OPERATION_RESULT_V2_SCHEMA,
    result_id: `result-failure:${lease.operation_id}`,
    operation_id: lease.operation_id,
    binding: structuredClone(lease.binding),
    status: effectiveDispatch === "not_dispatched" ? "failed_before_dispatch" : "failed_after_dispatch",
    dispatch_state: effectiveDispatch,
    persistent_effect: effect,
    native_transaction_state: effect === "unknown" ? "unknown" : "not_applicable",
    authority: "operator-mcp-transport",
    result_schema_id: "operation-transport-failure/v2",
    observation_required: false,
    completed_at: completedAt,
    error_code: error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240),
    request_identity: structuredClone(lease.request_identity)
  };
  // Known dispatch was recorded above (or was already durable). Recording it
  // again as an MCP dispatch conflicts with that transition and prevents the
  // unknown-effect result from settling after transport loss.
  appendCurrentAssignmentKernelEventV2({
    goal_id: lease.assignment_id, binding: lease.binding,
    event_id: `operation-result:${result.result_id}`,
    actor: result.authority,
    occurred_at: completedAt,
    body: { event_type: "operation_result_recorded", result }
  });
  return getAssignmentKernelSnapshotV2(lease.assignment_id)!;
}

export function leaseFromOperation(operation: OperationV2): AssignmentKernelOperationLeaseV2 {
  if (!operation.request_identity) throw new Error("assignment_kernel_v2_operation_request_identity_missing");
  return {
    schema: ASSIGNMENT_KERNEL_OPERATION_CONTEXT_V2_SCHEMA,
    assignment_id: operation.binding.assignment_id,
    binding: structuredClone(operation.binding),
    operation_id: operation.operation_id,
    capability_id: operation.capability_id,
    requested_effect: operation.requested_effect,
    purpose: operation.purpose,
    operation_role: operation.operation_role ?? "root",
    fulfillment_role: operation.fulfillment_role ?? operationFulfillmentRoleForAdmissionV2({
      purpose: operation.purpose,
      capability_id: operation.capability_id,
      prerequisite: operation.operation_role === "prerequisite"
    }),
    ...(operation.delegation_authority_id ? { delegation_authority_id: operation.delegation_authority_id } : {}),
    eligible_criterion_ids: [...(operation.eligible_criterion_ids ?? [])],
    ...(operation.parent_operation_id ? { parent_operation_id: operation.parent_operation_id } : {}),
    root_operation_id: operation.root_operation_id ?? operation.operation_id,
    blocks_parent_settlement: operation.blocks_parent_settlement !== false,
    request_identity: structuredClone(operation.request_identity),
    opened_at: operation.opened_at,
    deadline_at: operation.deadline_at
  };
}

/**
 * Resumes only the same durable courier operation identity. It never opens a
 * replacement operation and never replays a direct native mutation. The
 * existing courier idempotency record is the execution authority after restart.
 */
export async function recoverAssignmentKernelOperationsV2(input: Readonly<{
  snapshot: AssignmentSnapshotV2;
  runtime: AssignmentKernelRecoveryRuntimeV2;
  observation_commit_runtime?: AssignmentKernelObservationCommitRuntimeV2;
  now?: Date;
  transport?: string;
}>): Promise<AssignmentSnapshotV2> {
  let snapshot = input.snapshot;
  const now = input.now ?? new Date();
  const transport = (input.transport ?? process.env.OPERATOR_REVIT_TRANSPORT ?? "direct").trim().toLowerCase();
  for (const operationId of completionRecoveryOrderV2(snapshot)) {
    const operation = snapshot.operations[operationId];
    if (!operation || operation.settlement_state === "settled") continue;
    const lease = leaseFromOperation(operation);
    if (operation.settlement_state === "retaining_observation" && operation.result) {
      if (!operation.observation_commit) {
        appendCurrentAssignmentKernelEventV2({
          goal_id: lease.assignment_id,
          binding: lease.binding,
          event_id: `observation-commit-failed:${operation.result.result_id}:missing-input`,
          actor: "assignment-kernel-v2-recovery",
          body: {
            event_type: "observation_commit_failed",
            operation_id: lease.operation_id,
            result_id: operation.result.result_id,
            attempt: (operation.observation_commit_attempts ?? 0) + 1,
            error_code: "observation_commit_payload_missing"
          }
        });
        snapshot = deriveAndSettleAssignmentKernelV2(lease.binding, "observation_commit_failed");
        continue;
      }
      try {
        snapshot = commitAssignmentKernelObservationV2(
          lease,
          input.observation_commit_runtime ?? DEFAULT_OBSERVATION_COMMIT_RUNTIME
        ).snapshot;
      } catch {
        snapshot = getAssignmentKernelSnapshotV2(lease.assignment_id)!;
      }
      continue;
    }
    // This is retained execution truth, not a fresh dispatch. An expired
    // admission deadline cannot erase an already committed native result.
    // Invalid records stop recovery; they never fall through to courier replay.
    const retained = input.runtime.recoverCompletion?.(lease);
    if (retained) {
      snapshot = settleAssignmentKernelOperationV2(lease, retained,
        input.observation_commit_runtime ?? DEFAULT_OBSERVATION_COMMIT_RUNTIME).snapshot;
      continue;
    }
    if (Date.parse(operation.deadline_at) <= now.getTime()) {
      snapshot = failAssignmentKernelOperationV2(
        lease,
        new Error("assignment_kernel_v2_operation_deadline_elapsed"),
        operation.dispatch_state
      );
      continue;
    }
    if (transport !== "courier") {
      snapshot = failAssignmentKernelOperationV2(
        lease,
        new Error("assignment_kernel_v2_direct_operation_not_replayable_after_restart"),
        operation.dispatch_state
      );
      continue;
    }
    try {
      const rawResult = await input.runtime.callTool(operation.capability_id, structuredClone(operation.input), {
        sessionId: operation.binding.session_id,
        assignmentKernelV2: lease
      });
      snapshot = settleAssignmentKernelOperationV2(lease, rawResult).snapshot;
    } catch (error) {
      snapshot = failAssignmentKernelOperationV2(lease, error, operation.dispatch_state);
    }
  }
  return snapshot;
}
