import {canonicalJsonV2,type AssignmentSnapshotV2} from "../../src/domain/assignment-kernel/index.js";
import {payloadDigestV2} from "@revitoperator/payload-digest-v2";
import {storeEvidence} from "../../src/evidence/evidence_store.js";
import {createHash} from 'node:crypto';

const digest=(value:string)=>createHash('sha256').update(value).digest('hex');
// Test-only synthetic observations in the checkout runner's current workspace.
// The existing retained-read resolver checks these envelopes without a host.
export function snapshotFor(f:{
  host:{documentFingerprint:string};
  queries:readonly {operationId:string}[];
  programs:ReadonlyMap<string,{source:string}>;
  pages:readonly unknown[]
},change:{revision?:boolean;session?:boolean}={}){
  const binding={assignment_id:'synthetic',run_id:'synthetic-run',generation:1,session_id:'fixture',
    principal_id:'fixture-principal',document_fingerprint:f.host.documentFingerprint};
  const snap:{current_binding:typeof binding;operations:Record<string,any>;observations:Record<string,any>}={current_binding:binding,operations:{},observations:{}};
  for(const [i,{operationId:id}] of f.queries.entries()){
    const args=f.programs.get(id)!,input={arguments:args},capability_id='operator_run_dynamic_revit_program';
    const sig=digest(canonicalJsonV2({capability_id,input}));
    const request_identity={request_signature:sig},source='sha256:'+digest(args.source.replace(/\r\n?/g,'\n'));
    const rev=i===f.queries.length-1&&change.revision?8:7;
    const session=i===f.queries.length-1&&change.session?'foreign':'fixture-host-session';
    const document=binding.document_fingerprint;
    const native={schema:'dynamic-revit-native-execution-receipt/v1',success:true,read_only:true,
      preparation_id:id,source_hash:source,document_fingerprint:document,document_session_id:session,
      document_revision_before:rev,program_result:JSON.stringify(f.pages[i]),
      transaction:{status:'not_started',committed:false,added_element_ids:[],modified_element_ids:[],deleted_element_ids:[],affected_element_ids:[]}};
    const prep={Schema:'dynamic-revit-native-preparation/v1',PreparationId:id,SourceHash:source,
      Document:{ProjectFingerprint:document,SessionId:session,Title:'Synthetic'},
      Scope:{DocumentRevision:rev,DocumentSessionId:session,DocumentFingerprint:document},
      References:[{Name:'RevitAPI',Version:'24.0.0.0'}]};
    const data={schema:'revit-operator.dynamic-revit-program-run.v1',execution_lane:'native',requested_mode:'read',
      execution_status:'completed',execution_ok:true,iteration:{source_sha256:source},
      evidence:{schema:'dynamic-revit-native-program-evidence/v1',ok:true,nativeExecutionReceipt:JSON.stringify(native),
        snapshotReceipt:JSON.stringify(prep)}};
    const stored=storeEvidence({scope:{...binding,attempt_id:id},source:'assignment_kernel_v2:'+capability_id,
      trust_level:'authoritative_native',verification_relevance:'supporting',media_type:'application/json',raw:data});
    const oid='observation-'+id,raw_payload_hash=payloadDigestV2(data).digest;
    const observed={operation_id:id,binding,authority:'native-host',raw_payload_hash,raw_payload_ref:'evidence:'+stored.ref.evidence_id};
    snap.observations[oid]=observed;
    const result={...observed,status:'succeeded',persistent_effect:'none',dispatch_state:'dispatched',request_identity,
      completed_at:'2026-01-01T00:00:01.000Z',result_schema_id:'operator-dynamic-runtime/mcp-program/v2',
      native_transaction_state:'not_started',receipt_id:id,native_correlation_id:id};
    snap.operations[id]={binding,operation_id:id,capability_id,input,request_identity,
      requested_effect:'read',persistent_effect:'none',admission_state:'admitted',dispatch_state:'dispatched',
      settlement_state:'settled',opened_at:'2026-01-01T00:00:00.000Z',observation_ids:[oid],result};
  }
  return snap as unknown as AssignmentSnapshotV2;
}
