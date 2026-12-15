import {z} from 'zod';

/**
 * Preliminary fixture register. No model I/O, no target lookup, no matching by distance.
 * Element and type numbers are only meaningful within a source and a caller-defined revision.
 */
const id=z.number().int().positive(), source=z.number().int().nonnegative();
const label=z.string().trim().min(1).max(120);
const text=z.string().trim().max(1024);
const amount=z.number().finite().positive();
const value=z.union([z.string().max(120),z.number().finite(),z.array(amount).min(1).max(32)]).nullable().optional();
const service=z.strictObject({
  rough:value, runout:value, hint:value, units:z.union([z.string().max(48),z.number().finite()]).nullable().optional()
});
const printed=z.strictObject({
  mark:label, reference:label, fixture:label.optional(), note:text.optional(),
  manufacturer:label.optional(), model:label.optional(), quantity:z.number().int().nonnegative().optional(),
  cold:service.optional(), hot:service.optional()
});
const modelType=z.strictObject({
  source, id, name:label, designation:label.optional(), description:text.optional(), mounting:label.optional(),
  manufacturer:label.optional(),model:label.optional(),remarks:text.optional(),
  cold:service.optional(),hot:service.optional()
});
const marker=z.strictObject({
  source,id,typeId:id,name:label.optional(),designation:label.optional(),observedTag:label.optional(),
  room:label.optional(),pose:label.optional()
});
const body=z.strictObject({
  source,id,typeId:id.optional(),role:label,kind:z.enum(['fixture','context','unknown']),
  ownerId:id.optional(),room:label.optional(),family:label.optional(),name:label.optional()
});
const page=z.strictObject({
  table:z.enum(['types','markers','bodies','schedule','coincident','linkedTypes']).optional(),
  offset:z.number().int().nonnegative().optional(), limit:z.number().int().min(1).max(64).optional()
});
export const fixtureScheduleInput=z.strictObject({
  revision:label,hostSource:source,units:z.literal('in'),
  markers:z.array(marker).max(2048), bodies:z.array(body).max(2048),
  types:z.array(modelType).max(256),schedule:z.array(printed).max(256),
  page:page.optional()
});
export type FixtureInput=z.infer<typeof fixtureScheduleInput>;
type Service=z.infer<typeof service>;
type Row=z.infer<typeof printed>;
type Type=z.infer<typeof modelType>;
type Marker=z.infer<typeof marker>;
type Ref={source:number;id:number};
const key=(x:Ref)=>x.source+'/'+x.id;
const ordered=(a:string,b:string)=>a<b?-1:a>b?1:0;
function group<T>(xs:T[],fn:(v:T)=>string) {
  const out=new Map<string,T[]>();
  for(const x of xs) {const k=fn(x);if(!out.has(k))out.set(k,[]);out.get(k)!.push(x);}
  return out;
}
const distinct=(items:string[])=>Array.from(new Set(items)).sort(ordered);
function index<T extends Ref>(items:T[],kind:string) {
  const m=new Map<string,T>();
  for(const x of items) {
    if(m.has(key(x))) throw Error('Duplicate '+kind+' key '+key(x)+'. Reconcile input revisions first.');
    m.set(key(x),x);
  }
  return m;
}
const fmt=(v?:string)=>v?.trim().replace(/[‐‑‒–—−]/g,'-').replace(/\s+/g,' ').toUpperCase()??'';
// Normalize a letter prefix's separator only. Keep suffixes, ordinals and leading zeroes distinct.
const canonical=(v?:string)=>fmt(v).replace(/^([A-Z]+)\s*-\s*(?=\d)/,'$1-');
function nameCode(typeName:string,codes:Set<string>):string {
  const full=canonical(typeName);
  if(codes.has(full)) return full;
  return full.match(/^([A-Z]+-?\d+[A-Z0-9]*(?:-[A-Z0-9]+)*)(?=\s|$)/)?.[1]??'';
}
type Parsed={state:'sizes';inches:number[]}|{state:'dash'|'unknown'|'unparsed'};
const glyphs:Record<string,string>={'⅛':'1/8','¼':'1/4','⅜':'3/8','½':'1/2','⅝':'5/8','¾':'3/4','⅞':'7/8'};
function sizes(xs:number[]):Parsed {
  return xs.length && xs.every(x=>Number.isFinite(x)&&x>0) ?
    {state:'sizes',inches:[...xs].sort((a,b)=>a-b)} : {state:'unparsed'};
}
/** Null means an explicitly transcribed dash. Omission means no field was supplied. */
export function parseFixtureInches(v:Service['rough']):Parsed {
  if(v===null) return {state:'dash'};
  if(v===undefined) return {state:'unknown'};
  if(typeof v==='number') return sizes([v]);
  if(Array.isArray(v)) return sizes(v);
  let s=fmt(v).replace(/[”″“]/g,'"').replace(/[⅛¼⅜½⅝¾⅞]/g,(m,i,t)=>
    (i>0 && /\d/.test(t[i-1])?' ':'')+glyphs[m]);
  if(!s || /^(?:TBD|UNKNOWN|N\/A)$/.test(s)) return {state:'unknown'};
  if(s==='-') return {state:'dash'};
  const vals:number[]=[];
  while(s){
    // Counted inlets, decimal inches, simple or mixed fractions. Never convert an unlabelled metric token.
    const m=s.match(/^(?:\((\d+)\)\s*)?(?:(?:(\d+)[ -])?(\d+)\/(\d+)|(\d+(?:\.\d+)?|\.\d+))\s*(")?(?=\s*\(|$)/);
    if(!m || !m[0].length) return {state:'unparsed'};
    const n=m[1]===undefined?1:Number(m[1]);
    const d=m[5]===undefined?Number(m[2]??0)+Number(m[3])/Number(m[4]):Number(m[5]);
    if(!Number.isSafeInteger(n)||n<1||vals.length+n>32||!Number.isFinite(d)||d<=0)
      return {state:'unparsed'};
    vals.push(...Array(n).fill(d));
    s=s.slice(m[0].length).trim();
  }
  return sizes(vals);
}
function evidence(s?:Service){
  const raw=s?.units;
  const u=typeof raw==='number'?raw:typeof raw==='string'&&/^\s*\d+(\.\d+)?\s*$/.test(raw)&&Number.isFinite(Number(raw))?Number(raw):null;
  return {rough:parseFixtureInches(s?.rough),runout:parseFixtureInches(s?.runout),
    hint:parseFixtureInches(s?.hint),fixtureUnits:u,raw:s??{}};
}
function compareServices(side:'cold'|'hot',a:Service|undefined,b:Service|undefined,flags:Set<string>){
  const model=evidence(a), drawing=evidence(b);
  const flag=(reason:string)=>flags.add(side+'_'+reason);
  function check(s:ReturnType<typeof evidence>,source:string){
    const {rough,runout,hint,fixtureUnits}=s;
    if(rough.state==='sizes' && runout.state==='dash')flag(source+'_inlet_without_runout');
    if(runout.state==='sizes' && rough.state==='dash')flag(source+'_runout_without_inlet');
    if(runout.state==='sizes' && runout.inches.length!==1)flag(source+'_multiple_runouts');
    if(rough.state==='dash' && runout.state==='dash' &&
       (hint.state==='sizes'||(fixtureUnits??0)>0))flag(source+'_positive_hint_against_dashes');
    if(fixtureUnits!==null && (!Number.isFinite(fixtureUnits)||fixtureUnits<0))flag(source+'_invalid_units');
    if(fixtureUnits===null && typeof s.raw.units==='string' &&
       !['','-','TBD','N/A','UNKNOWN'].includes(fmt(s.raw.units)))flag(source+'_unparsed_units');
    if(hint.state==='unparsed')flag(source+'_unparsed_hint');
  }
  check(model,'model');check(drawing,'schedule');
  for(const field of ['rough','runout'] as const){
    const x=model[field],y=drawing[field];
    if(x.state==='unknown'||x.state==='unparsed')flag('model_'+field+'_'+x.state);
    if(y.state==='unknown'||y.state==='unparsed')flag('schedule_'+field+'_'+y.state);
    if(x.state==='sizes' && y.state==='sizes'){
      if(x.inches.length!==y.inches.length || x.inches.some((n,i)=>n!==y.inches[i]))
        flag(field+'_size_or_count_differs');
    } else if((x.state==='sizes'&&y.state==='dash')||(x.state==='dash'&&y.state==='sizes')){
      flag(field+'_size_against_dash');
    }
  }
  if(drawing.rough.state==='dash' && drawing.runout.state==='dash' &&
     ((model.fixtureUnits??0)>0 || model.hint.state==='sizes'))flag('model_duty_against_schedule_dashes');
  return {model,drawing};
}
function cues(text:string) {
  const value=fmt(text);
  const result:string[]=[];
  for(const [k,re] of [
    ['wrist',/\bWRIST\b/],['infrared',/\bINFRARED\b/],['oval',/\bOVAL\b/],
    ['undermount',/\bUNDER[ -]?MOUNT(?:ED)?\b/],['wall_hung',/\bWALL[ -]HUNG\b/],
    ['self_rim',/\bSELF[ -]RIMMING\b/],['floor_mounted',/\bFLOOR[ -]MOUNTED\b/]
  ] as const) if(re.test(value)) result.push(k);
  return result;
}
const incompatibilities=[['wrist','infrared'],['undermount','wall_hung','self_rim','floor_mounted']];
function contradictions(c:string[]) {
  return incompatibilities.flatMap(group=>group.filter(x=>c.includes(x)).length>1?
    [group.filter(x=>c.includes(x)).join('_vs_')]:[]);
}

function compareDescription(t:Type|undefined,r:Row|undefined,printedRows:Row[],flags:Set<string>){
  const model=cues([t?.description,t?.mounting].join(' '));
  const official=cues([r?.fixture,r?.note].join(' '));
  const self=contradictions(model);
  if(self.length)flags.add('contradictory_model_description');
  if(contradictions(official).length)flags.add('contradictory_schedule_description');
  const different=contradictions(distinct([...model,...official])).filter(x=>!self.includes(x));
  if(different.length)flags.add('model_schedule_description_differs');
  for(const k of ['manufacturer','model'] as const) {
    if(r?.[k] && !t?.[k])flags.add('missing_model_'+k);
    if(r?.[k] && t?.[k] && fmt(t[k])!==fmt(r[k])){
      const a=fmt(t[k]),b=fmt(r[k]);
      if(a.replace(/[ -]/g,'')===b.replace(/[ -]/g,''))flags.add(k+'_format_differs');
      else if(a.startsWith(b+' ') || b.startsWith(a+' '))flags.add(k+'_label_needs_review');
      else flags.add(k+'_differs');
    }
  }
  // Related suffixes are leads for the reviewer only. Never replace a mark from prose.
  const related = r ? printedRows.flatMap(other=>{
    const c=canonical(other.mark), base=canonical(r.mark);
    if(c===base || (!c.startsWith(base+'-') && !base.startsWith(c+'-')))return [];
    const hints=cues([other.fixture,other.note].join(' '));
    const shared=hints.filter(x=>model.includes(x) && !official.includes(x));
    return shared.length ? [{mark:other.mark,reference:other.reference,shared}] : [];
  }):[];
  if(related.length)flags.add('related_mark_has_descriptive_overlap');
  return {model,official,self,different,related};
}
function candidate(t:Type|undefined,markers:Marker[],codes:Set<string>) {
  const head=nameCode(t?.name??'',codes);
  const supplied=distinct([t?.designation,...markers.flatMap(x=>[x.designation,x.observedTag,nameCode(x.name??'',codes)])]
    .map(canonical).filter(Boolean));
  const all=distinct([head,...supplied].filter(Boolean));
  const reasons=new Set<string>();
  if(!t) reasons.add('type_missing');
  if(!all.length)reasons.add('designation_unknown');
  if(all.length>1)reasons.add('designation_conflict');
  if(t && head && head!==canonical(t.name))reasons.add('name_has_variant_or_descriptor');
  if(t && markers.some(m=>m.name && fmt(m.name)!==fmt(t.name)))reasons.add('marker_type_name_disagrees');
  const sole=all.length===1 ? all[0]:null;
  return {head,sole,all,reasons};
}
const limits=[
  'Preliminary comparison only. No substitution, installed quantity, fixture ownership, connectivity, load, routing, approval or write.',
  'Tags are unverified unless supplied as observations. Raw marker and linked counts are independent. Coincident poses are review leads.',
  'Null is a printed dash. Omitted or unparsed values remain unknown. Hints and fixture units never supply a missing dimension.',
  'Check raw names, descriptions, suffixes, units, revision and scope against the source schedule before use.'
];
function ledger(p:FixtureInput) {
  if(!p.markers.length && !p.bodies.length && !p.types.length && !p.schedule.length)
    throw Error('Provide a source inventory or a printed schedule.');
  if(p.markers.some(x=>x.source!==p.hostSource)||p.types.some(t=>t.source!==p.hostSource)
    || p.bodies.some(b=>b.source===p.hostSource))
    throw Error('Keep markers and local types in the host and linked bodies in separate sources.');
  const catalog=index(p.types,'type');
  index(p.markers,'marker');
  const linked=index(p.bodies,'linked body');
  const byMark=group(p.schedule,x=>canonical(x.mark)),codes=new Set(byMark.keys());
  const byType=group(p.markers,x=>x.source+'/'+x.typeId);
  const byPose=group(p.markers.filter(x=>x.pose!==undefined),x=>x.source+'/'+x.pose);
  const repeated=[...byPose.values()].filter(xs=>xs.length>1);
  const coincident=repeated.map(xs=>({refs:xs.map(key).sort(ordered),
    types:distinct(xs.map(m=>m.source+'/'+m.typeId))})).sort((a,b)=>ordered(a.refs[0],b.refs[0]));
  const simultaneous=new Set(coincident.flatMap(g=>g.refs));
  const candidateTypes=distinct([...catalog.keys(),...byType.keys()]).map(typeKey=>{
    const t=catalog.get(typeKey),items=byType.get(typeKey)??[];
    return {typeKey,t,items,...candidate(t,items,codes)};
  });
  const byCode=group(candidateTypes.filter(t=>t.sole!==null),t=>t.sole!);
  const types=candidateTypes.map(({typeKey,t,items,all,sole,head,reasons})=>{
    const rows=sole?byMark.get(sole)??[]:[];
    const match=rows.length===1 ? rows[0] : undefined;
    if(!items.length)reasons.add('no_markers_for_type');
    if(!rows.length)reasons.add(sole?'no_schedule_row':'no_unique_designation');
    if(rows.length>1)reasons.add('duplicate_schedule_rows');
    if(sole && (byCode.get(sole)?.length??0)>1)reasons.add('multiple_types_share_mark');
    if(items.some(m=>simultaneous.has(key(m))))reasons.add('coincident_markers');
    if(items.some(m=>!m.pose))reasons.add('pose_not_supplied');
    if(items.some(m=>!m.room))reasons.add('room_unconfirmed');
    const description=compareDescription(t,match,p.schedule,reasons);
    const cold=compareServices('cold',t?.cold,match?.cold,reasons);
    const hot=compareServices('hot',t?.hot,match?.hot,reasons);
    const unresolvedRefs=items.filter(m=>!m.observedTag).length;
    return {typeKey,name:t?.name??null,designationHint:t?.designation??null,nameToken:head||null,
      candidate:sole,candidateTokens:all,printed:match??null,model:t??null,
      rawMarkers:items.length,markerRefs:items.map(key).sort(ordered),unobservedTags:unresolvedRefs,
      description,cold,hot,flags:[...reasons].sort(ordered)};
  });
  const schedule=p.schedule.map((r,line)=>{
    const code=canonical(r.mark), contenders=byCode.get(code)??[];
    const markers=contenders.flatMap(x=>x.items), poses=markers.filter(x=>x.pose);
    const notes=new Set<string>();
    const unique=byMark.get(code)!.length===1;
    if(!unique) notes.add('duplicate_schedule_rows');
    if(!markers.length) notes.add('no_unambiguous_marker');
    if(contenders.length>1) notes.add('multiple_types_share_mark');
    if(markers.some(m=>simultaneous.has(key(m))))notes.add('coincident_markers');
    if(r.quantity!==undefined && unique && markers.length!==r.quantity) notes.add('quantity_differs_from_raw_markers');
    const noPose=markers.length-poses.length;
    return {line:line+1,code,row:r,typeKeys:contenders.map(x=>x.typeKey),
      rawMarkers:unique?markers.length:null,distinctKnownPoses:unique?new Set(poses.map(m=>m.pose)).size:null,
      noPose:unique?noPose:null,flags:[...notes].sort(ordered)};
  });
  const markers=p.markers.map(m=>({ref:key(m),typeKey:m.source+'/'+m.typeId,
    modelName:m.name??null,hint:m.designation??null,observedTag:m.observedTag??null,room:m.room??null,
    pose:m.pose??null,coincident:simultaneous.has(key(m))})).sort((a,b)=>ordered(a.ref,b.ref));
  const bodies=p.bodies.map(b=>{
    const parent=b.ownerId===undefined?null:b.source+'/'+b.ownerId;
    return {ref:key(b),kind:b.kind,role:b.role,room:b.room??null,family:b.family??null,name:b.name??null,
      typeKey:b.typeId===undefined?null:b.source+'/'+b.typeId,
      parent,parentInInventory:parent?linked.has(parent):null};
  }).sort((a,b)=>ordered(a.ref,b.ref));
  const count=(values:string[])=>[...group(values,x=>x)].sort(([a],[b])=>ordered(a,b)).map(([key,v])=>({key,count:v.length}));
  // Independent starter by linked type. Never join to local markers by type text, role or room.
  const linkedTypes=[...group(bodies.filter(b=>b.kind==='fixture'),b=>b.typeKey??'untyped:'+b.ref)]
    .sort(([a],[b])=>ordered(a,b)).map(([,xs])=>{
      const roles=distinct(xs.map(b=>b.role));
      const names=distinct(xs.map(x=>x.name??'').filter(Boolean));
      const families=distinct(xs.map(x=>x.family??'').filter(Boolean));
      const flags=[
        ...(!xs[0].typeKey?['type_unknown']:[]),
        ...(roles.length>1||families.length>1||names.length>1?['inconsistent_type_labels']:[]),
        ...(xs.some(x=>x.parent)?['nested_body_review']:[]),
        ...(xs.some(x=>!x.room)?['room_unconfirmed']:[])
      ];
      return {typeKey:xs[0].typeKey,roles,names,families,rawRows:xs.length,
        roomsWithEvidence:new Set(xs.map(x=>x.room).filter(Boolean)).size,
        nested:xs.filter(x=>x.parent).length,bodyRefs:xs.map(b=>b.ref),flags,
        status:'designation_and_services_unassigned'};
    });
  const summary={
    revision:p.revision, authority:'none',preliminary:true,units:p.units,
    hostMarkers:markers.length,unobservedTags:markers.filter(x=>!x.observedTag).length,
    distinctKnownPoses:byPose.size,unknownPose:markers.filter(x=>!x.pose).length,
    coincidentGroups:coincident.length,coincidentIds:simultaneous.size,
    linkedRows:bodies.length,linkedTypeGroups:linkedTypes.length,linkedKinds:count(bodies.map(x=>x.kind)),
    linkedFixtureRoles:count(bodies.filter(x=>x.kind==='fixture').map(x=>x.role)),
    linkedNestedFixtures:bodies.filter(x=>x.kind==='fixture'&&x.parent).length,
    typeRows:types.length,typesWithReviewFlags:types.filter(x=>x.flags.length).length,
    typeRowsWithSinglePrintedCandidate:types.filter(x=>x.printed).length,
    printedRows:schedule.length,distinctPrintedMarks:codes.size,
    printedRowsWithReviewFlags:schedule.filter(x=>x.flags.length).length,
    scopeHolds:[
      ...(!markers.length?['no_host_markers']:[]),...(!bodies.length?['no_linked_inventory']:[]),
      ...(!schedule.length?['no_printed_schedule']:[]),...(!p.types.length?['no_model_types']:[])]
  };
  return {summary,types,schedule,markers,bodies,coincident,linkedTypes,limits:[...limits]};
}
export function reconcileFixtures(raw:unknown) {
  return ledger(fixtureScheduleInput.parse(raw));
}
export function fixturePage(p:FixtureInput) {
  const result=ledger(p);
  const table=p.page?.table??'types',offset=p.page?.offset??0,count=p.page?.limit??8;
  const list=result[table];
  if(offset>list.length || (list.length && offset===list.length))throw Error('Page offset is outside the register.');
  const rows:unknown[]=[];
  const envelope=()=>({summary:result.summary,table,offset,total:list.length,rows,
    next:offset+rows.length<list.length?offset+rows.length:null,limits:result.limits});
  for(let i=offset;i<Math.min(offset+count,list.length);i++) {
    rows.push(list[i]);
    if(Buffer.byteLength(JSON.stringify(envelope()),'utf8')>22*1024) {rows.pop();break;}
  }
  if((list.length&&!rows.length) || Buffer.byteLength(JSON.stringify(envelope()),'utf8')>22*1024)
    throw Error('A complete row or summary exceeds the page budget. Use a smaller documented scope.');
  return envelope();
}
export const fixtureScheduleStudy={
  input:fixtureScheduleInput,calculate:fixturePage,single:true,
  note:'Preliminary fixture schedule comparison, one item. Supply one versioned scope in inches. Markers and types are local. Linked bodies are separate inventory, never added to marker quantities. Keep raw names, observed tags and printed suffixes. Null means a transcribed dash, omit unavailable fields. rough is an inlet list or source text. runout is a single branch size. hint and units are independent family clues. pose requires an exact recorded placement signature. Use page.table and page.offset with unchanged inputs until next is null. Review differences without assuming installation, substitution, service, quantity or authority.'
};
