import { advisoryVerificationV2 } from "./execution_policy.js";
import { verifiedNativeWorkTargetIdentitiesV2 } from "./verified_work_targets.js";
import type { AssignmentSnapshotV2 } from "./snapshot.js";
import { appliedOperationHasVerifiedPostconditionV2 } from "./outcome.js";
import { sameAssignmentBindingV2 } from "./identity.js";
import { kernelAssertV2 } from "./errors.js";
import {selectDesktopPdfArtifact} from './desktop_pdf_save.js';

/** An interpreted obligation, never permission to save or assert a host fact. */
export type WorkPlanArtifactV2 = Readonly<{role:'checked-markup';source_sha256:string}>;

export type AssignmentWorkPlanItemV2 = Readonly<{
  item_id: string; description: string; source_basis: string; declared_at: string;
  kind?: "edit" | "inspection"; depends_on?: readonly string[]; inspection?: WorkPlanInspectionV2;
  artifact?: WorkPlanArtifactV2;
  operation_ids: readonly string[]; completed_at?: string;
  location_history?: readonly import('./work_plan_location.js').WorkPlanLocationRecordV2[];
  deferrals?: readonly { reason: string; deferred_at: string; prior_claim_count?: number; resumed_at?: string; resume_reason?: string }[];
}>;
export type AssignmentWorkPlanV2 = Readonly<{
  schema: "revit-operator.assignment-work-plan/v2";
  items: readonly AssignmentWorkPlanItemV2[]; assumptions: readonly string[];
}>;
export type WorkPlanInspectionV2 = Readonly<{ observation_ids: readonly string[]; target_ids: readonly string[] }>;
export type WorkPlanDeclarationV2 = Readonly<{
  items: readonly { item_id: string; description: string; source_basis: string; kind?: "edit" | "inspection"; depends_on?: readonly string[];artifact?:WorkPlanArtifactV2 }[];
  assumptions: readonly string[];
}>;
const validText = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length > 0
  && new TextEncoder().encode(v).byteLength <= max && !/[\u0000-\u0008]/.test(v);

/** Scope is a model interpretation. Completion needs host-verified operations;
 * existing scope is append-only and cannot silently disappear after a restart. */
