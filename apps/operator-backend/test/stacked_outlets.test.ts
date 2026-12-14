import {test} from "node:test";
import assert from "node:assert/strict";
import type {DraftingVectorPath,DraftingVectorText,PaperPoint} from "../src/pdf/drafting_vector_source.js";
import {stackedOutletHeights} from "../src/equipment/stacked_outlets.js";

function example(scale=1,sign=1,angle=0,mode=''){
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

  label(...paper(mode==="ambiguous"?8:16,13),'+46"');
  if(mode==="two notes")label(...paper(0,-14),'+78"');
  for(const x of mode==="triple"?[0,16,32]:[0,16]){
    const y=x===16&&mode==="displaced"?4:0;
    line(x-11.5,y-1.3,x+4.5,y-1.3);
    line(x+4.5,y+1.3,x-11.5,y+1.3);
    if(mode==="quad"&&x===16)line(x-11.5,y,x+4.5,y);
    if(mode==="missing"&&x===0)continue;
    for(let i=0;i<24;i++){
      const k=Math.PI/12;
      line(x+4.6*Math.cos(i*k),y+4.6*Math.sin(i*k),x+4.6*Math.cos((i+1)*k),y+4.6*Math.sin((i+1)*k),mode==="grey"?170:0);
    }
  }
  return {text,paths,unsupported:[],region:[0,0,800,800] as [number,number,number,number]};
}

test("station at the wall retains both symbols and exactly one numeric height on rotated and mirrored runs",()=>{
  for(const scale of [.65,1,1.7])for(const sign of [-1,1])for(const a of [0,Math.PI/2,.514,2.8]){
    const result=stackedOutletHeights(example(scale,sign,a))!.pairs;
    assert.equal(result.length,1);
    const p=result[0]!;
    assert.equal(p.plus_inches,46);
    assert.equal(p.nearer_member,"outer");
    assert.deepEqual(p.wall_side_center_pt,[350,350]);
    assert.ok(Math.abs(p.tip_pt[0]!-(350-scale*sign*11.5*Math.cos(a)))<.001);
    assert.equal(p.prong_contours.length,4);
  }
});

test("equidistant label stays with the pair, repeated notes and unqualified arrangements abstain",()=>{
  assert.equal(stackedOutletHeights(example(1,1,0,"ambiguous"))!.pairs[0]!.nearer_member,null);
  for(const mode of ["quad","two notes","grey","missing","displaced","triple"])
    assert.equal(stackedOutletHeights(example(1,1,0,mode)),undefined,mode);
});

test("a clipped or truncated pair cannot establish a clean observation",()=>{
  const item=example();
  assert.equal(stackedOutletHeights({...item,region:[349,250,401,408]}),undefined);
  item.paths[0]!.style.clipIds.push("clip");
  assert.equal(stackedOutletHeights(item),undefined);
});
