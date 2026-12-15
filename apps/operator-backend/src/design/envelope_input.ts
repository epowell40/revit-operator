import { isDeepStrictEqual } from "node:util";
import { z } from "zod";
import { screenEdges, type Run, type XY } from "../thermal/edge.js";
import { layoutSchema } from "../thermal/schema.js";

const finite=z.number().min(-1e7).max(1e7);
const key=z.int().positive();
const run=z.tuple([z.int().min(0).max(1), key, z.int().min(0).max(127), z.int().min(0).max(3),
  finite,finite,finite,finite,z.number().positive().max(10),finite,finite,z.int().nonnegative()]);
const packet=z.strictObject({
  part:z.int().min(1).max(4), parts:z.int().min(1).max(4),
  shell:z.int().min(-1), shellPhase:z.int().min(-1),
  checked:z.boolean(), gaps:z.int().nonnegative(), count:z.int().min(1).max(4096),
  guards:z.array(z.tuple([key,finite,finite,finite,finite])).max(2048).optional(),
  scope:z.array(key).max(2048), runs:z.array(run).min(1).max(4096)
});
const bad=()=>new Error("Check the room source, closed scope, mapped shell, floor elevation and complete ordered envelope pages.");
const bearing=([x,y]:XY)=>Math.round((Math.atan2(x,y)*180/Math.PI+360)*100)%36000/100;

// Strictly join one measured envelope to a disjoint room series. A trailing
// read cannot override room attributes, other presentation or study settings.
export function joinEnvelope(series:string, floorFt:unknown, shared:Record<string,unknown>,
                             records:Record<string,unknown>[], pages:unknown[]) {
  const numbers=series.split(":").map(Number);
  if(numbers.length!==4 || numbers.join(":")!==series ||
     numbers.some((n,i)=>!Number.isSafeInteger(n)||n<(i?1:0)) ||
     !finite.safeParse(floorFt).success || !pages.length || pages.length>4 ||
     Object.keys(shared).length!==1||typeof shared.floor!=="string"||
     records.some(r=>Object.keys(r).some(k=>!["id","name","loops","department","footprintSource"].includes(k))))throw bad();
  const check=layoutSchema.safeParse({floor:shared.floor,rooms:records});
  const blocks=z.array(packet).safeParse(pages);
  if(!check.success||!blocks.success)throw bad();
  const {part:_,runs:__,...info}=blocks.data[0];
  const {shell,shellPhase,checked,gaps,scope,count,parts}=info;
  const source=numbers[0];
  if(shell===source || (shell===-1?shellPhase!==-1:shellPhase<1) || pages.length!==parts ||
     scope.some((id,i)=>i>0&&id<=scope[i-1]))throw bad();
  const runs:Run[]=[];
  const kinds=["wall","outer","curtain","panel"] as const;
  const curtains=new Set<string>();
  for(const [i,{part,runs:rows,...header}] of blocks.data.entries()){
    if(part!==i+1||!isDeepStrictEqual(header,info)||
       rows.length!==Math.floor(count*part/parts)-Math.floor(count*i/parts))throw bad();
    for(const [slot,id,seg,kind,x,y,r,s,widthFt,zMin,zMax,host] of rows){
      if((slot===1&&shell<0)||(kind===3?host===0:host!==0)||(seg!==0&&kind!==0))throw bad();
      const prefix=(slot?shell:source)+":";
      const name=prefix+id+(seg?"."+seg:"");
      if(kind===2)curtains.add(name);
      runs.push({id:name,kind:kinds[kind],start:[x,y],end:[r,s],widthFt,zMin,zMax,...(host?{host:prefix+host}:{})});
    }
  }
  if(!runs.some(r=>r.kind==="curtain"||r.kind==="outer")||
     runs.some(r=>r.host!==undefined&&!curtains.has(r.host)))throw bad();
  const active=new Set(scope.map(id=>source+":"+id));
  const rooms=check.data.rooms;
  if(rooms.some(r=>!r.id.startsWith(source+":")||!/^(0|[1-9]\d*):[1-9]\d*$/.test(r.id)||
                   active.size>0&&!active.has(r.id)))throw bad();
  const fullFloor=active.size===rooms.length;
  const seen=new Set(rooms.map(r=>r.id));
  const obstructions=info.guards?.map(([k,x,y,r,s]):[number,number,number,number]=>{
    const id=source+":"+k;
    if(!active.has(id)||seen.has(id)||x>=r||y>=s)throw bad();
    seen.add(id);
    return [x,y,r,s];
  });
  if(obstructions&&seen.size!==active.size)throw bad();
  const complete=checked&&gaps===0&&(fullFloor||!!obstructions);
  const screened=screenEdges({rooms:rooms.map(r=>({id:r.id,ringsFt:r.loops})),
    floorZ:floorFt as number,runs,obstructions,complete});
  const review:string[]=[];
  const possible:{id:string, degrees:number[]}[]=[];
  let interior=0,exterior=0;
  const measured=rooms.map((r,i)=>{
    const b=screened.rooms[i];
    if(b.status==="unknown" || b.possible?.length || b.directions.length>16){
      review.push(r.id);
      const bearings=[...b.directions,...b.possible??[]].map(bearing);
      if(bearings.length&&possible.length<6)possible.push({id:r.id,degrees:bearings.slice(0,4)});
      return {...r,checkedEnvelope:false};
    }
    if(b.status==="interior")interior++;
    else exterior++;
    return {...r,exposure:b.directions.map(bearing)};
  });
  const facade={source,phase:numbers[2],shell:shell<0?null:shell,shellPhase:shellPhase<0?null:shellPhase,checked,fullFloor,neighborBounds:obstructions?.length??0,gaps,complete,runs:count,
    panels:runs.filter(x=>x.kind==="panel").length,closed:screened.closedRooms,interior,exterior,
    unknown:review.length,review:review.slice(0,12),possible,
    basis:"Geometric screen at floor +4 ft. Plan bearings clockwise from +Y. Possible bearings require review. No load or solar calculation."};
  return {rooms:measured,facade};
}
