import test from 'node:test';import assert from 'node:assert/strict';
import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {allocateDesktopPdfDestination,assertDesktopPdfDestinationAbsent} from '../desktop_pdf_destination.mjs';
test('current-run output allocator refuses stale request destinations and isolates generations',async()=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'operator-destination-'));
 try{
  const binding={assignment_id:'task',session_id:'session',run_id:'run',generation:1};
  const first=await allocateDesktopPdfDestination(root,binding,'call');await assertDesktopPdfDestinationAbsent(first);
  await fs.writeFile(first,'old file with same bytes');
  await assert.rejects(()=>assertDesktopPdfDestinationAbsent(first),/collision/);
  await assert.rejects(()=>allocateDesktopPdfDestination(root,binding,'call'),{code:'EEXIST'});
  const second=await allocateDesktopPdfDestination(root,{...binding,generation:2},'call');assert.notEqual(first,second);
  await assertDesktopPdfDestinationAbsent(second);assert.equal(await fs.readFile(first,'utf8'),'old file with same bytes');
  const third=await allocateDesktopPdfDestination(root,binding,'../../hostile-name');assert(third.startsWith(root+path.sep));
 }finally{assert(root.startsWith(os.tmpdir()+path.sep));await fs.rm(root,{recursive:true,force:true});}
});
