import {overhead,supportAt} from "./ceiling.js";
import {z} from "zod";
import {add,distinct,dot,id,minus,point,rounded,scale,unique,type Point} from "./common.js";
import {boundary} from "./inventory.js";

const room=z.strictObject({id,name:id,ringsFt:z.array(z.array(point).min(3).max(384)).max(12)
  .describe("Plan XY in shared feet with holes. Use [] for an unmeasured adjacent room.")});
const door=z.strictObject({id,xyFt:point,doorNormal:point.optional().describe("Measured perpendicular unit vector, either sign. Do not assume it faces the corridor."),
  joins:z.tuple([id,id]).describe("Two distinct rooms at this door from the same phase and source.")});
const target=z.strictObject({roomId:id,entryIds:z.array(id).max(8).refine(distinct)
  .describe("Entry anchor IDs at the served room from the service inventory. Keep alternatives.")});
const input=z.strictObject({
  rooms:z.array(room).min(1).max(32),doors:z.array(door).max(64),targets:z.array(target).min(1).max(12),
  complete:z.boolean().describe("All patient and connecting vestibule doors inspected. False keeps choices provisional."),
  overhead:overhead.optional(),
  setbackFt:z.number().min(.5).max(10).optional().describe("Preferred depth into the corridor from its inside face, default 2 feet for coordination only.")
});
type Scope=z.output<typeof input>;
type Room=Scope["rooms"][number];
type Door=Scope["doors"][number];
export const circulation=(name:string)=>/\b(?:CORR(?:IDOR)?|HALL(?:WAY)?)\b/i.test(name);
export const vestibule=(name:string)=>/\b(?:ANTE(?:[ -]?(?:ROOM|RM|CHAMBER))?|VEST(?:IBULE)?)\b/i.test(name);
const eps=1e-7;

// Only the first connected interval in front of the opening is eligible.
// Keep all rings, since a shaft can interrupt a corridor that wraps around it.
function interval(r:Room,origin:Point,n:Point){
  const tangent:Point=[-n[1],n[0]];
  const cuts:{d:number,alignment:number}[]=[];
  for(const ring of r.ringsFt)for(let i=0;i<ring.length;i++){
    const a=minus(ring[i],origin),b=minus(ring[(i+1)%ring.length],origin);
    const x=dot(a,tangent),y=dot(b,tangent);
    if((x>0)===(y>0))continue;
    const ab=minus(b,a);
    cuts.push({d:dot(a,n)+x/(x-y)*dot(ab,n),alignment:Math.abs(dot(ab,tangent))/Math.hypot(...ab)});
  }
  if(cuts.length%2)return;
  cuts.sort((a,b)=>a.d-b.d);
  for(let i=0;i<cuts.length;i+=2){
    const {d:start,alignment}=cuts[i],end=cuts[i+1].d;
    if(end<eps||end-start<eps)continue;
    const depth=end-Math.max(start,0);
    // Screening tolerances only. Reject a distant or oblique return.
    if(Math.abs(start)>2+eps||alignment+eps<Math.cos(Math.PI/6)||depth<1-eps)return;
    return {start,depth};
  }
}

type Site={pointFt:number[],marginFt:number,offsetFt:number,
  support?:NonNullable<ReturnType<typeof supportAt>>&{shiftIn:number,initialFt:number[]}};
function project(d:Door,from:Room,to:Room,scope:Scope):Site|{reason:string}{
  const n=d.doorNormal;
  if(!n||Math.abs(Math.hypot(...n)-1)>.001)return {reason:"verify_normal"};
  if(!from.ringsFt.length||!to.ringsFt.length)return {reason:"measure_both_sides"};
  const options=[];
  for(const sign of [1,-1]){
    const axis=scale(n,sign/Math.hypot(...n));
    const out=interval(to,d.xyFt,axis),back=interval(from,d.xyFt,scale(axis,-1));
    if(!out||!back||out.start+back.start<-.01)continue;
    const depth=Math.max(0,out.start)+Math.min(scope.setbackFt??2,out.depth/2);
    const xy=add(d.xyFt,scale(axis,depth));
    const margin=-boundary(xy,to);
    if(margin<.5-eps||scope.rooms.some(r=>r!==to&&boundary(xy,r)<-eps))continue;
    options.push({axis,out,depth,margin,xy});
  }
  if(options.length!==1)return {reason:options.length?"ambiguous_side":"check_door_faces"};
  const {axis,out,depth,margin,xy}=options[0];
  const initial={pointFt:xy.map(rounded),marginFt:rounded(margin),offsetFt:rounded(depth-out.start)};
  const c=scope.overhead;
  if(!c||!circulation(to.name))return initial;
  if(!c.corridors.includes(to.id))return {reason:"measure_ceiling"};
  // Keep the same door axis and near half of the first connected corridor
  // interval. Prefer the original point. On a tie prefer the lower plane
  // so a nearby soffit is less likely to mask the lens. Verify the sightline.
  const start=Math.max(0,out.start);
  for(const n of [0,3,6,9,12]){
    const fits=[];
    for(const shiftIn of (n?[-n,n]:[0])){
      const at=depth+shiftIn/12;
      if(at<start||at>start+out.depth/2+eps)continue;
      const test=add(d.xyFt,scale(axis,at));
      const pt:Point=[rounded(test[0]),rounded(test[1])];
      const edge=-boundary(pt,to);
      if(edge<Math.max(.5,c.radiusIn/12)-eps||
        scope.rooms.some(r=>r!==to&&boundary(pt,r)<c.radiusIn/12))continue;
      const host=supportAt(pt,c);
      if(!host)continue;
      fits.push({pointFt:pt,marginFt:rounded(edge),offsetFt:rounded(at-out.start),
        support:{...host,shiftIn,initialFt:initial.pointFt}});
    }
    if(fits.length)return fits.sort((a,b)=>a.support.zFt-b.support.zFt||b.support.edgeIn-a.support.edgeIn)[0];
  }
  return {reason:"verify_ceiling_support"};
}

