import { z } from "zod";
import { key, use } from "./schema.js";
import { executive, purpose, special } from "./use.js";
import { directions, similarExposure } from "./geometry.js";
import { page, requireUnique } from "./output.js";

const evidence=z.strictObject({
  id:key,name:key,use:use.optional(),areaSqFt:z.number().positive().max(1e6),
  exposure:z.array(z.number().min(0).max(360)).max(16).optional()
    .describe("Verified plan bearings in degrees. [] for confirmed interior. Omit if unknown."),
  dedicated:z.boolean().optional().describe("Additional room needing independent temperature control."),
  smoke:key.optional(),department:key.optional(),ahu:key.optional(),pressure:key.optional(),
  flow:key.optional(),hours:key.optional(),loadClass:key.optional(),
  scope:z.enum(["control","hold","excluded"]).optional().describe("Default control. Keep held and excluded spaces in the roster."),
  minimumUnits:z.int().min(1).max(32).optional()
});
const group=z.strictObject({
  id:key,rooms:z.array(key).min(1).max(64),ttRoom:key.optional(),
  sensors:z.int().min(0).max(32).optional().describe("Count physical transmitters, not tags. Omit for unknown."),
  terminals:z.int().min(0).max(32).optional().describe("Actual or planned serving terminal count, distinct from controls.")
});
export const reviewInput=z.strictObject({
  rooms:z.array(evidence).min(1).max(512).describe("Full requested inventory before grouping. Give each distinct control area its own ID."),
  zones:z.array(group).max(512),
  separate:z.array(z.tuple([key,key])).max(1024).optional().describe("Explicit pairs forbidden from sharing, including known partition breaks."),
  targetSqFt:z.number().min(50).max(10000).optional().describe("Descriptive area per terminal only. Default 500."),
  controlRange:z.tuple([z.int().nonnegative(),z.int().positive()]).optional().describe("Project range on exactly this control scope. Omit when unapproved."),
  offset:z.int().nonnegative().max(1024).optional(),
  limit:z.int().positive().max(512).optional()
});
type Input=z.output<typeof reviewInput>;
type Room=Input["rooms"][number];
const priority=(r:Room)=>{
  const named=purpose(r.name),role=r.use??named;
  return r.dedicated===true||special(named)||special(role)||
    (role==="office"||named==="office")&&executive(r.name);
};
const corner=(r:Room)=>!!r.exposure&&directions(r.exposure).length>1;
const fields=["smoke","department","ahu","pressure","flow","hours","loadClass"] as const;
const name=(v:string)=>v.trim().replace(/\s+/g," ").toUpperCase();

