import {createHash} from 'node:crypto';
import {canonicalJsonV2,type AssignmentBindingV2,type OperationResultV2} from '../domain/assignment-kernel/index.js';
import {DESKTOP_PDF_SAVE,DESKTOP_PDF_READBACK,selectDesktopPdfArtifact,validDesktopPdfReceipt,type DesktopPdfIntent,type DesktopPdfReceipt} from '../domain/assignment-kernel/desktop_pdf_save.js';
import {assertDesktopPdfHost} from './desktop_pdf_host_authority.js';
import {getAssignmentKernelSnapshotV2,appendCurrentAssignmentKernelEventV2} from './assignment_kernel_v2_store.js';
import {openAssignmentKernelOperationV2,markAssignmentKernelOperationDispatchStartedV2,settleAssignmentKernelOperationV2,
  leaseFromOperation,commitAssignmentKernelObservationV2,ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA,type AssignmentKernelOperationLeaseV2,type AssignmentKernelObservationCommitRuntimeV2} from './assignment_kernel_v2_execution.js';

export type DesktopPdfObserver = {
  /** Trusted app observation, not tool arguments. Collisions are unsupported in
   * this first slice. No production UIA observer is registered yet. */
  prepareSave(binding:AssignmentBindingV2):Promise<{intent:DesktopPdfIntent;destination_absent:true}>;
  /** Must call guard immediately before every input segment, preserving existing
   * scope/foreground/lifetime guards. The journal is durable before this call. */
  save(intent:DesktopPdfIntent,operationId:string,guard:()=>void):Promise<{receipt:DesktopPdfReceipt;bytes:Uint8Array}>;
  /** Independent exact-file/editor readback. A file hash alone cannot reconstruct
   * missing positive current-run save provenance after a process crash. */
  readback(intent:DesktopPdfIntent,saveOperationId:string):Promise<{receipt:DesktopPdfReceipt;bytes:Uint8Array}>;
};
const digest=(v:unknown)=>createHash('sha256').update(canonicalJsonV2(v)).digest('hex');
function checkBytes(receipt:DesktopPdfReceipt,bytes:Uint8Array){
  if(!(bytes instanceof Uint8Array)||bytes.byteLength!==receipt?.save?.file?.bytes
    ||createHash('sha256').update(bytes).digest('hex')!==receipt.save.file.sha256)throw Error('desktop_pdf_bytes_mismatch');
}
/** No HTTP/tool surface and no automatic host registration. This boundary is
 * inert until trusted observer lifecycle supplies an opaque registered token. */
