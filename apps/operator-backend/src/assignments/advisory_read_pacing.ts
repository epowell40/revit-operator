import type {AssignmentSnapshotV2} from '../domain/assignment-kernel/snapshot.js';
import type {OperationV2} from '../domain/assignment-kernel/operation.js';
import {canonicalJsonV2} from '../domain/assignment-kernel/canonical.js';
import {advisoryVerificationV2} from '../domain/assignment-kernel/execution_policy.js';
import {sameAssignmentBindingV2} from '../domain/assignment-kernel/identity.js';

// Count settled reads of the same request within a short, unchanged model
// interval. Do not treat a large census, elapsed time, or a new page as a stall.
export function repeatedDiscoveryReads(snapshot:AssignmentSnapshotV2, next:OperationV2):number {
  if (!advisoryVerificationV2(snapshot) || snapshot.unresolved_unknown_operation_ids.length
      || snapshot.in_flight_operation_ids.length || next.purpose !== 'discovery'
      || next.requested_effect !== 'read' || next.retry_of_operation_id
      || next.verification_of_operation_id || next.parent_operation_id) return 0;
  const identity = (op:OperationV2) => canonicalJsonV2([op.capability_id,op.input,op.target,op.request_identity??null]);
  const key = identity(next);
  const recent = Object.values(snapshot.operations)
    .filter(op => !op.parent_operation_id && sameAssignmentBindingV2(op.binding,next.binding))
    .sort((a,b)=>(b.admitted_assignment_version??0)-(a.admitted_assignment_version??0)).slice(0,8);
  let count=0, hash:string|undefined;
  for(const op of recent) {
    if (op.requested_effect !== 'read' || op.persistent_effect !== 'none'
        || op.settlement_state !== 'settled' || op.purpose !== 'discovery') break;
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
export function advisoryTailAdvice(s: AssignmentSnapshotV2):string|undefined {
  if (!advisoryVerificationV2(s) || s.spec.requested_effect!=='apply' || s.outcome!=='active'
      || s.execution_control?.state==='paused' || s.completion_proposal || s.progress_blocker
      || s.pending_input_variable_ids?.length || s.pending_review_ids?.length
      || s.unresolved_unknown_operation_ids?.length || s.in_flight_operation_ids?.length
      || s.provider_usage_hold || s.provider_budget_exhausted || !s.current_binding) return;
  let lastEdit=0;
  const roots=Object.values(s.operations).filter(op=>!op.parent_operation_id && op.binding
    && sameAssignmentBindingV2(op.binding,s.current_binding));
  for(const op of roots) {
    if(op.settlement_state==='settled' && op.persistent_effect==='applied')
      lastEdit=Math.max(lastEdit,op.settled_assignment_version??0);
  }
  if(!lastEdit)return;
  const tail=roots.filter(op=>(op.admitted_assignment_version??0)>lastEdit && op.settlement_state==='settled');
  if(tail.length<6 || tail.some(op=>op.purpose==='reconciliation'))return;
  const failed=tail.filter(op=>op.result?.status!=='succeeded').length;
  return 'There have been '+tail.length+' operations since the last applied change, including '+failed+' unsuccessful results. '
    +'Stop optional checks. Identify one missing requested outcome that the next action can change. If there is one, do that work now. '
    +'Otherwise deliver the result now with any specific blocker. Preserve requested saves and required checks. Reuse retained results. Do not reopen completed work or infer verification.';
}
