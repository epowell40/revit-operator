import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';

/** Host-selected output root, never an actor filename. Separate directories per
 * binding and operation prevent a previous Completed.pdf becoming this output.
 * An existing request directory is retained and refused, never reused/deleted. */
export async function allocateDesktopPdfDestination(root,binding,requestId){
 if(!path.isAbsolute(root)||typeof requestId!=='string'||!requestId||requestId.length>200
   ||!['assignment_id','session_id','run_id'].every(k=>typeof binding?.[k]==='string'&&binding[k])
   ||!Number.isSafeInteger(binding.generation)||binding.generation<1)throw Error('desktop_pdf_destination_binding_required');
 const hash=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
 const run=path.join(root,hash([binding.assignment_id,binding.session_id,binding.run_id,binding.generation]));
 await fs.mkdir(run,{recursive:true});
 const directory=path.join(run,hash(requestId));
 await fs.mkdir(directory); // EEXIST is a refusal, including a prior crashed run.
 return path.join(directory,'checked-redlines.pdf');
}
export async function assertDesktopPdfDestinationAbsent(destination){
 try{await fs.lstat(destination);}catch(error){if(error.code==='ENOENT')return;throw error;}
 throw Error('desktop_pdf_destination_collision');
}
