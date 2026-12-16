# Model comparison and context efficiency

## GPT-6.3 Astra in Operator

Reviewed December 15, 2026. The primary agent starts with `gpt-6.3-astra`
and Balanced (`medium`) when no model or effort has been configured. Retain
operator selections, valid deployment settings and the other supported models.
A model's presence in the selector does not establish provider access.
An unavailable model should produce a clear error. Never silently change
providers to make a comparison succeed.

The model used to interpret intake, align a redline, transcribe speech or run an
isolated benchmark may differ from the primary agent. Check the actual route,
model and usage receipts when attributing a result. The September comparison
of Sol 5.6, Luna 5.6 and Astra 6 was a separate experiment. Preserve its
original pinned inputs, settings and historical prices for replay.

### Choose an operating mode

- Start with Balanced for mixed Revit work. Compare fixed efforts on the same
  assignments. The [model page](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
  lists `low`, `medium`, `high`, `xhigh` and `max`. A saved Desktop
  preference of None becomes Low on a model that requires reasoning. Reject unsupported
  explicit API requests. Keep the model and effort visible through a handoff.
- Leave the primary service tier at the project default unless the operator
  explicitly chooses a speed tier. The [migration guide](https://developers.openai.com/api/docs/guides/latest-model?model=gpt-6.3-astra)
  excludes Pro and Ultrafast. The legacy OpenAI route accepts explicit Fast.
  Verify effective service and account pricing separately.
- Operator's own long-task continuation and the API's
  [persistent reasoning beta](https://developers.openai.com/api/docs/guides/persistent-reasoning)
  serve different purposes. Keep the latter in controlled comparisons.
  It has a clock, a provider deadline and special replay requirements. It
  cannot be requested by setting a larger effort. Neither a deadline nor
  a fresh context extends the host's spending, tool or approval limits.

### Keep the assignment and authority explicit

1. Start with the existing task, schemas and tool contracts. Compare one
   change at a time. Provide relevant project criteria and examples for the
   active work. Keep construction and export procedures out of a plain
   inspection. A document, link or element name can supply evidence, never
   additional permission.
2. Separate a failed technique from a denied action. A different supported
   technique can resolve a technical failure when the state is known. A
   denial applies to the same action across tools. Pause, required review and
   uncertain edits stay with the host. Reconcile unknown effects before
   continuing. This distinction matters for the warning evaluations in the
   [system card](https://deploymentsafety.openai.com/gpt-6-3-astra).
3. Reconsider a challenged conclusion against the evidence. Keep the
   requested outcome. Ask before changing the deliverable. Finish independent
   work and report any precise dependency that still blocks a portion.
4. Verify the requested change from current evidence. For geometry and
   presentation, inspect the relevant model view. For a parameter, read
   the element back. Reuse verified results until something material changes.
   End the task once the requested checks pass. Each extra check should
   resolve an open decision.
5. When progress is visible, use short updates for findings and changes in
   direction. Do not make a tool call solely to report progress. Match a
   deliverable to its intended reader. Group repeated problems by cause and
   retain the individual records for inspection.

### Transport and cost

Preserve message phases, reasoning items, tool calls and their matching
outputs across turns as described in the
[Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create).
The SDK's combined text can contain commentary. Keep partial text as evidence
and reject unfinished messages or calls before executing the batch. Parse
decisions only from the completed answer. Respect the active storage policy
and keep developer content separate from model data and user-supplied files.

Standard short-context list prices per million tokens at review time were
$8 for uncached input, $0.40 for cached input, $10 for default cache writes
and $40 for output. Above 272,000 input tokens, use the long-context rates
for the whole request. Fast pricing doubles the corresponding Standard
rates. Check the [current rates](https://developers.openai.com/api/docs/models/gpt-6.3-astra)
before budgeting. Token estimates exclude separate service fees. Retain
receipts for failed and incomplete work.

For an eligible host-managed Responses history, place stable instructions
in one leading developer message. Leave existing system or developer
messages, provider-managed continuations and their order alone. Never
promote a user message, markup or tool result into privileged instructions.
Measure actual cache counters and latency. Keep direct Responses results
separate from the pinned Codex app-server benchmark. Verify model support
and receipt coverage on each runtime before comparing them.

## Cache and compaction policy

[Prompt caching guidance](https://developers.openai.com/api/docs/guides/prompt-caching)
requires matching rendered prefixes and eligible breakpoints. Keep instructions
and tool definitions stable, append new conversation items, and measure actual
cache reads and writes. A shared prefix alone does not guarantee reuse between
different tasks. Compaction can reduce cache hits while still lowering total
cost. Do not pad prompts, share task histories across benchmark cases, or add
unsupported cache controls to chase a higher hit rate.

The [app-server reference](https://learn.chatgpt.com/docs/app-server)
documents `thread/compact/start` and `contextCompaction` lifecycle events. Manual
compaction is asynchronous. Do not trigger it during unresolved native work or
replace the canonical assignment ledger with a generated summary.

## Repository mechanisms and audit findings

- `codex_thread_lifecycle.ts` persists and resumes a session's thread. A loaded
  thread is reused rather than recreated for every continuation. Missing threads
  are recorded explicitly before replacement.
- `codex_brain.ts` keeps changing environment summaries in per-turn input rather
  than duplicating them in base instructions. A regression changes recorded
  environment failures and verifies the base prefix remains identical. Audit
  changing reference-library content and tool ordering before assuming prefix
  stability across restarts or different tasks. Installed cache improvement
  still needs measurement; a source-level stability check is not a savings claim.
- `evidence/model_context_budget.ts` bounds projections to 8 KiB per item and
  32 KiB per request by default. Full evidence remains stored with focused
  retrieval. These byte limits are not the Codex context-compaction threshold.
- `codex_dynamic_result_adapter.ts` preserves focused evidence retrieval and
  error details. Compaction must retain truncation markers; a shortened result
  cannot prove absence or full inventory coverage.
- `model_call_telemetry.ts` retains provider cache-read/write and reasoning usage.
  The benchmark summary now reports cache-write totals, measured read fraction,
  missing/invalid counters, peak input and long-context calls. Missing counters
  leave cost incomplete rather than silently becoming zero.
- `codex_turn_model_telemetry.ts` records completed compactions for the observed
  turn with duplicate protection. These events are diagnostics, not proof of a
  completed edit or an additional provider call. Manual compactions outside an
  observed turn are not included by this observer.

## Qualification still required

Measure fresh targeted tasks before and after changes: provider calls, total
input, cache reads/writes, output/reasoning, repeated discovery, compaction
events, retained-evidence retrieval and verified work. Include failed work in
cost totals. Preserve nulls when counters are absent. Keep list-price estimates
separate from account billing and tools/services charged separately.

Exercise a long task across actual compaction and controller restart, checking
that target identities, requested values, outstanding verification, user answers
and unknown effects survive without duplicate edits. Check fresh-task isolation
separately from within-task cache reuse. Do not lower the compaction threshold
or increase context length without measured cost and completion evidence.

Before Astra's full run, inspect the exact runtime-visible skills and instruction
bundle, verify actual model selection on a small case, and retain that bundle's
hash. Documentation review does not establish model access, live compatibility,
cost savings, or readiness of the complete benchmark.

The workstation's read-only `model/list` check on Codex CLI 0.149.0 on
2026-09-07 listed Sol/medium and Luna/max but did not list Astra. Resolve
supported runtime availability before a paid Astra turn. Do not enable an
unreviewed compatibility override or treat model documentation as access proof.

Request coverage is separate from receipt integrity. The Sidecar records each
Codex delegation attempt before transport, and the backend returns a bound
provider-turn record on normal and interrupted completion. The benchmark retains
coverage across clarification turns and requires matching raw response IDs and
turn IDs. Missing or contradictory turn records make comparison and total-cost
accounting incomplete; previously observed cost is retained separately. Old
traces lacking these records do not acquire completeness during rescoring.

This detects missing whole turns and missing declared receipts. It cannot prove
that the provider runtime emitted every internal response event. In particular,
a resumed or compacted turn with no raw receipts remains unqualified even when
cumulative usage snapshots exist. These snapshots are diagnostics, never
synthetic response receipts, summed billable usage, or a zero-cost claim. This
coverage currently qualifies the direct Codex delegation lane; it does not
establish equivalent request coverage for other provider execution lanes.