export function declareWorkPlanV2(snapshot: AssignmentSnapshotV2, declaration: WorkPlanDeclarationV2, occurredAt: string): AssignmentWorkPlanV2 {
  kernelAssertV2(snapshot.spec.requested_effect === "apply", "work_plan_effect_unsupported", "This work plan tracks model edits.");
  kernelAssertV2(Array.isArray(declaration.items) && declaration.items.length > 0 && declaration.items.length <= 128
    && Array.isArray(declaration.assumptions) && declaration.assumptions.length <= 16
    && declaration.assumptions.every(value => validText(value, 800)), "work_plan_invalid", "Provide bounded scope items and assumptions.");
  const prior = snapshot.work_plan?.items ?? [];
  kernelAssertV2(advisoryVerificationV2(snapshot) || prior.length > 0 || !Object.values(snapshot.operations).some(op => op.requested_effect === "apply" && op.dispatch_state !== "not_dispatched"),
    "work_plan_after_apply", "Declare the drawing scope before its first edit.");
  const ids = new Set(prior.map(item => item.item_id));
  const added = declaration.items.map(item => {
    kernelAssertV2(item && typeof item.item_id === "string" && /^[a-z][a-z0-9_-]{0,79}$/.test(item.item_id)
      && Object.keys(item).every(key=>['item_id','description','source_basis','kind','depends_on','artifact'].includes(key))
      && validText(item.description, 800) && validText(item.source_basis, 800) && !ids.has(item.item_id),
      "work_plan_item_invalid", "Use unique stable item IDs and source descriptions; existing items cannot be replaced or removed.");
    kernelAssertV2(item.kind === undefined || item.kind === "edit" || item.kind === "inspection", "work_plan_kind_invalid", "Use edit or inspection.");
    kernelAssertV2(item.artifact===undefined || item.kind!=='inspection' && item.artifact?.role==='checked-markup'
      && /^[a-f0-9]{64}$/.test(item.artifact.source_sha256)
      && Object.keys(item.artifact).every(key=>['role','source_sha256'].includes(key)),
      'work_plan_artifact_invalid','A checked-markup obligation names the exact input PDF hash; it grants no save authority.');
    kernelAssertV2(item.kind === "inspection" ? advisoryVerificationV2(snapshot) && item.depends_on === undefined
      || Array.isArray(item.depends_on) && item.depends_on.length > 0 && item.depends_on.length <= 128
      && new Set(item.depends_on).size === item.depends_on.length && item.depends_on.every((id:string) => [...prior, ...declaration.items].some(p => p.item_id === id && p.kind !== "inspection"))
      : item.depends_on === undefined || Array.isArray(item.depends_on) && item.depends_on.length > 0 && item.depends_on.length <= 128
        && new Set(item.depends_on).size === item.depends_on.length && item.depends_on.every((id: string) => id !== item.item_id && [...prior, ...declaration.items].some(p => p.item_id === id)),
      "work_plan_dependencies_invalid", "Inspections must name edit items unless they are independent advisory reads; other dependencies must name existing distinct prerequisites.");
    ids.add(item.item_id);
    return { ...item, declared_at: occurredAt, operation_ids: [] };
  });
  const graph = new Map([...prior, ...added].map(item => [item.item_id, item.depends_on ?? []]));
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (id: string): void => {
    kernelAssertV2(!visiting.has(id), "work_plan_dependency_cycle", "Dependencies must form an acyclic work order.");
    if (visited.has(id)) return;
    visiting.add(id); for (const dependency of graph.get(id) ?? []) visit(dependency);
    visiting.delete(id); visited.add(id);
  };
  for (const id of graph.keys()) visit(id);
  const minimumItems = snapshot.spec.work_plan_min_items === 1 ? 1 : 2;
  kernelAssertV2(ids.size <= 128 && (advisoryVerificationV2(snapshot) || !snapshot.spec.work_plan_required || prior.length > 0 || added.length >= minimumItems),
    "work_plan_scope_incomplete", `Retain the full requested scope in at least ${minimumItems} independently verifiable work item(s).`);
  const assumptions = [...new Set([...(snapshot.work_plan?.assumptions ?? []), ...declaration.assumptions])];
  kernelAssertV2(assumptions.length <= 32, "work_plan_assumption_limit", "Retain existing assumptions; the plan has reached its bounded assumption limit.");
  return { schema: "revit-operator.assignment-work-plan/v2", items: [...prior, ...added], assumptions };
}

