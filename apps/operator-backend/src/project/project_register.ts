import {z} from 'zod';

// One externally scoped issue. Caller supplies visible printed evidence, never filenames or bookmarks.
const bytes=(x:unknown)=>Buffer.byteLength(JSON.stringify(x),'utf8');
const literal=(max:number)=>z.string().min(1).max(max).regex(/^\S(?:.*\S)?$/u).regex(/^[^\u0000-\u001f\u007f]+$/u);
const reference=literal(128), number=literal(64);
const evidence={
  state:z.enum(['visible','ambiguous','unreadable','retired']),
  number:number.optional(), candidates:z.array(number).min(1).max(8).optional(), title:literal(256).optional()
};
const indexRow=z.strictObject({...evidence,ref:reference,firstLineOnly:z.boolean().optional()});
const plottedPage=z.strictObject({
  ...evidence,document:reference,page:z.int().positive(),
  paperIn:z.tuple([z.number().positive(),z.number().positive()]).optional()
    .describe("Copy the measured pair verbatim in inches. Do not rotate or swap fields yourself."),
  paperFrame:z.enum(["stored","displayed","unknown"]).optional()
    .describe("Use displayed for already rotated dimensions, stored for unrotated dimensions, unknown when the evidence does not specify the frame."),
  rotation:z.union([z.literal(0),z.literal(90),z.literal(180),z.literal(270)]).optional()
});
const coverage=z.enum(['complete','partial','unknown']);
const input=z.strictObject({
  scope:reference,revision:reference,indexCoverage:coverage,pageCoverage:coverage,
  maskedIndexOccurrences:z.int().nonnegative().optional(),
  index:z.array(indexRow).max(1024),pages:z.array(plottedPage).max(1024),
  view:z.enum(['review','all']).optional(),offset:z.int().nonnegative().optional(),
  limit:z.int().positive().max(128).optional()
}).refine(q=>bytes(q)<=240*1024,{message:'Register input exceeds 240 KiB. Use one smaller, explicitly scoped comparison.'});
export type ProjectRegisterInput=z.infer<typeof input>;
type Index=z.infer<typeof indexRow>;
type Page=z.infer<typeof plottedPage>;

