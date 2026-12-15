import { createHash } from 'node:crypto';
import { z } from 'zod';
import { projectSheetsStudy } from './project_sheets.js';
import {assembleHostSheetInventory,type SheetReadRequest,type TrustedSheetReadSource} from './sheet_inventory_pages.js';

// Host-internal comparison only. These objects must be built by the host from a
// pinned plan and settled effects. They are NOT a provider-facing study schema.
const id=z.int().positive();
const text=z.string().min(1).max(200).regex(/\S/).regex(/^[^\u0000-\u001f\u007f]+$/);
const point=z.tuple([z.number(),z.number()]);
const stamp=z.strictObject({project:z.string().regex(/^sha256:[0-9a-f]{64}$/),session:text,revision:z.int().nonnegative()});
const expectedRevision=z.union([
  z.strictObject({count:z.literal(0),currentId:z.null(),number:z.null()}),
  z.strictObject({count:id,currentId:id,number:text})
]);
const receipt=z.strictObject({
  digest:z.string().regex(/^[0-9a-f]{64}$/), documentKey:text,
  before:stamp,after:stamp,
  // Type identity observed on the chosen symbol before edits. A loaded ID alone
  // cannot distinguish a later rename or replacement under the same key.
  symbol:z.strictObject({id,family:text,type:text}),
  sheets:z.array(z.strictObject({
    key:text,sheetId:id,titleBlockId:id,
    // Expected physical sheet revision. Null means no criterion, not a blank issue.
    revision:expectedRevision.nullable(),
    attachments:z.array(z.strictObject({
      elementId:id,viewId:id,
      // Reviewed schedule anchor on this sheet, relative to lower left, not
      // the midpoint of the planned schedule's reserved envelope.
      insertionIn:point.optional()
    })).min(1).max(16)
  })).min(1).max(16)
});

export type SheetChangeEvidence=z.input<typeof receipt>;
export type SheetReadStamp=z.input<typeof stamp>;
type Box=[number,number,number,number];
type Problem={code:string;sheet?:number;element?:number;other?:number};
type Measure={id:number;viewId:number;envelopeIn?:Box;labelIn?:Box;insertionIn?:number[]};
type Page={sheetId:number;blocks:{id:number;typeId:number}[];originIn:number[];attachments:Measure[]};
const common={
  preliminary:true,authority:'none',publicationAllowed:false,
  stillRequired:['source-link-and-template','actual-title-strip-print-and-seals',
    'visible-index-order-fields-and-sheet-revision','independent-plot-inspection','human-release']
} as const;
const unavailable=(code:string)=>({...common,status:'incomplete' as const,issues:[{code}],holds:[] as Problem[],pages:[] as Page[]});
const eps=1e-5; // Paper inches. Rounding guard only, not an office tolerance.
const eq=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=eps;
const valid=(b:Box)=>b.every(Number.isFinite)&&b[0]<b[2]&&b[1]<b[3];
const inside=(b:Box,a:Box)=>b[0]>=a[0]-eps&&b[1]>=a[1]-eps&&b[2]<=a[2]+eps&&b[3]<=a[3]+eps;
const tooClose=(a:Box,b:Box,gap:number)=>a[2]+gap>b[0]+eps&&b[2]+gap>a[0]+eps&&a[3]+gap>b[1]+eps&&b[3]+gap>a[1]+eps;
const same=(a:SheetReadStamp,b:SheetReadStamp)=>a.project===b.project&&a.session===b.session&&a.revision===b.revision;

/** Correlate a specific pre-edit project_sheets input. A hash alone confers no trust. */
export function sheetIntentDigest(original:unknown){
  const parsed=projectSheetsStudy.input.parse(original);
  return createHash('sha256').update('paper-readback/v1\n'+JSON.stringify(parsed)).digest('hex');
}

/** First creation of a small package, not partial/restart/rename or publishing.
 * Pass only the exact native queries, their retained native stamp and the
 * current live host stamp. Never derive any of these from task arguments.
 * Scope is the requested sheets, their placements and sheet-ID population.
 * Even a match here says nothing about schedule cell contents or PDF output. */
