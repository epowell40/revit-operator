import {z} from 'zod';
import {planStarterSheetSet, reviewPlanCrop, type StarterSheetSetInput} from './plan_starter_sheet_set.js';

const budget = 23 * 1024; // Leave at least 1 KiB for the study envelope.
const bytes = (value:unknown) => Buffer.byteLength(JSON.stringify(value),'utf8');
const text = (n:number) => z.string().min(1).max(n).regex(/\S/).regex(/^[^\u0000-\u001f\u007f]+$/);
const ref=text(128), key=text(48), number=text(48), name=text(128);
const id=z.int().positive();
const length=z.number().positive();
const offset=z.number().nonnegative();
const document={documentKey:ref,revision:ref};
const row={number,name};
const rect=z.strictObject({left:offset,bottom:offset,right:length,top:length});
const titleBlock=z.strictObject({
  typeId:id,widthIn:length,heightIn:length,orientation:z.enum(['landscape','portrait']).nullable(),usableIn:rect
});
const footprint=z.union([
  z.strictObject({paperWidthIn:length,paperHeightIn:length}),
  z.strictObject({modelWidthFt:length,modelHeightFt:length,scale:id,extraWidthIn:offset,extraHeightIn:offset})
]);
const cropCheck=z.strictObject({
  requiredFt:z.strictObject({left:z.number(),bottom:z.number(),right:z.number(),top:z.number()}),
  originFt:z.strictObject({x:z.number(),y:z.number()}).nullable()
});
const view=z.strictObject({
  id,kind:z.enum(['plan','drafting','legend','schedule','sheet-list','3d']),footprint:footprint.nullable(),
  cropCheck:cropCheck.optional(),isTemplate:z.boolean().optional(),indexRows:z.array(z.strictObject(row)).max(96).optional()
}).refine(v=>typeof reviewPlanCrop(v)!=='string',{message:'Use a valid cropCheck only on a plan with a scaled model footprint.'});
const placement=z.strictObject({
  viewId:id,elementId:id.optional(),centerIn:z.strictObject({x:z.number(),y:z.number()})
});
// No model-facing claim of prior creation, independent verification or authority.
const observedSheet=z.strictObject({
  ...row,id,titleBlockTypeId:id,placeholder:z.boolean().optional(),appearsInSheetList:z.boolean().optional(),
  placements:z.array(placement).max(64)
});
const desiredSheet=z.strictObject({
  ...row,key,purpose:z.enum(['cover','index','plan']),viewIds:z.array(id).min(1).max(16)
});
const input=z.strictObject({
  source:z.strictObject(document),target:z.strictObject({...document,templateRef:ref.nullable()}),
  standards:z.strictObject({templateRef:ref.nullable(),titleBlock:titleBlock.nullable(),gapIn:offset}),
  sheets:z.array(desiredSheet).min(1).max(16),
  inventory:z.strictObject({
    ...document,complete:z.boolean(),unresolvedOperations:z.int().nonnegative().optional(),
    titleBlockTypeIds:z.array(id).max(64),views:z.array(view).max(96),sheets:z.array(observedSheet).max(96)
  })
}).refine(item=>bytes(item)<=budget,{message:'Sheet item exceeds 23 KiB. Use a smaller independently complete scope.'});

type StudyItem=z.infer<typeof input>;
export const projectSheetsStudy={
  note:'Host inventory only: use method and readOperationIds with five to eight current unfiltered sheet_inventory reads from the same active project revision. Include every page of all five sections, each in offset order. Keep larger hosts as partial observations. For a separate preliminary paper-fit calculation, use items with supplied facts only. One complete scope within 23 KiB. Use exact document keys, revisions, template references, title block type, explicit orientation and a usable rectangle in paper inches from lower left. Use null for an unknown title block, orientation or footprint. Give plan dimensions in feet, the scale denominator and total extra annotation width and height in paper inches, or supply a measured paper footprint. For requested plans with a model footprint, optional cropCheck uses requiredFt including clearances and the crop lower-left originFt in the same model-foot axes. Use null for unknown origin. No axis rotation is inferred. Paper fit alone cannot confirm coverage. A sheet-list view is the index. No authority, native placement, export or issue. Independently check the visible page and actual schedule anchor.',
  input,
  single:true as const,
  calculate(raw: StudyItem){
    // Direct consumers as well as the registry must reject extra trust fields.
    const parsed=input.safeParse(raw);
    if(!parsed.success)throw Error('Invalid preliminary sheet item. Use the exact method schema and the complete bounded inventory.');
    const item:StarterSheetSetInput=parsed.data;
    const plan=planStarterSheetSet(item);
    const report={
      preliminary:true,authority:'none',publicationAllowed:false,
      status:plan.status==='planned'?'candidate':plan.status==='unchanged'?'matches-supplied-layout':'blocked',
      blockers:plan.blockers,
      ...(plan.verification.cropChecks ? {
        paperFit:plan.verification.paperFit,cropChecks:plan.verification.cropChecks,
        cropBasis:'Supplied model feet only. Span slack is width, height. Edge slack is left, bottom, right, top or null if unlocated. Negative values clip. Confirm actual axes, origin, contents and visibility.'
      } : {}),
      pages:plan.status==='blocked'?[]:plan.publication.pages.map((sheet,i)=>{
        const desired=item.sheets[i];
        return {...sheet,key:desired.key,purpose:desired.purpose,
          boxes:plan.layout.filter(x=>x.sheetKey===desired.key).map(x=>({
            viewId:x.viewId,boxIn:[x.boundsIn.left,x.boundsIn.bottom,x.boundsIn.right,x.boundsIn.top],
            scale:x.scale,anchor:x.anchor,basis:x.disposition==='retain'?'supplied':'candidate'
          }))};
      }),
      indexComparison:plan.verification.indexes,
      indexReview:plan.verification.indexes.some(index=>index.observedOrder!=='matches'),
      limits:'Boxes use left, bottom, right, top in paper inches. Confirm source link, template, title block and origin, addability and actual extents, visible index rows, labels and each rendered page. No native, ownership, completion or publication proof.'
    };
    if(bytes(report)>budget)throw Error('Sheet study reply exceeds 23 KiB. Use a smaller independently complete scope. No pages were dropped.');
    return report;
  }
};
