import assert from "node:assert/strict";
import test from "node:test";
import { imperialDimensionHint,pdfRegionText } from "../src/attachments/pdf_region_text.js";
import { renderPdfPages } from "../src/attachments/read_attachment.js";
import { attachmentPdf } from "./pdf_attachment.fixtures.js";

const unit=[1,0,0,1,0,0];
const mark=(str:string,x:number,y:number)=>({str,dir:"ttb",transform:[10,0,0,-10,x,y],width:10,height:5,fontName:"dimension"});
const line=["3","′","–","4","3","/","8","″"].map((c,i)=>mark(c,10+i*5+(i>3?3:0),20));

test("a split mixed fraction stays with its original source run in the rendered crop",()=>{
  const summary=pdfRegionText([...line,mark("4",10,24),mark('"',15,24)],unit,200,100,4500)!;
  assert.deepEqual(summary.rows,[[0,7,10,20,53,20,"3′–4 3/8″",40.375],[8,9,10,24,20,24,'4"',4]]);
  assert.equal(summary.truncated,false);
  const rotated=pdfRegionText(line,[0,-2,2,0,-5,150],100,200,4500)!;
  assert.deepEqual(rotated.rows[0]!.slice(2),[35,130,35,44,"3′–4 3/8″",40.375]);
});

test("clipped strings, other witnesses and corrupt measurements cannot supply a full dimension",()=>{
  for(const [offset,width] of [[-15,100],[0,48]] as const){
    const partial=pdfRegionText(line,[1,0,0,1,offset,0],width,60,900)!;
    assert.deepEqual(partial.rows,[]);
    assert.equal(partial.truncated,true);
  }
  const separate=pdfRegionText([mark("7",10,10),mark('"',16,17),mark("1",9,30),mark('"',56,30),{str:"5",transform:[]}],unit,120,80,1500)!;
  assert.ok(separate.rows.every(row=>row[7]===null));
  assert.equal(separate.unreadable,1);
  assert.equal(separate.truncated,true);
  assert.equal(pdfRegionText(line,unit,100,50,300),undefined);
  const dense=pdfRegionText(Array(900).fill(mark("room",5,20)),unit,100,50,950)!;
  assert.ok(JSON.stringify(dense).length<=950&&dense.rows.length>0&&dense.truncated);
  assert.equal(dense.omitted+dense.rows.length,900);
});

test("only complete, unambiguous inch labels get a numerical hint",()=>{
  for(const text of ["12",'-5"',"+18 in",'1/4" = 1\'-0"','2\'-38/8"','2\'-15"','2\'-1 7/4"',
    '1\'-5 1/0"','1\'-5 0/8"','3\'-5 1/3"','42" AFF','5"x6"', '10 16/16"'])
    assert.equal(imperialDimensionHint(text),null,text);
  assert.equal(imperialDimensionHint('2\' - 3 1/4"'),27.25);
  assert.equal(imperialDimensionHint('31.75"'),31.75);
  assert.equal(imperialDimensionHint("5’–0”"),60);
});

test("rendered region coordinates use the same crop transform as the image, including offset",async()=>{
  const file={filename:"room.pdf",identity:{attachment_id:"registered"}};
  const bytes=attachmentPdf(1,true);
  const region={min_u:.025,min_v:.05,max_u:.75,max_v:.22};
  const read=async(selection:Parameters<typeof renderPdfPages>[2])=>{
    const result=await renderPdfPages(bytes,file,selection);
    const meta=result.content[1]!;
    assert.equal(meta.type,"text");return JSON.parse((meta as {text:string}).text);
  };
  const c=await read({pages:[1],region});
  const t=c.image_geometry.pixel_to_normalized_page;
  const row=c.region_text.rows[0];
  assert.equal(row[6],"Fixture page 1");
  assert.ok(Math.abs(row[2]*t.u_per_pixel+t.u_offset-0.05)<0.001);
  assert.ok(Math.abs(row[3]*t.v_per_pixel+t.v_offset-0.10)<0.001);
  assert.equal(row[7],null);
  assert.ok(!("region_text" in await read({pages:[1]})));
  assert.ok(!("region_text" in await read({pages:[1],mode:"overview"})));
  assert.deepEqual((await read({pages:[1],region:{...region,min_v:.25,max_v:.55}})).region_text.rows,[]);
});
