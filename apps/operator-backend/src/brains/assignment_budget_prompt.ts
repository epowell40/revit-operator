import type { assignmentWorkBudgetStatusV2 } from "../assignments/assignment_work_allowance_v2.js";

type Budget=ReturnType<typeof assignmentWorkBudgetStatusV2>;

// A growing prompt can leave one turn well before a percentage alarm.
// Includes the turn about to start. This only prioritizes work, and never
// changes the allowance, grants a tool or marks an edit checked.
export function handoffPacing(status:Budget){
  const runway=status.token_runway;
  const estimate=runway && runway.sample_count>=2 && !status.missing_usage_calls &&
    runway.basis==="largest_of_last_eight_completed_calls" && runway.advisory_only &&
    Number.isSafeInteger(runway.estimated_calls_remaining) && runway.estimated_calls_remaining>=0
      ? runway.estimated_calls_remaining : Infinity;
  const calls=status.resources.provider_calls?.remaining;
  const turns=Math.min(estimate,calls!=null && Number.isSafeInteger(calls) && calls>=0 ? calls : Infinity);
  if(turns<=1)return "handoff";
  if(turns<=2)return "verify";
  if(turns<=4)return "prioritize";
  return undefined;
}

/** Provider-only projection. Full source allocation, pricing and cost records
 * remain in the host ledger/UI; repeated tool context needs current work limits. */
export function assignmentBudgetForPrompt(status: ReturnType<typeof assignmentWorkBudgetStatusV2>) {
  const { pricing_snapshot: _pricing, limitations: _limitations, ...cost } = status.cost_estimate;
  const pace=handoffPacing(status);
  const urgent=status.checkpoint_recommended && ((status.token_runway?.estimated_calls_remaining ?? Infinity)<=2
      || (status.resources.active_execution_ms.remaining ?? Infinity) <= 30_000
      || (status.resources.operations.remaining ?? Infinity) <= 2);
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
    guidance: pace==="handoff"
      ? "This may be the last response that fits. Stop optional checks and new edits. Give the user a concise handoff now with completed changes, evidence, remaining work, holds and save status. Respect pending interactions, safety and required checks. State what is unverified or unsaved if it cannot fit. Never repeat an uncertain edit."
      : urgent || pace==="verify"
      ? "Reserve the remaining allowance for necessary checks, requested save and final handoff. Stop optional checks now. Preserve completed work and report specific gaps without claiming unfinished work. Do not repeat edits."
      : pace==="prioritize"
      ? "Only a few calls may fit, including this one. Reserve a focused readback and the final user response, plus a save if requested. Prioritize the most useful ready work that fits. Record specific holds and remaining scope. Skip repeated discovery or near-identical images. Respect all limits and unresolved effects."
      : status.guidance
  };
}
