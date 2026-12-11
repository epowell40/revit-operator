import {advisoryTailAdvice} from './advisory_read_pacing.js';
import { assignmentWorkAllowanceV2, defaultAssignmentWorkBudgetV2 } from "../domain/assignment-kernel/effective_work_budget.js";
export { assignmentWorkAllowanceV2, defaultAssignmentWorkBudgetV2 } from "../domain/assignment-kernel/effective_work_budget.js";
import type { AssignmentSnapshotV2, AssignmentProgressBudgetV2 } from "../domain/assignment-kernel/index.js";
import { assignmentActiveExecutionTimeMsV2 } from "../domain/assignment-kernel/progress/execution_time.js";
import {providerTokenRunway} from './provider_token_runway.js';
import { ordinaryInputTokens, standardProviderTextTokenCostUsd, validTokenCount, PROVIDER_TOKEN_PRICING_SNAPSHOT } from "../provider_token_cost.js";

/** Resource telemetry, not permission to extend a lease or certify a result.
 * Cached tokens remain in the host's total-token ledger. */
export function assignmentWorkBudgetStatusV2(snapshot: AssignmentSnapshotV2, ordinary: AssignmentProgressBudgetV2, now: string) {
  const budget = defaultAssignmentWorkBudgetV2(snapshot, ordinary);
  const calls = Object.values(snapshot.provider_calls);
  const tokens = calls.reduce((sum, call) => sum + (call.usage?.total_tokens ?? 0), 0);
  const cached = calls.reduce((sum, call) => sum + (call.usage?.cached_input_tokens ?? 0), 0);
  // A missing category is unknown, not free. Cached input is a subset of input;
  // reporting it twice as additional tokens would overstate both usage and cost.
  const completeSum = (values: (number | null | undefined)[]) => values.every(validTokenCount)
    ? values.reduce<number>((sum, value) => sum + value!, 0) : null;
  const input = completeSum(calls.map(call => call.usage?.input_tokens));
  const output = completeSum(calls.map(call => call.usage?.output_tokens));
  const cachedInput = completeSum(calls.map(call => call.usage?.cached_input_tokens));
  const cacheWriteInput = completeSum(calls.map(call => call.usage?.cache_write_input_tokens));
  const uncachedInput = completeSum(calls.map(call => ordinaryInputTokens(call.usage ?? {})));
  const prices = calls.map(call => standardProviderTextTokenCostUsd(call.model, call.usage ?? {}));
  const priced = prices.filter((value): value is number => value !== null);
  const costComplete = calls.length > 0 && priced.length === calls.length;
  const meter = (used: number, limit: number) => ({ used: Number.isFinite(used) ? used : null, limit,
    remaining: Number.isFinite(used) ? Math.max(0, limit - used) : null });
  const resources = {
    provider_calls: meter(calls.length, budget.max_provider_calls),
    total_tokens: meter(tokens, budget.max_total_tokens),
    operations: meter(Object.keys(snapshot.operations).length, budget.max_operations),
    active_execution_ms: meter(assignmentActiveExecutionTimeMsV2(snapshot, now), budget.max_wall_clock_ms)
  };
  // An explicit renewal is a bounded new window, not a reset of lifetime usage.
  // Warn when its reserve is reached; a large retained history must not make a
  // completely fresh window look exhausted (or admit a premature handoff).
  // Ordinary follow-ups/Resume do not create a new window. This projection
  // changes no allocation, admission limit, usage receipt or completion proof.
  const renewal = snapshot.user_followup_allocation?.resource_renewal;
  const request = renewal?.request;
  const bounded = (n: unknown, max: number): n is number => Number.isSafeInteger(n) && Number(n)>0 && Number(n)<=max;
  const renewedWindow = renewal && typeof renewal.command_id==='string' && renewal.command_id.length>0
    && Number.isFinite(Date.parse(renewal.authorized_at))
    && Date.parse(renewal.authorized_at)>=Date.parse(snapshot.spec.created_at)
    && Date.parse(renewal.authorized_at)<=Date.parse(now)
    && request && bounded(request.provider_calls,64) && bounded(request.total_tokens,16_000_000)
    && bounded(renewal.ceilings?.max_provider_calls,2048) && renewal.ceilings.max_provider_calls>=budget.max_provider_calls
    && bounded(renewal.ceilings?.max_total_tokens,256_000_000) && renewal.ceilings.max_total_tokens>=budget.max_total_tokens
    && calls.every(call=>validTokenCount(call.usage?.total_tokens)) ? request : undefined;
  const near = Object.entries(resources).filter(([key,value]) => {
    const timeWindow=renewedWindow && bounded(renewedWindow.active_execution_ms,1_800_000)
      && bounded(renewal?.ceilings.max_wall_clock_ms,28_800_000)
      && renewal!.ceilings.max_wall_clock_ms!>=budget.max_wall_clock_ms ? renewedWindow.active_execution_ms : undefined;
    const window = key==='active_execution_ms' ? timeWindow
      : renewedWindow && (key==='provider_calls'||key==='total_tokens') ? renewedWindow[key] : undefined;
    return value.used===null || (window===undefined ? value.used>=value.limit*.75
      : value.remaining!<=Math.min(value.limit,window)*.25);
  }).map(([key])=>key);
  const allowance=assignmentWorkAllowanceV2(snapshot);
  return { resources, cached_input_tokens: cached, tail_advice:advisoryTailAdvice(snapshot),
    token_runway:providerTokenRunway(calls,snapshot.current_binding,resources.total_tokens.remaining,now),
    allocation: { source_work_allowance: snapshot.spec.execution_policy?.source_work_allowance ?? null,
      ...(allowance.source_required_plan?{source_required_plan:{
        basis:'Immutable exact intake requires a durable work plan, with a retained edit batch and dependent inspection; one bounded planning window, not checked work or completion.'}}:{}),
      ...(allowance.source_planning_units===undefined?{}:{native_source_planning:{
        mode:'native_inventory_planning_v1',units:allowance.source_planning_units,items:allowance.source_planning_items,
        basis:'Largest complete exact-bound retained native source census; bounded planning only, not checked work or completion'}}),
      verified_distinct_changes: allowance.verified_changes,
      ...(allowance.verified_targets === undefined ? {} : {
        verified_distinct_targets: allowance.verified_targets,
        earned_credit_unit: allowance.observed_targets===undefined?'distinct_verified_targets_v1':'distinct_observed_physical_targets_v1' }),
      ...(allowance.observed_targets===undefined?{}:{observed_distinct_physical_targets:allowance.observed_targets,
        continuation_distinct_targets:allowance.resource_targets}),
      progress_extension_enabled: Boolean(snapshot.spec.execution_policy?.progress_allowance),
      ...(snapshot.user_followup_allocation ? {authenticated_user_followup:snapshot.user_followup_allocation,
        followup_basis:snapshot.user_followup_allocation.resource_renewal
          ? 'Explicit authenticated bounded resource renewal at a settled checkpoint; original policy, cumulative usage, task and native permissions remain retained. This is authorization for more work, not verified progress.'
          : 'Explicit saved user direction at a settled checkpoint; bounded by frozen resource ceilings. Not verified progress; cumulative usage is preserved.'} : {}),
      basis: allowance.observed_targets!==undefined
        ? 'Fresh native physical observations after committed changes earn bounded continuation fuel, not intent verification, preservation or task completion. Distinct targets only; cumulative usage and hard ceilings remain.'
        : allowance.verified_targets === undefined
        ? "Creation-time source workload plus distinct committed native edits with recognized readback; no agent completion claims."
        : "Creation-time source workload plus distinct principal targets checked after native commit; repeated targets and collateral earn no credit. No agent completion claims." },
    token_breakdown: { input_tokens: input, cached_input_tokens: cachedInput, cache_write_input_tokens: cacheWriteInput,
      uncached_input_tokens: uncachedInput, output_tokens: output,
      input_includes_cached: true, input_includes_cache_write: true, cost_estimate_available: costComplete },
    cost_estimate: { basis: "standard_text_token_list_price_equivalent", currency: "USD",
      status: costComplete ? "complete" : priced.length ? "partial" : "unavailable",
      total_usd: costComplete ? priced.reduce((sum, price) => sum + price, 0) : null,
      known_subtotal_usd: priced.length ? priced.reduce((sum, price) => sum + price, 0) : null,
      priced_calls: priced.length, unpriced_calls: calls.length - priced.length,
      pricing_snapshot: PROVIDER_TOKEN_PRICING_SNAPSHOT,
      limitations: "Not an invoice or service-tier confirmation. Excludes tax and tool fees. Missing usage or model rates remain unknown. This projection does not change the frozen budget." },
    missing_usage_calls: calls.filter(call => !call.usage).length,
    checkpoint_recommended: near.length > 0, approaching_limits: near,
    guidance: near.length ? "Retain completed operation IDs, remaining items and questions now. This checkpoint warning is not an instruction to stop: check the current remaining resources and continue ready independent work when the next bounded batch, its verification, final save and handoff fit. Recheck after each useful batch; "
      +(allowance.observed_targets===undefined
        ? "complete native source inventory may unlock a frozen bounded planning allocation, while only host-recognized verified edits earn progress credit. "
        : "this task explicitly allows fresh native physical readback after committed changes to earn continuation fuel. Use current native reads after a useful batch; code success, text claims, old evidence and repeated targets alone earn none. This does not verify intent, preservation or completion. ")
      +"If the remaining resources cannot support another useful batch, finish verification and save an honest handoff. Cached tokens count toward the limit. Never reset usage, exceed a hard limit or retry uncertain edits."
      : "Complete and verify useful batches; retain their operation IDs and remaining work as you go." };
}


export function absoluteAssignmentWorkCallLimitV2(snapshot: AssignmentSnapshotV2): number {
  const allowance = assignmentWorkAllowanceV2(snapshot);
  return allowance.broad ? allowance.provider_calls : 64;
}
