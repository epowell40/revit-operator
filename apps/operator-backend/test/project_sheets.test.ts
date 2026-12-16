import test from 'node:test';
import assert from 'node:assert/strict';
import {z} from 'zod';
import {projectSheetsStudy as study} from '../src/project/project_sheets.js';
import {planStarterSheetSet, type StarterSheetSetInput} from '../src/project/plan_starter_sheet_set.js';

const minimal=():StarterSheetSetInput=>({
  source:{documentKey:'architect',revision:'a'},
  target:{documentKey:'working-copy',revision:'b',templateRef:'template'},
  standards:{templateRef:'template',gapIn:0.25,
    titleBlock:{typeId:11,widthIn:36,heightIn:24,orientation:'landscape',usableIn:{left:1,bottom:1,right:30,top:22}}},
  sheets:[{key:'plan',number:'M101',name:'Mechanical plan',purpose:'plan',viewIds:[21]}],
  inventory:{documentKey:'working-copy',revision:'b',complete:true,titleBlockTypeIds:[11],
    views:[{id:21,kind:'plan',footprint:{modelWidthFt:20,modelHeightFt:16,scale:48,extraWidthIn:2,extraHeightIn:1}}],
    sheets:[]}
});
const bytes=(x:unknown)=>Buffer.byteLength(JSON.stringify(x));
const calculate=(x:StarterSheetSetInput)=>study.calculate(study.input.parse(x));
test('project sheets descriptor and preliminary response fit the single-item study contract',()=>{
  const request=minimal();
  const description={method:'project_sheets',note:study.note,
    itemSchema:z.toJSONSchema(study.input,{io:'input',target:'draft-7'}),
    limits:{maxItems:1,expandedBytes:256*1024,replyBytes:24*1024}};
  const result=calculate(request);
  assert.equal(study.single,true);
  assert.equal(description.itemSchema.additionalProperties,false);
  for(const item of [description,{method:'project_sheets',items:[request]},
    {method:'project_sheets',rows:[result],scope:'Preliminary study of supplied inputs. Verify sources, applicability, and actual placements separately.'}])
    assert.ok(bytes(item)<24*1024);
  assert.equal(result.authority,'none');assert.equal(result.preliminary,true);
  assert.equal(result.publicationAllowed,false);assert.equal(result.status,'candidate');
  assert.equal(result.pages[0].name,'MECHANICAL PLAN');
  assert.deepEqual(result.pages[0].boxes[0].boxIn,[1,17,8,22]);
  assert.equal(planStarterSheetSet(request).status,'planned');
  for(const key of ['steps','rollback','priorCreation','intentHash','action','path','arguments','tool','verified'])
    assert.ok(!JSON.stringify(result).includes('"'+key+'":'));
});

test('no caller-supplied custody or native authorization is accepted at any depth',()=>{
  const x=minimal();
  const row={id:42,number:'M101',name:'MECHANICAL PLAN',titleBlockTypeId:11,placements:[]};
  for(const extra of [{priorCreation:{confirmed:true,intentHash:'made-up',sheetId:42,documentKey:'working-copy'}},
    {verified:true},{nativeEvidence:{authority:'native-host'}},{authorization:'granted'}]){
    const attempt={...x,inventory:{...x.inventory,sheets:[{...row,...extra}]}};
    assert.equal(study.input.safeParse(attempt).success,false);
    assert.throws(()=>study.calculate(attempt as never));
  }
  assert.equal(study.input.safeParse({...x,priorCreation:true}).success,false);
  assert.equal(study.input.safeParse({...x,standards:{...x.standards,publish:true}}).success,false);
  x.inventory.sheets=[row];
  const partial=calculate(x);
  assert.equal(partial.status,'blocked');assert.equal(partial.pages.length,0);
  assert.ok(partial.blockers.some(p=>p.code==='verified-restart-receipt-required'));
  x.inventory.sheets=[{...row,placements:[{viewId:21,centerIn:{x:4.5,y:19.5}}]}];
  const matching=calculate(x);
  assert.equal(matching.status,'matches-supplied-layout');assert.equal(matching.publicationAllowed,false);
});

test('missing orientation, incomplete inventory and number conflicts yield no partial candidate pages',()=>{
  for(const change of [
    (x:StarterSheetSetInput)=>{x.standards.titleBlock=null;},
    (x:StarterSheetSetInput)=>{x.standards.titleBlock!.orientation=null;},
    (x:StarterSheetSetInput)=>{x.inventory.complete=false;},
    (x:StarterSheetSetInput)=>{x.inventory.unresolvedOperations=1;},
    (x:StarterSheetSetInput)=>{x.inventory.revision='old';},
    (x:StarterSheetSetInput)=>{x.inventory.views[0].footprint=null;},
    (x:StarterSheetSetInput)=>{x.sheets=[...x.sheets,{...x.sheets[0],key:'different',number:' m101 '}];}
  ]){
    const input=minimal();change(input);
    const r=calculate(input);
    assert.equal(r.status,'blocked');assert.equal(r.pages.length,0);assert.ok(r.blockers.length>0);
  }
});