export function completeWorkPlanItemV2(snapshot: AssignmentSnapshotV2, itemId: string, operationIds: readonly string[], occurredAt: string, inspection?: WorkPlanInspectionV2): AssignmentWorkPlanV2 {
  const plan = snapshot.work_plan, item = plan?.items.find(candidate => candidate.item_id === itemId);
  kernelAssertV2(Boolean(plan && item && (!item.completed_at || item.kind === "inspection" && !inspectionIsCurrentV2(snapshot, item)
    || item.artifact && workPlanItemPendingV2(snapshot,item))), "work_plan_item_not_pending", "Complete an existing unfinished work item.");
  kernelAssertV2(!workPlanItemDeferredV2(item!) && (item!.kind === "inspection" || (item!.depends_on ?? []).every(id => {
    const dependency = plan!.items.find(p => p.item_id === id);
    return dependency?.completed_at && !workPlanItemDeferredV2(dependency)
      && (dependency.kind === "inspection" ? inspectionIsCurrentV2(snapshot, dependency)
        : dependency.operation_ids.every(op => appliedOperationHasVerifiedPostconditionV2(snapshot, op)));
  })), "work_plan_prerequisite_pending", "Resume the item and finish its prerequisites before completing it.");
  kernelAssertV2(Array.isArray(operationIds) && operationIds.length > 0 && operationIds.length <= 128
    && new Set(operationIds).size === operationIds.length, "work_plan_proof_missing", "Cite every applied operation for this item.");
  if (item!.kind === "inspection") {
    const completed = { ...item!, operation_ids: [...operationIds].sort(), completed_at: occurredAt, inspection };
    kernelAssertV2(inspectionIsCurrentV2(snapshot, completed), "work_plan_inspection_unverified", "Inspect every dependent target after the latest edit using fresh complete native element summaries, loaded-family content, connector reads, paired copied-view-detailing verification or the paired accepted saved/exported-file verification. Artifact proof covers only the exact saved paths; it cannot replace model inspection. Do not repeat edits. This records inspection coverage, not an engineering pass.");
    return { ...plan!, items: plan!.items.map(candidate => candidate.item_id === itemId ? completed : candidate) };
  }
  kernelAssertV2(!inspection, "work_plan_edit_inspection_invalid", "Read-only inspection cannot complete an edit item.");
  kernelAssertV2(!item!.artifact || operationIds.length===1 && artifactMatchesV2(snapshot,item!,operationIds[0]),
    'work_plan_artifact_unverified','The required checked markup needs its exact current save and independent reopened readback, not a filename or checklist claim.');
  const used = new Set(plan!.items.filter(candidate=>candidate.item_id!==itemId).flatMap(candidate => [...candidate.operation_ids]));
  for (const operationId of operationIds) {
    const operation = snapshot.operations[operationId];
    kernelAssertV2(!operation || Date.parse(operation.opened_at) >= Date.parse(item!.declared_at),
      "work_plan_operation_predates_item", "This edit occurred before the item was declared. Credit an earlier declared matching item; do not repeat the edit.");
    kernelAssertV2(operation && !used.has(operationId) && sameAssignmentBindingV2(operation.binding, snapshot.current_binding)
      && operation.requested_effect === "apply" && operation.persistent_effect === "applied" && operation.settlement_state === "settled"
      && appliedOperationHasVerifiedPostconditionV2(snapshot, operationId),
      "work_plan_operation_unverified", operation?.requested_effect === "read"
        ? `Operation ${operationId} is read-only. For edit item ${itemId}, cite only the existing applied edit IDs from available_verified_operations; their accepted native verification reads are already associated. Read IDs belong to an inspection item. Do not repeat the edit to correct this proof submission.`
        : "Each item needs distinct current independently verified work performed after its declaration. Use available_verified_operations for edit IDs; keep verification read IDs in inspection items. Do not repeat an applied or uncertain edit to obtain another ID.");
  }
  return { ...plan!, items: plan!.items.map(candidate => candidate.item_id !== itemId ? candidate
    : { ...candidate, operation_ids: [...operationIds].sort(), completed_at: occurredAt }) };
}

export function workPlanItemDeferredV2(item: AssignmentWorkPlanItemV2): boolean {
  const latest = item.deferrals?.at(-1);
  return Boolean(latest && !latest.resumed_at);
}

/** Deferral records a question/blocker, never completion or cleared effects. */
export function deferWorkPlanItemV2(snapshot: AssignmentSnapshotV2, itemId: string, action: "defer" | "resume_item", reason: string, at: string): AssignmentWorkPlanV2 {
  const plan=snapshot.work_plan, item=plan?.items.find(p=>p.item_id===itemId);
  kernelAssertV2(item && !item.completed_at && validText(reason,800), "work_plan_deferral_invalid", "Name an unfinished item and a specific reason or question.");
  const history=[...(item.deferrals ?? [])];
  kernelAssertV2(action === "defer" ? !workPlanItemDeferredV2(item) && history.length < 16 : workPlanItemDeferredV2(item),
    "work_plan_deferral_state", "Defer a ready item or resume a deferred one; retain its history.");
  if(action === "defer") history.push({reason,deferred_at:at,prior_claim_count:(snapshot.work_plan_claims ?? []).filter(claim=>claim.item_id===itemId).length});
  else history[history.length-1]={...history.at(-1)!,resumed_at:at,resume_reason:reason};
  return {...plan!,items:plan!.items.map(p=>p.item_id===itemId?{...p,deferrals:history}:p)};
}

