/** Offline decision support. No application methods, paths, approvals or write commands.
 * Only bind native fields from freshly collected evidence, never from a language-model response.
 */
type XYZ = [number, number, number]
type Frame = [XYZ, XYZ, XYZ, XYZ] // origin and column basis, feet
type Level = {id:number; name:string; z:number} // ProjectElevation only
type Model = {shared:Frame; levels:Level[]}
type Source = {
  role:'template'|'architecture'; name:string; stamp?:string; year?:number
  authority:'native'|'cfb_hint'|'unknown'; centralPathRecorded?:boolean|null
  documentToken?:string|null; centralToken?:string|null
}
type Link = {
  typeId:number; instanceId:number|null
  relation:'exact'|'alias'|'different'|'unknown'; loaded?:boolean
  // exact requires canonical location + matching revision + model identity, not name or GUID alone
  transform?:Frame
}
type Survey = {
  state:'historical'|'current'; units:'ft'; host:Model; architecture:Model
  // GetTotalTransform sent as 'unverified' until independently normalized in adapter.
  convention:'shared_to_internal'|'internal_to_shared'|'unverified'
  linkToHost:Frame; instanceId:number|null; links:Link[]
  controls?:Array<{ref:string; host:XYZ; architecture:XYZ}>
  native?:{
    hostStamp:string; activeHostStamp:string; architectureStamp:string; hostYear:number
    fresh:boolean; editableProjectIdle:boolean; noPendingEffects:boolean
    sourceAllowed:boolean; referencesAndWorksharingReviewed:boolean; completeLinkInventory:boolean; completeLevels:boolean
    originConfirmedByCoordinator:boolean
  }
}
export type Snapshot = {
  targetYear:number; files:Source[]; templateStamp?:string; architectureStamp?:string; survey?:Survey
}
const identity:Frame = [[0,0,0],[1,0,0],[0,1,0],[0,0,1]]
const toleranceFt = 1/192 // 1/16 inch, screening only
const angular = 0.000005 // supports basis rounded to six decimals
const goodId = (x:number) => Number.isSafeInteger(x) && x>0
const label = (x:string|undefined) => typeof x==='string' && x.trim().length>0 && x.length<=256
const stamp = (x:string|undefined) => typeof x==='string' && /^[a-f0-9]{64}$/i.test(x)
const year = (x:number|undefined) => typeof x==='number' && Number.isInteger(x) && x>=2000 && x<=2099
const xyz = (x:XYZ) => Array.isArray(x) && x.length===3 && [0,1,2].every(i=>Number.isFinite(x[i])&&Math.abs(x[i])<1e9)
const delta = (a:XYZ,b:XYZ) => Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2])
const near = (a:Frame,b:Frame) => a.every((v,i)=>delta(v,b[i])<=(i===0?toleranceFt:angular))
function upright(m:Frame) {
  if (!Array.isArray(m)||m.length!==4||![0,1,2,3].every(i=>xyz(m[i]))) return false
  const [,x,y,z]=m
  return Math.abs(Math.hypot(...x)-1)<=angular && Math.abs(x[2])<=angular &&
    delta(y,[-x[1],x[0],0])<=angular && delta(z,[0,0,1])<=angular
}
const apply = (m:Frame,p:XYZ,point=true) => [0,1,2].map(i=>
  (point?m[0][i]:0)+m[1][i]*p[0]+m[2][i]*p[1]+m[3][i]*p[2]) as XYZ
const compose = (a:Frame,b:Frame) => b.map((v,i)=>apply(a,v,i===0)) as Frame
const norm = (s:string) => s.trim().replace(/\s+/g,' ').toUpperCase()

