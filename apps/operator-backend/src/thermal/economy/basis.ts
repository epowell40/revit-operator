import { createHash } from "node:crypto";
import { z } from "zod";
import { directions, exposure, line, shape } from "../geometry.js";
import { layout } from "../layout.js";
import { compare, requireUnique } from "../output.js";
import { reviewInput, reviewZones } from "../review.js";
import { key, layoutSchema, point } from "../schema.js";
import { purpose, special } from "../use.js";

const digest=z.string().regex(/^[a-f0-9]{64}$/);
const fact=z.strictObject({
  room:key,kind:z.enum(["exam","consultation","office","copy","linen","store","nourishment","other"]),
  source:key.describe("Observed work pattern or plan source. Use other for incompatible or uncertain duties."),
  station:key.optional().describe("Comparable equipment and occupancy signature. Exclude IDs."),
  taskPositions:z.int().min(0).max(64).optional().describe("Observed task positions, excluding guest chairs. Zero only after checking the complete area."),
  approach:key.optional().describe("Single observed entry aisle ID or directly facing aisle at a recess. Omit for competing entries.")
});
const relation=z.strictObject({
  from:key,to:key,kind:z.enum(["peer","dependent","recess","door","aisle","uncertain"]),
  confidence:z.enum(["high","medium"]),witnessFt:point,
  observation:z.string().trim().min(6).max(440).regex(/^[^\u0000-\u001f\u007f]+$/)
});
const study=z.strictObject({
  basis:digest.describe("Exact fingerprint from the baseline call."),
  allowConditional:z.boolean().optional().describe("Opt into pending alternatives where both rooms lack a criterion. Measured layouts must also opt into unknown departments. Never waives exposure, AHU or smoke."),
  facts:z.array(fact).max(256).optional(),
  interfaces:z.array(relation).min(1).max(640).describe("Each direct relation once, including competing parents. Witness XY on shared edge in host feet. Peer is like-duty rooms. Dependent goes from copy to office. Recess or door goes from support to aisle. Aisle requires continuous open passage. Use high only for verified observations."),
  proxies:z.array(z.strictObject({room:key,program:key.optional(),paging:key.optional(),sourceRoom:key.optional()}))
    .max(256).optional().describe("Conflicts veto sharing. Program and paging never establish ownership. Supply original sourceRoom for split areas."),
  maxNewAreaSqFt:z.number().min(100).max(1000).optional().describe("Screen new groups only. Default 750. Tighter limits for occupied rooms."),
  maxNewAxisFt:z.number().min(15).max(120).optional().describe("Longest plan bounding-box side. Default 85 ft.")
});
export const economyInput=z.strictObject({
  scope:key.describe("Fixed document, link, floor, phase and revision key. Use source-qualified room IDs."),
  layout:layoutSchema.omit({offset:true,limit:true}).describe("Complete unchanged individual or measured zone_layout input without pagination."),
  study:study.optional().describe("Omit for baseline. Send with complete unchanged layout for an explicit comparison."),
  offset:z.int().min(0).max(640).optional(),limit:z.int().positive().max(256).optional(),
  fingerprint:digest.optional().describe("Required unchanged when offset is positive.")
});
export type Request=z.output<typeof economyInput>;
export type Study=z.output<typeof study>;
export type Contact=Study["interfaces"][number];
export type Zone=z.output<typeof reviewInput>["zones"][number];
type Row=ReturnType<typeof layout>["rows"][number];
export type Group=Extract<Row,{rooms:string[]}>;

// Hash only strictly parsed input and deterministic results. Arrays retain
// order because it can affect evidence order and plan tie breakers.
export const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const pair=(a:string,b:string)=>JSON.stringify(a<b?[a,b]:[b,a]);
export const normalize=(s?:string)=>s?.trim().replace(/\s+/g," ").toUpperCase()??"";
const unknown=/^(?:UNKNOWN|NOT KNOWN|TBD|TBC|N\/?A|NONE SPECIFIED|UNCONFIRMED|UNVERIFIED|UNASSIGNED|PENDING|[-?]+)$/;
export const observed=(s?:string)=>unknown.test(normalize(s))?undefined:s;

const system=(s?:string)=>normalize(s)==="NONE"?undefined:observed(s);

