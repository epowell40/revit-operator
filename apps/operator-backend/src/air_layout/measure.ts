import {z} from "zod";
import {measuredRoom,roomSurvey} from "../design/space_input.js";
import {boxNear,contains,dist,edge,type Edge} from "../thermal/geometry.js";
import {footprint} from "./geometry.js";
import type {XY,XYZ,Request} from "./schema.js";

const key=z.int().min(1).max(Number.MAX_SAFE_INTEGER);
const count=z.int().min(0).max(Number.MAX_SAFE_INTEGER);
const coord=z.number().min(-1e7).max(1e7);
const xy=z.tuple([coord,coord]);
const xyz=z.tuple([coord,coord,coord]);
const body=z.strictObject({
  source:count,id:key,kind:z.enum(["door","workstation","light","sprinkler","existing_air","alarm","equipment","overhead","bed","shower","toilet"]),
  boxFt:z.tuple([xyz,xyz]).refine(([a,b])=>a.every((v,i)=>v<=b[i])),
  door:z.strictObject({widthFt:z.number().min(0).max(100),at:xyz.nullable(),facing:xy,rooms:z.array(key).max(2)}).optional()
});
const layer=z.strictObject({source:count,phase:key,excluded:count,unbounded:count,screened:count});
const space=z.strictObject({schema:z.literal("operator.air-context.v1"),source:count,level:key,phase:key,floorFt:coord,
  maxHeightFt:z.number().min(6).max(20),rooms:z.array(measuredRoom).min(1).max(4),
  separators:z.array(key).max(2000),layers:z.array(layer).min(1).max(6),bodies:z.array(body).max(144)
}).refine(s=>{
  const [first]=s.layers;
  const unique=<T>(values:T[])=>new Set(values).size===values.length;
  const ids=s.rooms.map(r=>r.id);
  return s.source===first.source&&s.phase===first.phase&&unique(ids)&&unique(s.separators)&&
    unique(s.layers.map(x=>x.source))&&unique(s.bodies.map(b=>b.source+":"+b.id))&&
    s.bodies.every(b=>s.layers.some(l=>l.source===b.source)&&
      !(s.source===b.source&&(ids.includes(b.id)||s.separators.includes(b.id)))&&
      (!b.door||b.source===s.source&&b.kind==="door"&&b.door.rooms.every(k=>ids.includes(k))));
});
export type Space=z.output<typeof space>;
type Room=Space["rooms"][number];
export function readContext(raw:unknown):Space{
  const measured=space.safeParse(raw);
  if(measured.success)return measured.data;
  // A previous unrestricted room_context remains useful. Treat diagonal
  // source bounds as an outer square for the unknown link rotation.
  const existing=roomSurvey.safeParse(raw);
  if(!existing.success||existing.data.focus!=="all"||existing.data.restricted||existing.data.rooms.length>4)
    throw Error("Start with one air_context read for up to four rooms or a complete room_context with focus all.");
  const {source,phase,level,floorFt,rooms,instances,excluded}=existing.data;
  const bodies:Space["bodies"]=[];
  let unbounded=0;
  for(const v of instances){
    const size=v.sizeInSourceFt,c=v.center;
    if(!c||!size||size.some(x=>x<0)){unbounded++;continue;}
    const r=Math.hypot(size[0],size[1])/2;
    const lo:XYZ=[c[0]-r,c[1]-r,c[2]-size[2]/2],hi:XYZ=[c[0]+r,c[1]+r,c[2]+size[2]/2];
    const kind=/^doors?$/i.test(v.category)?"door":/^air terminals?$/i.test(v.category)?"existing_air":
      /\b(?:computer|work\s*station|cpu|PC)\b/i.test(v.label.replaceAll("_"," "))?"workstation":"equipment";
    bodies.push({source,id:v.id,kind,boxFt:[lo,hi]});
  }
  return {schema:"operator.air-context.v1",source,phase,level,floorFt,rooms,
    separators:[],bodies,layers:[{source,phase,excluded,screened:0,unbounded}],maxHeightFt:20};
}