function select(s:Snapshot,role:Source['role'],pick?:string) {
  const scope=s.files.filter(f=>f.role===role)
  const matches=pick===undefined?scope:scope.filter(f=>f.stamp===pick)
  const f=matches.length===1?matches[0]:undefined
  const holds:string[]=[]
  if (!scope.length) holds.push('absent')
  else if (!f) holds.push(matches.length?'ambiguous_source':'selection_missing_or_stale')
  const revisionGroup=scope.some((a,i)=>scope.slice(i+1).some(b=>
    (a.documentToken && a.documentToken===b.documentToken)||(a.centralToken && a.centralToken===b.centralToken)))
  if (f) {
    if (!label(f.name)||!f.name.toLowerCase().endsWith(role==='template'?'.rte':'.rvt')||/[\\/:\0]/.test(f.name))
      holds.push('wrong_file_kind')
    if (!stamp(f.stamp)||s.files.filter(x=>x.stamp===f.stamp).length!==1) holds.push('source_identity')
    if (f.authority!=='native') holds.push('needs_native_metadata')
    if (!year(f.year)) holds.push('format_unknown')
    else if (f.year!==s.targetYear) holds.push(f.year! < s.targetYear?'older_upgrade_review':'newer_incompatible')
  }
  return {count:scope.length,revisionGroup:!!revisionGroup,stamp:f?.stamp??null,year:f?.year??null,
    centralPathRecorded:f?.centralPathRecorded??null,holds}
}

function reconcile(h:Level[],a:Level[],shift:number) {
  const valid=(rows:Level[])=>Array.isArray(rows)&&rows.length>0&&rows.length<=256&&
    rows.every(r=>r&&goodId(r.id)&&label(r.name)&&Number.isFinite(r.z)&&Math.abs(r.z)<1e7)&&new Set(rows.map(r=>r.id)).size===rows.length
  if (!valid(h)||!valid(a)) return null
  const similar=(x:Level,y:Level)=>Math.abs(x.z+shift-y.z)<=toleranceFt
  const names=(x:Level,y:Level)=>norm(x.name)===norm(y.name)
  const mapped=new Set<number>()
  const rows=a.map(x=>{
    const byName=h.filter(y=>names(x,y)), byZ=h.filter(y=>similar(x,y))
    const y=byName[0]??byZ[0]
    const ambiguous=byName.length>1||byZ.length>1||(y&&a.filter(b=>names(b,y)||similar(b,y)).length>1)
    const state=!y?'missing':ambiguous?'ambiguous':!byName.length?'elevation_only':
      !byZ.length||byZ[0]!==y?'name_height_conflict':'correspondence'
    if (state==='correspondence') mapped.add(y.id)
    return {id:x.id,name:x.name,state,hostId:y&&!ambiguous?y.id:null,deltaFt:y&&!ambiguous?x.z+shift-y.z:null,
      ...(state!=='correspondence'?{byName:byName.slice(0,4).map(y=>y.id),byHeight:byZ.slice(0,4).map(y=>y.id)}:{})}
  })
  return {rows,correspondences:mapped.size,unpairedHostIds:h.filter(y=>!mapped.has(y.id)).map(y=>y.id)}
}

function geometry(s:Survey,holds:string[]) {
  const {host,architecture,linkToHost:t}=s
  if (s.units!=='ft'||!host||!architecture||![host.shared,architecture.shared,t].every(upright)) {
    holds.push('invalid_units_or_frame')
    return null
  }
  const sameFrames=near(host.shared,architecture.shared)
  const worldConsistent=s.convention==='internal_to_shared'?near(compose(host.shared,t),architecture.shared):
    s.convention==='shared_to_internal'?near(compose(t,architecture.shared),host.shared):null
  if (worldConsistent!==true) holds.push(worldConsistent===false?'coordinate_disagreement':'frame_direction_unverified')
  const points=s.controls
  const controlsAgree=Array.isArray(points)&&points.length>=2&&points.length<=24&&
    points.every(p=>p&&label(p.ref)&&xyz(p.host)&&xyz(p.architecture)&&delta(apply(t,p.architecture),p.host)<=toleranceFt)&&
    new Set(points.map(p=>norm(p.ref))).size===points.length&&
    points.some(p=>Math.hypot(points[0].host[0]-p.host[0],points[0].host[1]-p.host[1])>=1)
  if (!controlsAgree) holds.push('independent_controls_missing_or_disagree')
  const levels=reconcile(host.levels,architecture.levels,t[0][2])
  if (!levels||levels.correspondences!==levels.rows.length) holds.push('levels_need_review')
  return {sameFrames,worldConsistent,controlsAgree,atOrigin:t.every((v,i)=>delta(v,identity[i])<=1e-9),levels}
}

