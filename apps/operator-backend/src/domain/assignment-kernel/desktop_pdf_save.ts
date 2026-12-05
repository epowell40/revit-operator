import {canonicalJsonV2} from './canonical.js';
import type {OperationV2, OperationResultV2} from './operation.js';
import type {AssignmentSnapshotV2} from './snapshot.js';
import {sameAssignmentBindingV2} from './identity.js';

export const DESKTOP_PDF_SAVE = 'desktop-host.pdf-save.v1';
export const DESKTOP_PDF_READBACK = 'desktop-host.pdf-readback.v1';
export const desktopPdfCapability = (id:string) => id === DESKTOP_PDF_SAVE || id === DESKTOP_PDF_READBACK;
export type DesktopPdfIntent = Readonly<{
  host_id:string; scope_id:string; document_observation_id:string;
  destination_key:string; source_sha256:string; artifact_role:string;
  scope_revision?:number;
}>;
export type DesktopPdfFile = Readonly<{identity:string; key:string; sha256:string; bytes:number}>;
export type DesktopPdfSaveProof = Readonly<{
  intent:DesktopPdfIntent; operation_id:string; observation_id:string; sequence:number;
  completed:true; pending_dialog:false; file:DesktopPdfFile;
  /** Legacy explicit dirty-state observation is retained for journal replay.
   * New producers without that signal must cite the positive transition instead. */
  editor_dirty?:false;
  persistence?:Readonly<{kind:'save_as_new_destination';
    dispatch_observation_id:string; completed_observation_id:string;
    destination_was_absent:true; overwrite_confirmed:false}>;
}>;
export type DesktopPdfReceipt = Readonly<{
  schema:'operator.desktop-pdf-receipt.v1'; save:DesktopPdfSaveProof;
  readback?:Readonly<{observation_id:string; sequence:number; reopened:DesktopPdfFile; content_verified:true;
    persistence?:Readonly<{kind:'normal_close_reopen'; close_observation_id:string;
      reopen_observation_id:string; discard_used:false; pending_dialog:false;
      source_text_verified:true; completion_annotations_verified:true}>}>;
}>;
const text=(v:unknown):v is string=>typeof v==='string'&&v.trim().length>0&&v.length<=4096;
const hash=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function validDesktopPdfIntent(v:unknown):v is DesktopPdfIntent {
  const x=v as DesktopPdfIntent;
  return Boolean(x&&['host_id','scope_id','document_observation_id','destination_key','artifact_role'].every(k=>text(x[k as keyof DesktopPdfIntent]))&&hash(x.source_sha256)
    &&(x.scope_revision===undefined||(Number.isSafeInteger(x.scope_revision)&&x.scope_revision>0)));
}
function validFile(v:DesktopPdfFile|undefined,key:string):boolean {
  return Boolean(v&&text(v.identity)&&v.key===key&&hash(v.sha256)&&Number.isSafeInteger(v.bytes)&&v.bytes>0);
}
export function validDesktopPdfReceipt(operation:OperationV2,result:OperationResultV2):boolean {
  const receipt=result.desktop_pdf_receipt,save=receipt?.save,intent=operation.input.desktop_pdf_intent;
  if(!desktopPdfCapability(operation.capability_id)||result.authority!=='desktop-host'
    ||result.native_transaction_state!=='not_applicable'||result.native_artifact_receipt||result.native_lifecycle_receipt
    ||result.status!=='succeeded'||!result.observation_required
    ||!validDesktopPdfIntent(intent)||receipt?.schema!=='operator.desktop-pdf-receipt.v1'||!save
    ||canonicalJsonV2(save.intent)!==canonicalJsonV2(intent)||!text(save.observation_id)
    ||!Number.isSafeInteger(save.sequence)||save.sequence<1||save.completed!==true
    ||save.pending_dialog!==false||!validFile(save.file,intent.destination_key))return false;
  const positive=save.persistence;
  if(positive){
    if(positive.kind!=='save_as_new_destination'||positive.destination_was_absent!==true||positive.overwrite_confirmed!==false
      ||!text(positive.dispatch_observation_id)||positive.completed_observation_id!==save.observation_id
      ||positive.dispatch_observation_id===save.observation_id||save.editor_dirty!==undefined)return false;
  }else if(save.editor_dirty!==false)return false;
  if(operation.capability_id===DESKTOP_PDF_SAVE)
    return operation.requested_effect==='apply'&&save.operation_id===operation.operation_id&&!receipt.readback;
  const read=receipt.readback;
  if(positive){
    const p=read?.persistence;
    if(!p||p.kind!=='normal_close_reopen'||p.discard_used!==false||p.pending_dialog!==false
      ||p.source_text_verified!==true||p.completion_annotations_verified!==true
      ||!text(p.close_observation_id)||p.reopen_observation_id!==read?.observation_id
      ||new Set([positive.dispatch_observation_id,save.observation_id,p.close_observation_id,p.reopen_observation_id]).size!==4)return false;
  }
  return operation.requested_effect==='read'&&save.operation_id===operation.input.save_operation_id
    &&Boolean(read&&text(read.observation_id)&&read.observation_id!==save.observation_id
      &&Number.isSafeInteger(read.sequence)&&read.sequence>save.sequence&&read.content_verified===true
      &&canonicalJsonV2(read.reopened)===canonicalJsonV2(save.file));
}
/** Canonical selection only. Content reads and model claims cannot mint this proof. */
export function selectDesktopPdfArtifact(snapshot:AssignmentSnapshotV2,saveId:string):DesktopPdfReceipt|null {
  const save=snapshot.operations[saveId];
  if(!save||save.capability_id!==DESKTOP_PDF_SAVE||save.dispatch_authority!=='desktop_host'
    ||!sameAssignmentBindingV2(save.binding,snapshot.current_binding)||snapshot.input_invalidated_operation_ids?.includes(saveId)
    ||save.persistent_effect!=='applied'||save.settlement_state!=='settled')return null;
  // A later failed or pending readback invalidates earlier selection. Never
  // recover an old positive proof by filtering away newer contrary evidence.
  const latest=Object.values(snapshot.operations).filter(op=>op.capability_id===DESKTOP_PDF_READBACK
    &&op.input.save_operation_id===saveId)
    .sort((a,b)=>(b.admitted_assignment_version??0)-(a.admitted_assignment_version??0))[0];
  if(!latest||latest.settlement_state!=='settled'||!latest.result
    ||!sameAssignmentBindingV2(latest.binding,snapshot.current_binding)
    ||!sameAssignmentBindingV2(latest.result.binding,snapshot.current_binding)
    ||snapshot.input_invalidated_operation_ids?.includes(latest.operation_id)
    ||!validDesktopPdfReceipt(latest,latest.result)
    ||!latest.observation_ids.some(id=>{const o=snapshot.observations[id];return o?.authority==='desktop-host'
      &&sameAssignmentBindingV2(o.binding,snapshot.current_binding)&&o.raw_payload_hash===latest.result!.raw_payload_hash;})
    ||canonicalJsonV2(latest.input.desktop_pdf_intent)!==canonicalJsonV2(save.input.desktop_pdf_intent))return null;
  const proof=latest.result.desktop_pdf_receipt;
  if(!proof)return null;
  // Any later save to the same destination supersedes earlier artifact selection,
  // including an unresolved later attempt. A failed write is not ignored.
  if(Object.values(snapshot.operations).some(op=>op.capability_id===DESKTOP_PDF_SAVE&&op.operation_id!==saveId
    &&(op.admitted_assignment_version??0)>(save.admitted_assignment_version??0)
    &&(op.input.desktop_pdf_intent as DesktopPdfIntent)?.destination_key===proof.save.intent.destination_key))return null;
  if(save.result?.desktop_pdf_receipt&&canonicalJsonV2(save.result.desktop_pdf_receipt.save)!==canonicalJsonV2(proof.save))return null;
  return structuredClone(proof);
}
export function pendingDesktopPdfSaves(snapshot:AssignmentSnapshotV2):string[] {
  return Object.values(snapshot.operations).filter(op=>op.capability_id===DESKTOP_PDF_SAVE
    &&!(op.settlement_state==='settled'&&op.persistent_effect==='none')&&!selectDesktopPdfArtifact(snapshot,op.operation_id)).map(op=>op.operation_id);
}
