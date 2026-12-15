/** Host-only reducer over retained native program receipts. Selection, file
 * identity, permission, worksharing review and editing are separate concerns. */
import {z} from 'zod'
import {retainedNativeReadTextV2,retainedNativeReadBatchV2} from '../assignments/native_program_result_presentation_v2.js'
import {assessIntake} from './intake.js'
import {sheetProjectFingerprint} from './sheet_inventory_pages.js'
import {sameAssignmentBindingV2} from '../domain/assignment-kernel/identity.js'
import {coordinateSchema,coordinateBytes,expandProjectCoordinates,years,type GridSelection} from './project_coordinates.js'

type Snapshot=Parameters<typeof retainedNativeReadBatchV2>[0]
const id=z.int().positive(), label=z.string().min(1).max(200).refine(s=>!!s.trim())
const number=z.number().min(-1e9).max(1e9),xyz=z.tuple([number,number,number])
const frame=z.tuple([xyz,xyz,xyz,xyz])
type P=z.infer<typeof xyz>
type F=z.infer<typeof frame>
const stamp=z.strictObject({uid:label,saved:z.strictObject({version:z.uuid(),count:z.int().nonnegative()}).nullable(),
  modified:z.boolean(),workshared:z.boolean(),location:id})
const line=z.strictObject({id,uid:label,a:xyz,b:xyz})
const witness=z.strictObject({x:line,y:line,level:id,levelUid:label})
const link=z.strictObject({id,type:id,available:z.boolean(),option:id.nullable(),
  inherent:frame.nullable(),total:frame.nullable()})
const common={schema:z.literal(coordinateSchema),year:z.enum(years),source:z.int().nonnegative()}
const data=z.strictObject({...common,complete:z.literal(true),units:z.literal('ft'),host:stamp,linked:stamp.nullable(),
  samples:z.tuple([xyz,xyz,xyz,xyz,xyz]),locationTransform:frame,
  levels:z.array(z.strictObject({id,name:label,z:number})).max(32),
  types:z.array(z.strictObject({id,loaded:z.boolean(),nested:z.boolean()})).max(24),
  instances:z.array(link).max(24),controls:z.array(witness).max(4)})
const packet=z.discriminatedUnion('complete',[data,z.strictObject({...common,complete:z.literal(false),
  problem:z.enum(['active-project-required','instance-unavailable','unresolved-link-type','link-not-loaded',
    'link-cap','level-cap','ambiguous-level-option','control-datums-unsupported','native-read-unavailable','coordinate-packet-too-large'])})])
type Reading=z.infer<typeof data>
const reference=z.strictObject({id,uid:label})
const triplet=z.tuple([reference,reference,reference])
const registered=z.strictObject({source:id,host:stamp,linked:stamp,
  binding:z.strictObject({assignment_id:label,run_id:label,generation:id,session_id:label,principal_id:label,
    document_fingerprint:label}),
  pairs:z.array(z.strictObject({host:triplet,linked:triplet})).min(2).max(4)})
/** Independent, authenticated host records only. No coordinates, names, paths
 * or file-authority fields. The ordinary provider query has no such argument. */
