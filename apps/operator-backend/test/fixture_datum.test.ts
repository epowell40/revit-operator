import {analyzeDesignInput} from '../src/assignments/design_read_input.js';
import {expandDesignSurvey} from '../src/design/survey.js';
import {snapshotFor} from './support/project_reads.js';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {expandFixtureInventory,fixtureSchema} from '../src/distribution/fixture_inventory.js';
import {fixtureFromReads} from '../src/distribution/fixture_reads.js';

// Three direct placements (below datum, at datum and no insertion), one fallback and one other floor.
function records(bandFt:[number,number]|null,override:Record<string,unknown>={}){
  const q={step:'fixture_inventory',target_revit_year:'2024',source:0,level:14,phase:6,...(bandFt?{band_ft:bandFt}:{})};
  const point=(z:number)=>[0,0,z];
  const population=[-1,0,null,1,1];
  const ids=population.flatMap((z,i)=>bandFt?(z!==null&&z>=bandFt[0]&&z<bandFt[1]?[i]:[]):i<4?[i]:[]);
  const rows:unknown[][]=ids.length?[['T',2,'u2','Generic fixture','X-1',null,null,null,null,[]]]:[];
  for(const i of ids){
    const z=population[i];
    rows.push(['I',10+i,'u'+(10+i),2,null,i===4?15:14,null,z===null?null:point(z),
      [1,0,0],[0,1,0],null,false,null,[]]);
  }
  let stamp=1;
  for(const c of rows.map(x=>JSON.stringify(x)).join(','))stamp=(stamp*131+c.charCodeAt(0))%2147483647;
  const packet={schema:fixtureSchema,year:'2024',source:0,level:14,phase:6,bandFt,
    map:[point(0),[1,0,0],[0,1,0],point(1)],datumFt:0,hostPhases:[6],
    identity:['DEMO',null,'DEMO','revision',0,false],scanned:5,current:5,nonFamily:0,noLevel:0,noPoint:1,
    sameLevel:3,belowDatum:1,sameLevelNoPoint:1,fallbackLevel:1,
    omittedByBand:bandFt?3-ids.filter(i=>i<3).length:null,types:ids.length?1:0,
    instances:ids.length,page:1,pages:1,stamp,...override,rows};
  const host={
    documentFingerprint:'sha256:'+createHash('sha256').update('revit-operator.project.v1\nproject-information-unique-id:DEMO').digest('hex'),
    programFor:()=>expandFixtureInventory(q),readBatch:()=>[JSON.stringify(packet)]
  };
  return {q,packet,host};
}
function sample(bandFt:[number,number]|null,override:Record<string,unknown>={}){
  return fixtureFromReads(['read'],{},records(bandFt,override).host).context;
}

test('Level-only counts preserve unlocated placements and distinguish fallback levels',()=>{
  const result=sample(null),s=result.sources[0];
  assert.equal(s.instances,4);
  assert.equal(s.sameLevel,3);assert.equal(s.belowDatum,1);
  assert.equal(s.sameLevelNoPoint,1);assert.equal(s.fallbackLevel,1);
  assert.equal(s.omittedByBand,null);assert.equal(result.cue,undefined);
});

test('Band omissions include missing insertion points and exclude placements from other floors',()=>{
  const result=sample([0,2]),s=result.sources[0];
  assert.equal(s.instances,3);assert.equal(s.sameLevel,3);assert.equal(s.omittedByBand,2);
  assert.equal(s.belowDatum,1);assert.equal(s.sameLevelNoPoint,1);assert.match(result.cue!,/level-only/);
  assert.equal(sample([-1,2]).sources[0].omittedByBand,1);
  assert.equal(sample([-1,0]).sources[0].instances,1);
  assert.throws(()=>sample([2,4]),/omitted 3 including 1 without points/);
});

test('Reject contradictory counts and cross-mode summaries',()=>{
  for(const x of [{omittedByBand:null},{omittedByBand:0},{omittedByBand:1},{omittedByBand:3},
    {sameLevelNoPoint:2},{belowDatum:3},{sameLevel:5},{fallbackLevel:0}])assert.throws(()=>sample([0,2],x));
  assert.throws(()=>sample(null,{omittedByBand:0}));
  assert.throws(()=>sample(null,{belowDatum:2}));
});

test('only matching retained fixture reads supply a versioned inventory',()=>{
  const {q,packet,host}=records([0,2]);
  assert.deepEqual(expandDesignSurvey(q),host.programFor());
  assert.throws(()=>expandDesignSurvey({...q,offset:1}));
  const programs=new Map([['read',host.programFor()]]);
  const s=snapshotFor({host,programs,pages:[packet],queries:[{operationId:"read"}]});
  const args={method:'fixture_schedule',readOperationId:'read'};
  const r=analyzeDesignInput(args,()=>s);
  assert("context" in r&&"rows" in r);
  assert.deepEqual(r.context,sample([0,2]));
  assert.equal(r.rows.length,1);
  assert.match(JSON.stringify(r.rows[0]),/"hostMarkers":3\b/);
  assert.doesNotMatch(JSON.stringify(r),/operator\.fixture-inventory|revit-operator\.project|DEMO|credential/);
  for(const patch of [{shared:{markers:[]}},{items:[{}]},{readOperationIds:["read","read"]},{page:1},{shared:null}])
    assert.throws(()=>analyzeDesignInput({...args,...patch},()=>s));
  assert.throws(()=>analyzeDesignInput(args,()=>null));
  assert.throws(()=>analyzeDesignInput({...args,readOperationId:'unknown'},()=>s));
});
