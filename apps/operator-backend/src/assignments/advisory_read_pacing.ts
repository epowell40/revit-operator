import {workPlanItemDeferredV2,workPlanItemPendingV2} from '../domain/assignment-kernel/work_plan.js';

import type {AssignmentSnapshotV2} from '../domain/assignment-kernel/snapshot.js';
import type {OperationV2} from '../domain/assignment-kernel/operation.js';
import {canonicalJsonV2} from '../domain/assignment-kernel/canonical.js';
import {advisoryVerificationV2} from '../domain/assignment-kernel/execution_policy.js';
import {sameAssignmentBindingV2} from '../domain/assignment-kernel/identity.js';

function sinceResume(s:AssignmentSnapshotV2, op:OperationV2) {
  return [s.execution_control?.changed_at,s.user_followup_allocation?.allocated_at]
    .every(at=>!at || Date.parse(op.opened_at)>Date.parse(at));
}

function exploratory(op:OperationV2) {
  return op.requested_effect==='read' && (op.purpose==='discovery'||op.purpose==='evidence_read');
}

function evidenceRequest(op:OperationV2) {
  const {purpose:_reason,...request}=op.input;
  return canonicalJsonV2(request);
}

// Count settled reads of the same request within a short, unchanged model
// interval. Do not treat a large census, elapsed time, or a new page as a stall.
export function repeatedDiscoveryReads(snapshot:AssignmentSnapshotV2, next:OperationV2):number {
  if (!advisoryVerificationV2(snapshot) || snapshot.unresolved_unknown_operation_ids.length
      || snapshot.in_flight_operation_ids.length || !exploratory(next)
      || next.retry_of_operation_id
      || next.verification_of_operation_id || next.parent_operation_id) return 0;
  const identity = (op:OperationV2) => {
    // The explanation for requesting retained evidence does not change the bytes.
    if(op.capability_id==='operator_retrieve_evidence') {
      return canonicalJsonV2([op.capability_id,evidenceRequest(op),op.target]);
    }
    return canonicalJsonV2([op.capability_id,op.input,op.target,op.request_identity??null]);
  };
  const key = identity(next);
  const recent = Object.values(snapshot.operations)
    .filter(op => !op.parent_operation_id && sinceResume(snapshot,op) && sameAssignmentBindingV2(op.binding,next.binding))
    .sort((a,b)=>(b.admitted_assignment_version??0)-(a.admitted_assignment_version??0)).slice(0,8);
  let count=0, hash:string|undefined;
  for(const op of recent) {
    if (op.requested_effect !== 'read' || op.persistent_effect !== 'none'
        || op.settlement_state !== 'settled' || !exploratory(op)) break;
    if (identity(op)!==key) continue;
    const digest=op.result?.raw_payload_hash;
    if (!digest || op.result?.status !== 'succeeded' || !op.observation_ids.length
        || (hash && hash!==digest)) break;
    count++;
    hash=digest;
  }
  return count;
}
export const REPEATED_READ_GUIDANCE = "This check already returned the same evidence repeatedly. Reuse it. Do the next distinct requested item or a necessary check after a change. If only blocked or unsupported items remain, report the useful result now and state the specific gap. Never infer completion from this reminder.";

// Varying a filter or changing inspection tools evades an exact-repeat check.
// This second signal is deliberately advice only. A different read can still
// be necessary for a multi-part deliverable, a required save or a visual review.
function inspectionTail(s: AssignmentSnapshotV2) {
  if (!advisoryVerificationV2(s) || s.spec.requested_effect!=='apply' || s.outcome!=='active'
      || s.execution_control?.state==='paused' || s.completion_proposal || s.progress_blocker
      || s.pending_input_variable_ids?.length || s.pending_review_ids?.length
      || s.unresolved_unknown_operation_ids?.length || s.in_flight_operation_ids?.length
      || s.provider_usage_hold || s.provider_budget_exhausted || !s.current_binding) return;
  let lastEdit=0;
  const roots=Object.values(s.operations).filter(op=>!op.parent_operation_id && sinceResume(s,op) && op.binding
    && sameAssignmentBindingV2(op.binding,s.current_binding));
  for(const op of roots) {
    if(op.settlement_state==='settled' && op.persistent_effect==='applied')
      lastEdit=Math.max(lastEdit,op.settled_assignment_version??0);
  }
  if(!lastEdit)return;
  const tail=roots.filter(op=>(op.admitted_assignment_version??0)>lastEdit && op.settlement_state==='settled');
  if(tail.length<6 || tail.some(op=>op.purpose==='reconciliation'))return;
  return tail;
}