function evaluate(s:Snapshot) {
  const template=select(s,'template',s.templateStamp), architecture=select(s,'architecture',s.architectureStamp)
  const survey=s.survey, holds=[...architecture.holds]
  const geo=survey?geometry(survey,holds):null
  const n=survey?.native
  if (survey?.state!=='current'||n?.fresh!==true) holds.push('no_fresh_host_survey')
  if (!n||!stamp(n.hostStamp)||n.hostStamp!==n.activeHostStamp||n.hostYear!==s.targetYear||
      n.hostStamp===architecture.stamp||n.architectureStamp!==architecture.stamp) holds.push('host_or_source_binding')
  if (n?.editableProjectIdle!==true||n.noPendingEffects!==true) holds.push('host_editability_or_pending_effect')
  if (n?.completeLevels!==true) holds.push('level_inventory')
  if (n?.sourceAllowed!==true) holds.push('source_scope')
  if (n?.referencesAndWorksharingReviewed!==true) holds.push('dependencies_or_worksharing')
  const links=survey?.links
  let presence='unverified'
  if (n?.completeLinkInventory!==true||!Array.isArray(links)||links.length>512||
      !links.every(l=>l&&goodId(l.typeId)&&(l.instanceId===null||goodId(l.instanceId))&&
        ['different','alias','exact','unknown'].includes(l.relation))) holds.push('link_inventory')
  else {
    const ids=links.filter(l=>l.instanceId!==null).map(l=>l.instanceId)
    const exact=links.filter(l=>l.relation==='exact')
    if (new Set(ids).size!==ids.length||links.some(l=>l.relation==='alias'||l.relation==='unknown'||
        links.some(v=>v.typeId===l.typeId&&(v.relation!==l.relation||(v.instanceId===null)!==(l.instanceId===null))))||
        exact.length>1) {
      presence='ambiguous';holds.push('competing_or_unbound_links')
    } else if (exact.length) {
      const l=exact[0]
      presence=l.instanceId===null?'type_only':l.loaded===true?'existing':'unloaded_or_unknown'
      if (presence!=='existing') holds.push('inspect_link_lifecycle')
      else if (l.instanceId!==survey?.instanceId||!l.transform||!upright(l.transform)||!geo||!near(l.transform,survey.linkToHost))
        holds.push('instance_binding')
    } else {
      presence='absent'
      if (survey?.instanceId!==null) holds.push('unexpected_instance_binding')
      if (!geo?.atOrigin||n.originConfirmedByCoordinator!==true) holds.push('origin_not_confirmed')
    }
  }
  return {template,architecture,geometry:geo,presence,holds,
    suggestion:holds.length?'hold':presence==='existing'?'reuse_existing_read_only':'link_origin_dry_run_only'}
}

/** The template and architecture are independent. Template state never selects or replaces an existing host. */
export function assessIntake(s:Snapshot) {
  const limits={transaction:'none',execute:false,createFromProjectTemplate:'no_supported_route',
    changeCoordinates:'human_decision',createOrMoveLevels:'no_supported_datum_route',
    saveAs:'separate_lifecycle',toleranceFt} as const
  try {
    if (s&&year(s.targetYear)&&Array.isArray(s.files)&&s.files.length<=64&&
      s.files.every(f=>f&&['template','architecture'].includes(f.role)))
      return {...limits,...evaluate(s)}
  } catch { /* fail closed on malformed survey shapes */ }
  return {...limits,suggestion:'hold',holds:['invalid_snapshot']}
}
