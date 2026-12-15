import {createHash} from 'node:crypto';
import {z} from 'zod';
import {
  expandSheetInventory,inventorySchema,maxCandidates,maxPageBytes,sheetInventoryQuery,sheetSections,sheetYears,
  type SheetInventoryQuery
} from './sheet_inventory.js';

const id=z.int().positive(),count=z.int().min(0).max(maxCandidates);
const text=z.string().min(1).max(200);
const point=z.tuple([z.number(),z.number()]);
const box=z.tuple([z.number(),z.number(),z.number(),z.number()]).refine(([l,b,r,t])=>l<=r&&b<=t);
const binding=z.strictObject({
  projectUid:text,saveVersion:z.string().uuid(),saveCount:z.int().nonnegative(),modified:z.boolean()
});
// Legacy rows remain readable, but absent evidence must never count as a match.
const revision=z.strictObject({count:z.int().nonnegative(),currentId:id.nullable(),number:text.nullable()})
  .refine(r=>r.currentId===null?r.number===null:r.count>0);
const segments=z.strictObject({count:z.int().positive(),index:z.int().min(-1)}).refine(r=>r.index<r.count);
const sheet=z.strictObject({id,number:text,name:text,placeholder:z.boolean(),sheetList:z.boolean().nullable(),
  outlineIn:box.nullable(),revision:revision.nullable().optional()});
const type=z.strictObject({id,family:text,type:text});
const titleblock=z.strictObject({id,sheetId:id,typeId:id,
  axesAsAuthored:z.boolean().nullable().optional(),widthIn:z.number().positive().nullable(),heightIn:z.number().positive().nullable()});
const view=z.strictObject({
  id,name:text,kind:z.enum(['revision-schedule','sheet-list','schedule','panel-schedule','plan','3d','drafting','legend','other']),
  nativeType:text,isTemplate:z.boolean(),templateId:id.nullable(),scale:id.nullable()
});
const placement=z.discriminatedUnion('kind',[
  z.strictObject({id,sheetId:id,viewId:id,kind:z.literal('viewport'),centerIn:point,boxIn:box,labelIn:box.nullable(),rotation:text}),
  z.strictObject({id,sheetId:id,viewId:id,kind:z.literal('schedule'),pointIn:point,boxIn:box.nullable().optional(),segments:segments.nullable().optional()}),
  z.strictObject({id,sheetId:id,viewId:id,kind:z.literal('panel-schedule'),pointIn:point,boxIn:box.nullable().optional()})
]);
const schemas={sheets:sheet,titleblock_types:type,titleblocks:titleblock,views:view,placements:placement};
type Section=typeof sheetSections[number];
type Facts={ [K in Section]:z.infer<(typeof schemas)[K]>[] };
const envelope=z.strictObject({
  schema:z.literal(inventorySchema),year:z.enum(sheetYears),section:z.enum(sheetSections),
  sheetId:id.nullable(),offset:count,limit:z.int().min(1).max(32),total:count,
  returned:z.int().min(0).max(32),next:count.nullable(),supported:z.boolean(),complete:z.boolean(),
  document:binding,units:z.literal('paper-inches-sheet-axes'),rows:z.array(z.unknown()).max(32)
});
const problem=z.strictObject({
  schema:z.literal(inventorySchema),year:z.enum(sheetYears),section:z.enum(sheetSections),sheetId:id.nullable(),
  offset:count,complete:z.literal(false),document:binding.nullable(),
  problem:z.enum(['active-host-project-required','missing-project-identity','missing-document-version','unknown-sheet',
    'section-scan-cap','invalid-offset','individual-row-too-large','packet-too-large','host-read-unavailable'])
});

export interface SheetReadRequest {operationId:string; query:SheetInventoryQuery}
export interface TrustedSheetReadSource {
  /** Server-owned only. Do not translate these properties into provider arguments.
   * readBatch must be retainedNativeReadBatchV2 on this same active snapshot. */
  documentFingerprint:string;
  programFor:(operationId:string)=>unknown;
  readBatch:(orderedIds:string[])=>readonly string[]|null;
}
export type SheetInventoryResult=
  | {status:'incomplete';reason:string;section?:Section;next?:number}
  | {status:'consistent';authority:'none';units:'paper-inches-sheet-axes';facts:Facts;review:string[]};
