import {casingMap,casingBounds,solidShapes} from "./terminal_solids.js";
import {z} from "zod";
import {coversRoute,wallCheck,wallWindow} from "./wall_pass.js";
import {minFeet} from "./rectangular_runs.js";

const id=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const ft=z.number().min(-1e7).max(1e7);
const straight=z.number().min(0).max(1e5);
const diameter=z.number().positive().max(240);
const xyz=z.tuple([ft,ft,ft]);
export const serviceShapes={
  ...solidShapes,
  // Inlet and outlet origins, model bounds, inlet diameter, outlet width and first straight spans
  // up to the nearest connector on each side. Zero span means unknown.
  units:z.array(z.tuple([id,ft,ft,ft,ft,ft,ft,ft,ft,ft,ft,ft,ft,diameter,diameter,straight,straight])).max(64).default([]),
  flex:z.array(z.tuple([id,z.enum(["S","R","E","?"]),z.number().positive().max(1e5),diameter,
    z.int().min(0).max(2),z.array(xyz).min(2).max(32)])).max(64).default([])
};
const fields={...serviceShapes,...wallWindow};
type Data=z.output<z.ZodObject<typeof fields>>;
type Walls=NonNullable<Data["wallsFt"]>;
const eps=1e-5;
const round=(v:number)=>Math.round(v*1e4)/1e4||0;
const dist=(a:number[],b:number[])=>Math.hypot(a[0]-b[0],a[1]-b[1],a[2]-b[2]);

// Here even a perfectly square contact is a conflict. Only rigid duct
// can use an opening. Doorways never remove the wall above them.
function hits(walls:Walls,a:number[],b:number[],width:number){
  const w=wallCheck(walls,[{id:1,parent:0,a:a.slice(0,2),b:b.slice(0,2),size:[width]}],[],undefined,true)!;
  return {ids:[...w.exceptions,...(w.crossings??[])].map(([,key])=>key),more:w.more+(w.additionalCrossings??0)};
}
function rect(walls:Walls,x:number,y:number,X:number,Y:number){
  return hits(walls,[x,(y+Y)/2],[X,(y+Y)/2],12*(Y-y));
}
function nearby(walls:Walls,x:number,y:number,X:number,Y:number){
  return walls.filter(([,a,b,c,d,w])=>Math.min(a,c)-w/24<=X+eps&&Math.max(a,c)+w/24>=x-eps&&
    Math.min(b,d)-w/24<=Y+eps&&Math.max(b,d)+w/24>=y-eps);
}
function covers(q:Data,path:number[][],pad=0){
  return coversRoute(path,pad,q.wallAreaFt)&&(!q.wallBandFt||
    path.every(p=>p[2]>=q.wallBandFt![0]&&p[2]<=q.wallBandFt![1]));
}

function boxReport(q:Data,row:Data["units"][number],shell:Data["casings"][number]|undefined){
  const [id,x,y,z,X,Y,Z,l,b,h,r,t,H,d,outWidth,lead,tail]=row;
  const a=[x,y,z],e=[X,Y,Z],length=dist(a,e);
  const [left,bottom,lowZ,right,top,highZ]=casingBounds([l,b,h,r,t,H],shell,[a,e]);
  if(!(l<r&&b<t&&h<H&&length>eps)||[a,e].some(([u,v,w])=>
    u<l-eps||v<b-eps||w<h-eps||u>r+eps||v>t+eps||w>H+eps))
    throw Error("Check box bounds and duct port origins.");
  if(!q.wallsFt||!covers(q,[[l,b,h],[r,t,H]]))return {outside:true,id};
  const walls=nearby(q.wallsFt,l-6,b-6,r+6,t+6);
  const body=rect(walls,left,bottom,right,top);
  if(!body.ids.length)return {id};
  const axis=hits(walls,a,e,0);
  // Test translations along the through line only. Never put a tap
  // inside a unit or spend the final three diameters at its inlet.
  const slides:[number,number,number,number][]=[];
  if(Math.abs(z-Z)<eps&&lead>0&&tail>0&&!q.wallHeld&&q.wallAreaFt&&q.wallBandFt){
    const ux=(X-x)/length,uy=(Y-y)/length;
    for(const sign of [-1,1]){
      for(let inch=3;inch<=72;inch+=shell?1:3){
        const step=sign*inch/12;
        const dx=step*ux,dy=step*uy;
        const low=[left+dx,bottom+dy,lowZ],high=[right+dx,top+dy,highZ];
        if(lead+step+eps<Math.max(minFeet,3*d/12)||tail-step+eps<minFeet||
           !covers(q,[low,high])||rect(walls,low[0],low[1],high[0],high[1]).ids.length)continue;
        const was=step>0?a:e;
        // The lengthened rigid run must cross the old footprint square.
        const leg=wallCheck(walls,[{id:1,parent:0,a:was,
          b:[was[0]+dx,was[1]+dy,was[2]],size:[step>0?d:outWidth]}],[])!;
        if(leg.issues)continue;
        slides.push([round(12*dx),round(12*dy),round(12*(lead+step)),round(12*(tail-step))]);
        break;
      }
    }
  }
  return {id,axis:axis.ids,bounds:body.ids,more:body.more+axis.more,slides};
}

