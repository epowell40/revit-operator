import { createHash } from "node:crypto";
import type { Omission, Proposal, Room } from "./layout.js";
import type { LayoutInput, RoomInput } from "./schema.js";
import { compare } from "./output.js";
import { inspectZones, reviewInput } from "./review.js";
import { purpose, special } from "./use.js";

type Request=NonNullable<LayoutInput["review"]>;
const members=(rooms:string[])=>JSON.stringify([...rooms].sort(compare));
// Hash only strictly parsed input and deterministic results. Arrays retain
// order because it can affect evidence order and plan tie breakers.
export const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const normalize=(s?:string)=>s?.trim().replace(/\s+/g," ").toUpperCase()??"";
const unknown=/^(?:UNKNOWN|NOT KNOWN|TBD|TBC|N\/?A|NONE SPECIFIED|UNCONFIRMED|UNVERIFIED|UNASSIGNED|PENDING|[-?]+)$/;
export const observed=(s?:string)=>unknown.test(normalize(s))?undefined:s;

const system=(s?:string)=>normalize(s)==="NONE"?undefined:observed(s);

// Use the same conservative fields for both layout and economy reviews.
export function roomEvidence(r:RoomInput,areaSqFt:number,exposure:number[]|undefined,
                             scope:"control"|"hold"|"excluded"){
  return {id:r.id,name:r.name,use:r.use??purpose(r.name),areaSqFt,exposure,scope,
    smoke:system(r.smoke),ahu:system(r.ahu),department:system(r.department),
    hours:observed(r.hours),pressure:observed(r.pressure),flow:r.flow,loadClass:observed(r.loadClass),
    dedicated:r.dedicated||special(purpose(r.name)),minimumUnits:r.terminals};
}

// Bind every member and its exact measured footprint to the original proposals.
// Recompute locally, without a replay cache or a second copy of the roster.
export function reviewLayout(input:LayoutInput,q:Request,rooms:Room[],plans:Proposal[],
                             omissions:Omission[],overlaps:number){
  if(input.offset&&!q.fingerprint)
    throw Error("Repeat review.fingerprint from the first page when requesting a later page.");
  if(rooms.length!==input.rooms.length)
    throw Error("Resolve invalid room geometry before full layout review. Omit review to inspect held IDs.");
  const {review:_,offset:__,limit:___,...settings}=input;
  const basis=hash(["zone_layout.review/v1",q.scope,settings,plans,omissions]);
  if((q.basis||q.ttRooms)&&basis!==q.basis)
    throw Error("Missing or stale layout review basis. First run the same layout with review.scope only.");
  const byId=new Map(rooms.map(r=>[r.id,r]));
  const groups=plans.slice();
  const indexes=new Map(plans.map((g,i)=>[members(g.rooms),i]));
  if(overlaps&&q.ttRooms)throw Error("Resolve overlapping room boundaries before changing sensing rooms.");
  for(const choice of q.ttRooms??[]){
    const key=members(choice.rooms),i=indexes.get(key);
    if(i===undefined||!choice.rooms.includes(choice.ttRoom))
      throw Error("Use each complete group once and choose a sensing room within that group.");
    indexes.delete(key);
    const tt=byId.get(choice.ttRoom)!;
    if(choice.rooms.some(id=>(byId.get(id)!.input.priority??0)>(tt.input.priority??0)))
      throw Error("Resolve higher control-room priorities before changing the representative room.");
    const original=plans[i];
    groups[i]={...original,ttRoom:tt.id,faces:tt.known?tt.faces:null,
      review:[...(original.review??[]),"Proposed sensing room "+original.ttRoom+" to "+tt.id+" — "+choice.reason]};
  }

  const status=new Map(omissions.map(m=>[m.id,m.status]));
  const areas={hold:0,exclude:0,preserve:0};
  const result=inspectZones(reviewInput.parse({
    rooms:rooms.map(({input:r,id,shape,known,faces})=>{
      const omit=status.get(id);
      if(omit)areas[omit]+=shape.area;
      const exposure=known&&(r.exposure!==undefined||input.envelope?.length)?faces:undefined;
      return roomEvidence(r,shape.area,exposure,!omit?"control":omit==="hold"?"hold":"excluded");
    }),
    zones:groups.map((g,i)=>({id:"control-"+(i+1),rooms:g.rooms,ttRoom:g.ttRoom,terminals:g.units.length})),
    separate:input.separate,targetSqFt:input.targetSqFt
  }));
  const details=new Map(result.details.filter(d=>!d.reservation).map(d=>[d.id,d]));
  for(const [i,g] of groups.entries()){
    const d=details.get("control-"+(i+1));
    const notes:string[]=[];
    if(d?.violations.length)notes.push("Revise "+d.violations.join(", "));
    if(g.rooms.length>1){
      const missing=d?.unknown.filter(k=>k!=="transmitter_count");
      if(missing?.length)notes.push("Confirm before sharing "+missing.join(", "));
      if(byId.get(g.ttRoom)!.use==="circulation"&&g.rooms.some(id=>byId.get(id)!.use!=="circulation"))
        notes.push("Justify passage sensing or propose a staffed member with review.ttRooms");
    }
    if(notes.length)groups[i]={...g,review:[...(g.review??[]),...notes]};
  }
  const fingerprint=hash([basis,groups]);
  if(q.fingerprint&&q.fingerprint!==fingerprint)throw Error("Layout review choices changed. Restart at the first page.");
  const unplaced=groups.some(g=>g.units.length<(g.needed??1));
  const decision=overlaps||unplaced?"revise":result.decision;
  return {groups,review:{scope:q.scope,basis,fingerprint,decision,stats:result.stats,
    inactiveSqFt:{held:Math.round(areas.hold),excluded:Math.round(areas.exclude),preserved:Math.round(areas.preserve)},
    overlappingRooms:overlaps,preservedRooms:omissions.filter(t=>t.status==="preserve").length,
    limits:"Priority and corner denominators include held reservations. Preserved rooms count as excluded. Terminals are unsized placeholders. Sensing rooms do not establish physical devices. Check overlaps, missing criteria and unplaced units."}};
}