const fail=(reason:string,section?:Section,next?:number):SheetInventoryResult=>({
  status:'incomplete',reason,...(section?{section}:{}),...(next!==undefined?{next}:{})
});

/** Same project-information anchor as OperatorRevitBatchBinding. Title and path
 * fallbacks are intentionally unavailable in this inventory. */
export function sheetProjectFingerprint(uid:string):string {
  return 'sha256:'+createHash('sha256')
    .update('revit-operator.project.v1\nproject-information-unique-id:'+uid.trim().toUpperCase(),'utf8').digest('hex');
}
const asObject=(v:unknown):Record<string,unknown> =>
  v && typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:{};

/** Join only a single retained batch. Never splice multiple independent batches
 * to get around the existing eight-read freshness boundary. All output is
 * server-side data and requires deliberate summarization before display. */
export function assembleHostSheetInventory(
  reads:readonly SheetReadRequest[],host:TrustedSheetReadSource
):SheetInventoryResult{
  if(!Array.isArray(reads)||reads.length<sheetSections.length||reads.length>8)return fail('five-to-eight-retained-reads-required');
  const seen=new Set<string>(),queries:SheetInventoryQuery[]=[];
  for(const read of reads){
    if(!read||typeof read.operationId!=='string'||!read.operationId.trim()||read.operationId.length>512||
       seen.has(read.operationId))return fail('ambiguous-operation-id');
    seen.add(read.operationId);
    const parsed=sheetInventoryQuery.safeParse(read.query);
    if(!parsed.success)return fail('invalid-query');
    const q=parsed.data;
    if(q.sheet_id!==undefined)return fail('filtered-scope-cannot-cover-host',q.section);
    if(queries.length&&queries[0].target_revit_year!==q.target_revit_year)return fail('target-year-changed');
    queries.push(q);
    const expected=expandSheetInventory(q);
    let value:Record<string,unknown>;
    try{value=asObject(host.programFor(read.operationId));}catch{return fail('program-unavailable');}
    const native=asObject(value.native_program);
    if(value.mode!=='read'||value.target_revit_year!==expected.target_revit_year||
       native.entry_type!==expected.native_program.entry_type||native.deadline_ms!==expected.native_program.deadline_ms||
       typeof value.source!=='string'||value.source.replace(/\r\n?/g,'\n')!==expected.source.replace(/\r\n?/g,'\n'))
      return fail('source-mismatch',q.section);
  }
  let packets:readonly string[]|null;
  try{packets=host.readBatch([...seen]);}catch{return fail('unavailable-retained-batch');}
  if(!packets||packets.length!==queries.length)return fail('same-revision-receipts-required');
  let documentStamp='';
  const pages=new Map<Section,{total:number;offset:number;lastId:number;finished:boolean}>();
  const facts:Facts={sheets:[],titleblock_types:[],titleblocks:[],views:[],placements:[]};
  const ids=new Set<number>();
  for(const [i,q] of queries.entries()){
    const packet=packets[i];
    if(typeof packet!=='string'||packet.length>maxPageBytes||Buffer.byteLength(packet,'utf8')>maxPageBytes)
      return fail('page-byte-limit',q.section);
    let value:unknown;
    try{value=JSON.parse(packet);}catch{return fail('invalid-packet',q.section);}
    const error=problem.safeParse(value);
    if(error.success)return fail(error.data.problem,q.section);
    const parsed=envelope.safeParse(value);
    if(!parsed.success)return fail('packet-shape',q.section);
    const p=parsed.data;
    if(p.section!==q.section||p.year!==q.target_revit_year||p.sheetId!==null||
       p.offset!==(q.offset??0)||p.limit!==(q.limit??16))return fail('query-mismatch',q.section);
    if(!p.supported)return fail('unsupported-native-row',q.section);
    if(!p.document.projectUid.trim()||sheetProjectFingerprint(p.document.projectUid)!==
      'sha256:'+String(host.documentFingerprint).replace(/^sha256:/,''))return fail('wrong-project',q.section);
    const stamp=JSON.stringify(p.document);
    if(documentStamp&&documentStamp!==stamp)return fail('document-version-changed',q.section);
    documentStamp=stamp;
    const prior=pages.get(p.section);
    if(prior?.finished||p.offset!==(prior?.offset??0)||p.total!==(prior?.total??p.total))return fail('page-gap-overlap-or-count-change',p.section);
    const end=p.offset+p.returned;
    if(p.returned!==p.rows.length||p.returned>p.limit||end>p.total||(!p.returned&&p.total>0)||
       p.complete!==(p.offset===0&&end===p.total)||p.next!==(end===p.total?null:end))
      return fail('inconsistent-coverage',p.section);
    let lastId=prior?.lastId??0;
    for(const raw of p.rows){
      const row=schemas[p.section].safeParse(raw);
      if(!row.success)return fail('unrecognized-native-row',p.section);
      if(row.data.id<=lastId||ids.has(row.data.id))return fail('unstable-or-duplicate-id',p.section);
      lastId=row.data.id;ids.add(lastId);
      (facts[p.section] as {id:number}[]).push(row.data);
    }
    pages.set(p.section,{total:p.total,offset:end,lastId,finished:p.next===null});
  }
  for(const section of sheetSections){
    const state=pages.get(section);
    if(!state?.finished)return fail('missing-page',section,state?.offset??0);
  }
  const sheets=new Map(facts.sheets.map(x=>[x.id,x]));
  const views=new Map(facts.views.map(x=>[x.id,x]));
  const types=new Set(facts.titleblock_types.map(x=>x.id));
  const numbers=facts.sheets.map(s=>s.number.trim().normalize('NFKC').toUpperCase());
  if(numbers.some(s=>!s)||new Set(numbers).size!==numbers.length)return fail('ambiguous-sheet-number','sheets');
  if(facts.titleblocks.some(t=>!types.has(t.typeId)||!sheets.has(t.sheetId)))return fail('unbound-title-block','titleblocks');
  if(facts.views.some(v=>v.templateId!==null&&!views.get(v.templateId)?.isTemplate))return fail('unbound-template','views');
  for(const p of facts.placements){
    const s=sheets.get(p.sheetId),v=views.get(p.viewId);
    if(!s||s.placeholder||!v||v.isTemplate)return fail('unbound-placement','placements');
    const kind=v.kind==='panel-schedule'?'panel-schedule':
      ['schedule','sheet-list','revision-schedule'].includes(v.kind)?'schedule':'viewport';
    if(kind!==p.kind)return fail('placement-kind-conflict','placements');
  }
  const review=[
    'verify-target-template-and-architect-link-separately',
    'confirm-page-orientation-origin-and-usable-area',
    'confirm-paper-footprints-source-coverage-and-rendered-fit',
    'inspect-index-fields-order-and-publication-evidence-separately'
  ];
  if(facts.sheets.some(s=>!s.placeholder&&facts.titleblocks.filter(t=>t.sheetId===s.id).length!==1))
    review.push('missing-or-multiple-title-blocks');
  if(facts.titleblocks.some(t=>t.widthIn===null||t.heightIn===null))review.push('unknown-sheet-dimensions');
  if(facts.sheets.some(s=>!s.placeholder&&(!s.revision||s.revision.count>0&&!s.revision.number)))
    review.push('current-numbered-revision-unknown');
  if(facts.titleblocks.some(b=>b.axesAsAuthored!==true))review.push('title-block-axes-unresolved');
  if(facts.placements.some(p=>p.kind!=='viewport'))review.push('schedule-insertion-is-not-a-center');
  if(facts.placements.some(p=>p.kind!=='viewport'&&!p.boxIn))review.push('schedule-envelope-unknown');
  if(facts.placements.some(p=>p.kind==='schedule'&&p.segments?.count!==1))
    review.push('schedule-segment-review');
  if(facts.placements.some(p=>p.kind==='viewport'&&p.labelIn===null))review.push('viewport-label-extent-unknown');
  if(facts.placements.some(p=>['other','revision-schedule','panel-schedule'].includes(views.get(p.viewId)!.kind)))
    review.push('special-view-kind-requires-independent-mapping');
  return {status:'consistent',authority:'none',units:'paper-inches-sheet-axes',facts,review};
}
