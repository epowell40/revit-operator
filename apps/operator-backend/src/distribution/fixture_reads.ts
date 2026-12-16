import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {z} from 'zod';
import {expandFixtureInventory,fixtureBytes,fixtureSchema} from './fixture_inventory.js';
import {fixtureScheduleInput,type FixtureInput} from './fixture_schedule.js';

const id=z.int().positive(),uid=z.string().min(1).max(128).regex(/\S/);
const point=z.tuple([z.number(),z.number(),z.number()]);
const nullable=z.string().max(1024).nullable();
const role=z.enum(['designation','remarks','mounting','cold.rough','hot.rough',
  'cold.runout','hot.runout','cold.hint','hot.hint','cold.units','hot.units']);
const fields=z.array(z.tuple([z.int(),z.string().min(1).max(1024),role,z.union([z.number(),nullable])])).max(40);
const typeRow=z.tuple([z.literal('T'),id,uid,uid,uid,nullable,nullable,nullable,nullable,fields]);
const instance=z.tuple([z.literal('I'),id,uid,id,id.nullable(),id.nullable(),id.nullable(),
  point.nullable(),point,point,z.tuple([point,point]).nullable(),z.boolean(),nullable,fields]);
const count=z.int().nonnegative().max(20000);
const packet=z.strictObject({
  schema:z.literal(fixtureSchema),year:z.enum(['2023','2024','2025','2026','2027']),
  source:z.int().nonnegative(),level:id,phase:id,bandFt:z.tuple([z.number(),z.number()]).nullable(),
  map:z.tuple([point,point,point,point]),datumFt:z.number(),hostPhases:z.array(id).min(1).max(64),
  identity:z.tuple([uid,uid.nullable(),uid,uid,z.int().nonnegative(),z.boolean()]),
  scanned:count,current:count,nonFamily:count,noLevel:count,noPoint:count,
  sameLevel:count,belowDatum:count,sameLevelNoPoint:count,omittedByBand:count.nullable(),fallbackLevel:count,
  types:count.max(256),instances:count.max(1024),stamp:z.int().min(0).max(2147483646),
  page:id.max(8),pages:id.max(8),rows:z.array(z.union([typeRow,instance])).max(1280)
});
const supplement=z.strictObject({schedule:fixtureScheduleInput.shape.schedule.optional(),page:fixtureScheduleInput.shape.page});

type Item=z.output<typeof instance>;
type Fields=z.output<typeof fields>;
type Key=z.output<typeof role>;

const sha=(x:string)=>createHash('sha256').update(x,'utf8').digest('hex');
const invalid=()=>Error('Use complete ordered fixture_inventory pages in one current revision. Verify source, phase mapping, floor or common band, and exact local type identities.');
const row=(x:unknown):Record<string,unknown>=>x&&typeof x==='object'&&!Array.isArray(x)?x as Record<string,unknown>:{};
export interface FixtureReadSource {
  // Server-owned only. Each page must pass the existing native receipt and current-binding checks.
  documentFingerprint:string;
  readBatch:(ids:string[])=>readonly string[]|null;
  programFor:(id:string)=>unknown;
}
function parse(raw:string,actual:unknown,binding:string) {
  if(typeof raw!=='string'||Buffer.byteLength(raw)>fixtureBytes)throw invalid();
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{throw invalid();}
  const hit=packet.safeParse(parsed);
  if(!hit.success)throw invalid();
  const {rows,page,...header}=hit.data;
  const {year,source,phase,level,bandFt,identity,hostPhases}=header;
  if(sha('revit-operator.project.v1\nproject-information-unique-id:'+identity[0].trim().toUpperCase())!==binding.replace(/^sha256:/,''))throw invalid();
  const expected=expandFixtureInventory({target_revit_year:year,step:'fixture_inventory',source,phase,level,page,
    ...(bandFt?{band_ft:bandFt}:{})});
  const op=row(actual),native=row(op.native_program);
  if(op.mode!=='read'||op.target_revit_year!==year||native.entry_type!==expected.native_program.entry_type||
     native.deadline_ms!==expected.native_program.deadline_ms||typeof op.source!=='string'||
     op.source.replace(/\r\n?/g,'\n')!==expected.source.replace(/\r\n?/g,'\n'))throw invalid();
  if(source===0?(identity[1]!==null||identity[2]!==identity[0]||!isDeepStrictEqual(hostPhases,[phase])||
      !isDeepStrictEqual(header.map,[[0,0,0],[1,0,0],[0,1,0],[0,0,1]])):!identity[1])throw invalid();
  const {sameLevel,belowDatum,sameLevelNoPoint,omittedByBand,fallbackLevel,datumFt}=header;
  if(sameLevel+fallbackLevel>header.current-header.nonFamily-header.noLevel||
    sameLevelNoPoint>header.noPoint||belowDatum+sameLevelNoPoint>sameLevel||
    (bandFt?omittedByBand===null||omittedByBand<sameLevelNoPoint||omittedByBand>sameLevel||
      omittedByBand-sameLevelNoPoint>header.current-header.nonFamily-header.noPoint-header.instances||
      bandFt[0]>=datumFt&&omittedByBand<belowDatum+sameLevelNoPoint||
      bandFt[1]<=datumFt&&sameLevel-omittedByBand>belowDatum:
      omittedByBand!==null||sameLevel+fallbackLevel!==header.instances))throw invalid();
  if(header.current>header.scanned||header.nonFamily>header.current||
    header.instances+(bandFt?header.noPoint:header.noLevel)>header.current-header.nonFamily||
    Math.max(header.noLevel,header.noPoint,header.instances)>header.current-header.nonFamily||
    !rows.length&&(header.pages!==1||header.instances||header.types))throw invalid();
  const marker=',"rows":[',start=raw.lastIndexOf(marker);
  if(start<0||!raw.endsWith(']}'))throw invalid();
  return {rows,page,header,encoded:raw.slice(start+marker.length,-2)};
}

