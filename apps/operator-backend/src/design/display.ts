import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { outletHint } from "../telecom/inventory.js";
import { roomSurvey } from "./space_input.js";
import { boundary } from "../clinical_call/inventory.js";
import { add, dot, minus, scale, type Point } from "../clinical_call/common.js";
import { shape } from "../thermal/geometry.js";

const key=z.int().positive().max(Number.MAX_SAFE_INTEGER);
const size=z.number().positive().max(480);
const profile=z.strictObject({
  type:key,
  basis:z.string().trim().min(1).max(240).describe("Project evidence for service, mounting and this type's visible extents. Verify original type and family insertion."),
  equipmentRef:z.string().trim().min(1).max(96).optional().describe(
    "If a service category or name is ambiguous, cite evidence this exact type models the physical screen itself."
  ),
  widthIn:size,heightIn:size,
  bottomFromInsertionIn:z.number().min(-480).max(480),
  offsetIn:z.number().min(-240).max(240).describe("Horizontal offset in inches from the display center. Positive follows [-inwardY,inwardX] in host plan."),
  affIn:z.number().min(0).max(600).optional(),
  height:z.enum(["fixed","prefer","center"]).describe("Use the specified AFF, prefer it with a flagged fallback to center, or center within the screen.")
}).refine(p=>(p.height==="center")===(p.affIn===undefined),"Supply affIn for fixed or prefer only");
const input=z.strictObject({
  source:z.int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  profiles:z.array(profile).min(1).max(16).describe("Only verified wall-mounted types with the insertion at the horizontal center. Include one profile per requested type."),
  plateIn:z.tuple([size.max(48),size.max(48)]).describe("Full width and height of the outlet faceplate, in inches."),
  reachIn:z.number().positive().max(36).describe("Measured maximum separation of display insertion and room boundary in inches."),
  surveys:z.array(roomSurvey).min(1).max(8).describe("Complete data or all room_context reads. Same source and disjoint selected rooms on one level and phase.")
});
type Request=z.output<typeof input>;
type Survey=Request["surveys"][number];
type Room=Survey["rooms"][number];
type Device=Survey["instances"][number];
type Profile=Request["profiles"][number];
const xy=([x,y]:number[]):Point=>[x,y];
const inFeet=(p:Point,d:Point,inches:number)=>add(p,scale(d,inches/12));
const round=(x:number)=>+x.toFixed(6);
const fail=()=>Error("Use consistent unrestricted room reads for one source, level, phase and focus. Resolve conflicting IDs and duplicate profiles.");

// A room finish supplies a preliminary XY line. It cannot prove a wall at
// the chosen elevation. Either sign of the family axis is valid. Require
// an actual measured body inside the room, not a guess from a facing vector.
function finishes(r:Room,m:Device,p:Profile,q:Request) {
  const origin=xy(m.position!), center=xy(m.center!);
  const axis=Math.hypot(...m.facing);
  if(Math.abs(axis-1)>.01)return [];
  const candidates=[];
  for(const [i,ring] of r.ringsFt.entries())for(const [j,a] of ring.entries()){
    const delta=minus(ring[(j+1)%ring.length],a);
    const length=Math.hypot(...delta);
    if(length<q.plateIn[0]/12)continue;
    const n:Point=[-delta[1]/length,delta[0]/length];
    // Only straight parallel wall displays. A tilted or swung screen needs inspection.
    if(Math.abs(dot(n,m.facing))/axis<Math.cos(2*Math.PI/180))continue;
    const body=dot(n,minus(center,a));
    if(Math.abs(body)*12<.25)continue;
    const inward=body>0?n:scale(n,-1);
    const distance=dot(minus(origin,a),inward);
    if(Math.abs(distance)*12>q.reachIn+.0001)continue;
    const foot=add(origin,scale(inward,-distance));
    const along:Point=[-inward[1],inward[0]];
    const point=inFeet(foot,along,p.offsetIn);
    const t=dot(minus(point,a),delta)/length;
    if(Math.min(t,length-t)*12<q.plateIn[0]/2-.0001)continue;
    // Check both ends and center of the plate, plus the back of the screen.
    const probes=[foot,point,...[-1,1].map(k=>inFeet(point,along,k*q.plateIn[0]/2))];
    if(probes.some(pt=>boundary(inFeet(pt,inward,1),r)>=0||boundary(inFeet(pt,inward,-1),r)<=0))continue;
    // Ignore an opposite parallel wall across the same space.
    if(Math.abs(body)*12>q.reachIn+12||dot(minus(center,origin),inward)*12<-.25)continue;
    candidates.push({point,inward,owner:r.edgeOwners[i][j]});
  }
  return candidates;
}

