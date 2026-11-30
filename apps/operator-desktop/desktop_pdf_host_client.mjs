import {signDesktopHostRequest,DESKTOP_PDF_HOST_PATH} from '@revitoperator/assignment-kernel-v2-contracts/desktop-host-channel';
import {assertDesktopPdfDestinationAbsent} from './desktop_pdf_destination.mjs';

export const SAVE_CHECKED_PDF_TOOL={type:'function',name:'save_checked_pdf',description:
 'Save the edited source PDF to the task-owned new destination and independently reopen/verify it. Uses the enrolled editor; does not create highlights. Uncertain saves are never replayed.',
 parameters:{type:'object',properties:{},additionalProperties:false,required:[]}};

/** Actual Sidecar host bridge. The observer is obtained from trusted input-scope
 * enrollment, never provider arguments. No UI adapter is fabricated here. */
export function createDesktopPdfHostClient({inputAuthority,getBinding,getSigningToken,backendFetch,runDesktopScript,allocateDestination,isLocalBackend=()=>false}){
 return Object.freeze({
  available(){return isLocalBackend()&&inputAuthority.hostCapability(getBinding(),'pdfPersistence',['prepareSave','saveAs','readback']);},
  async save(requestId){
   if(!isLocalBackend())throw Error('desktop_pdf_local_backend_required');
   const binding=structuredClone(getBinding());
   return inputAuthority.withHostAdapter(binding,'pdfPersistence',async(adapter,scope)=>{
    if(!['prepareSave','saveAs','readback'].every(k=>typeof adapter[k]==='function'))throw Error('desktop_pdf_adapter_incomplete');
    const {host_id,scope_id}=adapter;
    const same=()=>{
     if(!['assignment_id','session_id','run_id','generation'].every(k=>getBinding()?.[k]===binding[k]))throw Error('desktop_pdf_binding_changed');
    };
    const call=async(action,data={},accounting=false)=>{
     if(!isLocalBackend())throw Error('desktop_pdf_local_backend_required');
     if(!accounting)same();
     const response=await backendFetch(DESKTOP_PDF_HOST_PATH,{method:'POST',body:JSON.stringify(signDesktopHostRequest(getSigningToken(),{
      action,binding,host_id,scope_id,scope_revision:scope.revision,...data}))});
     if(!response.ok)throw Error('desktop_pdf_host_rejected:'+response.status);
     return response.json();
    };
    await call('register');
    const destination=await allocateDestination(binding,requestId);
    const prepared=structuredClone(await adapter.prepareSave(binding,requestId,destination));same();
    if(prepared.intent.destination_key!==destination||prepared.intent.artifact_role!=='checked-markup')throw Error('desktop_pdf_destination_or_role_mismatch');
    await assertDesktopPdfDestinationAbsent(destination);
    prepared.intent.scope_revision=scope.revision;
    // The adapter owns source/role/destination selection. It must allocate a
    // unique current-run absent destination, not accept model paths/old files.
    const begun=await call('save_begin',{request_id:requestId,prepared});
    const operation_id=begun.operation_id;
    let phase='save_guard',guardOperation=operation_id;
    const guard=async()=>{same();await call(phase,{operation_id:guardOperation});same();};
    const dispatch=async args=>{await guard();const result=await runDesktopScript(args);await guard();return result;};
    // Trusted adapter transitions use fixed keys and the same real dispatcher,
    // scope/focus checks and canonical guard. Ordinary actor input has no permit.
    const transition=name=>scope.keyTransition(name,dispatch);
    const encode=observed=>({receipt:observed.receipt,bytes_base64:Buffer.from(observed.bytes).toString('base64')});
    try{
     scope.setGuard(guard,{phase:'pdf_save'});
     await guard();
     await assertDesktopPdfDestinationAbsent(destination);
     const observed=await adapter.saveAs(prepared.intent,operation_id,{dispatch,guard,transition});
     await call('save_finish',{operation_id,observed:encode(observed)});
    }catch(error){
     // This is accounting, not a second Save or a retry. If the channel is lost,
     // the already durable dispatch remains unknown in the canonical store.
     try{await call('save_finish',{operation_id},true);}catch{}
     throw error;
    }
    const read=await call('readback_begin',{operation_id,request_id:requestId+':readback'});
    phase='readback_guard';guardOperation=read.operation_id;
    let observed;
    if(!read.retained){
     try{scope.setGuard(guard,{phase:'pdf_readback'});observed=encode(await adapter.readback(prepared.intent,operation_id,{dispatch,guard,transition}));}
     catch(error){try{await call('readback_finish',{operation_id:read.operation_id},true);}catch{}throw error;}
    }
    return call('readback_finish',{operation_id:read.operation_id,...(observed?{observed}:{})});
   });
  }
 });
}
