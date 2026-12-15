import { z } from "zod"
import { assessIntake } from "./intake.js"

const digest = z.string().regex(/^[a-f0-9]{64}$/)
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const year = z.number().int().min(2000).max(2099)
const label = z.string().trim().min(1).max(64).regex(/^[^\x00-\x1f\x7f]+$/)
const name = z.string().trim().min(1).max(160).regex(/^[^\\/:*?"<>|\x00-\x1f]+$/)
const file = z.strictObject({
  role:z.enum(["template","architecture"]), name, stamp:digest.optional(),
  year:year.optional(), authority:z.enum(["cfb_hint","unknown"]).optional(),
  documentToken:digest.nullable().optional(),centralToken:digest.nullable().optional(),
  centralPathRecorded:z.boolean().nullable().optional(),
  // Optional bounded diagnostics from the offline reader, never paths, usernames or file contents.
  build:label.nullable().optional(),fileBytes:id.optional(),readBytes:id.optional(),
  metadataHash:digest.optional(),metadataOnly:z.literal(true).optional(),reason:label.optional()
})
const ft = z.number().min(-1e7).max(1e7)
const xyz = z.tuple([ft,ft,ft])
const frame = z.tuple([xyz,xyz,xyz,xyz])
const level = z.strictObject({id,name:label,z:ft,display:ft.optional()})
const model = z.strictObject({shared:frame,levels:z.array(level).max(32)})
const link = z.strictObject({
  typeId:id, instanceId:id.nullable(), loaded:z.boolean().optional(), transform:frame.optional(),
  relation:z.literal("unknown").optional(), name:name.optional(), sourceStamp:digest.optional()
})
const survey = z.strictObject({
  units:z.literal("ft"), state:z.enum(["reported","historical"]).optional(),
  convention:z.enum(["shared_to_internal","internal_to_shared","unverified"]).optional(),
  host:model, architecture:model, linkToHost:frame, instanceId:id.nullable(),
  links:z.array(link).max(48).optional(),
  controls:z.array(z.strictObject({ref:label,host:xyz,architecture:xyz})).max(12).optional()
})
const input = z.strictObject({
  targetYear:year, files:z.array(file).max(16), templateStamp:digest.optional(), architectureStamp:digest.optional(),
  survey:survey.optional()
}).refine(x=>x.files.length>0||x.survey!==undefined,"Supply file hints or a measured comparison.")

// Reported links can flag duplicates for review. No evidence in this request can prove their absence.
function inspectLinks(data:z.infer<typeof input>,selected:string|null) {
  const s=data.survey
  if (!s?.links) return ["link_inventory_not_supplied"]
  const findings=new Set<string>()
  const target=data.files.find(f=>selected&&f.stamp===selected&&f.role==="architecture")
  const seen=new Set<number>()
  let same=0
  for (const l of s.links) {
    if (l.instanceId!==null) {
      if (seen.has(l.instanceId)) findings.add("duplicate_instance_record")
      seen.add(l.instanceId)
    }
    if (l.sourceStamp===selected&&selected) same++
    if (target&&l.name?.toLowerCase()===target.name.toLowerCase()&&l.sourceStamp!==selected) findings.add("possible_name_collision")
    if (l.instanceId===null) findings.add("type_without_instance")
    if (!l.sourceStamp||l.loaded===undefined) findings.add("incomplete_identity_or_state")
    if (l.loaded===false) findings.add("unloaded")
  }
  if (same>0) findings.add(same>1?"multiple_source_records":"possible_existing_source")
  if (s.instanceId!==null) {
    const row=s.links.find(l=>l.instanceId===s.instanceId)
    if (!row||!selected||row.sourceStamp!==selected) findings.add("unbound_instance")
    if (!row?.transform||row.transform.some((v,i)=>v.some((n,j)=>Math.abs(n-s.linkToHost[i][j])>1e-6)))
      findings.add("instance_transform_missing_or_disagrees")
  }
  if (s.links.length===0) findings.add("empty_report_not_absence")
  return [...findings]
}

function calculate(data:z.infer<typeof input>) {
  const s=data.survey
  // Deliberately reconstruct a historical snapshot with no native context or execution authority.
  const check=assessIntake({
    targetYear:data.targetYear,files:data.files.map(f=>({...f,authority:f.authority==="cfb_hint"?"cfb_hint":"unknown"})),
    templateStamp:data.templateStamp,architectureStamp:data.architectureStamp,
    survey:s?{state:"historical",units:s.units,host:s.host,architecture:s.architecture,linkToHost:s.linkToHost,
      convention:s.convention??"unverified",instanceId:s.instanceId,links:[],controls:s.controls}:undefined
  })
  const limits={status:"preliminary_only",execute:false,transaction:"none",approval:"none",
    requires:"Independently check versions, revisions, nested references, worksharing, active host, existing instances and survey controls. Reserve coordinate changes for the coordinator."}
  if (!("architecture" in check)) return {...limits,issues:["invalid_snapshot"]}
  return {...limits,template:check.template,architecture:check.architecture,
    versions:data.files.map(({role,year},index)=>({index,role,year:year??null,relation:year===undefined?"unknown":
      year<data.targetYear?"older":year>data.targetYear?"newer":"same_year"})),
    linkReview:inspectLinks(data,check.architecture.stamp),geometry:check.geometry,toleranceFt:check.toleranceFt,
    geometryReview:s?check.holds.filter(k=>["invalid_units_or_frame","frame_direction_unverified","coordinate_disagreement",
      "independent_controls_missing_or_disagree","levels_need_review"].includes(k)):["survey_not_supplied"]}
}

export const projectIntakeStudy = {
  single:true, input, calculate,
  note:"Compare reported .rte and .rvt metadata or a level survey. Use leaf names, opaque lowercase SHA-256 stamps, Revit format year, and optional hashed document/central identities. Do not guess stamps or versions. Frames are [origin,X,Y,Z] in feet. Use ProjectElevation for z. LinkToHost maps architecture into host. Use independent controls. No file access, approvals, model changes or readiness claim."
}
