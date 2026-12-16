import {analyzeDesignInput} from "../src/assignments/design_read_input.js";
import {expandDesignSurvey,DESIGN_SURVEY_TOOL} from "../src/design/survey.js";
import {reviewSheetReads} from "../src/project/retained_sheet_inventory.js";
import type {AssignmentSnapshotV2} from "../src/domain/assignment-kernel/index.js";
import {snapshotFor} from "./support/project_reads.js";
import {sheetInventoryQuery,sheetYears} from "../src/project/sheet_inventory.js";
import Ajv from "ajv";
import {strict as assert} from 'node:assert';
import test from 'node:test';
import {createHash} from 'node:crypto';
import {expandSheetInventory,inventorySchema,maxPageBytes,sheetSections,type SheetInventoryQuery} from '../src/project/sheet_inventory.js';
import {assembleHostSheetInventory,sheetProjectFingerprint,type SheetReadRequest,type TrustedSheetReadSource} from '../src/project/sheet_inventory_pages.js';

const saved={projectUid:'synthetic-project-01',saveVersion:'11111111-2222-4333-8444-555555555555',saveCount:3,modified:false};
const data={
  sheets:[{id:101,number:'G001',name:'COVER',placeholder:false,sheetList:true,outlineIn:[-1,0,35,24]}],
  titleblock_types:[{id:201,family:'Example',type:'Large'}],
  titleblocks:[{id:301,sheetId:101,typeId:201,widthIn:36,heightIn:24}],
  views:[
    {id:401,name:'Cover',kind:'drafting',nativeType:'DraftingView',isTemplate:false,templateId:null,scale:48},
    {id:402,name:'Index',kind:'sheet-list',nativeType:'Schedule',isTemplate:false,templateId:null,scale:null},
    {id:403,name:'Electrical',kind:'panel-schedule',nativeType:'PanelSchedule',isTemplate:false,templateId:null,scale:null}
  ],
  placements:[
    {id:501,sheetId:101,viewId:401,kind:'viewport',centerIn:[6,9],boxIn:[1,4,11,14],labelIn:[1,3,11,4],rotation:'None'},
    {id:502,sheetId:101,viewId:402,kind:'schedule',pointIn:[16,19]},
    {id:503,sheetId:101,viewId:403,kind:'panel-schedule',pointIn:[26,19]}
  ]
};
export function fixture(split=false){
  const queries:SheetReadRequest[]=[],pages:Record<string,any>[]=[];
  for(const section of sheetSections){
    const all=data[section];
    const limit=split&&section==='views'?1:16;
    for(let offset=0;offset<all.length;offset+=limit){
      const rows=structuredClone(all.slice(offset,offset+limit));
      const query:SheetInventoryQuery={target_revit_year:'2024',step:'sheet_inventory',section,offset,limit};
      queries.push({operationId:'synthetic-'+queries.length,query});
      pages.push({schema:inventorySchema,year:'2024',section,sheetId:null,offset,limit,total:all.length,
        returned:rows.length,next:offset+rows.length===all.length?null:offset+rows.length,
        supported:true,complete:offset===0&&rows.length===all.length,document:{...saved},units:'paper-inches-sheet-axes',rows});
    }
  }
  const programs=new Map(queries.map(q=>[q.operationId,expandSheetInventory(q.query)]));
  const locations=new Map(queries.map((q,i)=>[q.operationId,i]));
  const host:TrustedSheetReadSource={
    documentFingerprint:sheetProjectFingerprint(saved.projectUid),
    programFor:id=>programs.get(id),
    readBatch:ids=>ids.map(id=>JSON.stringify(pages[locations.get(id)!]))
  };
  return {queries,pages,host,programs,join:()=>assembleHostSheetInventory(queries,host)};
}
test('five exact programs cover the host without treating schedules as centered viewports',()=>{
  const f=fixture();
  const result=f.join();
  assert.equal(result.status,'consistent');
  assert.equal(result.authority,'none');
  assert.equal(result.units,'paper-inches-sheet-axes');
  assert.deepEqual(result.facts,data);
  assert.ok(result.review.includes('schedule-insertion-is-not-a-center'));
  assert.ok(result.review.includes('special-view-kind-requires-independent-mapping'));
  assert.equal(Object.hasOwn(result.facts.placements[1],'centerIn'),false);
  assert.ok(!JSON.stringify(result).includes(saved.projectUid));
  assert.ok(!JSON.stringify(result).includes(saved.saveVersion));
  assert.equal(f.host.documentFingerprint,'sha256:'+createHash('sha256').update(
    'revit-operator.project.v1\nproject-information-unique-id:SYNTHETIC-PROJECT-01').digest('hex'));
});
test('a single seven-read batch can join all three pages in correct order, including a non-complete last page',()=>{
  const f=fixture(true);
  assert.equal(f.queries.length,7);
  assert.equal(f.join().status,'consistent');
  f.queries.splice(5,1);
  const gap=f.join();
  assert.deepEqual(gap,{status:'incomplete',reason:'missing-page',section:'views',next:2});
});
test('missing, reordered, overlapping and changing populations cannot be joined',()=>{
  for(const mutate of [
    (f:ReturnType<typeof fixture>)=>f.queries.splice(4,1),
    (f:ReturnType<typeof fixture>)=>f.queries.splice(3,2,...f.queries.slice(3,5).reverse()),
    (f:ReturnType<typeof fixture>)=>f.pages[4].total++,
    (f:ReturnType<typeof fixture>)=>f.pages[4].next=0,
    (f:ReturnType<typeof fixture>)=>f.pages[4].complete=true,
    (f:ReturnType<typeof fixture>)=>f.pages[4].rows[0].id=401,
    (f:ReturnType<typeof fixture>)=>f.pages[4].rows[0].id=201,
    (f:ReturnType<typeof fixture>)=>f.pages[4].returned=0,
    (f:ReturnType<typeof fixture>)=>f.queries[4].operationId=f.queries[3].operationId,
    (f:ReturnType<typeof fixture>)=>f.queries.push(f.queries[1],f.queries[2])
  ]){
    const f=fixture(true);mutate(f);assert.equal(f.join().status,'incomplete');
  }
});
test('foreign binding, source edits, unsupported rows, stale saves and missing retained evidence stop the join',()=>{
  for(const mutate of [
    (f:ReturnType<typeof fixture>)=>f.host.documentFingerprint='wrong',
    (f:ReturnType<typeof fixture>)=>f.pages[0].document.projectUid='another',
    (f:ReturnType<typeof fixture>)=>f.pages[1].document.saveCount++,
    (f:ReturnType<typeof fixture>)=>f.pages[3].document.modified=true,
    (f:ReturnType<typeof fixture>)=>f.pages[2].document.saveVersion='11111111-2222-4333-8444-555555555556',
    (f:ReturnType<typeof fixture>)=>f.pages[3].supported=false,
    (f:ReturnType<typeof fixture>)=>f.pages[0].units='model-feet',
    (f:ReturnType<typeof fixture>)=>f.pages[0].year='2026',
    (f:ReturnType<typeof fixture>)=>f.pages[0].sheetId=101,
    (f:ReturnType<typeof fixture>)=>f.queries[4].query.sheet_id=101,
    (f:ReturnType<typeof fixture>)=>f.programs.get('synthetic-1')!.source+=' ',
    (f:ReturnType<typeof fixture>)=>f.host.readBatch=()=>null,
    (f:ReturnType<typeof fixture>)=>f.host.readBatch=()=>{throw Error('no longer current');},
    (f:ReturnType<typeof fixture>)=>f.host.readBatch=()=>f.pages.map(()=>'x'.repeat(maxPageBytes+1)),
    (f:ReturnType<typeof fixture>)=>f.pages[4].rows[1].centerIn=[5,5]
  ]){
    const f=fixture();mutate(f);assert.equal(f.join().status,'incomplete');
  }
});
test('malformed references, template placement and mixed sheet-list types cannot be promoted to complete',()=>{
  for(const change of [
    (p:any[])=>p[2].rows[0].sheetId=999,(p:any[])=>p[2].rows[0].typeId=999,
    (p:any[])=>p[3].rows[0].isTemplate=true,(p:any[])=>p[3].rows[0].templateId=999,
    (p:any[])=>p[4].rows[1].viewId=999,(p:any[])=>p[4].rows[1].viewId=401,
    (p:any[])=>p[4].rows[0].sheetId=999,(p:any[])=>p[0].rows[0].placeholder=true,
    (p:any[])=>p[0].rows[0].number=' '
  ]){
    const f=fixture();change(f.pages);assert.equal(f.join().status,'incomplete');
  }
});
test('empty projects retain exact zero coverage and incomplete caps never imply absence',()=>{
  const f=fixture();
  for(const p of f.pages){p.rows=[];p.returned=0;p.total=0;}
  const empty=f.join();assert.equal(empty.status,'consistent');assert.equal(empty.facts.sheets.length,0);
  f.pages[0]={schema:inventorySchema,year:'2024',section:'sheets',sheetId:null,offset:0,document:saved,
    problem:'section-scan-cap',complete:false};
  assert.deepEqual(f.join(),{status:'incomplete',reason:'section-scan-cap',section:'sheets'});
});
test('unknown paper evidence remains explicit without defaults or inferred sheet fit',()=>{
  const f=fixture();
  f.pages[2].rows[0].widthIn=null;f.pages[4].rows[0].labelIn=null;
  const result=f.join();assert.equal(result.status,'consistent');
  assert.ok(result.review.includes('unknown-sheet-dimensions'));assert.ok(result.review.includes('viewport-label-extent-unknown'));
  f.pages[2].rows=[];f.pages[2].returned=0;f.pages[2].total=0;
  const missing=f.join();assert.equal(missing.status,'consistent');assert.ok(missing.review.includes('missing-or-multiple-title-blocks'));
});