function inspectGroup(all:ReturnType<typeof parse>[],index:number){
  const {header:h}=all[index],types=new Map<number,z.output<typeof typeRow>>(),items=new Map<number,Item[]>();
  const seen=new Set<number>(),uids=new Set<string>();
  let first=0,last=0,stamp=1;
  if(index+h.pages>all.length)throw invalid();
  for(let k=0;k<h.pages;k++){
    const {page,rows,header,encoded}=all[index+k];
    for(let j=0;j<encoded.length;j++)stamp=(stamp*131+encoded.charCodeAt(j))%2147483647;
    if(page!==k+1||!isDeepStrictEqual(h,header))throw invalid();
    for(const r of rows){
      const [kind,id,uid]=r;
      if(seen.has(id)||uids.has(uid)||h.year==='2023'&&id>2147483647)throw invalid();
      seen.add(id);uids.add(uid);
      if(kind==='T'){
        if(last||id<=first)throw invalid();
        types.set(id,r);first=id;
      }else{
        const [, , ,type,parent,level,,point,,,bounds]=r;
        if(!types.has(type)||id<=last||id===parent||bounds&&bounds[0].some((x,i)=>x>bounds[1][i])||
           (h.bandFt?!point||point[2]<h.bandFt[0]||point[2]>=h.bandFt[1]:level!==h.level))throw invalid();
        if(!items.has(type))items.set(type,[]);
        items.get(type)!.push(r);last=id;
      }
    }
  }
  if(stamp!==h.stamp||types.size!==h.types||seen.size!==h.types+h.instances||items.size!==types.size)throw invalid();
  const selected=[...items.values()].flat().filter(r=>r[5]===h.level);
  const direct=h.sameLevel-(h.omittedByBand??0),n=selected.length-direct;
  const below=selected.filter(r=>r[7]&&r[7][2]<h.datumFt).length;
  const missing=selected.filter(r=>!r[7]).length;
  const omittedPoints=h.omittedByBand===null?0:h.omittedByBand-h.sameLevelNoPoint;
  if(n<0||n>h.fallbackLevel||below>h.belowDatum+n||below<h.belowDatum-omittedPoints||
    !h.bandFt&&(missing<h.sameLevelNoPoint||below+missing>h.belowDatum+h.sameLevelNoPoint+n))throw invalid();
  return {h,types,items};
}
function lookup(fields:Fields,issues:{unknown:number;duplicate:number}) {
  const ids=new Set<number>(),result=new Map<Key,string|number|undefined>();
  for(const [id,,k,value] of fields){
    if(ids.has(id))throw invalid();
    ids.add(id);
    if(result.has(k)){result.set(k,undefined);issues.duplicate++;continue;}
    if(value===null||typeof value==='string'&&!value.trim()){issues.unknown++;result.set(k,undefined);}
    else result.set(k,value);
  }
  return result;
}
const identity=(s:string)=>{if(s.length>120||s.trim()!==s)throw invalid();return s;};
const text=(x:unknown)=>typeof x==='string'&&x.trim()?x:undefined;
function project(group:ReturnType<typeof inspectGroup>,q:FixtureInput,issues:{unknown:number;duplicate:number;localOverrides:number}){
  const {h,types,items}=group,source=h.source;
  for(const [typeId,t] of types){
    const name=identity(t[4]),family=identity(t[3]);
    const values=lookup(t[9],issues);
    const overrides=new Set<Key>();
    for(const x of items.get(typeId)!){
      const [,id,,,parent,,roomId,at,facing,hand,box,mirrored,,fields]=x;
      const room=roomId?source+'/'+roomId:undefined;
      if(source!==0){
        q.bodies.push({source,id,typeId,name,family,kind:'fixture',role:'unclassified',room,ownerId:parent??undefined});
        continue;
      }
      const local=lookup(fields,issues);
      for(const [k,v] of local){
        if(k==='designation')continue;
        if(v===undefined||v!==values.get(k))overrides.add(k);
      }
      // Exact recorded placements only. An insertion, box or room observation never establishes a service side.
      const pose=at&&box?sha(JSON.stringify([source,at,facing,hand,box,mirrored])):undefined;
      q.markers.push({source,id,typeId,name,room,pose,designation:text(local.get('designation'))});
    }
    if(source===0){
      for(const key of overrides)values.delete(key);
      issues.localOverrides+=overrides.size;
      const side=(s:'cold'|'hot')=>({rough:values.get(s+'.rough' as Key),runout:values.get(s+'.runout' as Key),
        hint:values.get(s+'.hint' as Key),units:values.get(s+'.units' as Key)});
      q.types.push({source,id:typeId,name,designation:text(values.get('designation')),description:text(t[6]),
        manufacturer:text(t[7]),model:text(t[8]),mounting:text(values.get('mounting')),remarks:text(values.get('remarks')),
        cold:side('cold'),hot:side('hot')});
    }
  }
}

