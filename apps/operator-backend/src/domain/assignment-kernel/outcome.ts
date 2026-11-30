import { advisoryVerificationV2 } from "./execution_policy.js";
import {pendingDesktopPdfSaves,selectDesktopPdfArtifact,DESKTOP_PDF_SAVE} from './desktop_pdf_save.js';
import { assignmentInputVariablesV2 } from "./input_registry.js";
import { workPlanPendingV2,pendingWorkPlanArtifactsV2 } from "./work_plan.js";
import type { AssignmentInputVariableV2 } from "./assignment_spec.js";
import type { AssignmentOutcomeV2, CriterionEvaluationV2 } from "./criteria.js";
import type { AssignmentSnapshotV2 } from "./snapshot.js";
import { executionFailureOutcomeV2 } from "./progress/execution_failure.js";
import { verifiedSavedPartialV2 } from "./verified_saved_partial.js";

function requiredInputsKnown(snapshot: AssignmentSnapshotV2): boolean {
  return assignmentInputVariablesV2(snapshot).every((input: AssignmentInputVariableV2) => !input.required
    || input.value_state === "known"
    || Object.prototype.hasOwnProperty.call(snapshot.input_values, input.variable_id));
}

function requiredEvaluations(snapshot: AssignmentSnapshotV2): CriterionEvaluationV2[] {
  return snapshot.spec.criteria
    .filter((criterion) => criterion.required)
    .map((criterion) => snapshot.criteria[criterion.criterion_id])
    .filter((evaluation): evaluation is CriterionEvaluationV2 => Boolean(evaluation));
}

function provesAppliedPostcondition(snapshot: AssignmentSnapshotV2, verificationOperationId: string): boolean {
  const verification = snapshot.operations[verificationOperationId];
  if (!verification) return false;
  return verification.observation_ids.some((observationId) => snapshot.observations[observationId]?.facts.some((fact) =>
    fact.fact_id === "verification.postcondition_satisfied"
      && fact.fact_class === "verification"
      && fact.value === true));
}

export function appliedOperationHasVerifiedPostconditionV2(
  snapshot: AssignmentSnapshotV2,
  appliedOperationId: string
): boolean {
  const operation = snapshot.operations[appliedOperationId];
  if (!operation
      || operation.requested_effect !== "apply"
      || operation.persistent_effect !== "applied"
      || operation.settlement_state !== "settled") return false;
  if(operation.capability_id===DESKTOP_PDF_SAVE)return Boolean(selectDesktopPdfArtifact(snapshot,appliedOperationId));
  return operation.verification_operation_ids.some((verificationId) =>
    snapshot.operations[verificationId]?.verification_of_operation_id === operation.operation_id
      && verificationOperationHasVerifiedPostconditionV2(snapshot, verificationId));
}

export function verificationOperationHasVerifiedPostconditionV2(
  snapshot: AssignmentSnapshotV2,
  verificationOperationId: string
): boolean {
  const verification = snapshot.operations[verificationOperationId];
  const applied = verification?.verification_of_operation_id
    ? snapshot.operations[verification.verification_of_operation_id] : undefined;
  return Boolean(applied?.requested_effect === "apply"
    && applied.persistent_effect === "applied"
    && applied.settlement_state === "settled"
    && applied.verification_operation_ids.includes(verificationOperationId)
    && verification?.requested_effect === "read"
    && verification.purpose === "verification"
    && verification.persistent_effect === "none"
    && verification.settlement_state === "settled"
    && verification.result?.status === "succeeded"
    && verification.observation_ids.length > 0
    && provesAppliedPostcondition(snapshot, verificationOperationId));
}

function deriveOutcomeBeforeDesktopSaveBarrier(snapshot: AssignmentSnapshotV2): AssignmentOutcomeV2 {
  if (snapshot.pending_input_variable_ids.length > 0 || !requiredInputsKnown(snapshot)) {
    return "awaiting_user_input";
  }
  if (snapshot.pending_review_ids.length > 0 && (!snapshot.completion_proposal || snapshot.quiescent)) return "awaiting_user_review";
  if (!snapshot.quiescent) return "active";
  if (snapshot.progress_blocker) return "blocked";
  if (snapshot.unresolved_unknown_operation_ids.length > 0) return "active";
  const executionFailureId = snapshot.execution_failure_ids.at(-1);
  const executionFailure = executionFailureId ? snapshot.execution_failures[executionFailureId] : undefined;
  if (executionFailure) return executionFailureOutcomeV2(executionFailure.error_class);
  if (snapshot.provider_budget_exhausted) return "failed";
  // A retained provider hold cannot be mistaken for semantic task completion.
  if (snapshot.provider_usage_hold) return "active";

  // Experimental claims remain unverified even when individual proof facts pass.
  if (advisoryVerificationV2(snapshot)) return snapshot.completion_proposal ? "awaiting_user_review" : "active";

  const requiredSpecs = snapshot.spec.criteria.filter((criterion) => criterion.required);
  const evaluations = requiredEvaluations(snapshot);
  if (requiredSpecs.length === 0 || evaluations.length !== requiredSpecs.length) return "active";
  if (evaluations.some((evaluation) => evaluation.status === "needs_input")) return "awaiting_user_input";
  if (evaluations.some((evaluation) => evaluation.status === "needs_review")) return "awaiting_user_review";
  if (evaluations.some((evaluation) => evaluation.status === "uncertain")) return "active";

  const usefulPass = evaluations.some((evaluation) => evaluation.status === "pass");
  if (evaluations.some((evaluation) => evaluation.status === "failed")) {
    const hasBlockedWork = Object.values(snapshot.work_unit_states).some((state) => state === "blocked");
    return usefulPass ? "complete_with_issues" : hasBlockedWork ? "blocked" : "failed";
  }
  if (evaluations.some((evaluation) => evaluation.status === "partial")) {
    const workFinished = Object.values(snapshot.work_unit_states).every((state) => ["complete", "blocked", "failed", "retained"].includes(state));
    return workFinished || verifiedSavedPartialV2(snapshot) ? "complete_with_issues" : "active";
  }
  if (!evaluations.every((evaluation) => evaluation.status === "pass" || evaluation.status === "not_applicable")) return "active";

  if (snapshot.spec.result_delivery_required && !snapshot.result_delivery) return "active";
  if (workPlanPendingV2(snapshot)) return "active";
  if (snapshot.spec.requested_effect !== "apply") return "complete";
  const appliedOperations = Object.values(snapshot.operations)
    .filter((operation) => operation.requested_effect === "apply" && operation.persistent_effect === "applied");
  const appliedAndVerified = appliedOperations.length > 0
    && appliedOperations.every((operation) => appliedOperationHasVerifiedPostconditionV2(snapshot, operation.operation_id));
  if (appliedAndVerified) {
    return "complete";
  }
  if (appliedOperations.length > 0) return "active";
  const equivalenceProven = evaluations.some((evaluation) => evaluation.basis === "desired_state_equivalence");
  return equivalenceProven ? "verified_noop" : "active";
}

export function deriveAssignmentOutcomeV2(snapshot:AssignmentSnapshotV2):AssignmentOutcomeV2 {
  const outcome=deriveOutcomeBeforeDesktopSaveBarrier(snapshot);
  return ['complete','complete_with_issues','verified_noop'].includes(outcome)
    &&(pendingDesktopPdfSaves(snapshot).length||pendingWorkPlanArtifactsV2(snapshot).length)?'active':outcome;
}
