import test from 'node:test';
import {strict as assert} from 'node:assert';
import {analyzeDesignInput} from '../src/assignments/design_read_input.js';
import {expandDesignSurvey} from '../src/design/survey.js';
import {sheetProjectFingerprint} from '../src/project/sheet_inventory_pages.js';
import {expandProjectCoordinates,years} from '../src/project/project_coordinates.js';
import {reviewCoordinateReads,type RegisteredDatums} from '../src/project/retained_project_coordinates.js';
import {snapshotFor} from './support/project_reads.js';

const probes=[[0,0,0],[128,0,0],[0,128,0],[0,0,128],[37,-53,11]];
// Independent analytic control case, intentionally not built with the reducer.
// H=(100-y,200+x,20+z), T=(25-y,x-12,z+7), A=H(T)=(112-x,225-y,27+z).
const H=([x,y,z]:number[])=>[100-y,200+x,z+20],A=([x,y,z]:number[])=>[112-x,225-y,z+27];
const hostInverse=[[-200,100,-20],[0,-1,0],[1,0,0],[0,0,1]];
const archForward=[[112,225,27],[-1,0,0],[0,-1,0],[0,0,1]];
const instance=[[25,-12,7],[0,1,0],[-1,0,0],[0,0,1]];
const reversed=[[12,25,-7],[0,-1,0],[1,0,0],[0,0,1]];
function stamp(uid:string,location:number){
  return {uid,saved:{version:'12ae501e-14d8-4e49-afe7-16d172d635ac',count:4},modified:false,workshared:false,location};
}
function crossing(tag:string,id:number,x:number,y:number){
  return {
    x:{id,uid:tag+id,a:[x-8,y,0],b:[x+8,y,0]},
    y:{id:id+1,uid:tag+(id+1),a:[x,y-8,0],b:[x,y+8,0]},
    level:50,levelUid:tag+50};
}
type Crossing=ReturnType<typeof crossing>;
const triplet=(r:Crossing):RegisteredDatums['pairs'][number]['host']=>[{id:r.x.id,uid:r.x.uid},{id:r.y.id,uid:r.y.uid},{id:r.level,uid:r.levelUid}];
const keys=(rows:Crossing[])=>rows.map(row=>[row.x.id,row.y.id,row.level] as [number,number,number]);
function fixture({single=false,registered=true}={}){
  const host=stamp('project-host-private',203),linked=stamp('project-linked-private',204);
  const common={schema:'operator.project-coordinate-read.v1',year:'2024',complete:true,units:'ft',host,
    types:[{id:10,loaded:true,nested:false}],instances:[{id:20,type:10,available:true,option:null,inherent:instance,total:instance}]};
  const a={...common,source:0,linked:null,samples:probes.map(H),locationTransform:hostInverse,
    levels:[{id:50,name:'Level One',z:19},{id:51,name:'Mezzanine',z:30}],
    controls:registered?[crossing('host',100,25,-12),crossing('host',102,15,8)]:[]};
  const b={...common,source:20,linked,samples:probes.map(A),locationTransform:archForward,
    levels:[{id:50,name:'Level One',z:12},{id:51,name:'Mezzanine',z:23}],
    controls:registered?[crossing('arch',400,0,0),crossing('arch',402,20,10)]:[]};
  const reg=registered?structuredClone({source:20,host,linked,
    binding:{assignment_id:'synthetic',run_id:'synthetic-run',generation:1,session_id:'fixture',
      principal_id:'fixture-principal',document_fingerprint:sheetProjectFingerprint(host.uid)},
    pairs:a.controls.map((c,i)=>({host:triplet(c),linked:triplet(b.controls[i])}))}):undefined;
  const pages=(single?[a]:[a,b]).map(p=>structuredClone(p));
  const queries=pages.map((p,i)=>({operationId:'coordinate-'+i}));
  const programs=new Map(pages.map((p,i)=>[queries[i].operationId,expandProjectCoordinates(
    {target_revit_year:p.year,step:'project_coordinates',source:p.source},keys(p.controls))]));
  return {host:{documentFingerprint:sheetProjectFingerprint(host.uid)},pages,queries,programs,reg};
}

type Example=ReturnType<typeof fixture>;
const ids=(f:Example)=>f.queries.map(t=>t.operationId);
const read=(f:Example)=>reviewCoordinateReads(snapshotFor(f),ids(f),f.reg);

test('select only one host read or host followed by the placed link, never provider datum bindings',()=>{
  for(const target_revit_year of years){
    for(const source of [0,20]){
      const q={step:'project_coordinates',target_revit_year,source};
      assert.deepEqual(expandDesignSurvey(q),expandProjectCoordinates(q));
      for(const extra of [{level:20},{controls:[]},{file:'unknown'},{offset:1}])assert.throws(()=>expandDesignSurvey({...q,...extra}));
    }
  }
  const f=fixture({registered:false}),s=snapshotFor(f);
  const pair={method:'project_intake',readOperationIds:ids(f)};
  for(const patch of [{items:[]},{shared:{}},{register:{}},{source:20},{readOperationId:ids(f)[0]}])
    assert.throws(()=>analyzeDesignInput({...pair,...patch},()=>s));
  assert.throws(()=>analyzeDesignInput(pair,()=>null));
  const r=read(f);
  assert.equal(r.status,'observed');assert.equal(r.authority,'none');assert.equal(r.execute,false);
  if(r.status!=='observed')throw Error();
  assert.equal(r.evidenceCount,0);assert.ok(r.review.includes("independent-controls-required"));
  assert.deepEqual(analyzeDesignInput(pair,()=>s),r);
});
test('independent controls support a rotated and raised link without authorizing its use',()=>{
  const f=fixture(),r=read(f);
  assert(r.status==='observed');
  assert.equal(r.geometry.controlsAgree,true);assert.equal(r.geometry.worldConsistent,true);
  assert.equal(r.host.totalDirection,'shared_to_internal');assert.equal(r.architecture.totalDirection,'internal_to_shared');
  assert.equal(r.geometry.levels?.correspondences,2);assert.equal(r.evidenceCount,2);
  assert.equal(r.geometry.atOrigin,false);assert.equal(r.execute,false);assert.equal(r.sourceRelation,'unconfirmed');
  assert.doesNotMatch(JSON.stringify(r),/private|host100|arch400|host50|12ae501e|approved|dry_run|reuse_existing|native_program/);
  for(const change of [{revision:true},{session:true}])
    assert.equal(reviewCoordinateReads(snapshotFor(f,change),ids(f),f.reg).status,"incomplete");
  f.reg!.binding.assignment_id="another";
  assert.equal(read(f).status,"incomplete");
});
test('reversed link stays reversed, uncorroborated axes and changed IDs are held',()=>{
  const f=fixture();
  for(const p of f.pages){p.instances[0].inherent=reversed;p.instances[0].total=reversed;}
  const r=read(f);assert(r.status==="observed");assert.equal(r.instanceDirection,'reversed');
  assert.equal(r.geometry.worldConsistent,false);
  const bad=fixture();bad.pages[0].samples[4][0]+=1;assert.equal(read(bad).status,'incomplete');
  const idsChanged=fixture();idsChanged.pages[0].controls[0].x.uid='wrong';assert.equal(read(idsChanged).status,'incomplete');
  const blank=fixture({single:true,registered:false});
  blank.pages[0].types=[];blank.pages[0].instances=[];
  const host=read(blank);assert.equal(host.status,'host-only');assert.ok(!('architecture' in host));
  assert.deepEqual(analyzeDesignInput({method:'project_intake',readOperationId:ids(blank)[0]},()=>snapshotFor(blank)),host);
});
