import test from 'node:test'
import assert from 'node:assert/strict'
import {detours} from '../src/distribution/detours.js'
import {design,waterLayout} from '../src/distribution/index.js'
import type {Request} from '../src/distribution/schema.js'

const rect=(x:number,y:number,r:number,t:number)=>[x,y,r,y,r,t,x,t]
const point=(id:string,x:number,y:number)=>({id,basis:'port' as const,kind:'reviewed',pointFt:[x,y] as [number,number]})
const request=():Request=>({
  frame:'aligned synthetic floor',basis:'service register',service:'domestic_cold',
  valve:{id:'source',pointFt:[3,10],ref:'valve'},rack:{widthIn:24,ref:'full band'},
  envelopeFt:[rect(0,0,30,22)],areas:[],destinations:[point('d',27,10)]
})
const study=(q:Request)=>waterLayout.calculate(waterLayout.input.parse(q))

test('relative path review collapses only complete branches and keeps junction takeoffs',()=>{
  const run=(id:number,from:number,points:number)=>({id,from,points})
  const leaf=(end:number,pathFt:number)=>({id:String(end),end,pathFt})
  const runs=[run(1,0,5),run(2,1,2),run(3,2,1),run(4,2,1),run(5,1,2),run(6,5,1)]
  const plan={runs,destinations:[leaf(1,150),leaf(3,151),leaf(4,200),leaf(5,149.99),leaf(6,200)]}
  // The target on run 5 is too short by .01 ft, the last target is
  // unpaired and the first is exactly on the two inclusive thresholds.
  const alternate={runs:[],destinations:[leaf(1,100),leaf(3,100),leaf(4,80),leaf(5,100)]}
  const r=detours(plan,alternate)
  assert.deepEqual(r.summary,{paired:4,unpaired:1,p95Ft:200,detoured:3,groups:2})
  assert.deepEqual(r.groups,[
    {run:2,from:1,points:2,target:'4',pathFt:200,alternateFt:80,extraFt:120},
    {takeoffAt:1,points:1,target:'1',pathFt:150,alternateFt:100,extraFt:50}])
  const mismatch=detours(plan,{runs:[],destinations:[{...leaf(4,80),approachOffsetIn:4}]})
  assert.equal(mismatch.summary.p95Ft,null)
  assert.equal(mismatch.summary.detoured,0)
  const all=detours(plan,{runs:[],destinations:plan.destinations.map(p=>leaf(p.end,65))})
  assert.equal(all.groups.length,1)
  assert.equal(all.groups[0].points,5)
  const gradual=detours({runs:[run(1,0,1)],destinations:[leaf(1,260)]},
    {runs:[],destinations:[leaf(1,200)]})
  assert.equal(gradual.summary.detoured,0)
})

test('path comparison is paged separately from booked runs and destinations',()=>{
  const q=request()
  const ret=study({...q,report:'detours'})
  assert.equal(ret.total,0)
  assert.deepEqual(ret.rows,[])
  assert.equal(ret.next,null)
  for(const t of ret.comparison){
    assert.equal(t.paths.paired,1)
    assert.equal(t.paths.detoured,0)
  }
  assert.throws(()=>study({...q,report:'detours',start:1}),/exceeds/)
})

test('a narrow corridor is independently discoverable and still requires full rack width',()=>{
  for(const kind of ['holes','column','exclude','uncertain'] as const)for(const inches of [22.8,24,26.4]){
    const q=request(),gap=inches/24
    q.valve.pointFt=[3,5]
    q.destinations=[point('end',27,15)]
    const rings=[rect(14,.2,16,10-gap),rect(14,10+gap,16,21.8)]
    if(kind==='holes')q.envelopeFt.push(...rings)
    else q.areas=rings.map((r,i)=>({id:'block'+i,name:'unit',kind,ringsFt:[r]}))
    const plan=design(q)
    for(const p of [plan.compact,plan.passage])assert.equal(p.summary.reached,Number(inches>24),kind)
  }
})

test('barriers follow the actual width of a single-service lead and a shared rack',()=>{
  const q=request()
  q.valve.leadToFt=[11,10]
  q.valve.starter={widthIn:12,ref:'narrow lead'}
  q.areas=[
    {id:'outside',name:'wall',kind:'partition',ringsFt:[rect(7,10.65,9,10.9)]},
    {id:'onlead',name:'wall',kind:'partition',ringsFt:[rect(4,10.2,5,10.45)]},
    {id:'onrack',name:'wall',kind:'partition',ringsFt:[rect(14,10.65,18,10.9)]}
  ]
  q.destinations.push(point('blocked',7,10))
  const p=design(q).compact
  assert.equal(p.summary.bends,0)
  assert.deepEqual(p.runs[0].barriers,['onlead'])
  assert.deepEqual(p.runs[1].barriers,['onrack'])
  assert.deepEqual(p.review,[{id:'blocked',reason:'source_clearance'}])
  q.areas.push({id:'bad',name:'column',kind:'column',ringsFt:[rect(10.95,10.6,11.1,11.2)]})
  assert.throws(()=>design(q))
})

test('source and fitting checks use represented legs only',()=>{
  const q=request()
  q.valve.pointFt=[15,11]
  q.destinations=[point('left',5,11),point('right',25,11),point('up',15,19),point('down',15,3)]
  const r=study(q)
  assert.equal(r.comparison[0].sourceLegs,4)
  assert.ok(r.review.includes('check_source_split'))
  q.destinations=[point('stub',15.25,11)]
  const a=study(q)
  assert.equal(a.comparison[0].shortRuns,1)
  assert.ok(a.review.includes('check_joint_spacing'))
})

test('multi-byte partition pages preserve all IDs and complete rows within the study budget',()=>{
  const q=request()
  q.envelopeFt=[rect(0,0,90,22)]
  q.destinations=Array.from({length:25},(_,i)=>point('d'+i,6+3*i,10))
  q.areas=Array.from({length:32},(_,i)=>({id:'p'+i+'漢'.repeat(56)+'"\\',name:'wall',kind:'partition',
    ringsFt:[rect(2,9.6+i/100,85,9.605+i/100)]}))
  const expected=design(q).passage.runs,rows:unknown[]=[]
  let start:number|null=0
  do{
    const r:ReturnType<typeof study>=study({...q,report:'runs',start})
    assert.ok(Buffer.byteLength(JSON.stringify(r))<=23*1024)
    assert.ok(r.next===null||r.next>start)
    rows.push(...r.rows)
    start=r.next
  }while(start!==null)
  assert.deepEqual(rows,expected)
  q.areas=Array.from({length:180},(_,i)=>({...q.areas[i%32],id:'row'+i+'漢'.repeat(52)}))
  assert.throws(()=>study({...q,report:'runs'}),/One route row exceeds/)
})
