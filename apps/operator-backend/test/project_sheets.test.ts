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
