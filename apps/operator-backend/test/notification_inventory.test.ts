import {test} from "node:test";
import assert from "node:assert/strict";
import {notificationInventory} from "../src/equipment/notification_inventory.js";
const map=new Map([["A","speaker"],["AV","speaker-strobe"],["V","strobe"],["H","horn-strobe"],["C","chime-strobe"]] as const);
const instance=(type:string,cd:string,second?:string)=>({id:"link/"+type,type,parameters:[
  {name:"Audio and Visual",value:"1"},{name:"Candela Value",value:cd},
  {name:"Wall Mounted",value:"0"},{name:"Ceiling Mounted",value:"1"},
  ...(second?[{name:"Candela",value:second}]:[])
]});
test("one combined unit can contribute to two duties and one physical count",()=>{
 const items=notificationInventory([instance("A","0"),instance("AV","15 cd","15"),instance("V","30"),instance("H","60"),instance("C","0")],map);
 assert.equal(items.length,5);
 assert.deepEqual(items.map(i=>i.kind),["speaker","speaker-strobe","strobe","horn-strobe","chime-strobe"]);
 assert.deepEqual(items.map(i=>i.cd),[null,15,30,60,null]);
 assert.equal(items.filter(i=>i.visual).length,4);
 assert.equal(items.filter(i=>i.audible).length,4);
 assert(items.every(i=>i.mount==="ceiling"));
});
test("do not infer duties or ratings from visibility flags, defaults or conflicting fields",()=>{
 const a=instance("AV","15","30");
 a.parameters.push({name:"Wall Mounted",value:"1"});
 const [av,v,other]=notificationInventory([a,instance("V","15/30"),instance("unknown","15")],map);
 assert.equal(av.mount,null);
 assert.equal(av.cd,null);
 assert.equal(v.cd,null);
 assert.equal(other.visual,null);
 assert.equal(other.cd,null);
 assert.throws(()=>notificationInventory([a,a],map));
});
