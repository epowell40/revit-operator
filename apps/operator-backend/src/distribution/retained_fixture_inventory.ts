import {retainedNativeReadBatchV2,retainedNativeReadTextV2} from '../assignments/native_program_result_presentation_v2.js';
import {fixtureFromReads} from './fixture_reads.js';

type Snapshot=Parameters<typeof retainedNativeReadBatchV2>[0];

// Only use the assignment's existing native receipt checks. Never accept raw packets from the provider.
export function retainedFixtureInput(snapshot:Snapshot,ids:string[],shared:unknown){
  return fixtureFromReads(ids,shared,{
    documentFingerprint:snapshot.current_binding?.document_fingerprint??'',
    programFor:id=>{
      if(!Object.hasOwn(snapshot.operations,id))return null;
      const input=snapshot.operations[id]?.input;
      return input&&typeof input==='object'&&Object.hasOwn(input,'arguments')
        ?(input as {arguments:unknown}).arguments:input;
    },
    readBatch:ordered=>{
      if(ordered.length>1)return retainedNativeReadBatchV2(snapshot,ordered);
      const text=retainedNativeReadTextV2(snapshot,ordered[0]);
      return text?[text]:null;
    }
  });
}