function owners(r:Room,separatorIds:Set<number>){
  return r.ringsFt.flatMap((ring,i)=>ring.flatMap((p,j)=>{
    const id=r.edgeOwners[i][j];
    if(typeof id!=="number"||!separatorIds.has(id))return [];
    const q=ring[(j+1)%ring.length];
    return dist(p,q)>.001?[{id,e:edge(p,q)}]:[];
  }));
}
function coincidence(a:Edge,b:Edge){
  if(!boxNear(a.box,b.box,.0001))return 0;
  const along=(p:XY)=>(p[0]-a.a[0])*a.x+(p[1]-a.a[1])*a.y;
  const across=(p:XY)=>Math.abs((p[0]-a.a[0])*a.y-(p[1]-a.a[1])*a.x);
  if(across(b.a)>.0001||across(b.b)>.0001)return 0;
  const l=along(b.a),r=along(b.b);
  return Math.max(0,Math.min(a.length,Math.max(l,r))-Math.max(0,Math.min(l,r)));
}
export function neighbors(s:Space,index:number,frame:string){
  if(!s.separators.length)return [];
  const all=s.rooms.map(r=>owners(r,new Set(s.separators)));
  return s.rooms.flatMap((r,i)=>{
    if(i===index)return [];
    let n=0;
    for(const a of all[index])for(const b of all[i])if(a.id===b.id)n+=coincidence(a.e,b.e);
    if(n<.01)return [];
    return [{frame,id:s.source+":"+r.id,kind:"room_separator" as const,peerName:r.name,openLengthFt:n,
      ref:"Matching non-wall Revit room separator segments. Verify an open air path."}];
  });
}

export function inRoom(s:Space,r:Room,shapes:Map<number,ReturnType<typeof footprint>>){
  const shape=shapes.get(r.id)!;
  const existingAirIds:string[]=[];
  const doors:NonNullable<Request["doors"]>=[],anchors:NonNullable<Request["anchors"]>=[],
    obstacles:NonNullable<Request["obstacles"]>=[];
  for(const v of s.bodies){
    const id=v.source+":"+v.id;
    const [lo,hi]=v.boxFt;
    if(!boxNear(shape.bounds,[lo[0],lo[1],hi[0],hi[1]],1)||hi[2]<s.floorFt-.5||lo[2]>s.floorFt+s.maxHeightFt+1)continue;
    const mid:XY=[(lo[0]+hi[0])/2,(lo[1]+hi[1])/2];
    if(["workstation","bed","shower","toilet"].includes(v.kind)&&contains(shape,mid)&&
       lo[2]>=s.floorFt-.5&&lo[2]<s.floorFt+(v.kind==="shower"?9:6)&&
       !s.rooms.some(other=>other.id!==r.id&&contains(shapes.get(other.id)!,mid)))
      anchors.push({id,kind:v.kind,xyFt:mid});
    if(v.door?.rooms.includes(r.id)&&v.door.at&&v.door.widthFt>0){
      const [x,y]=v.door.at,[nx,ny]=v.door.facing;
      const scale=Math.hypot(nx,ny);
      if(Math.abs(scale-1)<.01){
        const a=v.door.widthFt/2/scale;
        doors.push({id,spanFt:[[x+ny*a,y-nx*a],[x-ny*a,y+nx*a]],
          basis:"Door nominal width, joined room, insertion and facing. Check actual jambs."});
      }
    }
    // A low transfer or wall grille can already serve the room. It is a
    // reconciliation cue even when it cannot obstruct a ceiling module.
    if(v.kind==="existing_air")existingAirIds.push(id);
    if(hi[2]>=s.floorFt+5)obstacles.push({id,kind:v.kind,boxFt:v.boxFt});
  }
  return {doors,anchors,obstacles,...(existingAirIds.length?{existingAirIds}:{}),obstaclesComplete:false};
}