export type RegisteredDatums=z.infer<typeof registered>
function selections(r:RegisteredDatums|undefined,side:'host'|'linked'):GridSelection[]{
  return r?.pairs.map(p=>p[side].map(x=>x.id) as GridSelection)??[]
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const delta=(a:P,b:P)=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
const apply=(f:F,p:P)=>[0,1,2].map(i=>f[0][i]+f[1][i]*p[0]+f[2][i]*p[1]+f[3][i]*p[2]) as P
const basis:P[]=[[0,0,0],[128,0,0],[0,128,0],[0,0,128],[37,-53,11]]
const tol=1/192, angular=5e-6
function upright(f:F){
  const [,x,y,z]=f
  return Math.abs(Math.hypot(...x)-1)<angular&&Math.abs(x[2])<angular&&
    delta(y,[-x[1],x[0],0])<angular&&delta(z,[0,0,1])<angular
}
function alike(a:F,b:F){return a.every((p,i)=>delta(p,b[i])<=(i?angular:tol))}
function matches(actual:P[],expected:P[]){
  // A world offset within the length tolerance must not conceal a basis
  // error. Compare the independently translated axes as well as the points.
  const axis=(r:P[],i:number)=>r[i].map((n,j)=>(n-r[0][j])/128) as P
  return actual.every((p,i)=>delta(p,expected[i])<=tol)&&
    [1,2,3].every(i=>delta(axis(actual,i),axis(expected,i))<=angular)
}
function location(r:Reading){
  const o=r.samples[0]
  const axis=(p:P)=>p.map((v,i)=>(v-o[i])/128) as P
  const f:F=[o,axis(r.samples[1]),axis(r.samples[2]),axis(r.samples[3])]
  const reported=r.locationTransform
  // Revit documents GetProjectPosition as Report Shared Coordinates for a
  // point. Do not infer its sign from North/angle or the total transform.
  if(!upright(f)||!upright(reported)||delta(apply(f,basis[4]),r.samples[4])>1e-5)return null
  const forward=matches(basis.map(p=>apply(reported,p)),r.samples)
  const inverse=matches(r.samples.map(p=>apply(reported,p)),basis)
  if(!forward&&!inverse)return null
  return {internalToShared:f,totalDirection:forward&&inverse?'indistinguishable':
    forward?'internal_to_shared':'shared_to_internal'}
}
function gridPoint(r:Reading,i:number,approved:z.infer<typeof triplet>):P|null{
  const row=r.controls[i],level=r.levels.find(l=>l.id===row.level)
  if(!level||[row.x,row.y,{id:row.level,uid:row.levelUid}].some((e,k)=>e.id!==approved[k].id||e.uid!==approved[k].uid))return null
  const {a,b}=row.x,{a:c,b:d}=row.y
  const ux=b[0]-a[0],uy=b[1]-a[1],vx=d[0]-c[0],vy=d[1]-c[1],dx=c[0]-a[0],dy=c[1]-a[1]
  const l=Math.hypot(ux,uy),m=Math.hypot(vx,vy),det=ux*vy-uy*vx
  if(Math.min(l,m)<tol||Math.abs(det)<1e-4*l*m||Math.max(Math.abs(a[2]-b[2]),Math.abs(c[2]-d[2]))>tol)return null
  const t=(dx*vy-dy*vx)/det,u=(dx*uy-dy*ux)/det
  if(t<0||t>1||u<0||u>1)return null
  return [a[0]+t*ux,a[1]+t*uy,level.z]
}
function controls(a:Reading,b:Reading,reg:RegisteredDatums|undefined){
  if(!reg)return []
  if(!same(a.host,reg.host)||!same(b.linked,reg.linked)||reg.source!==b.source)return null
  const rows:{ref:string,host:P,architecture:P}[]=[]
  for(const [i,w]of reg.pairs.entries()){
    const host=gridPoint(a,i,w.host),architecture=gridPoint(b,i,w.linked)
    if(!host||!architecture)return null
    rows.push({ref:'datum-'+(i+1),host,architecture})
  }
  for(const role of ['host','architecture'] as const){
    if(!rows.some(p=>Math.hypot(p[role][0]-rows[0][role][0],p[role][1]-rows[0][role][1])>=1))return null
  }
  return rows
}
const scope={method:'project_intake',preliminary:true,authority:'none',execute:false,
  transaction:'none',units:'ft',sourceRelation:'unconfirmed'} as const
const fail=(reason:string)=>({...scope,status:'incomplete',reason} as const)
function inspect(snapshot:Snapshot,ids:string[],reg?:RegisteredDatums){
  if(!Array.isArray(ids)||ids.length<1||ids.length>2||new Set(ids).size!==ids.length||
     ids.some(id=>typeof id!=='string'||!id.trim()||id.length>512))return fail('one-host-and-at-most-one-linked-read')
  const fingerprint=snapshot.current_binding.document_fingerprint
  if(!fingerprint)return fail('active-document-binding-required')
  if(reg&&!sameAssignmentBindingV2(reg.binding,snapshot.current_binding))return fail('datum-registration-binding-changed')
  const texts=ids.length===1?[retainedNativeReadTextV2(snapshot,ids[0])]:retainedNativeReadBatchV2(snapshot,ids)
  if(!texts||texts.length!==ids.length)return fail('same-revision-receipts-required')
  const pages:Reading[]=[]
  for(const [i,text]of texts.entries()){
    if(!text||Buffer.byteLength(text)>coordinateBytes)return fail('missing-or-oversized-read')
    const p=packet.parse(JSON.parse(text))
    if((i===0)!==(p.source===0)||i&&p.year!==pages[0].year)return fail('host-then-linked-instance-required')
    const keys=selections(reg,i?'linked':'host')
    const expected=expandProjectCoordinates({target_revit_year:p.year,step:'project_coordinates',source:p.source},keys)
    const record=snapshot.operations[ids[i]]?.input as any
    const args=record&&Object.hasOwn(record,'arguments')?record.arguments:record
    if(args?.mode!=='read'||args.target_revit_year!==p.year||args.native_program?.entry_type!=='OperatorDesignSurvey'||
      args.native_program.deadline_ms!==10000||typeof args.source!=='string'||
      args.source.replace(/\r\n?/g,'\n')!==expected.source.replace(/\r\n?/g,'\n'))return fail('coordinate-program-mismatch')
    if(!p.complete)return fail(p.problem)
    if(sheetProjectFingerprint(p.host.uid)!=='sha256:'+fingerprint.replace(/^sha256:/,'')||
       !!p.linked!==(p.source>0)||p.controls.length!==keys.length)return fail('document-or-datum-mismatch')
    for(const rows of [p.levels,p.types,p.instances]){
      if(rows.some((r,i)=>i>0&&r.id<=rows[i-1].id))return fail('duplicate-or-unsorted-inventory')
    }
    const hostIds=[...p.types,...p.instances,...(i?[]:p.levels)].map(e=>e.id)
    if(new Set(hostIds).size!==hostIds.length)return fail('overlapping-host-ids')
    if(i&&(!same(p.host,pages[0].host)||!same(p.types,pages[0].types)||!same(p.instances,pages[0].instances)))
      return fail('changed-document-or-inventory')
    pages.push(p)
  }
  const [a,b]=pages
  const host=location(a)
  if(!host)return fail('host-frame-unresolved')
  const review=new Set<string>(['verify-coordinator-source-bytes-and-location','verify-dependencies-and-worksharing'])
  const types=a.types.map(t=>{
    const count=a.instances.filter(l=>l.type===t.id).length
    if(!count)review.add('type-without-instance')
    if(count>1)review.add('multiple-placements')
    if(t.nested)review.add('nested-reference')
    if(!t.loaded)review.add('unloaded-reference')
    return {...t,instances:count}
  })
  for(const l of a.instances){
    const t=types.find(t=>t.id===l.type)
    if(!t||l.available!==!!l.inherent||l.available!==!!l.total||l.available&&!t.loaded)
      return fail('inconsistent-link-inventory')
    if(l.option!==null)review.add('design-option-link')
    if(!l.available)review.add('link-document-unavailable')
    if(l.available&&(!upright(l.inherent!)||!upright(l.total!)||!alike(l.total!,l.inherent!)))
      review.add('link-transform-unresolved')
  }
  if(!a.levels.length)review.add('host-has-no-level-witness')
  const inventory={types,instances:a.instances,host:{...host,levels:a.levels,workshared:a.host.workshared}}
  if(!b){
    if(reg)return fail('paired-datums-need-two-documents')
    review.add('architecture-not-observed')
    return {...scope,status:'host-only',...inventory,review:[...review]} as const
  }
  const l=a.instances.find(link=>link.id===b.source)
  const type=types.find(t=>t.id===l?.type)
  if(!l||!l.available||l.option!==null||!type?.loaded||type.nested||!l.inherent||!l.total||
     !upright(l.inherent)||!upright(l.total)||!alike(l.inherent,l.total))return fail('selected-instance-unresolved')
  const architecture=location(b)
  if(!architecture)return fail('architecture-frame-unresolved')
  const witnesses=controls(a,b,reg)
  if(!witnesses)return fail('control-identity-or-geometry-unresolved')
  const ht=host.internalToShared,ar=architecture.internalToShared,t=l.inherent
  const forward=matches(basis.map(p=>apply(ht,apply(t,p))),b.samples)
  const inverse=matches(basis.map(p=>apply(ar,apply(t,p))),a.samples)
  if(!forward)review.add(inverse?'instance-direction-disagrees':'coordinate-disagreement')
  const assessed=assessIntake({targetYear:Number(a.year),files:[],survey:{
    state:'historical',units:'ft',convention:'internal_to_shared',linkToHost:t,instanceId:l.id,links:[],
    host:{shared:ht,levels:a.levels},architecture:{shared:ar,levels:b.levels},controls:witnesses}})
  if(!('geometry'in assessed)||!assessed.geometry)return fail('survey-invariants-invalid')
  const g=assessed.geometry
  if(!g.controlsAgree)review.add(witnesses.length?'controls-disagree':'independent-controls-required')
  if(!g.worldConsistent)review.add('coordinate-disagreement')
  if(!g.levels||g.levels.correspondences!==b.levels.length)review.add('levels-need-review')
  if(a.host.uid===b.linked!.uid)review.add('project-information-identity-not-distinct')
  return {...scope,status:'observed',...inventory,selectedInstance:l.id,
    architecture:{...architecture,levels:b.levels,workshared:b.linked!.workshared},
    instanceDirection:forward&&inverse?'indistinguishable':forward?'consistent':inverse?'reversed':'disagrees',
    evidenceCount:witnesses.length,geometry:g,review:[...review]} as const
}

/** No register parameter in the public query. A trusted integration can pass
 * the independent local register here and its matching ID triples at read time. */
export function reviewCoordinateReads(snapshot:Snapshot,ids:string[],register?:RegisteredDatums){
  try{
    const result=inspect(snapshot,ids,register===undefined?undefined:registered.parse(register))
    if(Buffer.byteLength(JSON.stringify(result))>23*1024)return fail('combined-observations-too-large')
    return result
  }catch{return fail('invalid-or-unavailable-observation')}
}
