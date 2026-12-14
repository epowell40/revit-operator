import {test} from "node:test";
import assert from "node:assert/strict";
import type {DraftingVectorPath,DraftingVectorText,PaperPoint} from "../src/pdf/drafting_vector_source.js";
import {headwallElevation} from "../src/equipment/headwall_elevation.js";
import {generalPowerGuidance} from "../src/equipment/general_power.js";

function example(scale=3){
  const text:DraftingVectorText[]=[],paths:DraftingVectorPath[]=[];
  const paper=(u:number,v:number):PaperPoint=>[350+u*scale,750-v*scale];
  const label=(x:number,y:number,value:string)=>{
    text.push({text:value,paperHeightPoints:10,paperWidthPoints:8,
      baselineTransform:[10,0,0,-10,x-4,y+3.5],id:"label"+text.length,sequenceIndex:text.length,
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
  for(const h of [10,18,24,36,44,54,70,80,100])label(...paper(57,h),h+'"AFF');
  label(70,70,"HEADWALL H7C");
  label(100,110,"Footwall side");
  label(140,110,"Normal power");
  line(-50,10,50,10);
  const symbol=(x:number,y:number,tag:string,reverse=false)=>{
    label(...paper(x,y+3),tag);
    for(const s of [-1,1]){
      line(x+s*.4,y-2,x+s*.4,y+1.9);
      if(reverse){
        for(const g of [-2,-.5,1])line(x+s,y+g,x+s,y+g+1,190);
      }else line(x+s,y-2,x+s,y+2);
    }
    const ring=(n:number)=>[x+1.2*Math.cos(n*Math.PI/8),y+.75+1.2*Math.sin(n*Math.PI/8)] as const;
    for(let i=0;i<16;i++)line(...ring(i),...ring(i+1));
    if(!tag.endsWith("N"))for(let i=0;i<10;i++)line(x-.4,y+i*.18,x+.4,y+i*.18);
  };
  symbol(-18,36,"3N");
  symbol(22,80,"1A",true);
  label(...paper(-16,36),"U");
  label(...paper(10,20),"1A");
  label(...paper(10,18),"NL");
  label(200,830,"NIGHT LIGHT");
  label(450,850,"SYM");label(400,850,"REQ");
  label(450,890,"3N");label(400,890,"1");label(500,890,"DUPLEX RECEPTACLE WHITE");
  label(450,930,"1A");label(400,930,"2");label(500,930,"DUPLEX RECEPTACLE RED EMER.");
  return {pageWidthPoints:1050,pageHeightPoints:1050,region:[0,0,1050,1050] as [number,number,number,number],
    text,paths,unsupported:[]};
}

test("full elevation keeps back-side and night-light tags out of the patient list at different scales",()=>{
  for(const s of [2.75,4,5.2]){
    const result=headwallElevation(example(s));
    assert.equal(result?.type_mark,"H7C");
    assert.deepEqual(result?.solid_plate,[[-18,36,"3N",true]]);
    assert.deepEqual(result?.dashed_plate,[[22,80,"1A",false]]);
    assert.equal(result?.night_light_tag,"1A");
  }
});
test("partial elevations and clipped geometry cannot claim an inventory",()=>{
  const page=example();
  assert.equal(headwallElevation({...page,region:[15,0,1050,1050]}),undefined);
  assert.equal(headwallElevation({...page,unsupported:[{operatorIndex:1,operator:"image",intersectsRegion:true,bounds:{min:[200,150],max:[405,610]}}]}),undefined);
  page.paths[1].style.clipIds.push("opaque");
  assert.equal(headwallElevation(page),undefined);
});
test("two-sided evidence requires the declared quantities, branch and outline",()=>{
  for(const before of ["2","3N","NL","Footwall side","DUPLEX RECEPTACLE RED EMER.",'80"AFF']){
    const page=example();page.text.find(t=>t.text===before)!.text="4B";
    assert.equal(headwallElevation(page),undefined,before);
  }
  const page=example();page.paths=page.paths.filter(p=>p.style.strokeRgb[0]===0);
  assert.equal(headwallElevation(page),undefined);
});
test("layout guidance directs the operator to the registered whole elevation",()=>{
  const g=generalPowerGuidance("Design power for the patient rooms");
  assert.match(g,/operator_read_attachment mode=vector/);
  assert.match(g,/headwall_elevation/);
  assert.equal(generalPowerGuidance("Open the headwall file"),"");
});