const fold=(t:string)=>t.toUpperCase().replace(/\s+/gu,' ');
const words=(t:string)=>t.match(/[\p{L}\p{N}\p{M}]+/gu)?.join(' ');
function compareTitle(i:Index,p:Page){
  if(!i.title||!p.title)return 'unknown';
  const a=fold(i.title),b=fold(p.title);
  if(a===b)return 'same_text';
  // A complete word followed by whitespace may be a wrapped line, never proof of the remaining title.
  if(i.firstLineOnly&&b.startsWith(a+' '))return 'prefix_only';
  if(words(a)&&words(a)===words(b))return 'punctuation_difference';
  return 'text_difference';
}
function displayed(p:Page):[number,number]|null {
  if(!p.paperIn)return null;
  const [w,h]=p.paperIn;
  if(p.paperFrame==="displayed"||w===h||p.rotation===0||p.rotation===180)return [w,h];
  if(p.paperFrame==="stored"&&(p.rotation===90||p.rotation===270))return [h,w];
  return null;
}
function orientation(p:Page) {
  const pair=displayed(p);
  if(!pair)return "unknown";
  const [w,h]=pair;
  return w>h?'landscape':w<h?'portrait':'square';
}
type Group={index:Index[];pages:Page[]};
type Row={
  status:'number_match'|'index_only'|'page_only'|'duplicate'|'ambiguous'|'unreadable'|'retired';
  index?:Index; page?:Page;
  titleComparison?:ReturnType<typeof compareTitle>;
  visibleCounts?:{index:number;pages:number};
  candidateElsewhere?:true;
};
function calculate(raw:ProjectRegisterInput){
  const q=input.parse(raw);
  if(!q.pages.length&&!q.index.length)throw Error('Supply an index observation or a plotted page.');
  const refs=new Set<string>(),physical=new Set<string>(),candidates=new Set<string>();
  const groups=new Map<string,Group>(),held:Row[]=[];
  const readings=()=>({visible:0,ambiguous:0,unreadable:0,retired:0});
  const observed={index:readings(),pages:readings()};
  function accept(x:Index|Page) {
    const side='ref' in x?'index':'pages';
    observed[side][x.state]++;
    if(x.state==='visible'){
      if(!x.number||x.candidates)throw Error('A visible number needs one literal value without alternatives.');
      const g=groups.get(x.number)??{index:[],pages:[]};
      if('ref' in x)g.index.push(x);
      else g.pages.push(x);
      groups.set(x.number,g);
      return;
    }
    if(x.state!=='retired'&&x.number!==undefined)throw Error('Put uncertain readings in candidates, never number.');
    if(x.candidates&&x.state!=='ambiguous')throw Error('Only ambiguous evidence may carry candidates.');
    for(const n of x.candidates??[])candidates.add(n);
    held.push('ref' in x?{status:x.state,index:x}:{status:x.state,page:x});
  }
  for(const i of q.index){
    if(refs.has(i.ref))throw Error('Repeated index reference. Give each printed row a distinct reference.');
    refs.add(i.ref);accept(i);
  }
  const sizes=new Set<string>();
  const orientations={portrait:0,landscape:0,square:0,unknown:0};
  const rotations={0:0,90:0,180:0,270:0,unknown:0};
  for(const p of q.pages){
    const ref=JSON.stringify([p.document,p.page]);
    if(physical.has(ref))throw Error('Repeated physical page. Resolve multiple readings on one page before comparing.');
    physical.add(ref);accept(p);
    orientations[orientation(p)]++;
    rotations[p.rotation??'unknown']++;
    if(p.paperFrame&&p.paperFrame!=="unknown"&&!p.paperIn)throw Error("A known paper frame requires dimensions.");
    const dims=displayed(p);
    if(dims)sizes.add(JSON.stringify(dims));
  }
  const counts={numberMatches:0,indexOnly:0,pageOnly:0,duplicateGroups:0,
    duplicateIndexNumbers:0,duplicatePageNumbers:0,numbersAlsoInCandidates:0};
  const titles={same_text:0,prefix_only:0,punctuation_difference:0,text_difference:0,unknown:0};
  const all:Row[]=[];
  for(const [n,g] of groups){
    const a=g.index.length,b=g.pages.length;
    const extra=candidates.has(n)?{candidateElsewhere:true as const}:{};
    if(extra.candidateElsewhere)counts.numbersAlsoInCandidates++;
    if(!a)counts.pageOnly++;
    if(!b)counts.indexOnly++;
    if(a>1||b>1){
      counts.duplicateGroups++;
      if(a>1)counts.duplicateIndexNumbers++;
      if(b>1)counts.duplicatePageNumbers++;
      // One observation per row, with no Cartesian product or silent choice of a winner.
      const base={status:'duplicate' as const,visibleCounts:{index:a,pages:b},...extra};
      for(const index of g.index)all.push({...base,index});
      for(const page of g.pages)all.push({...base,page});
    }else if(a&&b){
      counts.numberMatches++;
      const index=g.index[0],page=g.pages[0],titleComparison=compareTitle(index,page);
      titles[titleComparison]++;
      all.push({status:'number_match',index,page,titleComparison,...extra});
    }else if(a)all.push({status:'index_only',index:g.index[0],...extra});
    else all.push({status:'page_only',page:g.pages[0],...extra});
  }
  all.push(...held);
  const review=all.filter(x=>x.status!=='number_match'||x.candidateElsewhere||
    x.titleComparison!=='same_text'||!x.page||!displayed(x.page));
  const summary={
    scope:q.scope,revision:q.revision,indexCoverage:q.indexCoverage,pageCoverage:q.pageCoverage,
    observed,maskedIndexOccurrences:q.maskedIndexOccurrences??null,distinctVisibleNumbers:groups.size,
    counts,titles,indexFirstLines:q.index.filter(x=>x.state==='visible'&&x.firstLineOnly&&x.title).length,
    displayedPaper:{orientations,distinctSizes:sizes.size,rotations,
      singleKnownSizeIn:sizes.size===1?q.pages.map(displayed).find(Boolean):null,
      uncertainFrame:q.pages.filter(x=>x.paperIn&&!displayed(x)).length},
    allRows:all.length,reviewRows:review.length
  };
  const view=q.view??'review',list=view==='all'?all:review,offset=q.offset??0,rows:Row[]=[];
  if(offset&&(offset>=list.length))throw Error('Offset outside this view. Reuse next with unchanged evidence.');
  const reply=()=>({
    preliminary:true,authority:'none',summary,view,offset,
    rows:rows.map(r=>r.page?{...r,displayedIn:displayed(r.page)}:r),total:list.length,
    next:offset+rows.length<list.length?offset+rows.length:null,
    limits:'Exact visible numbers in the supplied scope only. One-sided counts include duplicate groups without a counterpart. Check uncertain readings, title continuations, mixed paper, revisions and delivery scope. Report only displayedIn for orientation. An unclear paper frame cannot establish a mismatch. No absence, creation, issue or approval established.'
  });
  for(const item of list.slice(offset,offset+(q.limit??64))){
    rows.push(item);
    if(bytes(reply())>22*1024){rows.pop();break;}
  }
  if((list.length&&!rows.length)||bytes(reply())>22*1024)throw Error('Register row cannot fit within 22 KiB.');
  return reply();
}

export const projectRegisterStudy={
  single:true as const,input,calculate,
  note:'Compare one revision of a visible printed sheet index with actual plotted title blocks. Give coverage of the supplied scope only. Use distinct index refs and document plus physical page (one-based). Mark each visible literal number exactly, including case, zeros and suffixes. Mark uncertain readings ambiguous with optional candidates, unreadable values unreadable and excluded overlays retired. Count already suppressed index occurrences separately, never twice. Set firstLineOnly for incomplete index titles. Preserve the supplied paperIn [width,height] in inches exactly and the rotation flag in degrees. Specify paperFrame only from evidence. The study converts stored sizes to displayedIn once. Never rotate dimensions yourself. A null displayedIn requires checking the frame. Review exceptions first or use view all. Keep inputs and view unchanged and pass next as offset until null. No files read or sheets created.'
};