function flexReport(q:Data,[id,kind,length,d,open,path]:Data["flex"][number]){
  const over=length>6+eps;
  const spans=path.slice(1).map((p,i)=>dist(path[i],p));
  const excess=length-spans.reduce((a,b)=>a+b,0);
  if(excess< -eps||!spans.some(v=>v>eps))throw Error("Check flex length against its path.");
  const result={id,kind,ft:round(length),open,over};
  if(!q.wallsFt)return {...result,outside:true,walls:undefined};
  const touch=new Set<string>();
  let more=0,outside=false;
  // The unmeasured arc length could all fall on one chord. Its ellipse
  // bounds how far the centerline can stray from that segment. Include
  // the radius and both end caps, even on nearly vertical drops.
  for(const [i,c] of spans.entries()){
    const a=path[i],b=path[i+1];
    const slack=Math.max(0,excess)+eps;
    const pad=d/24+Math.sqrt(slack*(2*c+slack))/2;
    if(!covers(q,[a,b],pad))outside=true;
    const plan=Math.hypot(b[0]-a[0],b[1]-a[1]);
    const u=plan>eps?(b[0]-a[0])/plan:1,v=plan>eps?(b[1]-a[1])/plan:0;
    const spread=pad*Math.SQRT2;
    const w=nearby(q.wallsFt,Math.min(a[0],b[0])-spread,Math.min(a[1],b[1])-spread,
      Math.max(a[0],b[0])+spread,Math.max(a[1],b[1])+spread);
    const contact=hits(w,[a[0]-pad*u,a[1]-pad*v],[b[0]+pad*u,b[1]+pad*v],24*pad);
    for(const k of contact.ids)touch.add(k);
    more+=contact.more;
  }
  return {...result,outside,walls:[...touch],more};
}

export function measureService(q:Data){
  const shells=casingMap(q.casings,new Set(q.units.map(s=>s[0])));
  const units=q.units.map(item=>boxReport(q,item,shells.get(item[0])));
  const flex=q.flex.map(item=>flexReport(q,item));
  const outside=[...units,...flex].filter(v=>v.outside).map(v=>v.id);
  const contact=units.filter(v=>v.bounds);
  return {outside,service:{
    casingIds:[...shells.keys()],units:units.length,betweenPorts:contact.filter(v=>v.axis?.length).length,contact,
    flex:flex.length,systems:Object.fromEntries(["S","R","E","?"].map(k=>[k,flex.filter(v=>v.kind===k).length])),
    check:flex.filter(v=>v.over||v.open||v.outside||v.walls?.length||v.kind==="?"),
    key:"Box axis crosses a wall between ports. Casing IDs use measured solids including modeled clearance. Other family bounds can include clearance graphics. Slides [dx,dy,inlet left,outlet left] in inches test box bounds along the feed with three straight inlet diameters. Verify fittings, tap offsets, access, ceiling, control and piping constraints before moving. Flex S/R/E = supply/return/exhaust. Review open ends, runs over 6 ft and any wall contact including perpendicular crossings. Flex envelopes are conservative. Check project rules and actual ceiling at each run separately. Unmeasured IDs and missing walls are unresolved."
  }};
}
