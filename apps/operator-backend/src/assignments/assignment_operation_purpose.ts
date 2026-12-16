import { operationNeedsReadbackV2 } from '../verification/regular_schedule_recheck_v2.js';
import type { AssignmentSnapshotV2, OperationPurposeV2, OperationRequestIdentityV2, RequestedEffectV2 } from '../domain/assignment-kernel/index.js';
import { operationEffectAdmissibleForCriterionV2 } from '../domain/assignment-kernel/semantic_admissibility.js';
import { workPlanPendingV2 } from '../domain/assignment-kernel/work_plan.js';

export function operationEffect(effect: string): RequestedEffectV2 {
  if (effect === "preview" || effect === "apply") return effect;
  return "read";
}

export function operationPurpose(effect: string, snapshot: AssignmentSnapshotV2): OperationPurposeV2 {
  if (snapshot.unresolved_unknown_operation_ids.length > 0 && effect === "read") {
    return "reconciliation";
  }
  if (effect === "evidence_read") return "evidence_read";
  if (effect === "discovery" || effect === "navigation") return "discovery";
  if (effect === "read" && snapshot.spec.requested_effect === "apply"
      && Object.values(snapshot.operations).some(operation => operation.requested_effect === "apply"
        && operation.persistent_effect === "applied"
        && operationNeedsReadbackV2(snapshot,operation))) {
    return "verification";
  }
  if (effect === "read" && snapshot.spec.requested_effect !== "read") return "discovery";
  return "work";
}

export function admittedWorkUnit(snapshot: AssignmentSnapshotV2, suggestedEffect: RequestedEffectV2, purpose: OperationPurposeV2): AssignmentSnapshotV2["spec"]["work_units"][number] {
  const preferred = purpose === "evidence_read" ? "work-evidence"
    : purpose === "verification" ? "work-verification"
      : purpose === "discovery" && snapshot.spec.requested_effect !== "read" ? "work-discovery"
        : suggestedEffect === "preview" && snapshot.spec.requested_effect === "apply" ? "work-preview"
          : "work-primary";
  const unit = snapshot.spec.work_units.find(candidate => candidate.work_unit_id === preferred && candidate.requested_effect === suggestedEffect)
    ?? snapshot.spec.work_units.find(candidate => candidate.requested_effect === suggestedEffect);
  if (!unit) throw new Error("assignment_kernel_v2_work_unit_not_admitted");
  return unit;
}

function anticipatedResultSchemaIds(capabilityId: string, identity: OperationRequestIdentityV2): readonly string[] {
  if (capabilityId === "revit_call_tool" && identity.method && identity.path) {
    return [`operator-native/${identity.method}:${identity.path}/v2`];
  }
  return [`operator-capability/${capabilityId}/v2`];
}

export function criterionIdsAdmittedForOperationV2(input: Readonly<{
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