export function fixtureFromReads(ids:string[],settings:unknown,host:FixtureReadSource){
  if(!Array.isArray(ids)||!ids.length||ids.length>8||new Set(ids).size!==ids.length||
     ids.some(id=>typeof id!=='string'||!id.trim()||id.length>512)||!host.documentFingerprint)throw invalid();
  const opts=supplement.safeParse(settings);
  if(!opts.success)throw Error('Supply only the applicable printed schedule and optional page.');
  const raw=host.readBatch([...ids]);
  if(!raw||raw.length!==ids.length)throw invalid();
  const all=raw.map((r,i)=>parse(r,host.programFor(ids[i]),host.documentFingerprint));
  const base=all[0].header,seen=new Set<number>(),sources=[];
  const revision=sha(JSON.stringify([raw,opts.data.schedule??[]]));
  const item:FixtureInput={revision,hostSource:0,units:'in',schedule:opts.data.schedule??[],
    markers:[],types:[],bodies:[],page:opts.data.page};
  const issues={unknown:0,duplicate:0,localOverrides:0};
  for(let i=0;i<all.length;){
    const group=inspectGroup(all,i),h=group.h;
    if(seen.has(h.source)||h.year!==base.year||h.identity[0]!==base.identity[0]||
      (i>0&&(base.source!==0||!h.hostPhases.includes(base.phase)||!isDeepStrictEqual(h.bandFt,base.bandFt)||
        !h.bandFt&&h.datumFt!==base.datumFt)))throw invalid();
    seen.add(h.source);
    project(group,item,issues);
    sources.push({source:h.source,level:h.level,phase:h.phase,instances:h.instances,
      datumFt:h.datumFt,sameLevel:h.sameLevel,belowDatum:h.belowDatum,sameLevelNoPoint:h.sameLevelNoPoint,
      omittedByBand:h.omittedByBand,fallbackLevel:h.fallbackLevel,
      unfilterable:h.bandFt?h.noPoint:h.noLevel,nonFamily:h.nonFamily,
      outside:h.current-h.nonFamily-(h.bandFt?h.noPoint:h.noLevel)-h.instances});
    i+=h.pages;
  }
  const checked=fixtureScheduleInput.safeParse(item);
  const missed=sources.filter(s=>s.omittedByBand);
  const cue='Band omitted fixtures assigned to this level. Compare the level-only read and check missing insertion points.';
  if(!item.markers.length&&!item.bodies.length&&missed.length)
    throw Error(cue+' '+missed.map(s=>'Source '+s.source+' omitted '+s.omittedByBand+' including '+s.sameLevelNoPoint+' without points.').join(' '));
  if(!checked.success||!item.markers.length&&!item.bodies.length)throw invalid();
  const input={method:'fixture_schedule' as const,items:[checked.data]};
  if(Buffer.byteLength(JSON.stringify(input))>256*1024)throw Error('Use a smaller verified floor or band.');
  return {input,context:{sources,issues,bandFt:base.bandFt,...(missed.length?{cue}:{}),
    limits:'Placed plumbing families only. Source rooms are clues. Missing or conflicting fields stay open. Check omitted categories, options, link mapping, poses, actual tags, service and issue scope separately.'}};
}
