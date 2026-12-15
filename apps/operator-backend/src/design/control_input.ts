import { isDeepStrictEqual } from "node:util";
import { purpose, words } from "../thermal/use.js";
import { z } from "zod";
import { at, boxNear, contains, dist, rounded, shape, type Segment } from "../thermal/geometry.js";
import { wallInspection, type LocalBlock } from "../thermal/components.js";
import { key, loops, point, type RoomInput } from "../thermal/schema.js";

const coord=z.number().min(-1e7).max(1e7);
const id=z.int().positive();
const room=z.strictObject({
  id:key, name:key, department:key.optional(), loops, footprintSource:z.literal("closed_shell").optional()
});
const label=z.string().max(96);
const side=z.tuple([id,label,label]).nullable();
const body=z.tuple([id,z.enum(["door","window","heat","casework","fixture","furniture","equipment"]),label,
  coord,coord,coord,coord,coord,coord,point.nullable(),side,side]);
const packet=z.strictObject({
  schema:z.literal("operator.control-survey.v1"),source:z.int().nonnegative(),level:id,phase:id,
  floorFt:coord,heightFt:z.number().min(1).max(7),skipped:z.int().nonnegative(),
  rooms:z.array(z.strictObject({number:label,room})).min(1).max(4),
  faces:z.array(z.tuple([id,coord,coord,coord,coord,coord,coord])).max(512),
  obstacles:z.array(body).max(192)
});

const sameLabel=(value:string,n:number)=>value.length>n?value.slice(0,n-1)+"…":value;
const fail=()=>new Error("Use a complete current zone_controls survey. Check unique identities, orientation and active door joins.");

// Count evidence of work positions, never all seating or the entire room's
// equipment. Family insertion points may be absent or offset. An insertion
// point outside the room conflicts with assigning an interior box center.
function taskChairs(obstacles:z.output<typeof body>[],s:ReturnType<typeof shape>,qualify:(id:number)=>string){
  const found:{id:string,center:[number,number]}[]=[];
  for(const [id,role,tag,x,y,u,v,lo,hi,xy] of [...obstacles].sort((a,b)=>a[0]-b[0])){
    if(role!=="furniture"||lo<-.5||lo>1||hi<1.5||hi>6||x===u||y===v)continue;
    const text=words(tag);
    if(!/\b((TASK|DESK|WORKSTATION|OPERATOR) CHAIR|CHAIR (TASK|DESK|WORKSTATION|OPERATOR))\b/.test(text)||
       /\b(GUEST|VISITOR|SPARE|STACK|STACKING|WAIT|WAITING|FUTURE)\b/.test(text))continue;
    const center:[number,number]=[(x+u)/2,(y+v)/2];
    if(!contains(s,center)||xy&&!contains(s,xy)||found.some(f=>dist(f.center,center)<.5))continue;
    found.push({id:qualify(id),center});
  }
  return found.map(x=>x.id);
}

/** Translate a measured finish section into candidates only where the
 * finished room polygon and room-facing normal agree. A height-plane section
 * is not verification of the device plate, mounting surface or accessibility.
 */
