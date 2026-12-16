import { expandSheetInventory, inventorySchema, sheetSections, type SheetInventoryQuery } from '../../src/project/sheet_inventory.js';
import { sheetProjectFingerprint } from '../../src/project/sheet_inventory_pages.js';
import { projectSheetsStudy } from '../../src/project/project_sheets.js';
import { compareStarterSheetReadback, sheetIntentDigest, type SheetChangeEvidence, type SheetReadStamp } from '../../src/project/sheet_proof.js';

export function fixture(){
  const request=projectSheetsStudy.input.parse({
  "source": {
    "documentKey": "synthetic-architect-source",
    "revision": "source-1"
  },
  "target": {
    "documentKey": "synthetic-mep-working-copy",
    "revision": "target-1",
    "templateRef": "synthetic-template-v1"
  },
  "standards": {
    "templateRef": "synthetic-template-v1",
    "gapIn": 0.5,
    "titleBlock": {
      "typeId": 501,
      "widthIn": 36,
      "heightIn": 24,
      "orientation": "landscape",
      "usableIn": {
        "left": 1,
        "bottom": 1,
        "right": 30,
        "top": 22
      }
    }
  },
  "sheets": [
    {
      "key": "cover",
      "number": "G001",
      "name": "Cover and sheet index",
      "purpose": "cover",
      "viewIds": [
        101,
        102
      ]
    },
    {
      "key": "mechanical",
      "number": "M101",
      "name": "Mechanical plan",
      "purpose": "plan",
      "viewIds": [
        103
      ]
    },
    {
      "key": "electrical",
      "number": "E101",
      "name": "Electrical plan",
      "purpose": "plan",
      "viewIds": [
        104
      ]
    },
    {
      "key": "plumbing",
      "number": "P101",
      "name": "Plumbing plan",
      "purpose": "plan",
      "viewIds": [
        105
      ]
    }
  ],
  "inventory": {
    "documentKey": "synthetic-mep-working-copy",
    "revision": "target-1",
    "complete": true,
    "titleBlockTypeIds": [
      501
    ],
    "views": [
      {
        "id": 101,
        "kind": "drafting",
        "footprint": {
          "paperWidthIn": 16,
          "paperHeightIn": 8
        }
      },
      {
        "id": 102,
        "kind": "sheet-list",
        "footprint": {
          "paperWidthIn": 10,
          "paperHeightIn": 12
        }
      },
      {
        "id": 103,
        "kind": "plan",
        "footprint": {
          "modelWidthFt": 20,
          "modelHeightFt": 16,
          "scale": 48,
          "extraWidthIn": 2,
          "extraHeightIn": 1
        }
      },
      {
        "id": 104,
        "kind": "plan",
        "footprint": {
          "modelWidthFt": 20,
          "modelHeightFt": 16,
          "scale": 48,
          "extraWidthIn": 2,
          "extraHeightIn": 1
        }
      },
      {
        "id": 105,
        "kind": "plan",
        "footprint": {
          "modelWidthFt": 20,
          "modelHeightFt": 16,
          "scale": 48,
          "extraWidthIn": 2,
          "extraHeightIn": 1
        }
      }
    ],
    "sheets": []
  }
});
  const document={projectUid:'demo-host-only',saveVersion:'11111111-2222-4333-8444-555555555555',saveCount:1,modified:true};
  const observed:SheetReadStamp={project:sheetProjectFingerprint(document.projectUid),session:'demo-private-session',revision:16};
  const current={...observed};
  const revision={currentId:2001,count:1,number:'01'};
  const none={currentId:null,count:0 as const,number:null};
  const effect:SheetChangeEvidence={
    digest:sheetIntentDigest(request),documentKey:request.target.documentKey,before:{...observed,revision:11},after:{...observed},
    symbol:{id:501,family:'Example',type:'36 × 24'},
    sheets:[
      {key:'cover',sheetId:710,titleBlockId:910,revision:{...none},attachments:[
        {elementId:810,viewId:101},{elementId:811,viewId:102,insertionIn:[17.5,22]}]},
      ...['mechanical','electrical','plumbing'].map((key,i)=>({
        key,sheetId:711+i,titleBlockId:911+i,revision:{...revision},attachments:[{elementId:812+i,viewId:103+i}]
      }))
    ]};
  // Independent manually specified observations, not a copy of the planner output.
  // The sheet lower-left corner in this fixture is (-1,+2) paper inches.
  const rows:Record<typeof sheetSections[number],any[]>={
    sheets:[['G001','COVER AND SHEET INDEX'],['M101','MECHANICAL PLAN'],['E101','ELECTRICAL PLAN'],['P101','PLUMBING PLAN']]
      .map(([number,name],i)=>({id:710+i,number,name,placeholder:false,sheetList:true,outlineIn:[-1,2,35,26],
        revision:i?{...revision}:{...none}})),
    titleblock_types:[{id:501,family:'Example',type:'36 × 24'}],
    titleblocks:[0,1,2,3].map(i=>({id:910+i,sheetId:710+i,typeId:501,widthIn:36,heightIn:24,axesAsAuthored:true})),
    views:['drafting','sheet-list','plan','plan','plan'].map((kind,i)=>({id:101+i,name:'Test '+i,kind,
      nativeType:['DraftingView','Schedule'][i]||'FloorPlan',isTemplate:false,templateId:null,scale:i>1?48:null})),
    placements:[
      {id:810,viewId:101,sheetId:710,kind:'viewport',rotation:'None',centerIn:[8,20],
        boxIn:[.25,16.5,15.75,23.5],labelIn:[1.25,16.1,10,16.35]},
      {id:811,viewId:102,sheetId:710,kind:'schedule',pointIn:[16.5,24],
        boxIn:[16.5,12,26.5,24],segments:{index:-1,count:1}},
      ...[0,1,2].map(i=>({id:812+i,viewId:103+i,sheetId:711+i,kind:'viewport',rotation:'None',
        centerIn:[3.5,21.5],boxIn:[.25,19.5,6.75,23.5],labelIn:[2,19.125,6,19.375]}))
    ]
  };
  const reads=sheetSections.map((section,i)=>{
    const query:SheetInventoryQuery={target_revit_year:'2024',step:'sheet_inventory',section};
    return {operationId:'offline-'+i,query};
  });
  const program=reads.map(r=>expandSheetInventory(r.query));
  const ids=reads.map(r=>r.operationId);
  const exact=(selected:string[])=>selected.length===5&&selected.every((id,i)=>id===ids[i]);
  const host={
    documentFingerprint:observed.project,
    programFor:(id:string)=>program[ids.indexOf(id)],
    stampFor:(selected:string[]):SheetReadStamp|null=>exact(selected)?observed:null,
    readBatch:(selected:string[]):string[]|null=>!exact(selected)?null:sheetSections.map(section=>{
      const all=rows[section];
      return JSON.stringify({schema:inventorySchema,section,year:'2024',sheetId:null,offset:0,limit:16,total:all.length,
        returned:all.length,next:null,supported:true,complete:true,document,units:'paper-inches-sheet-axes',rows:all});
    })
  };
  return {request,rows,host,reads,observed,current,effect,program,document,
    check:()=>compareStarterSheetReadback(request,effect,current,reads,host)};
}