test('bounded UTF-8 item and repeated layouts cannot overflow a reply or silently lose pages',()=>{
  const tooLarge=minimal();
  tooLarge.inventory.sheets=Array.from({length:72},(_,i)=>({id:i+1000,number:'Q'+i,
    name:'界'.repeat(120),titleBlockTypeId:11,placements:[]}));
  assert.ok(bytes(tooLarge)>24*1024);
  assert.equal(study.input.safeParse(tooLarge).success,false);
  const many=minimal();
  many.inventory.views=Array.from({length:16},(_,i)=>({id:i+100,kind:'legend' as const,
    footprint:{paperWidthIn:1,paperHeightIn:1}}));
  many.sheets=Array.from({length:16},(_,i)=>({key:'sheet'+i,number:'Q'+i,name:'COVER '+i,
    purpose:'cover' as const,viewIds:many.inventory.views.map(v=>v.id)}));
  assert.equal(study.input.safeParse(many).success,true);
  assert.throws(()=>calculate(many),/reply exceeds/);
  many.sheets=many.sheets.slice(0,2);
  assert.equal(calculate(many).pages.length,2);
  const invalid=minimal();
  invalid.inventory.views[0].footprint={paperWidthIn:Infinity,paperHeightIn:4};
  assert.equal(study.input.safeParse(invalid).success,false);
});

const cropped=():StarterSheetSetInput=>{
  const x=minimal();
  x.inventory.views[0].cropCheck={requiredFt:{left:-6,bottom:-4,right:10,top:8},originFt:{x:-8,y:-5}};
  return x;
};
const checkBlocked=(x:StarterSheetSetInput,code:string)=>{
  const result=calculate(x),plan=planStarterSheetSet(x);
  assert.equal(result.status,'blocked');
  assert.ok(result.blockers.some(p=>p.code===code && p.viewId===21));
  assert.deepEqual([result.pages,plan.layout,plan.existing,plan.publication.pages,plan.steps,plan.rollback],[[],[],[],[],[],[]]);
  assert.equal(result.authority,'none');assert.equal(result.publicationAllowed,false);
  return result;
};

test('coincident decimal crop limits survive subtraction while a small real deficit still blocks',()=>{
  const x=cropped(),v=x.inventory.views[0];
  v.footprint={modelWidthFt:.3,modelHeightFt:.2,scale:1,extraWidthIn:0,extraHeightIn:0};
  v.cropCheck={requiredFt:{left:.1,bottom:.1,right:.4,top:.3},originFt:{x:.1,y:.1}};
  assert.deepEqual(calculate(x).cropChecks?.[0],
    {viewId:21,status:'contains-required',spanSlackFt:[0,0],edgeSlackFt:[0,0,0,0]});
  v.cropCheck.requiredFt.right+=1e-8;
  checkBlocked(x,'crop-span-too-small');
});

test('plan crop containment is distinct from paper layout and supplies no authority',()=>{
  const x=cropped(), result=calculate(x);
  assert.equal(result.status,'candidate');
  assert.equal(result.authority,'none');assert.equal(result.publicationAllowed,false);
  assert.equal(result.paperFit,'fits-supplied-boxes');
  assert.deepEqual(result.cropChecks,[{viewId:21,status:'contains-required',spanSlackFt:[4,4],edgeSlackFt:[2,1,2,3]}]);
  assert.deepEqual(result.pages,calculate(minimal()).pages);
  const crop=x.inventory.views[0].cropCheck!;
  crop.originFt=null;
  assert.deepEqual(checkBlocked(x,'crop-origin-unresolved').cropChecks?.[0],
    {viewId:21,status:'origin-unresolved',spanSlackFt:[4,4],edgeSlackFt:null});
  crop.requiredFt.top=15; // 16 x 19 fits only with a rotation, which cannot be assumed.
  const short=checkBlocked(x,'crop-span-too-small');
  assert.equal(short.paperFit,'fits-supplied-boxes');
  assert.deepEqual(short.cropChecks?.[0].spanSlackFt,[4,-3]);
  crop.originFt={x:-7,y:-4};
  assert.deepEqual(checkBlocked(x,'crop-span-too-small').cropChecks?.[0].edgeSlackFt,[1,0,3,-3]);
  crop.requiredFt={left:-7,bottom:-4,right:13,top:12};
  assert.deepEqual(calculate(x).cropChecks?.[0].edgeSlackFt,[0,0,0,0]);
  x.standards.titleBlock!.usableIn.right=1.25;
  const tight=checkBlocked(x,'no-safe-layout-found');
  assert.equal(tight.paperFit,'not-established');
  assert.equal(tight.cropChecks?.[0].status,'contains-required');
});

