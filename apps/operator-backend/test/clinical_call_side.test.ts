import assert from "node:assert/strict";
import test from "node:test";
import { prepareCallRooms, spaceInventory } from "../src/design/space_input.js";
import { groupedCallPlan } from "../src/design/call_groups.js";

function fixture(){
  const room=(id:number,name:string,x:number)=>({id,name,number:String(id),department:"Patients",areaSqFt:80,
    ringsFt:[[[x,0],[x+10,0],[x+10,8],[x,8]]],edgeOwners:[[11,12,13,14]]});
  const device=(id:number,label:string,x:number,dx=0)=>({
    id,label,description:"",type:71,category:"Specialty Equipment",parent:-1,
    position:[x,4,3],center:[x+dx,4,3.5],facing:[1,0],joins:null
  });
  return {schema:"operator.space-survey.v1",source:18,level:5,phase:2,floorFt:0,
    focus:"call",restricted:false,excluded:0,screened:0,outside:0,adjacent:[],
    rooms:[room(1,"PATIENT ROOM",0),room(2,"PATIENT TLT",10.5)],instances:[
      device(31,"Patient Bed",5),device(32,"Wall mounted television",0,.25),
      device(33,"Shower base",16),device(34,"Hand shower",20.5,-.125),
      {...device(35,"Door",10.25),category:"Doors",joins:[1,2]}
    ]};
}
const check=(p:unknown):any=>prepareCallRooms(p,{setting:"hospital"}).context;
test("call room checks corroborate boundary TVs and shower heads without moving the anchor",()=>{
  const p=fixture(),prior=structuredClone(p);
  const a=check(p),b=check({...p,excluded:1});
  assert.deepEqual(p,prior);
  assert.equal(a.sideEvidence.length,2);
  assert.deepEqual(a.sideEvidence,[
    {id:"18:32",room:"18:1",support:"18:31",insetIn:3},
    {id:"18:34",room:"18:2",support:"18:33",insetIn:1.5}
  ]);
  assert.deepEqual(a.rooms,b.rooms);
  assert.deepEqual(a.duplicates,b.duplicates);
  assert.deepEqual(a.review,b.review.filter((r:any)=>r.reason!=="verify_boundary_side"));
  assert.deepEqual(a.rooms[0].anchors.find((r:any)=>r.at==="television").xyFt,[0,4]);
  assert.deepEqual(a.rooms[1].anchors.filter((r:any)=>r.at==="shower"),[{id:"18:33",at:"shower",xyFt:[16,4]}]);
  const result=spaceInventory("call_inventory",p);
  const other=fixture();
  for(const r of other.rooms)r.id+=10;
  for(const o of other.instances){o.id+=20;if(o.joins)o.joins=o.joins.map(k=>k+10);}
  // Two disjoint suites with the same service roles keep separate evidence.
  for(const r of other.rooms)for(const point of r.ringsFt[0])point[1]+=25;
  for(const o of other.instances){o.position[1]+=25;o.center[1]+=25;}
  const grouped=groupedCallPlan([p,other],{setting:"hospital"});
  assert.deepEqual(grouped.context.surveys[0].sideEvidence,a.sideEvidence);
  assert.deepEqual(grouped.context.surveys[1].sideEvidence?.map(i=>i.id),["18:52","18:54"]);
  assert.equal("sideEvidence" in result.context,true);
});
test("a family direction alone, weak body evidence, uncertain association or competing footprint preserves review",()=>{
  const p=fixture(),[bed,tv,base,head,door]=p.instances;
  const keeps=(q:unknown,id="18:32")=>{
    const a=check(q);
    assert.ok(a.review.some((v:any)=>v.id===id));
    assert.ok(!a.sideEvidence?.some((v:any)=>v.id===id));
  };
  for(const patch of [{center:null},{center:[-.25,4,3]},{center:[.01,4,3]},{center:[.15,3.4,3]},
    {center:[1.1,4,3]},{parent:39},{facing:[0,0]},{label:"Double-sided television"}]){
    keeps({...p,instances:[bed,{...tv,...patch},base,head,door]});
  }
  keeps({...p,instances:[tv,base,head,door]});
  keeps({...p,instances:[...p.instances,{...bed,id:61,position:[6,3,0]}]});
  keeps({...p,instances:[...p.instances,{...tv,id:62}]});
  keeps({...p,instances:[{...bed,label:"Patient Headwall"},tv,base,head,door]});
  keeps({...p,instances:[bed,tv,head,door]},"18:34");
  keeps({...p,instances:[bed,tv,base,head,door,{...head,id:67,position:[20,5,3]}]},"18:34");
  keeps({...p,rooms:[p.rooms[0],{...p.rooms[1],ringsFt:[[[.2,0],[21,0],[21,8],[.2,8]]]}]});
  keeps({...p,excluded:1});
  keeps({...p,rooms:[{...p.rooms[0],name:"LOBBY"},p.rooms[1]]});
  const limited=spaceInventory("call_inventory",{...p,focus:"all",restricted:true});
  assert.ok(!("sideEvidence" in limited.context));
});