// Ordinary reads on a read-only task have purpose=work. They deliberately
// stay outside the discovery refusal above. Only *advise* after three
// identical cycles of settled, independently retained native results.
function repeatedNativeReadAdvice(s:AssignmentSnapshotV2):string|undefined {
  if(!advisoryVerificationV2(s) || !['read','apply'].includes(s.spec.requested_effect)
    || s.outcome!=='active' || s.terminal || s.execution_control?.state==='paused'
    || s.completion_proposal || s.progress_blocker || s.provider_usage_hold || s.provider_budget_exhausted
    || s.unresolved_unknown_operation_ids?.length || s.in_flight_operation_ids?.length
    || s.pending_input_variable_ids?.length || s.pending_review_ids?.length || !s.current_binding)return;
  const recent=Object.values(s.operations).sort((a,b)=>(b.admitted_assignment_version??0)-(a.admitted_assignment_version??0)).slice(0,12);
  const keys:string[]=[];
  for(const op of recent){
    const result=op.result,signature=op.request_identity?.request_signature;
    if(op.requested_effect!=='read' || !['work','discovery'].includes(op.purpose)
      || op.parent_operation_id || op.retry_of_operation_id || op.verification_of_operation_id
      || op.reconciliation_of_operation_id || op.settlement_state!=='settled' || op.persistent_effect!=='none'
      || !op.admitted_assignment_version || !op.settled_assignment_version || !sinceResume(s,op)
      || s.input_invalidated_operation_ids?.includes(op.operation_id)
      || !op.binding || !sameAssignmentBindingV2(op.binding,s.current_binding)
      || result?.status!=='succeeded' || result.authority!=='native-host' || result.dispatch_state!=='dispatched'
      || result.persistent_effect!=='none' || !result.binding || !sameAssignmentBindingV2(result.binding,s.current_binding)
      || !signature || signature!==result.request_identity?.request_signature || !/^[a-f0-9]{64}$/.test(signature)
      || !/^[a-f0-9]{64}$/.test(result.raw_payload_hash??'')
      || !op.observation_ids.some(id=>{
        const o=s.observations?.[id];
        return o?.authority==='native-host' && o.operation_id===op.operation_id && o.binding
          && sameAssignmentBindingV2(o.binding,s.current_binding) && o.raw_payload_hash===result.raw_payload_hash;
      }))break;
    keys.push(canonicalJsonV2([op.capability_id,signature,op.target,result.raw_payload_hash]));
  }
  for(let period=1;period*3<=keys.length;period++){
    if(keys.slice(period,period*3).every((key,i)=>key===keys[i%period]))
      return 'The same native read sequence returned identical results three times. Reuse current answers. Preserve required checks, monitoring, new pages, changed scope and requested saves. Before another optional read, identify the missing fact that could change the result. Deliver if the requested work and checks are done. Repetition proves neither freshness nor completion.';
  }
}

export function advisoryTailAdvice(s:AssignmentSnapshotV2):string|undefined {
  const tail=inspectionTail(s);
  if(!tail)return repeatedNativeReadAdvice(s);
  const failed=tail.filter(op=>op.result?.status!=='succeeded').length;
  return 'There have been '+tail.length+' operations since the last applied change, including '+failed+' unsuccessful results. '
    +'Stop optional checks. Identify one missing requested outcome that the next action can change. If there is one, do that work now. '
    +'Otherwise deliver the result now with any specific blocker. Preserve requested saves and required checks. Reuse retained results. Do not reopen completed work or infer verification.';
}

// After a sustained inspection tail and an exhausted explicit checklist,
// stop further scouting. Direct work, fresh model reads, verification,
// reconciliation, reporting and recovery remain available. Claims can only
// throttle advisory discovery, never certify completion or grant authority.
export function exhaustedPlanScouting(s:AssignmentSnapshotV2, next:OperationV2):boolean {
  if(!s.work_plan?.items.length || !exploratory(next) || next.retry_of_operation_id
      || next.verification_of_operation_id || next.parent_operation_id)return false;
  const scouting=['revit_search_tools','revit_tool_doc','revit_tool_registry','operator_discover_capabilities'];
  const evidence=next.capability_id==='operator_retrieve_evidence';
  if(!evidence && !scouting.includes(next.capability_id))return false;
  const tail=inspectionTail(s);
  if(!tail || tail.filter(exploratory).length<12)return false;
  if(evidence && !tail.some(op=>op.capability_id===next.capability_id
    && op.result?.status==='succeeded' && op.input.evidenceId===next.input.evidenceId
    && typeof next.input.evidenceId==='string'
    && evidenceRequest(op)===evidenceRequest(next)))return false;
  return s.work_plan.items.every(item=>{
    if(workPlanItemDeferredV2(item)||!workPlanItemPendingV2(s,item))return true;
    if(item.artifact || item.kind==='inspection')return false;
    const last=item.deferrals?.at(-1);
    return s.work_plan_claims?.some(c=>c.item_id===item.item_id
      && (!last || Date.parse(c.claimed_at)>Date.parse(last.resumed_at??last.deferred_at)));
  });
}
