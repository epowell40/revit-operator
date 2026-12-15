import {retainedNativeReadBatchV2} from '../assignments/native_program_result_presentation_v2.js';
import {maxPageBytes,sheetInventoryQuery,sheetSections} from './sheet_inventory.js';
import {
  assembleHostSheetInventory,type SheetReadRequest,type SheetInventoryResult
} from './sheet_inventory_pages.js';

type Snapshot=Parameters<typeof retainedNativeReadBatchV2>[0];
/** Server-side only. The model cannot supply native evidence or override a binding.
 * Preserve the ordinary host read checks and their same-revision batch bound. */
function reconcile(snapshot:Snapshot,reads:readonly SheetReadRequest[],packets:readonly string[]):SheetInventoryResult{
  const binding=snapshot.current_binding;
  if(!binding || !binding.document_fingerprint)return {status:'incomplete',reason:'active-document-binding-required'};
  return assembleHostSheetInventory(reads,{
    documentFingerprint:binding.document_fingerprint,
    programFor:operationId=>{
      if(!Object.hasOwn(snapshot.operations,operationId))return null;
      const input=snapshot.operations[operationId]?.input;
      return input && typeof input==='object' && Object.hasOwn(input,'arguments')
        ? (input as {arguments:unknown}).arguments : input;
    },
    readBatch:ids=>ids.length===reads.length && ids.every((id,i)=>id===reads[i].operationId)?packets:null
  });
}

function inspect(snapshot:Snapshot,ids:string[]):SheetInventoryResult{
  const hold=(reason:string):SheetInventoryResult=>({status:'incomplete',reason});
  if(ids.length<sheetSections.length || ids.length>8)return hold('five-to-eight-retained-reads-required');
  const packets=retainedNativeReadBatchV2(snapshot,ids);
  if(!packets || packets.length!==ids.length)return hold('same-revision-receipts-required');
  const reads:SheetReadRequest[]=[];
  for(const [i,raw] of packets.entries()){
    if(typeof raw!=='string'||Buffer.byteLength(raw,'utf8')>maxPageBytes)return hold('invalid-sheet-page');
    let obj:unknown;
    try{obj=JSON.parse(raw);}catch{return hold('invalid-sheet-page');}
    if(!obj || typeof obj!=='object' || Array.isArray(obj))return hold('invalid-sheet-page');
    // Reconstruct only the bounded query. The server compares the
    // complete generated source and validated evidence to this operation.
    const p=obj as Record<string,unknown>;
    if(p.sheetId!==null)return hold('unfiltered-inventory-required');
    const q=sheetInventoryQuery.safeParse({target_revit_year:p.year,step:'sheet_inventory',
      section:p.section,offset:p.offset,limit:p.limit});
    if(!q.success)return hold('invalid-sheet-page');
    reads.push({operationId:ids[i],query:q.data});
  }
  return reconcile(snapshot,reads,packets);
}

/** Return only the drawing observations. Project/session tokens and source
 * programs do not belong in follow-up model context. No partial inventory. */
export function reviewSheetReads(snapshot:Snapshot,ids:string[]){
  const result=inspect(snapshot,ids);
  const scope={method:'project_sheets',preliminary:true,publicationAllowed:false,
    authority:'none',purpose:'host-inventory',readCount:ids.length} as const;
  if(result.status!=='consistent')return {...scope,...result};
  const value={...scope,...result};
  if(Buffer.byteLength(JSON.stringify(value),'utf8')>23*1024)
    return {...scope,status:'incomplete',reason:'combined-inventory-too-large',
      review:['Inspect individual sections and targeted sheet reads. Do not combine separate batches into a complete inventory.']};
  return value;
}
