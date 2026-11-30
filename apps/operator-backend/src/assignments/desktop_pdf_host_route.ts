import {createDesktopHostVerifier} from '@revitoperator/assignment-kernel-v2-contracts/desktop-host-channel';
import {canonicalJsonV2,type AssignmentBindingV2} from '../domain/assignment-kernel/index.js';
import {registerDesktopPdfHost,revokeDesktopPdfHost} from './desktop_pdf_host_authority.js';
import {createDesktopPdfSaveBoundary} from './desktop_pdf_save_boundary.js';
import {getAssignmentKernelSnapshotV2} from './assignment_kernel_v2_store.js';

/** Internal local-host endpoint, NOT an actor registration tool. The existing
 * local shared credential authenticates the channel with a domain-separated
 * signature. Public/browser JSON and ordinary bearer auth alone cannot enroll.
 * This map holds transport capabilities only; operation/effect state is canonical. */
export function createDesktopPdfHostRoute(signingToken:string){
  const verify=createDesktopHostVerifier(signingToken);
  const sessions=new Map<string,{binding:AssignmentBindingV2;revision:number;token:object;
    boundary:ReturnType<typeof createDesktopPdfSaveBoundary>}>();
  const unavailable=async():Promise<never>=>{throw Error('desktop_pdf_local_observer_not_used');};
  return (envelope:unknown)=>{
    const p=verify(envelope);
    if(!p||!['assignment_id','run_id','session_id'].every(k=>typeof p.binding?.[k]==='string'&&p.binding[k].length>0)
      ||!Number.isSafeInteger(p.binding.generation)||!Number.isSafeInteger(p.scope_revision)||p.scope_revision<1
      ||typeof p.host_id!=='string'||!p.host_id||p.host_id.length>200||typeof p.scope_id!=='string'||!p.scope_id||p.scope_id.length>200)
      throw Error('desktop_host_binding_required');
    const snapshot=getAssignmentKernelSnapshotV2(p.binding.assignment_id),binding=snapshot?.current_binding;
    if(!binding||!['assignment_id','session_id','run_id','generation'].every(k=>p.binding[k]===(binding as any)[k]))throw Error('desktop_host_binding_changed');
    const key=canonicalJsonV2([binding,p.host_id,p.scope_id]);
    let session=sessions.get(key);
    if(p.action==='register'){
      if(snapshot!.terminal||snapshot!.execution_control?.state==='paused')throw Error('desktop_host_control_not_ready');
      if(session&&p.scope_revision<session.revision)throw Error('desktop_host_scope_revision_stale');
      if(!session||p.scope_revision!==session.revision){
        if(session)revokeDesktopPdfHost(session.token);
        if(sessions.size>=128&&!session)throw Error('desktop_host_session_capacity');
        const revision=p.scope_revision;
        const token=registerDesktopPdfHost(binding,p.host_id,p.scope_id,()=>{
          if(canonicalJsonV2(getAssignmentKernelSnapshotV2(binding.assignment_id)?.current_binding)!==canonicalJsonV2(binding))throw Error('desktop_host_scope_revoked');
        },revision);
        session={binding,revision,token,boundary:createDesktopPdfSaveBoundary(token,{prepareSave:unavailable,save:unavailable,readback:unavailable})};
        sessions.set(key,session);
      }
      return {registered:true,scope_revision:session.revision};
    }
    if(!session||session.revision!==p.scope_revision)throw Error('desktop_host_scope_not_registered');
    const b=session.boundary;
    const id=()=>{if(typeof p.operation_id!=='string'||!p.operation_id)throw Error('desktop_host_operation_required');return p.operation_id as string;};
    const request=()=>{if(typeof p.request_id!=='string'||!p.request_id||p.request_id.length>200)throw Error('desktop_host_request_id_required');return p.request_id as string;};
    const observed=()=>{
      if(p.observed===undefined)return undefined;
      // New cross-process producers must name their positive persistence basis.
      // Legacy dirty-state receipts remain journal-replay compatible only.
      if(p.observed.receipt?.save?.persistence?.kind!=='save_as_new_destination')throw Error('desktop_host_positive_persistence_required');
      if(typeof p.observed.bytes_base64!=='string'||p.observed.bytes_base64.length>24*1024*1024)throw Error('desktop_host_bytes_invalid');
      const bytes=Buffer.from(p.observed.bytes_base64,'base64');
      if(bytes.toString('base64')!==p.observed.bytes_base64)throw Error('desktop_host_bytes_invalid');
      return {receipt:p.observed.receipt,bytes};
    };
    switch(p.action){
      case 'revoke':revokeDesktopPdfHost(session.token);return {revoked:true};
      case 'save_begin':{
        if(p.prepared?.intent?.host_id!==p.host_id||p.prepared?.intent?.scope_id!==p.scope_id||p.prepared?.intent?.scope_revision!==p.scope_revision)throw Error('desktop_host_intent_scope_mismatch');
        const lease=b.beginSave(binding,request(),p.prepared);return {operation_id:lease.operation_id};
      }
      case 'save_guard':b.assertDispatch(binding,id());return {allowed:true};
      case 'readback_guard':b.assertReadbackDispatch(binding,id());return {allowed:true};
      case 'save_finish':return {result:b.finishSave(binding,id(),observed())};
      case 'readback_begin':{
        const result=b.beginReadback(binding,id(),request());return {operation_id:result.lease.operation_id,retained:result.retained,intent:result.intent};
      }
      case 'readback_finish':return {artifact:b.finishReadback(binding,id(),observed())};
      case 'select':return {artifact:b.select(binding,id())};
      default:throw Error('desktop_host_action_unsupported');
    }
  };
}
