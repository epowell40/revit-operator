import {test} from "node:test";
import assert from "node:assert/strict";
import type {DraftingVectorPath,DraftingVectorText,PaperPoint} from "../src/pdf/drafting_vector_source.js";
import {heightBrackets} from "../src/equipment/height_bracket.js";
import {generalPowerGuidance} from "../src/equipment/general_power.js";

function example(scale=1,sign=1,angle=0){
  const text:DraftingVectorText[]=[],paths:DraftingVectorPath[]=[];
  const paper=(u:number,v:number):PaperPoint=>[350+scale*(u*sign*Math.cos(angle)-v*Math.sin(angle)),350+scale*(u*sign*Math.sin(angle)+v*Math.cos(angle))];
  const label=(x:number,y:number,value:string)=>{
    text.push({text:value,paperHeightPoints:10*scale,paperWidthPoints:8*scale,
      baselineTransform:[10,0,0,-10,x-4*scale,y+3*scale],id:"label"+text.length,sequenceIndex:text.length,
      fontName:null,fontFamily:null,ascent:1,descent:0,crossesRegion:false,
      conservativeBounds:{min:[x-4,y-6.5],max:[x+4,y+3.5]}});
  };
  const line=(a:number,b:number,c:number,d:number,gray=0)=>{
    const start=paper(a,b),end=paper(c,d);
    const box={min:[Math.min(start[0],end[0]),Math.min(start[1],end[1])] as PaperPoint,
      max:[Math.max(start[0],end[0]),Math.max(start[1],end[1])] as PaperPoint};
    paths.push({id:"stroke"+paths.length,operatorIndex:paths.length,conservativeBounds:box,
      paint:{stroke:true,fill:false,evenOdd:false},style:{dash:[],clipIds:[],strokeRgb:[gray,gray,gray],
        matrix:[1,0,0,1,0,0],lineWidth:1,fillRgb:[0,0,0],dashPhase:0,lineCap:0,lineJoin:0},
      contours:[{id:"edge"+paths.length,conservativeBounds:box,crossesRegion:false,intersectsRegion:true,
        commands:[{kind:"line",start,end}]}]});
  };
  label(...paper(18,0),'+78"');
  label(...paper(-11,-9),"3N");
  label(...paper(-11,4),"2C");
  label(...paper(80,-50),'+100"');
  line(0,-26,0,26);
  line(-6,-26,0,-26);
  line(0,26,-6,26);
  line(0,.8,6,.8);
  for(const y of [-9,4]){
    line(-37,y-1.35,-21,y-1.35);
    line(-21,y+1.35,-37,y+1.35);
    for(let i=0;i<24;i++){
      const k=Math.PI/12;
      line(-25.5+4.6*Math.cos(i*k),y+4.6*Math.sin(i*k),-25.5+4.6*Math.cos((i+1)*k),y+4.6*Math.sin((i+1)*k));
    }
  }
  return {text,paths,unsupported:[],pageWidthPoints:800,pageHeightPoints:800,region:[0,0,800,800] as [number,number,number,number]};
}

test("bracket locates an inclined or mirrored pair, ignoring a separate height",()=>{
  for(const s of [.7,1,1.8])for(const hand of [-1,1])for(const angle of [0,Math.PI/11,-.45]){
    const page=example(s,hand,angle);
    const before=JSON.stringify(page);
    const result=heightBrackets(page);
    assert.ok(result);
    assert.equal(result.groups.length,1);
    const [g]=result.groups;
    assert.equal(g!.plus_inches,78);
    assert.deepEqual(g!.paired_marks.map(m=>m.tag),["3N","2C"]);
    assert.equal(g!.bracket_contours.length,4);
    assert.equal(g!.text_id,page.text[0]!.id);
    assert.equal(JSON.stringify(page),before);
  }
});

test("no transfer across unpaired, clipped or ambiguous evidence",()=>{
  for(const index of [0,1,2,3,4,5,30,31]){
    const page=example();
    page.paths.splice(index,1);
    assert.equal(heightBrackets(page),undefined);
  }
  for(const index of [0,1,2]){
    const page=example();
    page.text.splice(index,1);
    assert.equal(heightBrackets(page),undefined);
  }
  const mixed=example();
  mixed.text.push({...mixed.text[0]!,id:"another",text:'+96"'});
  assert.equal(heightBrackets(mixed),undefined);
  const hidden=example();
  hidden.paths[0]!.style.clipIds.push("incomplete");
  assert.equal(heightBrackets(hidden),undefined);
  const missing=example();
  missing.region[0]=320;
  assert.equal(heightBrackets(missing),undefined);
  const artificial=example();
  artificial.paths=artificial.paths.filter((_,i)=>i<6||i===30||i===31);
  assert.equal(heightBrackets(artificial),undefined);
  const extra=example();
  extra.paths.push(extra.paths[4]!);
  assert.equal(heightBrackets(extra),undefined);
});

test("evidence near an unsupported raster is held",()=>{
 const sheet=example();
 const unsupported={operatorIndex:1,operator:"paintImageXObject",bounds:{min:[340,345] as PaperPoint,max:[352,364] as PaperPoint},intersectsRegion:true};
 assert.equal(heightBrackets({...sheet,unsupported:[unsupported]}),undefined);
});

test("clinical plan guidance includes mixed elevation use",()=>{
 const msg=generalPowerGuidance("Lay out clinical power for a new patient floor");
 assert.match(msg,/height_brackets/);
 assert.match(msg,/data and clock/);
});