export function compareStarterSheetReadback(
  original:unknown,change:SheetChangeEvidence,current:SheetReadStamp,
  reads:readonly SheetReadRequest[],host:TrustedSheetReadSource & {
    /** Same retained batch as readBatch, from the server, never a client assertion. */
    stampFor:(orderedIds:string[])=>SheetReadStamp|null;
  }
){
  const read=assembleHostSheetInventory(reads,host);
  if(read?.status!=='consistent'||read.units!=='paper-inches-sheet-axes')
    return unavailable('incomplete-host-inventory');
  let observed:SheetReadStamp|null;
  try{observed=host.stampFor(reads.map(r=>r.operationId));}catch{return unavailable('retained-stamp-unavailable');}
  const request=projectSheetsStudy.input.safeParse(original);
  const stored=receipt.safeParse(change),live=stamp.safeParse(current),batch=stamp.safeParse(observed);
  if(!request.success||!stored.success||!live.success||!batch.success)return unavailable('missing-or-invalid-binding');
  const intent=request.data,bound=stored.data;
  if(bound.digest!==sheetIntentDigest(intent)||bound.documentKey!==intent.target.documentKey)
    return unavailable('different-plan');
  if(batch.data.project!=='sha256:'+host.documentFingerprint.replace(/^sha256:/,'')||
     bound.before.project!==bound.after.project||bound.before.session!==bound.after.session||
     bound.before.revision>=bound.after.revision||!same(live.data,bound.after)||!same(batch.data,live.data))
    return unavailable('wrong-project-session-or-revision');
  const expected=intent.standards.titleBlock;
  let plan:ReturnType<typeof projectSheetsStudy.calculate>;
  try{plan=projectSheetsStudy.calculate(intent);}catch{return unavailable('plan-not-replayable');}
  if(!expected||!expected.orientation||plan.status!=='candidate'||plan.pages.some(p=>p.boxes.some(b=>b.basis!=='candidate')))
    return unavailable('new-starter-plan-required');
  const plannedCount=plan.pages.reduce((n,p)=>n+p.boxes.length,0);
  if(plannedCount>48||bound.sheets.length!==plan.pages.length||new Set(bound.sheets.map(s=>s.key)).size!==bound.sheets.length)
    return unavailable('incomplete-or-oversized-effect-set');
  const known=new Set<number>([...intent.inventory.titleBlockTypeIds,...intent.inventory.views.map(v=>v.id),
    ...intent.inventory.sheets.flatMap(s=>[s.id,...s.placements.flatMap(v=>v.elementId?[v.elementId]:[])])]);
  const newIds=bound.sheets.flatMap(s=>[s.sheetId,s.titleBlockId,...s.attachments.map(p=>p.elementId)]);
  if(new Set(newIds).size!==newIds.length||newIds.some(i=>known.has(i)))return unavailable('ambiguous-effect-ids');
  const problems:Problem[]=[],holds:Problem[]=[],pages:Page[]=[];
  const facts=read.facts;
  const issue=(code:string,sheet?:number,element?:number,other?:number)=>problems.push({code,sheet,element,other});
  const hold=(code:string,sheet?:number,element?:number)=>holds.push({code,sheet,element});
  const baseline=intent.inventory.sheets;
  const catalog=facts.titleblock_types.filter(t=>t.id===expected.typeId);
  if(bound.symbol.id!==expected.typeId)return unavailable('different-planned-title-block');
  if(catalog.length!==1||!catalog[0].type.trim()||!catalog[0].family.trim())hold('title-block-symbol-not-observed');
  else if(catalog[0].family!==bound.symbol.family||catalog[0].type!==bound.symbol.type)
    issue('title-block-family-or-type-name-changed',undefined,bound.symbol.id);
  const prior=new Set(baseline.map(s=>s.id));
  for(const s of baseline){
    const now=facts.sheets.find(r=>r.id===s.id);
    if(!now||now.number!==s.number||now.name!==s.name)issue('prior-sheet-identity-drift',s.id);
  }
  for(const s of facts.sheets)
    if(!prior.has(s.id)&&!bound.sheets.some(b=>b.sheetId===s.id))issue('other-sheet-added',s.id);
  const wantsIndex=plan.pages.some(p=>p.boxes.some(b=>intent.inventory.views.some(v=>v.id===b.viewId&&v.kind==='sheet-list')));
  const u=expected.usableIn,usable:Box=[u.left,u.bottom,u.right,u.top];
  for(const target of plan.pages){
    const record=bound.sheets.find(r=>r.key===target.key);
    if(!record||record.attachments.length!==target.boxes.length||
       !target.boxes.every(b=>record.attachments.filter(r=>r.viewId===b.viewId).length===1))
      return unavailable('missing-or-ambiguous-effect');
    const sid=record.sheetId;
    const sheet=facts.sheets.find(r=>r.id===sid);
    if(!sheet){issue('missing-sheet-id',sid);continue;}
    if(sheet.placeholder||sheet.number!==target.number||sheet.name!==target.name)issue('sheet-identity',sid);
    if(wantsIndex&&sheet.sheetList!==true){
      if(sheet.sheetList===false)issue('excluded-from-index',sid);else hold('unknown-index-inclusion',sid);
    }
    const revision=record.revision,actual=sheet.revision;
    if(!revision||!actual)hold('unknown-sheet-revision',sid);
    else if(revision.count!==actual.count)issue('revision-count',sid);
    else if(actual.count>0&&(!actual.currentId||!actual.number?.trim()))hold('unnumbered-revision',sid);
    else if(revision.currentId!==actual.currentId||revision.number!==actual.number)issue('different-sheet-revision',sid);

    const blocks=facts.titleblocks.filter(t=>t.sheetId===sid),block=blocks[0];
    if(blocks.length!==1||block.id!==record.titleBlockId||block.typeId!==expected.typeId)
      issue('title-block-instance-or-type',sid,record.titleBlockId);
    else{
      if(block.axesAsAuthored===false)issue('title-block-axes',sid,block.id);
      else if(block.axesAsAuthored!==true)hold('unknown-title-block-axes',sid,block.id);
      if(block.widthIn===null||block.heightIn===null)hold('unknown-title-block-size',sid,block.id);
      else if(!eq(block.widthIn,expected.widthIn)||!eq(block.heightIn,expected.heightIn))issue('title-block-size',sid,block.id);
    }
    const existing=facts.placements.filter(r=>r.sheetId===sid);
    for(const extra of existing.filter(e=>!record.attachments.some(a=>a.elementId===e.id))){
      if(facts.views.find(v=>v.id===extra.viewId)?.kind==='revision-schedule')
        hold('embedded-revision-schedule',sid,extra.id);
      else issue('unexpected-placement',sid,extra.id);
    }
    const outline=sheet.outlineIn;
    if(!outline||!valid(outline)){hold('unknown-page-origin',sid);continue;}
    const [x,y,right,top]=outline,w=right-x,h=top-y;
    if(!eq(w,expected.widthIn)||!eq(h,expected.heightIn)||
       (expected.orientation==='portrait'?w>=h:h>=w))issue('page-size-or-orientation',sid);
    const local=(box:Box):Box=>[box[0]-x,box[1]-y,box[2]-x,box[3]-y];
    const attachments:Measure[]=[];
    pages.push({sheetId:sid,blocks:blocks.map(b=>({id:b.id,typeId:b.typeId})),originIn:[x,y],attachments});
    for(const box of target.boxes){
      const receipt=record.attachments.find(r=>r.viewId===box.viewId)!;
      const eid=receipt.elementId;
      const placement=existing.find(o=>o.id===eid);
      if(!placement||placement.viewId!==box.viewId){issue('placement-owner-id-or-view',sid,eid);continue;}
      const v=facts.views.find(v=>v.id===box.viewId);
      const intended=intent.inventory.views.find(v=>v.id===box.viewId);
      if(!v||!intended||v.kind!==intended.kind||v.isTemplate){issue('view-kind',sid,eid);continue;}
      if(box.scale!==null){
        if(v.scale===null)hold('unknown-scale',sid,eid);else if(v.scale!==box.scale)issue('view-scale',sid,eid);
      }
      if(box.scale===null&&v.kind==='plan')hold('plan-scale-unconfirmed',sid,eid);
      const area=box.boxIn as Box;
      const dim:Measure={id:eid,viewId:box.viewId};
      if(placement.kind==='viewport'&&box.anchor==='confirm-viewport-box'){
        if(receipt.insertionIn)return unavailable('schedule-anchor-applied-to-viewport');
        if(placement.rotation!=='None')issue('viewport-rotation',sid,eid);
        const cx=placement.centerIn[0]-x,cy=placement.centerIn[1]-y;
        if(!eq(cx,(area[0]+area[2])/2)||!eq(cy,(area[1]+area[3])/2))issue('viewport-center',sid,eid);
        const rect=local(placement.boxIn);
        if(!eq(cx,(rect[0]+rect[2])/2)||!eq(cy,(rect[1]+rect[3])/2))issue('inconsistent-center-with-box',sid,eid);
        if(placement.labelIn&&valid(placement.labelIn))dim.labelIn=local(placement.labelIn);
        else hold('unmeasured-viewport-label',sid,eid);
      }else if(placement.kind==='schedule'&&box.anchor==='resolve-schedule-insertion-point'){
        if(placement.segments?.count!==1)hold('unknown-or-split-schedule',sid,eid);
        dim.insertionIn=[placement.pointIn[0]-x,placement.pointIn[1]-y];
        if(!receipt.insertionIn)hold('unknown-schedule-anchor',sid,eid);
        else if(!eq(dim.insertionIn[0],receipt.insertionIn[0])||!eq(dim.insertionIn[1],receipt.insertionIn[1]))
          issue('schedule-insertion',sid,eid);
      }else{issue('wrong-placement-kind',sid,eid);continue;}
      if(placement.boxIn&&valid(placement.boxIn))dim.envelopeIn=local(placement.boxIn);
      else hold('unmeasured-envelope',sid,eid);
      if(dim.insertionIn&&dim.envelopeIn){
        const [ix,iy]=dim.insertionIn;
        if(!inside([ix,iy,ix,iy],dim.envelopeIn))hold('anchor-outside-schedule-envelope',sid,eid);
      }
      for(const shape of [dim.envelopeIn,dim.labelIn])if(shape){
        if(!inside(shape,usable))issue('outside-usable-paper',sid,eid);
        if(!inside(shape,area))issue('outside-reservation',sid,eid);
        for(const other of attachments)if([other.envelopeIn,other.labelIn].some(r=>r&&tooClose(r,shape,intent.standards.gapIn)))
          issue('paper-overlap-or-gap',sid,eid,other.id);
      }
      attachments.push(dim);
    }
  }
  const report={...common,status:problems.length?'mismatch' as const:holds.length?'incomplete' as const:'observed-envelope-match' as const,
    issues:problems,holds,pages};
  return Buffer.byteLength(JSON.stringify(report),'utf8')>23*1024?unavailable('result-too-large'):report;
}