test("a sheet lookup uses the direct list and keeps inventory evidence distinct",()=>{
  const hint=DESIGN_SURVEY_TOOL.description;
  assert.match(hint,/revit_list_sheets.{0,140}exact true.{0,90}excludes placeholders/i);
  assert.match(hint,/sheet_inventory.{0,85}including placeholders/i);
  assert.match(hint,/Follow returned next/);
  const q={target_revit_year:"2024",step:"sheet_inventory",section:"sheets"};
  assert.throws(()=>expandDesignSurvey({...q,query:"EXAMPLE",exact:true}));
  assert.throws(()=>expandDesignSurvey({...q,sheet_id:12}));
});

test("a sheet survey is strictly read-only for each section and supported year",()=>{
  const valid=new Ajv({strict:false}).compile(DESIGN_SURVEY_TOOL.inputSchema);
  for(const target_revit_year of sheetYears)for(const section of sheetSections){
    const query={target_revit_year,step:"sheet_inventory",section,offset:0,limit:32};
    assert.ok(valid(query));
    const result=expandDesignSurvey(query);
    assert.deepEqual(result,expandSheetInventory(query));
    assert.equal(result.mode,"read");
    assert.ok(!result.source.includes("__"));
    assert.doesNotMatch(result.source,/\b(?:Transaction|SaveAs|Save|Delete|Regenerate|Print|Export|LoadFamily|Create|GetLinkDocument)\s*\(/);
    assert.match(result.source,/BuiltInParameter\.SHEET_NAME/);
    assert.match(result.source,/Budget=7800/);
    assert.match(result.source,target_revit_year==='2023'?/id\.IntegerValue/:/id\.Value/);
  }
  const q={step:"sheet_inventory",target_revit_year:"2024",section:"sheets"};
  for(const bad of [{section:"invalid"},{sheet_id:3},{source:0},{target_revit_year:"2028"},
     {offset:20000},{offset:-1},{limit:0},{limit:33},{sheetId:0},{mode:"write"},{level:1},
     {step:"unrecognized"},{section:"placements",sheet_id:0},{section:"titleblocks",sheet_id:1.5},
     {section:"placements",sheet_id:2147483648,target_revit_year:"2023"}]){
    assert.equal(sheetInventoryQuery.safeParse({...q,...bad}).success,false);
    assert.throws(()=>expandDesignSurvey({...q,...bad}));
  }
  assert.throws(()=>expandDesignSurvey({...q,step:"sources"}));
  assert.throws(()=>expandDesignSurvey({step:"sources",target_revit_year:"2024",sheet_id:42}));
});
test("existing reads can establish only a same-revision inventory in model context",()=>{
  for(const split of [false,true]){
    const f=fixture(split),s=snapshotFor(f),ids=f.queries.map(x=>x.operationId);
    const request={method:"project_sheets",readOperationIds:ids};
    const valid=reviewSheetReads(s,ids);
    assert.equal(valid.status,"consistent");
    assert.deepEqual(analyzeDesignInput(request,()=>s),valid);
    assert.equal(valid.publicationAllowed,false);
    assert.doesNotMatch(JSON.stringify(valid),/session|projectUid|project-01|saveVersion|source_hash|sha256:/i);
    assert.throws(()=>analyzeDesignInput({...request,items:[{}]},()=>s));
    assert.throws(()=>analyzeDesignInput({...request,shared:{}},()=>s));
    assert.throws(()=>analyzeDesignInput({...request,readOperationId:ids[0]},()=>s));
    assert.throws(()=>analyzeDesignInput(request,()=>null));
    for(const slice of [ids.slice(0,-1),[...ids,ids[0]],ids.slice(1)]){
      assert.equal(reviewSheetReads(s,slice).status,"incomplete");
    }
    for(const changed of [{revision:true},{session:true}])
      assert.equal(reviewSheetReads(snapshotFor(f,changed),ids).status,"incomplete");
    for(const patch of [{terminal:true},{execution_control:{state:"paused"}},{unresolved_unknown_operation_ids:["unknown"]}])
      assert.equal(reviewSheetReads({...s,...patch} as AssignmentSnapshotV2,ids).status,"incomplete");
    const bad=structuredClone(s);
    (bad.operations[ids[0]].input as {arguments:{source:string}}).arguments.source+=" edited";
    const altered=structuredClone(s);
    (altered.operations[ids[0]].result as {raw_payload_hash:string}).raw_payload_hash="0".repeat(64);
    for(const stale of [bad,altered])assert.equal(reviewSheetReads(stale,ids).status,"incomplete");
  }
});
