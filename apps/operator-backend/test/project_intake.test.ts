import assert from "node:assert/strict"
import test from "node:test"
import { z } from "zod"
import { projectIntakeStudy as study } from "../src/project/project_intake.js"

const stamp="1".repeat(64), other="2".repeat(64)
const source={role:"architecture",name:"Building.rvt",year:2024,stamp,documentToken:"a".repeat(64)}
const template={role:"template",name:"Starter_2024.rte",stamp:other,year:2020}
const files=[source,template]
const frame=()=>[[0,0,0],[1,0,0],[0,1,0],[0,0,1]]
const l=(id:number,z:number,name="Level")=>({id,name,z,display:0})
const model=(id:number)=>({shared:frame(),levels:[l(id,30)]})
const survey=()=>({
  units:"ft",convention:"internal_to_shared",host:model(1),architecture:model(2),
  linkToHost:frame(),instanceId:90,links:[{typeId:80,instanceId:90,sourceStamp:stamp,loaded:true,transform:frame()}],
  controls:[{ref:"A",host:[0,0,1],architecture:[0,0,1]},{ref:"B",host:[25,14,0],architecture:[25,14,0]}]
})
function run(item:object) {
  const result=study.calculate(study.input.parse({targetYear:2024,files,...item}))
  assert.equal(result.execute,false)
  assert.equal(result.approval,"none")
  assert.equal(result.status,"preliminary_only")
  assert.equal(result.transaction,"none")
  assert(!("suggestion" in result))
  assert("architecture" in result)
  return result
}

test("intake separates format from filename and reports ambiguous source revisions",()=>{
  const x=run({files:[...files,{...source,name:"Building_2024.rvt",stamp:"3".repeat(64)}]})
  assert(x.template.holds.includes("older_upgrade_review"))
  assert(x.architecture.holds.includes("ambiguous_source"))
  assert(x.architecture.revisionGroup)
  assert(run({architectureStamp:"4".repeat(64)}).architecture.holds.includes("selection_missing_or_stale"))
  assert(run({targetYear:2023}).architecture.holds.includes("newer_incompatible"))
  assert(run({}).architecture.holds.includes("needs_native_metadata"))
  assert(run({files:[{...source,year:undefined}]}).architecture.holds.includes("format_unknown"))
  assert(run({files:[{...source,name:"Building.rte"}]}).architecture.holds.includes("wrong_file_kind"))
})

test("intake refuses supplied native, current, path or approval authority",()=>{
  const s=survey()
  for (const value of [
    {approved:true},{execute:true},{confirmed:true},{native:{}},{files:[]},
    {files:[{...source,authority:"native"}]},{files:[{...source,name:"D:/models/Building.rvt"}]},
    {survey:{...s,native:{originConfirmedByCoordinator:true}}},{survey:{...s,state:"current"}},
    {survey:{...s,links:[{...s.links[0],relation:"exact"}]}},{survey:{...s,units:"m"}},
    {survey:{...s,host:{shared:frame(),levels:[{id:1,display:30,name:"L"}]}}}
  ]) assert(!study.input.safeParse({targetYear:2024,files,...value}).success)
  const result=run({survey:s})
  assert.equal(result.geometry?.levels?.correspondences,1)
  assert(result.linkReview.includes("possible_existing_source"))
  assert.deepEqual(result.geometryReview,[])
})

test("intake tests geometry and link evidence independently of level names and displayed elevation",()=>{
  const s=survey()
  s.host.levels.push(l(3,40,"Roof"))
  s.architecture.levels.push(l(4,45,"Roof"))
  s.architecture.levels[0].display=500
  const result=run({survey:s})
  assert.equal(result.geometry?.levels?.correspondences,1)
  assert.equal(result.geometry?.levels?.rows[1].deltaFt,5)
  assert(result.geometryReview.includes("levels_need_review"))
  s.host.levels.push(l(5,30,"Finish"))
  assert.equal(run({survey:s}).geometry?.levels?.rows[0].state,"ambiguous")
  s.links.push({...s.links[0],instanceId:97,loaded:false})
  s.links[0].transform[0][2]=2
  const review=run({survey:s}).linkReview
  for (const key of ["multiple_source_records","unloaded","instance_transform_missing_or_disagrees"])
    assert(review.includes(key))
  s.host.shared[1][0]=-1
  assert(run({survey:s}).geometryReview.includes("invalid_units_or_frame"))
})

test("intake compares the stated transform order with independent controls",()=>{
  const s=survey()
  s.linkToHost=[[4,2,3],[0,1,0],[-1,0,0],[0,0,1]]
  s.links[0].transform=s.linkToHost
  s.architecture.shared=s.linkToHost
  s.host.levels[0].z=33
  s.controls[0].host=[4,2,4]
  s.controls[1].host=[-10,27,3]
  const result=run({survey:s})
  assert.equal(result.geometry?.worldConsistent,true)
  assert.equal(result.geometry?.controlsAgree,true)
  assert.equal(result.geometry?.levels?.correspondences,1)
  s.convention="shared_to_internal"
  assert(run({survey:s}).geometryReview.includes("coordinate_disagreement"))
  s.convention="unverified"
  s.controls[0].host[2]++
  const review=run({survey:s}).geometryReview
  assert(review.includes("frame_direction_unverified"))
  assert(review.includes("independent_controls_missing_or_disagree"))
})

test("intake method and bounded adverse replies fit the design study envelope",()=>{
  const bytes=(value:unknown)=>Buffer.byteLength(JSON.stringify(value))
  const method="project_intake"
  const descriptor={method,note:study.note,itemSchema:z.toJSONSchema(study.input,{io:"input",target:"draft-7"}),
    limits:{maxItems:1,expandedBytes:256*1024,replyBytes:24*1024}}
  assert.equal(study.single,true)
  assert(bytes(descriptor)<24*1024)
  const s=survey()
  const wide="界".repeat(64)
  s.host.levels=s.architecture.levels=Array.from({length:32},(_,i)=>l(Number.MAX_SAFE_INTEGER-i,30,wide))
  const list=Array.from({length:16},(_,i)=>({...source,stamp:i.toString(16).repeat(64),name:"界".repeat(156)+".rvt"}))
  const report=run({survey:s,files:list})
  assert(bytes({method,rows:[report],scope:"x".repeat(256)})<24*1024)
  assert.equal(report.geometry?.levels?.rows.length,32)
  assert(!study.input.safeParse({targetYear:2024,files:[...list,template]}).success)
  assert(!study.input.safeParse({targetYear:2024,files,survey:{...s,host:{...s.host,levels:[...s.host.levels,l(100,20)]}}}).success)
})