function calculate(q:Request) {
  const {surveys,source,profiles,plateIn}=q;
  const {focus,level,phase,floorFt}=surveys[0];
  const types=new Map(profiles.map(p=>[p.type,p]));
  if(types.size!==profiles.length)throw fail();
  const ref=(id:number)=>source+":"+id;
  const rooms=new Map<number,Room>(),labels=new Map<number,string>();
  const seen=new Map<number,{asset:Device;rooms:Set<number>}>();
  let excluded=0,screened=0,outside=0;
  for(const s of surveys){
    if(s.source!==source||s.focus!==focus||s.phase!==phase||s.level!==level||
        s.floorFt!==floorFt||s.restricted||s.focus==="call")throw fail();
    excluded+=s.excluded;screened+=s.screened;outside+=s.outside;
    for(const r of [...s.rooms,...s.adjacent]){
      if(labels.has(r.id)&&labels.get(r.id)!==r.name)throw fail();
      labels.set(r.id,r.name);
    }
    for(const r of s.rooms){
      if(rooms.has(r.id))throw fail();
      rooms.set(r.id,r);
    }
    for(const asset of s.instances){
      const prior=seen.get(asset.id);
      if(prior&&!isDeepStrictEqual(prior.asset,asset))throw fail();
      const entry=prior??{asset,rooms:new Set<number>()};
      for(const r of s.rooms)entry.rooms.add(r.id);
      seen.set(asset.id,entry);
    }
  }
  if([...seen.keys()].some(k=>labels.has(k)))throw fail();
  const displays=[...seen.values()].filter(({asset:m})=>types.has(m.type));
  if(displays.length>64)throw Error("Split the display study into at most 64 displays. Include adjacent rooms.");
  const clean=new Map<number,boolean>();
  const rows=displays.map(({asset:m,rooms:observed})=>{
    const p=types.get(m.type)!;
    const key={endpoint:ref(m.id),type:m.type};
    const hold=(reason:string,r?:Room)=>({...key,...(r?{room:ref(r.id),number:r.number}:{}),state:"hold" as const,reason});
    if(outletHint(m.label,m.category)&&!p.equipmentRef)return hold("distinguish the screen from its service box");
    if(m.joins||m.parent>0||!m.position||!m.center||
       /\b(FUTURE|SPARE|DEMO|REMOVED|ALTERNATE|RECEPTACLE|OUTLET|SYMBOL|BRACKET|SUPPORT)\b/i.test((m.label+" "+m.description).replace(/_/g," ")))
      return hold("verify active, independent wall display");
    const possible=[...rooms.values()].filter(r=>boundary(xy(m.center!),r)<=0);
    const r=possible[0];
    if(possible.length!==1||!observed.has(r.id)||boundary(xy(m.center),r)*12>-.25)
      return hold("check serving room and body center");
    if(!clean.has(r.id)){
      try{
        const polygon=shape(r.ringsFt.map(ring=>ring.flat()));
        clean.set(r.id,Math.abs(polygon.area-r.areaSqFt)<=Math.max(.01,r.areaSqFt*.005));
      }catch{clean.set(r.id,false);}
    }
    if(!clean.get(r.id))return hold("check room outline",r);
    if(Math.abs(p.offsetIn)+plateIn[0]/2>p.widthIn/2||plateIn[1]>p.heightIn)
      return hold("plate outside display",r);
    const low=(m.position[2]-floorFt)*12+p.bottomFromInsertionIn,high=low+p.heightIn;
    const fits=p.affIn!==undefined&&p.affIn-plateIn[1]/2>=low-.0001&&p.affIn+plateIn[1]/2<=high+.0001;
    if(low<-.0001||!fits&&p.height==="fixed")return hold("check display and specified height",r);
    const aff=fits?p.affIn!:(low+high)/2;
    const faces=finishes(r,m,p,q);
    if(faces.length!==1)return hold(faces.length?"competing boundaries":"check display axis and room edge",r);
    const {point,inward,owner}=faces[0];
    return {...key,room:ref(r.id),number:r.number,state:"candidate" as const,
      originFt:[...point,floorFt+aff/12].map(round),inward:inward.map(round),
      affIn:round(aff),heightReview:p.height==="prefer"&&!fits,
      edgeOwner:owner===-1?null:owner};
  });
  const conflicts=new Set<string>();
  for(const a of rows)for(const b of rows){
    if(a===b||a.state!=="candidate"||b.state!=="candidate")continue;
    if(Math.abs(a.originFt[2]-b.originFt[2])*12>=plateIn[1])continue;
    if(Math.hypot(...minus(xy(a.originFt),xy(b.originFt)))*12<plateIn[0])conflicts.add(a.endpoint);
  }
  const results=rows.map(r=>conflicts.has(r.endpoint)?{endpoint:r.endpoint,type:r.type,room:r.room,number:r.number,
    state:"hold" as const,reason:"competing positions"}:r);
  const missingTypes=profiles.filter(p=>!displays.some(d=>d.asset.type===p.type)).map(p=>p.type);
  return {source,level,phase,rooms:rooms.size,excluded,screened,outside,missingTypes,
    candidates:results.filter(r=>r.state==="candidate").length,rows:results,
    limits:"Screened type matches only. Counts can repeat across reads. Check omitted types, exclusions, current equipment, competing requests and any existing service. Room outlines can include glazing and openings. Verify support with mount_face, blockers and actual screen coverage. Check power, mounting and pathway separately."};
}

export const displayStudy={
  note:"Draft data outlet centers behind measured wall displays of verified types. Supply project service evidence, plate and screen dimensions, height basis and reach. Keep other monitors, signage and future requests separate. Verify support and power after this first pass.",
  input,calculate,single:true
};