export function controlInput(value:unknown){
  const parsed=packet.safeParse(value);
  if(!parsed.success)throw fail();
  const {source,level,phase,floorFt,heightFt,rooms,faces,obstacles,skipped}=parsed.data;
  const qualify=(n:number)=>source+":"+n;
  const names=new Map(rooms.map(r=>[r.room.id,r]));
  if(names.size!==rooms.length)throw fail();
  for(const [k,x,y,u,v,n,m] of faces){
    if(names.has(qualify(k))||Math.abs(Math.hypot(n,m)-1)>.0001||
       Math.abs(n*(x-u)+m*(y-v))>.002||dist([x,y],[u,v])<.01)throw fail();
  }
  const ids=new Set(faces.map(([k])=>k));
  const doors=[];
  for(const [k,role,tag,x,y,u,v,lo,hi,xy,a,b] of obstacles){
    if(ids.has(k)||names.has(qualify(k))||x>u||y>v||lo>hi||((a||b)&&role!=="door"))throw fail();
    ids.add(k);
    if(role==="door"){
      if(!xy)throw fail();
      for(const tip of [a,b]){
        if(!tip)continue;
        const linked=names.get(qualify(tip[0]));
        if(linked && (sameLabel(linked.number,32)!==tip[1] || sameLabel(linked.room.name,60)!==tip[2]))throw fail();
      }
      if([a,b].some(q=>q&&names.has(qualify(q[0]))))
        doors.push({id:qualify(k),type:tag,xy:rounded(xy),sides:[a,b]});
    }
  }
  const notes=[];
  const items=[];
  for(const {number,room} of rooms){
    const k=Number(room.id.split(":")[1]);
    if(!Number.isSafeInteger(k)||k<1||room.id!==qualify(k))throw fail();
    const s=shape(room.loops);
    const walls:{id:string,span:Segment}[]=[];
    for(const [owner,x,y,u,v,n,m] of faces)for(const e of s.outer){
      if(m*e.x-n*e.y<.9999)continue;
      const offset=(a:number,b:number)=>(b-e.a[1])*e.x-(a-e.a[0])*e.y;
      if(Math.abs(offset(x,y))>.02||Math.abs(offset(u,v))>.02)continue;
      const a=(x-e.a[0])*e.x+(y-e.a[1])*e.y,b=(u-e.a[0])*e.x+(v-e.a[1])*e.y;
      const left=Math.max(0,Math.min(a,b)),right=Math.min(Math.max(a,b),e.length);
      if(right-left<2.5)continue;
      walls.push({id:qualify(owner),span:[...at(e,left),...at(e,right)]});
    }
    const entries=obstacles.filter(o=>o[1]==="door" && (o[10]?.[0]===k||o[11]?.[0]===k)).map(o=>o[9]!);
    const bodies:LocalBlock[]=[];
    const heat=[];
    for(const [owner,role,tag,x,y,u,v,lo,hi] of obstacles){
      const box:Segment=[x,y,u,v];
      if(!boxNear(s.bounds,box,.5)||lo>Math.max(6,heightFt+1)||hi<.1)continue;
      const center:[number,number]=[(x+u)/2,(y+v)/2];
      if(role==="heat"&&contains(s,center))
        heat.push({id:qualify(owner),type:tag,xy:rounded(center)});
      // Keep a physical gap from devices likely to bias the reading.
      const pad=role==="heat"?1.75:0;
      bodies.push({id:qualify(owner),kind:role,label:tag,bottom:lo,top:hi,box:[x-pad,y-pad,u+pad,v+pad]});
    }
    const item={room:room.id,loops:room.loops,walls,entries,blocked:bodies.map(b=>b.box),widthFt:2.5,depthFt:4};
    if(walls.length>192||entries.length>48)throw fail();
    const section=wallInspection(item,heightFt,bodies,floorFt);
    const taskSeats=purpose(room.name)==="office"?taskChairs(obstacles,s,qualify):[];
    notes.push({room:room.id,number,use:room.name,department:room.department,sqFt:Math.round(s.area),
      ...(taskSeats.length?{taskSeats}:{}),center:rounded(s.center),spans:walls.length,obstructions:bodies.length,heatCount:heat.length,heat,...(section?{section}:{})});
    items.push(item);
  }
  return {input:{method:"zone_sensor",items},context:{source,level,phase,floorFt,heightFt,rooms:notes,
    doorCount:doors.length,doors,skipped,surveyedObstacles:obstacles.length,
    limits:"One source. Door sides are [local ID,number,name]. A cased opening can suggest a common area. Check large open separators and other links. Heat names and centers are clues, not verified equipment. Skipped walls or families and other sources may need inspection. Rectangle screen 30 by 48 in with 3 in buffer, 24 in at likely heat sources. Section origins use host XYZ at the floor. For mount_face add the study height to Z. Verify actual swings, access, heat, glazing and opaque support before modeling."}};
}

/** Only enrich rooms measured in this same room + facade series. Caller checks
 * the retained batch for a shared active document and revision. */
export function joinOfficeControls(value:unknown,series:string,floorFt:unknown,records:Record<string,unknown>[],rooms:RoomInput[]){
  const {context}=controlInput(value);
  const {source,level,phase,skipped}=context;
  const raw=packet.parse(value);
  const measured=new Map(records.map(r=>[r.id,r]));
  if(!series.startsWith([source,level,phase,""].join(":"))||floorFt!==context.floorFt||
     raw.rooms.some(({room})=>!isDeepStrictEqual(room,measured.get(room.id))))throw fail();
  const offices=context.rooms.filter(r=>purpose(r.use)==="office").map(r=>({room:r.room,taskSeats:r.taskSeats??null}));
  if(!offices.length)throw Error("Include the offices being compared in the zone_controls read");
  const matched=new Map(offices.map(o=>[o.room,o.taskSeats]));
  return {
    rooms:rooms.map(r=>{
      const taskSeats=matched.get(r.id);
      return taskSeats?{...r,taskSeats}:r;
    }),
    officeEvidence:{source,level,phase,rooms:offices,skipped,
      basis:"Distinct named task chair positions in one source. Null means unknown. Confirm use, equipment, priorities and loads before sharing controls."}
  };
}