function calculate(s:Scope) {
  const rooms=new Map(s.rooms.map(r=>[r.id,r]));
  if(!distinct([...s.rooms,...s.doors].map(x=>x.id))||!distinct(s.targets.map(t=>t.roomId)))
    throw Error("Use unique rooms, doors and requests");
  const links=new Map<string,{other:Room,door:Door}[]>();
  for(const d of s.doors){
    const [a,b]=d.joins;
    if(a===b||!rooms.has(a)||!rooms.has(b))throw Error("Each door needs two distinct joined rooms in scope");
    for(const [from,to] of [[a,b],[b,a]]){
      const list=links.get(from)??[];
      list.push({door:d,other:rooms.get(to)!});
      links.set(from,list);
    }
  }
  function path(from:Room,to:Room,d:Door,via?:{patient:Room,inner:Door}){
    const inner=via&&project(via.inner,via.patient,from,s);
    return {path:via?[via.inner.id,d.id]:[d.id],from:from.id,to:to.id,...project(d,from,to,s),
      ...(inner&&"reason" in inner?{innerHold:inner.reason}:{})};
  }
  const entries=s.targets.map(({roomId,entryIds})=>{
    const source=rooms.get(roomId);
    if(!source||circulation(source.name)||vestibule(source.name))throw Error("Select the served room before its approach");
    const warnings:string[]=s.complete?[]:["verify_doors"];
    const direct:ReturnType<typeof path>[]=[],via:typeof direct=[];
    const neighbors=links.get(roomId)??[];
    if(entryIds.some(id=>!neighbors.some(e=>e.door.id===id)))warnings.push("verify_entry_ids");
    for(const {other,door} of neighbors) {
      if(circulation(other.name))direct.push(path(source,other,door));
      else if(vestibule(other.name)){
        const exits=(links.get(other.id)??[]).filter(e=>circulation(e.other.name));
        if(!exits.length)warnings.push("verify_ante_exit");
        for(const e of exits)via.push(path(other,e.other,e.door,{patient:source,inner:door}));
      }
      if(direct.length+via.length>8)throw Error("Reduce scope and verify possible entry paths");
    }
    if(via.length)warnings.push("confirm_anteroom_path");
    const choices=direct.length?direct:via;
    const only=choices.length===1?choices[0]:null;
    if(!only)warnings.push(choices.length?"confirm_primary_door":"locate_corridor_entry");
    const matched=only&&entryIds.includes(only.path[0])&&!warnings.includes("verify_entry_ids");
    if(only&&!matched)warnings.push("reconcile_entry");
    if(only&&"reason" in only)warnings.push(only.reason);
    if(only?.innerHold)warnings.push(only.innerHold);
    const proposal=matched&&"pointFt" in only&&!only.innerHold?only:null;
    return {roomId,proposal,warnings:unique(warnings),alternatives:[...direct,...via].filter(v=>v!==proposal)};
  });
  // Two suites using the same exit may need distinct signal identification.
  const users=new Map<string,Set<string>>();
  for(const e of entries)for(const p of [e.proposal,...e.alternatives])if(p){
    const id=p.path.at(-1)!;
    if(!users.has(id))users.set(id,new Set());
    users.get(id)!.add(e.roomId);
  }
  const shared=new Set([...users.values()].filter(ids=>ids.size>1).flatMap(ids=>[...ids]));
  return {entries:entries.map(e=>{
    if(shared.has(e.roomId))e.warnings.push("confirm_shared_signal");
    return {...e,state:!e.proposal?"hold":e.warnings.length?"review":"candidate"};
  }),limits:"Plan study only. A half foot of boundary clearance, one foot of depth and a two foot default setback are study assumptions. Check actual door use, obstructions, ceiling, height, group and lens visibility. Alternatives do not add devices. Where support is reported, positive shiftIn moves away from the door. Check the full family, mounting reference, lower obstacles and view from the approach."};
}

export const callEntry={
  note:"Preliminary corridor-side door light positions in feet. Supply the actual patient door joins, adjoining room boundaries and all connecting anteroom or vestibule exits. Inspect unresolved and shared entrances. Use call_route separately with the receiving location and physical barriers.",
  input,calculate
};