// Keep the original layout solver authoritative for capacity, service holds,
// disputed facades, ownership and grouping. Read past the first output page.
export function baseline(input:Request) {
  const x=input.layout;
  if(x.shareMode!=="measured"&&x.shareMode!=="individual")
    throw Error("Specify measured or individual as the baseline shareMode.");
  const rows:Row[]=[];
  let offset:number|null=0;
  while(offset!==null){
    const p=layout({...x,offset});
    rows.push(...p.rows);
    offset=p.next;
  }
  const groups=rows.filter((r):r is Group=>"rooms" in r);
  const omitted=rows.flatMap(r=>"status" in r?[r]:[]);
  const omittedById=new Map(omitted.map(r=>[r.id,r]));
  const owners=new Map(groups.flatMap((g,i)=>g.rooms.map(id=>[id,i] as const)));
  const shell=(x.envelope??[]).map(line);
  const rooms=x.rooms.map(r=>{
    const i=owners.get(r.id),g=i===undefined?undefined:groups[i];
    const out=omittedById.get(r.id);
    if(out?.reason==="check geometry")throw Error("Resolve malformed room geometry before comparing groups.");
    const geometry=shape(r.loops);
    const use=r.use??purpose(r.name);
    // A group reports its representative room's bearings. Retain each
    // member's actual facade, including variants near the angle tolerance.
    const faces=r.exposure?directions(r.exposure):
      g?.faces&&shell.length&&(r.checkedEnvelope??x.completeEnvelope)?exposure(geometry,shell,x.shellGapFt??1.75):undefined;
    const scope=out?(out.status==="hold"?"hold":"excluded"):"control";
    const evidence={
      id:r.id,name:r.name,use,areaSqFt:geometry.area,exposure:faces,
      smoke:system(r.smoke??x.smoke),ahu:system(r.ahu??x.ahu),department:system(r.department),
      hours:observed(r.hours),pressure:observed(r.pressure),flow:r.flow,loadClass:observed(r.loadClass),
      dedicated:r.dedicated||special(purpose(r.name)),minimumUnits:r.terminals,scope
    } as const;
    return {id:r.id,r,geometry,evidence,owner:i};
  });
  const roster=rooms.map(a=>a.evidence);
  const zones=groups.map((g,i)=>({
    id:"base-"+(i+1),rooms:g.rooms,ttRoom:g.ttRoom,terminals:g.units.length
  }));
  function review(zones:Zone[]){
    const result=reviewZones(reviewInput.parse({rooms:roster,zones,separate:x.separate,targetSqFt:x.targetSqFt}));
    return {decision:result.decision,stats:result.stats};
  }
  const checked=review(zones);
  const basis=hash(["zone_economy/v1",input.scope,x,rows]);
  return {x,basis,groups,zones,checked,review,rooms:new Map(rooms.map(a=>[a.id,a])),
    preservedRooms:omitted.filter(r=>r.status==="preserve").length};
}
export type Base=ReturnType<typeof baseline>;
export type Room=Base["rooms"] extends Map<string,infer T>?T:never;

export function evidence(base:Base,s:Study){
  if(s.basis!==base.basis)throw Error("Stale economy basis. Repeat the baseline call with the exact scope and layout.");
  const checked=(id:string)=>{
    const r=base.rooms.get(id);
    if(!r)throw Error("Evidence room missing from baseline roster.");
    return r;
  };
  const facts=new Map((s.facts??[]).map(f=>[f.room,f]));
  const proxies=new Map((s.proxies??[]).map(p=>[p.room,p]));
  for(const items of [s.facts??[],s.proxies??[]]){
    requireUnique(items.map(t=>t.room),"room evidence");
    for(const {room} of items)checked(room);
  }
  for(const f of facts.values()){
    if(f.approach){
      checked(f.approach);
      if(f.room===f.approach)throw Error("A room cannot be its own approach.");
    }
    const seats=checked(f.room).r.taskSeats;
    if(seats&&f.taskPositions!==undefined&&seats.length!==f.taskPositions)
      throw Error("Conflicting task seat and work position counts.");
  }
  const ordered=[...s.interfaces].sort((a,b)=>compare(pair(a.from,a.to),pair(b.from,b.to)));
  requireUnique(ordered.map(t=>pair(t.from,t.to)),"interface");
  const measured=new Map(base.x.contacts?.links.map(([a,b,k])=>[pair(a,b),k]));
  for(const e of ordered){
    checked(e.from);checked(e.to);
    if(e.from===e.to)throw Error("Interface needs two different rooms.");
    const earlier=measured.get(pair(e.from,e.to));
    if(earlier&&earlier!==e.kind)throw Error("Conflicting measured interface. Reconfirm the layout first.");
  }
  return {base,s,checked,facts,proxies,ordered,measured,
    gap:base.x.wallGapFt??1.25,
    forbidden:new Set(base.x.separate?.map(([a,b])=>pair(a,b))),
    doors:new Set(base.x.doors?.map(([a,b])=>pair(a,b))),
    open:new Set(base.x.open?.map(([a,b])=>pair(a,b)))};
}
export type Evidence=ReturnType<typeof evidence>;
