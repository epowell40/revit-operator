import { purpose } from "../thermal/use.js";
import { commonWall, contains, overlapArea, type Shape } from "../thermal/geometry.js";
import { footprint } from "./geometry.js";
import { classify } from "./program.js";
import type { Request, XY } from "./schema.js";

export type SharedBay={id:string,areaFt2:number,source:string,provisional:boolean,stationFt:XY};
export type Group={to?:string,incoming?:SharedBay[],noLocalReturn?:boolean,needsPeer?:boolean};
const peer=(name:string)=>/\b(corr(?:idor)?|hall(?:way)?|lobby|concourse|commons?|open office|work area)\b/i.test(name);
const desk=(name:string)=>purpose(name)==="nursing"||/\b(stations?|stn|desk|team|chart(?:ing)?|nurs(?:e|es|ing)|touch[ -]?down|work\s*point|reception|check[ -]?(?:in|out))\b/i.test(name);

// Callers supply only genuinely screened openings or qualified non-wall
// candidates with provenance. Never derive a connection from area or names.
export function chooseAirNeighbor(q:Pick<Request,"frame"|"id"|"name"|"service"|"loads">,
    options:Array<NonNullable<Request["connection"]>&{frame:string}>) {
  if(q.loads||q.service||!desk(q.name)||peer(q.name))return undefined;
  const chosen=options.filter(c=>c.id!==q.id&&c.frame===q.frame&&peer(c.peerName)&&c.openLengthFt>0)
    .sort((a,b)=>Number(a.kind==="possible_open")-Number(b.kind==="possible_open")||
      b.openLengthFt-a.openLengthFt||a.id.localeCompare(b.id))[0];
  if(!chosen)return undefined;
  const {id,peerName,openLengthFt,kind,ref}=chosen;
  return {id,peerName,openLengthFt,kind,ref};
}

function fitsArea(a:Shape,q:Request){
  return !q.areaFt2||Math.abs(q.areaFt2-a.area)<=Math.max(.5,q.areaFt2*.08);
}
export function groupBays(items:Request[]):Group[] {
  const assignments:Group[]=items.map(()=>({}));
  const seen=new Set<string>();
  for(const r of items){
    const key=JSON.stringify([r.frame,r.id]);if(seen.has(key))throw Error("Submit each room once per frame.");
    seen.add(key);
  }
  for(const [i,q]of items.entries()){
    const c=q.connection;
    if(q.loads||q.service||!c||c.id===q.id||!peer(c.peerName)||!desk(q.name)||classify(q)!=="ordinary")continue;
    const j=items.findIndex(v=>v.id===c.id&&v.frame===q.frame&&v.name===c.peerName);
    const owner=items[j];
    if(!owner||owner.service||owner.loads||owner.connection||classify(owner)!=="ordinary"||
        Math.abs(q.floorFt-owner.floorFt)>.01||q.ringsFt.flat().length>1024||owner.ringsFt.flat().length>1024){
      assignments[i].needsPeer=true;continue;
    }
    let bay:Shape, corridor:Shape;
    try{bay=footprint(q.ringsFt);corridor=footprint(owner.ringsFt);}catch{assignments[i].needsPeer=true;continue;}
    const perimeter=bay.outer.reduce((s,e)=>s+e.length,0);
    if(!fitsArea(bay,q)||!fitsArea(corridor,owner)||bay.area>=corridor.area||
        [q,owner].some(r=>(r.ceilings??[]).flatMap(s=>s.ringsFt.flat()).length>5000)||
        commonWall(bay,corridor,.005)+.02<c.openLengthFt||overlapArea(bay,corridor)>.01){
      assignments[i].needsPeer=true;continue;
    }
    // A small, largely open work point contributes its whole area to the
    // adjoining volume. A partially open staffed desk keeps local supply.
    const rate=q.policy?.estimateCfmFt2??1;
    if(c.openLengthFt>=perimeter*.5&&!(q.doors?.length)&&
        (q.areaFt2??bay.area)*rate<=(q.policy?.supplyLimitCfm??400)/2&&
        rate===(owner.policy?.estimateCfmFt2??1)){
      const hot=(q.anchors??[]).find(a=>/computer|workstation/i.test(a.kind)&&contains(bay,a.xyFt));
      (assignments[j].incoming??=[]).push({id:q.id,areaFt2:q.areaFt2??bay.area,source:c.ref,
        provisional:c.kind!=="verified_open",stationFt:hot?.xyFt??bay.center});
      assignments[i].to=owner.id;
    }else if(c.openLengthFt>=3 && (!(q.doors?.length)||c.openLengthFt>=8))assignments[i].noLocalReturn=true;
  }
  return assignments;
}