export function inspectionIsCurrentV2(snapshot: AssignmentSnapshotV2, item: AssignmentWorkPlanItemV2): boolean {
  if (item.kind !== "inspection" || !item.completed_at || !item.inspection || !item.depends_on?.length || !item.operation_ids.length) return false;
  const dependencies = item.depends_on.map(id => snapshot.work_plan?.items.find(p => p.item_id === id));
  if (dependencies.some(p => !p || workPlanItemDeferredV2(p) || p.kind === "inspection" || !p.completed_at || !p.operation_ids.length || p.operation_ids.some(id => !appliedOperationHasVerifiedPostconditionV2(snapshot,id)))) return false;
  const expected = dependencies.flatMap(p => p!.operation_ids.flatMap(id => verifiedNativeWorkTargetIdentitiesV2(snapshot,id)));
  if (!expected.length || expected.some(id => !item.inspection!.target_ids.includes(id))) return false;
  const lastEdit = Math.max(Date.parse(item.declared_at), ...Object.values(snapshot.operations).filter(op => op.persistent_effect === "applied").map(op => Date.parse(op.result?.completed_at ?? "")));
  return Number.isFinite(lastEdit) && item.operation_ids.every(id => {
    const op = snapshot.operations[id], result = op?.result;
    return op?.requested_effect === "read" && op.persistent_effect === "none" && op.settlement_state === "settled"
      && result?.authority === "native-host" && result.status === "succeeded" && result.dispatch_state === "dispatched"
      && Date.parse(op.opened_at) > lastEdit
      && sameAssignmentBindingV2(op.binding,snapshot.current_binding) && sameAssignmentBindingV2(result.binding,snapshot.current_binding)
      && item.inspection!.observation_ids.some(oid => op.observation_ids.includes(oid) && snapshot.observations[oid]?.authority === "native-host"
        && snapshot.observations[oid]?.raw_payload_hash === result.raw_payload_hash && sameAssignmentBindingV2(snapshot.observations[oid]!.binding,snapshot.current_binding));
  });
}

function artifactMatchesV2(snapshot:AssignmentSnapshotV2,item:AssignmentWorkPlanItemV2,id:string):boolean {
  const proof=selectDesktopPdfArtifact(snapshot,id);
  return Boolean(item.artifact && proof?.save.intent.artifact_role===item.artifact.role
    && proof.save.intent.source_sha256===item.artifact.source_sha256);
}

export function workPlanItemPendingV2(snapshot: AssignmentSnapshotV2, item: AssignmentWorkPlanItemV2): boolean {
  return !item.completed_at || (item.kind === "inspection" ? !inspectionIsCurrentV2(snapshot,item)
    : item.operation_ids.some(id => !appliedOperationHasVerifiedPostconditionV2(snapshot,id)))
    || Boolean(item.artifact && (item.operation_ids.length!==1 || !artifactMatchesV2(snapshot,item,item.operation_ids[0])));
}

/** Required artifact proof also applies when geometry work uses advisory claims. */
export function pendingWorkPlanArtifactsV2(snapshot:AssignmentSnapshotV2):readonly AssignmentWorkPlanItemV2[] {
  return snapshot.work_plan?.items.filter(item=>item.artifact && workPlanItemPendingV2(snapshot,item))??[];
}

/** A non-success stopping condition, never a completed scope or supplied answer.
 * Dependency-waiting items must themselves be dispositioned; an empty ready
 * queue alone cannot terminate a task with unattempted independent work. */
export function allRemainingWorkPlanItemsDeferredV2(snapshot: AssignmentSnapshotV2): boolean {
  const pending = snapshot.work_plan?.items.filter(item => workPlanItemPendingV2(snapshot,item)) ?? [];
  return pending.length > 0 && pending.every(workPlanItemDeferredV2);
}

export function workPlanPendingV2(snapshot: AssignmentSnapshotV2): boolean {
  return Boolean(snapshot.spec.work_plan_required && !snapshot.work_plan
    || snapshot.work_plan?.items.some(item => workPlanItemPendingV2(snapshot,item)));
}