test('offset clipping on each side blocks retained and new plans even where the span fits',()=>{
  const x=cropped(),v=x.inventory.views[0];
  x.inventory.sheets=[{id:42,number:'M101',name:'MECHANICAL PLAN',titleBlockTypeId:11,
    placements:[{viewId:21,centerIn:{x:4.5,y:19.5}}]}];
  assert.equal(calculate(x).status,'matches-supplied-layout');
  for (const [axis,[a,b]] of [[-5,-5],[-8,-3],[-11,-5],[-8,-9]].entries()){
    v.cropCheck!.originFt={x:a,y:b};
    const r=checkBlocked(x,'crop-offset-clipped');
    assert.equal(r.paperFit,'fits-supplied-boxes');
    assert.equal(r.cropChecks?.[0].edgeSlackFt?.[axis],-1);
  }
  v.cropCheck!.originFt=null;
  checkBlocked(x,'crop-origin-unresolved');
  x.inventory.sheets=[];
  v.cropCheck!.originFt={x:-5,y:-5};
  checkBlocked(x,'crop-offset-clipped');
});

test('crop claims require strict finite plan evidence with one canonical model footprint',()=>{
  const c=cropped().inventory.views[0].cropCheck!,r=c.requiredFt;
  for(const change of [
    {cropCheck:null},{cropCheck:undefined},{cropCheck:{}},{cropCheck:{requiredFt:r}},
    {cropCheck:{...c,rotation:90}},{cropCheck:{...c,originFt:{x:2,y:3,verified:true}}},
    {cropCheck:{...c,originFt:{x:Infinity,y:0}}},{cropCheck:{...c,originFt:{y:1}}},
    {cropCheck:{...c,requiredFt:{...r,left:10}}},{cropCheck:{...c,requiredFt:{...r,bottom:12}}},
    {cropCheck:{...c,requiredFt:{...r,right:NaN}}},
    {cropCheck:{...c,requiredFt:{...r,left:-Number.MAX_VALUE,right:Number.MAX_VALUE}}},
    {cropCheck:{...c,originFt:{x:Number.MAX_VALUE,y:1}}},
    {footprint:{paperWidthIn:7,paperHeightIn:5}},{footprint:null},
    {footprint:{modelWidthFt:20,scale:48,extraWidthIn:1,extraHeightIn:1}},
    {kind:'legend',footprint:{paperWidthIn:7,paperHeightIn:5}},
    {modelWidthFt:19},{modelHeightFt:14}
  ]){
    const x=cropped();Object.assign(x.inventory.views[0],change);
    assert.equal(study.input.safeParse(x).success,false,JSON.stringify(change));
    assert.throws(()=>study.calculate(x as never));
    const plan=planStarterSheetSet(x);
    assert.equal(plan.status,'blocked');assert.deepEqual(plan.steps,[]);
  }
  const loose=minimal();Object.assign(loose.inventory.views[0],{modelWidthFt:23});
  assert.equal(study.input.safeParse(loose).success,false);
  assert.equal(planStarterSheetSet(loose).blockers[0].code,'model-dimensions-in-footprint-only');
});

test('one unresolved crop withholds the complete set without hiding other view evidence',()=>{
  const x=cropped();
  x.inventory.views=[...x.inventory.views,{...cropped().inventory.views[0],id:22}];
  x.inventory.views[1].cropCheck!.originFt=null;
  x.sheets=[...x.sheets,{...x.sheets[0],number:'M102',key:'second',viewIds:[22]}];
  const r=calculate(x);
  assert.equal(r.status,'blocked');
  assert.deepEqual(r.pages,[]);
  assert.deepEqual(r.blockers,[{code:'crop-origin-unresolved',sheetKey:'second',viewId:22}]);
  assert.deepEqual(r.cropChecks?.map(c=>c.status),['contains-required','origin-unresolved']);
  assert.deepEqual(planStarterSheetSet(x).steps,[]);
});

test('only requested crops affect planning and new crop intent binds origins and required extents',()=>{
  const fingerprint=(x:StarterSheetSetInput)=>{
    const step=planStarterSheetSet(x).steps[0];
    assert.equal(step.kind,'create-sheet');return step.intentHash;
  };
  const legacy=minimal(),previous=fingerprint(legacy);
  assert.equal(previous,'e1acea364f1877a1a062573fee6d993ca19c3d4380fafe33c8427ba0194b89cf');
  legacy.inventory.views=[...legacy.inventory.views,{...cropped().inventory.views[0],id:37,
    cropCheck:{originFt:null,requiredFt:{left:0,bottom:0,right:80,top:60}}}];
  assert.equal(previous,fingerprint(legacy));
  assert.deepEqual(calculate(legacy),calculate(minimal()));
  assert.equal('cropChecks' in calculate(legacy),false);
  const x=cropped(),v=x.inventory.views[0],first=fingerprint(x);
  assert.notEqual(first,previous);
  v.cropCheck!.originFt!.x=-7;
  const moved=fingerprint(x);assert.notEqual(moved,first);
  v.cropCheck!.requiredFt.right=11;
  assert.notEqual(fingerprint(x),moved);
  x.inventory.sheets=[{id:42,number:'M101',name:'MECHANICAL PLAN',titleBlockTypeId:11,placements:[],
    priorCreation:{documentKey:x.target.documentKey,sheetId:42,intentHash:moved,confirmed:true}}];
  assert.equal(planStarterSheetSet(x).blockers[0].code,'verified-restart-receipt-required');
});
