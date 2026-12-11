import type { assignmentWorkBudgetStatusV2 } from "../assignments/assignment_work_allowance_v2.js";

/** Provider-only projection. Full source allocation, pricing and cost records
 * remain in the host ledger/UI; repeated tool context needs current work limits. */
export function assignmentBudgetForPrompt(status: ReturnType<typeof assignmentWorkBudgetStatusV2>) {
  const { pricing_snapshot: _pricing, limitations: _limitations, ...cost } = status.cost_estimate;
  return {
    resources: status.resources,
    allocation: {
      verified_distinct_changes: status.allocation.verified_distinct_changes,
      progress_extension_enabled: status.allocation.progress_extension_enabled
    },
    token_breakdown: status.token_breakdown,
    cost_estimate: cost,
    missing_usage_calls: status.missing_usage_calls,
    checkpoint_recommended: status.checkpoint_recommended,
    approaching_limits: status.approaching_limits,
    token_runway: status.token_runway, tail_advice:status.tail_advice,
    guidance: status.checkpoint_recommended && ((status.token_runway?.estimated_calls_remaining ?? Infinity)<=2
      || (status.resources.active_execution_ms.remaining ?? Infinity) <= 30_000
      || (status.resources.operations.remaining ?? Infinity) <= 2)
      ? "Reserve the remaining allowance for necessary checks, requested save and final handoff. Stop optional checks now. Preserve completed work and report specific gaps without claiming unfinished work. Do not repeat edits."
      : status.guidance
  };
}
