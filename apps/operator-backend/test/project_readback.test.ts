import { strict as assert } from 'node:assert';
import test from 'node:test';
import { fixture } from './support/starter_sheets.js';
import { projectSheetsStudy } from '../src/project/project_sheets.js';
import { sheetIntentDigest } from '../src/project/sheet_proof.js';

type Case=ReturnType<typeof fixture>;
function expect(code:string,edit:(o:Case)=>void,status:'mismatch'|'incomplete'='mismatch'){
  const f=fixture();edit(f);const r=f.check();
  assert.equal(r.status,status,JSON.stringify(r));
  assert.equal(r.publicationAllowed,false);assert.equal(r.authority,'none');
  assert.ok([...r.issues,...r.holds].some(v=>v.code===code),code+' '+JSON.stringify(r));
}
const unavailable=(reason:string,edit:(o:Case)=>void)=>expect(reason,edit,'incomplete');

test('new starter package reconciles four independent synthetic sheets in offset sheet coordinates',()=>{
  const f=fixture(),plan=projectSheetsStudy.calculate(f.request),r=f.check();
  assert.equal(plan.status,'candidate');
  assert.deepEqual(plan.pages.map(p=>p.number),['G001','M101','E101','P101']);
  assert.equal(r.status,'observed-envelope-match');
  assert.equal(r.pages.length,4);
  assert.deepEqual(r.pages[0].attachments[1].insertionIn,[17.5,22]);
  assert.deepEqual(r.pages[1].attachments[0].envelopeIn,[1.25,17.5,7.75,21.5]);
  assert.deepEqual(r.pages[0].attachments[1].envelopeIn,plan.pages[0].boxes[1].boxIn);
  assert.equal(r.publicationAllowed,false);
  assert.equal(r.authority,'none');
  assert.ok(r.stillRequired.includes('independent-plot-inspection'));
  assert.ok(Buffer.byteLength(JSON.stringify(r))<23*1024);
  assert.ok(!JSON.stringify(r).includes('demo-private-session'));
});
test('binds the original request to the same project, settled edit and current retained batch',()=>{
  unavailable('different-plan',f=>f.request.sheets[0].name='Other');
  unavailable('missing-or-invalid-binding',f=>Object.assign(f.effect,{confirmed:true}));
  unavailable('missing-or-invalid-binding',f=>Object.assign(f.request,{native:true}));
  unavailable('wrong-project-session-or-revision',f=>f.current.revision++);
  unavailable('wrong-project-session-or-revision',f=>f.observed.revision--);
  unavailable('wrong-project-session-or-revision',f=>f.effect.before.revision=f.current.revision);
  unavailable('wrong-project-session-or-revision',f=>f.current.session='reopened');
  unavailable('wrong-project-session-or-revision',f=>f.effect.after.project='sha256:'+'7'.repeat(64));
  unavailable('incomplete-host-inventory',f=>f.program[2].source+=' ');
  unavailable('incomplete-host-inventory',f=>f.host.readBatch=()=>null);
  unavailable('incomplete-host-inventory',f=>f.reads.pop());
  unavailable('missing-or-invalid-binding',f=>f.host.stampFor=()=>null);
  unavailable('incomplete-host-inventory',f=>f.document.projectUid='other');
});
test('exact IDs and plans survive no substitutions or surplus sheets and attachments',()=>{
  expect('missing-sheet-id',f=>f.effect.sheets[0].sheetId=1100);
  expect('sheet-identity',f=>f.rows.sheets[0].number='G01');
  expect('sheet-identity',f=>f.rows.sheets[1].name='Wrong');
  expect('title-block-instance-or-type',f=>f.rows.titleblocks[0].id=900);
  expect('title-block-family-or-type-name-changed',f=>f.rows.titleblock_types[0].family='Same size, wrong base');
  unavailable('different-planned-title-block',f=>f.effect.symbol.id=500);
  expect('title-block-instance-or-type',f=>{
    f.rows.titleblock_types.push({id:502,family:'Other',type:'36 × 24'});f.rows.titleblocks[0].typeId=502;
  });
  expect('title-block-instance-or-type',f=>f.rows.titleblocks.push({...f.rows.titleblocks[0],id:999}));
  expect('title-block-instance-or-type',f=>f.rows.titleblocks.pop());
  expect('placement-owner-id-or-view',f=>f.rows.placements[4].sheetId=710);
  expect('placement-owner-id-or-view',f=>f.rows.placements[0].id=804);
  expect('placement-owner-id-or-view',f=>f.rows.placements[2].viewId=104);
  expect('unexpected-placement',f=>f.rows.placements.push({...f.rows.placements[0],id:819}));
  expect('other-sheet-added',f=>f.rows.sheets.push({...f.rows.sheets[0],id:719,number:'A-5'}));
  unavailable('ambiguous-effect-ids',f=>f.effect.sheets[0].attachments[0].elementId=101);
  unavailable('missing-or-ambiguous-effect',f=>f.effect.sheets[0].attachments.pop());
  unavailable('new-starter-plan-required',f=>{f.request.inventory.complete=false;f.effect.digest=sheetIntentDigest(f.request);});
});
test('checks orientation, viewport box, scale, actual offsets, label bounds and inter-placement gaps',()=>{
  expect('page-size-or-orientation',f=>f.rows.sheets[1].outlineIn=[-1,2,23,38]);
  expect('title-block-axes',f=>f.rows.titleblocks[1].axesAsAuthored=false);
  expect('title-block-size',f=>f.rows.titleblocks[3].heightIn=23);
  expect('view-scale',f=>f.rows.views[3].scale=96);
  expect('view-kind',f=>f.rows.views[3].kind='legend');
  expect('viewport-rotation',f=>f.rows.placements[0].rotation='Clockwise');
  expect('viewport-center',f=>f.rows.placements[0].centerIn[0]+=1);
  expect('outside-usable-paper',f=>f.rows.placements[0].labelIn=[-2,16,10,16.3]);
  expect('outside-reservation',f=>f.rows.placements[2].boxIn=[-.1,19.5,6.75,23.5]);
  expect('paper-overlap-or-gap',f=>f.rows.placements[0].labelIn[2]=16.1);
  unavailable('unknown-page-origin',f=>f.rows.sheets[0].outlineIn=null);
  unavailable('unknown-title-block-axes',f=>delete f.rows.titleblocks[1].axesAsAuthored);
  unavailable('unknown-title-block-size',f=>f.rows.titleblocks[0].widthIn=null);
  unavailable('unknown-scale',f=>f.rows.views[3].scale=null);
  unavailable('plan-scale-unconfirmed',f=>{
    f.request.inventory.views[2].footprint={paperWidthIn:7,paperHeightIn:5};
    f.effect.digest=sheetIntentDigest(f.request);
  });
  unavailable('unmeasured-viewport-label',f=>f.rows.placements[0].labelIn=null);
  unavailable('unmeasured-viewport-label',f=>f.rows.placements[0].labelIn=[2,2,2,2]);
});
test('schedule anchor, measured bounds, split schedules and index inclusion are independent checks',()=>{
  expect('schedule-insertion',f=>f.rows.placements[1].pointIn=[21.5,18]);
  expect('paper-overlap-or-gap',f=>f.rows.placements[1].boxIn[0]=15.25);
  expect('excluded-from-index',f=>f.rows.sheets[2].sheetList=false);
  unavailable('unknown-index-inclusion',f=>f.rows.sheets[2].sheetList=null);
  unavailable('unknown-or-split-schedule',f=>f.rows.placements[1].segments={index:0,count:2});
  unavailable('unknown-or-split-schedule',f=>delete f.rows.placements[1].segments);
  unavailable('unknown-schedule-anchor',f=>delete f.effect.sheets[0].attachments[1].insertionIn);
  unavailable('unmeasured-envelope',f=>f.rows.placements[1].boxIn=null);
  unavailable('incomplete-host-inventory',f=>f.rows.placements[1].segments={index:5,count:1});
  unavailable('anchor-outside-schedule-envelope',f=>f.rows.placements[1].boxIn[0]=17);
});
test('revision count, exact ID and sheet-specific displayed number have separate meaning from issue',()=>{
  expect('different-sheet-revision',f=>f.rows.sheets[1].revision.currentId++);
  expect('different-sheet-revision',f=>f.rows.sheets[2].revision.number='1');
  expect('revision-count',f=>f.rows.sheets[0].revision={count:1,currentId:null,number:null});
  unavailable('unknown-sheet-revision',f=>f.effect.sheets[0].revision=null);
  unavailable('unknown-sheet-revision',f=>f.rows.sheets[1].revision=null);
  unavailable('unnumbered-revision',f=>f.rows.sheets[2].revision={count:1,currentId:null,number:null});
  unavailable('incomplete-host-inventory',f=>f.rows.sheets[1].revision={count:0,currentId:2001,number:'01'});
  unavailable('incomplete-host-inventory',f=>f.rows.sheets[1].revision.issued=true);
});
test('native evidence uses the owner sheet, null on unknown and no write operation',()=>{
 const generated=fixture().program;
 for(const code of generated){
   assert.equal(code.mode,'read');
   for(const token of ['get_BoundingBox(sheet)','GetAllRevisionIds()','GetCurrentRevision()','GetRevisionNumberOnSheet(latest)',
    'GetSegmentCount()','SegmentIndex','AsAuthored(tb)','ScheduleEnvelope(ssi)','ScheduleEnvelope(panel)'])
     assert.ok(code.source.includes(token));
   assert.ok(!code.source.includes('Transaction('));
 }
});