export function createDesktopPdfSaveBoundary(token:object,observer:DesktopPdfObserver,observationRuntime?:AssignmentKernelObservationCommitRuntimeV2){
  function current(binding:AssignmentBindingV2,allowOwn?:string){
    assertDesktopPdfHost(token,binding);
    const s=getAssignmentKernelSnapshotV2(binding.assignment_id);
    if(!s||canonicalJsonV2(s.current_binding)!==canonicalJsonV2(binding)||s.terminal
      ||s.execution_control?.state==='paused'||s.pending_review_ids.length||s.pending_input_variable_ids.length
      ||s.unresolved_unknown_operation_ids.some(id=>id!==allowOwn))throw Error('desktop_pdf_control_not_ready');
    return s;
  }
  function settle(lease:AssignmentKernelOperationLeaseV2,receipt?:DesktopPdfReceipt){
    const operation=getAssignmentKernelSnapshotV2(lease.assignment_id)!.operations[lease.operation_id];
    const raw={desktop_pdf_receipt:receipt??null};
    const result:OperationResultV2={schema:'revit-operator.operation-result/v2',result_id:`desktop-result:${lease.operation_id}:${receipt?'observed':'unknown'}`,
      operation_id:lease.operation_id,binding:lease.binding,authority:'desktop-host',
      status:receipt?'succeeded':'failed_after_dispatch',dispatch_state:receipt?'dispatched':operation.dispatch_state,
      persistent_effect:lease.requested_effect==='apply'?(receipt?'applied':'unknown'):'none',native_transaction_state:'not_applicable',
      result_schema_id:`operator-capability/${lease.capability_id}/v2`,observation_required:Boolean(receipt),
      ...(receipt?{desktop_pdf_receipt:structuredClone(receipt),raw_payload_hash:digest(raw)}:{error_code:'desktop_pdf_outcome_unestablished'}),
      request_identity:lease.request_identity,completed_at:new Date().toISOString()};
    if(receipt&&!validDesktopPdfReceipt(operation,result))throw Error('desktop_pdf_proof_required');
    return settleAssignmentKernelOperationV2(lease,{structuredContent:{schema:ASSIGNMENT_KERNEL_MCP_RESULT_V2_SCHEMA,operation_result_v2:result,
      ...(receipt?{observation:{raw_payload:raw,semantic_facts:[{fact_id:'control.desktop_pdf_receipt_retained',fact_class:'control',value:true}]}}:{})}},observationRuntime,undefined,undefined,token);
  }
  function operation(binding:AssignmentBindingV2,id:string,capability:string){
    const host=assertDesktopPdfHost(token,binding,false),s=getAssignmentKernelSnapshotV2(binding.assignment_id);
    const op=s?.operations[id],intent=op?.input.desktop_pdf_intent as DesktopPdfIntent;
    if(!op||canonicalJsonV2(op.binding)!==canonicalJsonV2(binding)||op.capability_id!==capability
      ||intent?.host_id!==host.host_id||intent.scope_id!==host.scope_id
      ||(host.scope_revision!==undefined&&intent.scope_revision!==host.scope_revision))throw Error('desktop_pdf_operation_scope_mismatch');
    return op;
  }
  function beginSave(binding:AssignmentBindingV2,requestId:string,prepared:{intent:DesktopPdfIntent;destination_absent:true}){
    if(prepared.destination_absent!==true)throw Error('desktop_pdf_destination_collision');
    const snapshot=current(binding),intent=structuredClone(prepared.intent);
    const lease=openAssignmentKernelOperationV2({snapshot,controller_request_id:requestId,provider_turn_id:'host-save',
      capability_id:DESKTOP_PDF_SAVE,classified_effect:'apply',arguments:{desktop_pdf_intent:intent}},token);
    const op=getAssignmentKernelSnapshotV2(lease.assignment_id)!.operations[lease.operation_id];
    if(op.dispatch_state!=='not_dispatched'||op.result)throw Error('desktop_pdf_save_replay_forbidden');
    current(binding);markAssignmentKernelOperationDispatchStartedV2(lease);
    appendCurrentAssignmentKernelEventV2({goal_id:lease.assignment_id,binding,event_id:'desktop-dispatch:'+lease.operation_id,
      actor:'desktop-pdf-host',body:{event_type:'desktop_pdf_save_dispatch_started',operation_id:lease.operation_id}});
    return lease;
  }
  type Observed={receipt:DesktopPdfReceipt;bytes:Uint8Array};
  function finishSave(binding:AssignmentBindingV2,id:string,observed?:Observed){
    // A missing acknowledgment may be accounted after Pause/revocation; it
    // cannot emit input or authorize a new operation.
    const op=operation(binding,id,DESKTOP_PDF_SAVE),lease=leaseFromOperation(op);
    if(op.dispatch_authority!=='desktop_host')throw Error('desktop_pdf_save_attempt_required');
    if(op.result){
      if(!observed)return op.result;
      current(binding,id);
      if(canonicalJsonV2(op.result.desktop_pdf_receipt)!==canonicalJsonV2(observed.receipt))throw Error('desktop_pdf_result_conflict');
      checkBytes(observed.receipt,observed.bytes);
      return commitAssignmentKernelObservationV2(lease).result;
    }
    try{
      if(observed){current(binding,id);checkBytes(observed.receipt,observed.bytes);}
      return settle(lease,observed?.receipt).result;
    }catch(error){
      if(!getAssignmentKernelSnapshotV2(binding.assignment_id)!.operations[id].result)settle(lease);
      throw error;
    }
  }
  function beginReadback(binding:AssignmentBindingV2,saveId:string,requestId:string){
    let snapshot=current(binding,saveId);const saved=operation(binding,saveId,DESKTOP_PDF_SAVE);
    if(saved.dispatch_authority!=='desktop_host')throw Error('desktop_pdf_save_attempt_required');
    const intent=saved.input.desktop_pdf_intent as DesktopPdfIntent;
    // Crash after input but before acknowledgment: durable unknown, no replay.
    if(!saved.result)settle(leaseFromOperation(saved));
    else if(saved.settlement_state==='retaining_observation')commitAssignmentKernelObservationV2(leaseFromOperation(saved));
    snapshot=current(binding,saveId);
    const existing=Object.values(snapshot.operations).find(op=>op.capability_id===DESKTOP_PDF_READBACK
      &&op.input.save_operation_id===saveId&&op.input.readback_request_id===requestId);
    const lease=existing?leaseFromOperation(existing):openAssignmentKernelOperationV2({snapshot,controller_request_id:requestId,provider_turn_id:'host-readback',
      capability_id:DESKTOP_PDF_READBACK,classified_effect:'read',arguments:{desktop_pdf_intent:intent,save_operation_id:saveId,readback_request_id:requestId}},token);
    const prior=getAssignmentKernelSnapshotV2(binding.assignment_id)!.operations[lease.operation_id];
    if(!prior.result&&prior.dispatch_state==='not_dispatched')markAssignmentKernelOperationDispatchStartedV2(lease);
    return {lease,retained:Boolean(prior.result),intent:structuredClone(intent)};
  }
  function finishReadback(binding:AssignmentBindingV2,id:string,observed?:Observed){
    const op=operation(binding,id,DESKTOP_PDF_READBACK),saveId=String(op.input.save_operation_id),lease=leaseFromOperation(op);
    current(binding,saveId);
    try{
      if(observed)checkBytes(observed.receipt,observed.bytes);
      if(op.result&&observed&&canonicalJsonV2(op.result.desktop_pdf_receipt)!==canonicalJsonV2(observed.receipt))throw Error('desktop_pdf_result_conflict');
      const settled=op.result?commitAssignmentKernelObservationV2(lease):settle(lease,observed?.receipt);
      if(!settled.result.desktop_pdf_receipt)return null;
      if(getAssignmentKernelSnapshotV2(binding.assignment_id)!.operations[saveId].persistent_effect==='unknown')
        appendCurrentAssignmentKernelEventV2({goal_id:binding.assignment_id,binding,event_id:'desktop-reconciled:'+saveId,actor:'desktop-pdf-host',
          body:{event_type:'reconciliation_recorded',operation_id:saveId,resolved_effect:'applied',observation_ids:settled.observation?[settled.observation.observation_id]:[]}});
      return selectDesktopPdfArtifact(getAssignmentKernelSnapshotV2(binding.assignment_id)!,saveId);
    }catch(error){if(!getAssignmentKernelSnapshotV2(binding.assignment_id)!.operations[id].result)settle(lease);throw error;}
  }
  return Object.freeze({
    beginSave,finishSave,beginReadback,finishReadback,
    assertDispatch(binding:AssignmentBindingV2,id:string){
      const op=operation(binding,id,DESKTOP_PDF_SAVE);current(binding,id);
      if(op.result||op.dispatch_authority!=='desktop_host')throw Error('desktop_pdf_dispatch_no_longer_admitted');
    },
    assertReadbackDispatch(binding:AssignmentBindingV2,id:string){
      const op=operation(binding,id,DESKTOP_PDF_READBACK);current(binding,String(op.input.save_operation_id));
      if(op.result||op.dispatch_state==='not_dispatched')throw Error('desktop_pdf_readback_no_longer_admitted');
    },
    async save(binding:AssignmentBindingV2,requestId:string){
      current(binding);const prepared=await observer.prepareSave(structuredClone(binding));current(binding);
      const lease=beginSave(binding,requestId,prepared);
      try{
        const guard=()=>{current(binding,lease.operation_id);};guard();
        const observed=await observer.save(prepared.intent,lease.operation_id,guard);guard();
        finishSave(binding,lease.operation_id,observed);
        return commitAssignmentKernelObservationV2(lease);
      }catch(error){finishSave(binding,lease.operation_id);throw error;}
    },
    async readback(binding:AssignmentBindingV2,saveId:string,requestId:string){
      const {lease,retained,intent}=beginReadback(binding,saveId,requestId);
      if(retained)return finishReadback(binding,lease.operation_id);
      try{return finishReadback(binding,lease.operation_id,await observer.readback(intent,saveId));}
      catch(error){if(!getAssignmentKernelSnapshotV2(binding.assignment_id)!.operations[lease.operation_id].result)settle(lease);throw error;}
    },
    select(binding:AssignmentBindingV2,saveId:string){return selectDesktopPdfArtifact(current(binding),saveId);}
  });
}
