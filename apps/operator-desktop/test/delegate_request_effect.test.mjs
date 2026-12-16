import test from "node:test";
import assert from "node:assert/strict";
process.env.OPERATOR_DESKTOP_NO_LISTEN = "1";
const { computerFunctionToolRequestEffect: classify } = await import("../server.js");

function fixture(effect = "apply") {
  const a = { kernel_version: 2, session_id: "s", goal_id: "a", run_id: "r", generation: 3,
    work_budget: { requested_effect: effect } };
  const binding = { assignment_id: "a", run_id: "r", generation: 3, session_id: "s", principal_id: "local:test" };
  const snapshot = { schema: "revit-operator.assignment-snapshot/v2", assignment_version: 7, current_binding: binding,
    spec: { requested_effect: effect }, provider_call_ids: [], provider_calls: {}, in_flight_provider_call_ids: [] };
  const publication = { schema: "revit-operator.assignment-kernel-publication/v2", assignment_id: "a",
    assignment_version: 7, snapshot, provider_ledger: { schema: "revit-operator.assignment-provider-ledger/v2",
      assignment_id: "a", run_id: "r", generation: 3, call_ids: [], calls: {}, in_flight_call_ids: [] } };
  const result = { session_id: "s", ok: true, rounds: [{action_count: 0, actions: []}],
    durable_assignment_kernel_v2: publication, assignment_snapshot_v2: snapshot };
  return { a, result, publication, snapshot };
}

test("direct native delegation records bound intent independently of completion or dispatch", () => {
  for (const effect of ["apply", "preview", "read"]) {
    const { a, result } = fixture(effect);
    for (const ok of [true, false]) {
      const output = { ...result, ok, request_dispatched: false, outcome_unknown: true };
      const before = JSON.stringify([a, output]);
      assert.equal(classify("delegate_revit_task", output, { mode: "apply" }, a), effect);
      assert.equal(JSON.stringify([a, output]), before);
    }
  }
});

test("delegated helper, absent evidence, or conflicting binding cannot manufacture a read or write", () => {
  const { result } = fixture();
  assert.equal(classify("delegate_revit_task", result, { requested_effect: "read" }), "unknown");
  assert.equal(classify("delegate_revit_task", {ok: true}), "unknown");
  for (const corrupt of [
    f => { f.result.session_id = "other"; },
    f => { f.snapshot.current_binding.run_id = "old"; },
    f => { f.snapshot.current_binding.generation = 2; },
    f => { f.snapshot.current_binding.assignment_id = "other"; },
    f => { f.snapshot.current_binding.session_id = "other"; },
    f => { f.publication.provider_ledger.run_id = "other"; },
    f => { f.a.work_budget.requested_effect = "invalid"; },
    f => { delete f.a.work_budget; },
    f => { f.snapshot.spec.requested_effect = "read"; },
    f => { delete f.snapshot.spec; },
    f => { delete f.result.durable_assignment_kernel_v2; },
    f => { f.result.desktop_helper_return = {ok: true}; }
  ]) {
    const f = fixture();
    corrupt(f);
    assert.equal(classify("delegate_revit_task", f.result, {}, f.a), "unknown");
  }
});

test("legacy turn, native journal and direct action interpretations stay separate", () => {
  const legacy = receipt => classify("delegate_revit_task", {teammate_loop_receipt: receipt});
  assert.equal(legacy({apply_action_id: "a", preview_action_ids: ["p"]}), "apply");
  assert.equal(legacy({turn_kind: "mutation", preview_action_ids: ["p"]}), "preview");
  assert.equal(legacy({turn_kind: "mutation"}), "apply");
  for (const turn_kind of ["navigation", "conversation", "inspection"]) assert.equal(legacy({turn_kind}), "read");
  assert.equal(classify("native__operator_run_dynamic_revit_program", {ok:true}), "unknown");
  assert.equal(classify("revit_action", {request_effect:"apply"}), "apply");
  assert.equal(classify("inspect_revit_context", {}), "read");
});

test("an explicit empty legacy action pair cannot downgrade a V2 assignment or a missing result", () => {
  const check = (receipt, extra = {}, parent = null) =>
    classify("delegate_revit_task", { teammate_loop_receipt: receipt, ...extra }, {}, parent);
  const ledger = { preview_action_ids: [], apply_action_id: null };
  assert.equal(check(ledger), "read");
  for (const incomplete of [{}, {preview_action_ids: []}, {apply_action_id:null},
    {...ledger, turn_kind:"unknown"}, {...ledger, apply_action_id: ""}]) {
    assert.equal(check(incomplete), "unknown");
  }
  assert.equal(check(ledger, {desktop_helper_return:{ok: true}}), "unknown");
  assert.equal(check(ledger, {durable_assignment_kernel_v2:{}}), "unknown");
  const { a, result } = fixture("apply");
  assert.equal(check(ledger, {}, a), "unknown");
  assert.equal(check(ledger, result, a), "apply");
});