// A deliberately independent check of any design, even one that did not
// originate in the layout solver. Missing assignments cannot raise a grade.
export function inspectZones(q:Input){
  const roster=new Map(q.rooms.map(r=>[r.id,r]));
  requireUnique(q.rooms.map(r=>r.id),"room");
  requireUnique(q.zones.map(g=>g.id),"control");
  const assigned=new Map<string,string>();
  const illegal=new Map<string,Set<string>>();
  if(q.controlRange&&q.controlRange[0]>q.controlRange[1])throw Error("Control count range is reversed.");
  for(const [a,b] of q.separate??[]){
    if(!roster.has(a)||!roster.has(b)||a===b)throw Error("Unknown or repeated separation endpoint.");
    if(!illegal.has(a))illegal.set(a,new Set());
    illegal.get(a)!.add(b);
  }
  const details:{id:string;rooms:string[];violations:string[];unknown:string[];reservation?:true}[]=[];
  const counts:Record<string,number>={},pending:Record<string,number>={};
  let terminalCount=0,sensorCount=0,controlArea=0,shared=0,dirty=0,knownUnits=0,knownSensors=0;
  let alone=0,cornerAlone=0,importantAlone=0;
  for(const g of q.zones){
    const rooms=g.rooms.map(id=>{
      const r=roster.get(id);
      if(!r)throw Error("Room missing from the input roster");
      if(assigned.has(id))throw Error("Repeated room assignment. Split documented subareas into distinct control IDs first.");
      assigned.set(id,g.id);
      return r;
    });
    const violations=new Set<string>(),unknown=new Set<string>();
    if(rooms.some(r=>r.scope==="excluded"))violations.add("excluded_space");
    if(rooms.some(r=>r.scope==="hold"))unknown.add("held_space");
    controlArea+=rooms.reduce((n,r)=>n+r.areaSqFt,0);
    if(g.sensors===undefined)unknown.add("transmitter_count");
    else{knownSensors++;sensorCount+=g.sensors;if(!g.sensors)violations.add("no_transmitter");}
    if(!g.ttRoom)unknown.add("control_room");
    else if(!g.rooms.includes(g.ttRoom))violations.add("remote_control_room");
    if(g.terminals===undefined)unknown.add("terminal_count");
    else {
      knownUnits++;terminalCount+=g.terminals;
      if(g.terminals<Math.max(1,...rooms.map(r=>r.minimumUnits??1)))violations.add("terminal_shortfall");
    }
    if(rooms.some(r=>!r.exposure))unknown.add("exposure");
    if(rooms.length===1){
      const r=rooms[0];
      if((r.scope??"control")==="control"){
        alone++;
        if(priority(r))importantAlone++;
        if(corner(r))cornerAlone++;
      }
    }else{
      shared++;
      if(rooms.some(priority))violations.add("priority_shared");
      if(rooms.some(corner))violations.add("corner_shared");
      if(g.rooms.some(a=>g.rooms.some(b=>illegal.get(a)?.has(b))))violations.add("separation");
      const faces=rooms.flatMap(r=>r.exposure?[directions(r.exposure)]:[]);
      if(faces.some(f=>f.length===0)&&faces.some(f=>f.length>0))violations.add("interior_perimeter");
      if(faces.some(f=>f.length===1&&faces.some(h=>h.length===1&&!similarExposure(f,h))))
        violations.add("unlike_facades");
      for(const field of fields){
        const known=rooms.flatMap(r=>r[field]?[name(r[field]!)]:[]);
        if(new Set(known).size>1)violations.add(field);
        if(known.length<rooms.length)unknown.add(field);
      }
    }
    for(const k of violations)counts[k]=(counts[k]??0)+1;
    for(const k of unknown)pending[k]=(pending[k]??0)+1;
    if(violations.size)dirty++;
    if(violations.size||unknown.size)
      details.push({id:g.id,rooms:g.rooms,violations:[...violations],unknown:[...unknown]});
  }
  const required=q.rooms.filter(r=>(r.scope??"control")==="control");
  const missing=required.filter(r=>!assigned.has(r.id));
  for(const r of missing)details.push({id:r.id,rooms:[r.id],violations:["unassigned"],unknown:[]});
  // Dropping a room for an overlap or a phase check cannot satisfy an
  // independence test. Keep its provisional duty out of active area and
  // terminal totals and count it once in the review queue, even at a corner.
  const held=q.rooms.filter(r=>r.scope==="hold"&&(priority(r)||corner(r)));
  const heldPriority=held.filter(priority).length,heldCorners=held.filter(corner).length;
  for(const r of held)details.push({id:r.id,rooms:[r.id],reservation:true,violations:[],
    unknown:[...(priority(r)?["priority_on_hold"]:[]),...(corner(r)?["corner_on_hold"]:[])]});
  details.sort((a,b)=>b.violations.length-a.violations.length||b.unknown.length-a.unknown.length);
  const count=q.zones.length;
  const knownRange=q.controlRange;
  const target=q.targetSqFt??500;
  const uncertainCount=missing.length>0||held.length>0||q.rooms.some(r=>assigned.has(r.id)&&r.scope&&r.scope!=="control");
  const comparison=!knownRange?"no_project_range":uncertainCount?"scope_incomplete":
    count<knownRange[0]?"below":count>knownRange[1]?"above":"in_range";
  const area=required.reduce((a,r)=>a+r.areaSqFt,0);
  const roomOnly=required.filter(r=>priority(r)||corner(r));
  const dedicatedMin=roomOnly.reduce((a,r)=>a+(r.minimumUnits??1),0);
  const stats={inputRooms:q.rooms.length,controlRooms:required.length,assigned:required.length-missing.length,
    unassigned:missing.length,held:q.rooms.filter(r=>r.scope==="hold").length,
    excluded:q.rooms.filter(r=>r.scope==="excluded").length,
    zones:count,sharedZones:shared,singleRoomControls:alone,
    priority:{required:required.filter(priority).length+heldPriority,independent:importantAlone},
    corners:{required:required.filter(corner).length+heldCorners,independent:cornerAlone},
    ...(held.length?{heldReservations:{rooms:held.length,priority:heldPriority,corners:heldCorners,
      ids:held.slice(0,8).map(r=>r.id),more:Math.max(0,held.length-8)}}:{}),
    unknownExposure:required.filter(r=>!r.exposure).length,
    violationsByZone:counts,unknownByZone:pending,zonesWithViolations:dirty,
    surveyedControlSqFt:Math.round(area),assignedSqFt:Math.round(controlArea),
    terminals:knownUnits===count?terminalCount:null,transmitters:knownSensors===count?sensorCount:null,
    sqFtPerTerminal:terminalCount&&knownUnits===count?Math.round(controlArea/terminalCount):null,
    planningOnly:{targetSqFt:target,areaOnlyUnits:Math.ceil(area/target),minimumDedicatedUnits:dedicatedMin,
      controlRange:knownRange??null,comparison}};
  return {details,stats,decision:dirty||missing.length||comparison==="below"||comparison==="above"?"revise":
      details.length||stats.held||comparison!=="in_range"?"review":"checked_scope",
    basis:"Priority and corner denominators include held reservations. Active area and terminal planning exclude them. A missing boundary field cannot clear a shared zone. Check partitions, service scope and loads."};
}

export function reviewZones(q:Input){
  const {details,...header}=inspectZones(q);
  return page(header,details,q.offset,q.limit);
}

export const zoneReview={input:reviewInput,calculate:reviewZones,single:true,
  note:"Check any preliminary control grouping against the full room roster. Count dedicated rooms, corner exposures, unlike exposures and service boundary conflicts independently. Unknowns stay separate. Keep thermostat count, zones and terminals distinct. Repeat with the returned offset next."};
