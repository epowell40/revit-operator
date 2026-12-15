import { z } from "zod";

const source = z.number().int().nonnegative();
const id = z.number().int().positive();
const ref = z.string().trim().min(1).max(256);
const label = z.string().max(320);
const distance = z.number().positive().max(1200);
const size = z.tuple([distance,distance]);
const ft = z.number().min(-1e7).max(1e7);
const xyz = z.tuple([ft,ft,ft]);
const hit = z.strictObject({
  id, category:label, family:label, type:label,
  kind:z.enum(["ceiling","hatch","fixed","movable","unknown"]),
  impact:z.enum(["solid","box"]),
  alignment:z.enum(["center","edge","unknown"]).optional().describe("Center means the solid intersects a vertical line beneath the point. Edge means a confirmed solid inside the footprint away from this line."),
  spanFt:z.tuple([ft,ft]).describe("Vertical span of the intersection in host internal feet, low to high."),
  cover:z.enum(["full","partial","unknown"]).describe("Coverage of the tested plan rectangle, not the object's bounding box.")
});
const layer = z.strictObject({
  source, level:id, phase:id, cut:z.boolean(), hits:z.array(hit).max(128)
});
const option = z.strictObject({
  pointFt:xyz.describe("Verified service underside or candidate point. Use the host internal coordinates of the access side."),
  floorFt:ft, widthIn:distance, depthIn:distance,
  sideRef:ref.optional().describe("Evidence of the operating side and reach point."),
  branchRef:ref.optional().describe("Evidence that this move stays on the same dedicated branch and preserves function."),
  layers:z.array(layer).min(1).max(64),
  ceilingRef:ref.optional().describe("Scope-specific evidence for removable tile, fixed material or an open underside."),
  ceiling:z.enum(["act","hard","open","unknown"]).optional(),
  hatch:z.strictObject({source,id,ref,clearIn:size,centerFt:xyz}).optional()
    .describe("Identified usable aperture in host X/Y axes. Measure clear space when open, excluding the frame.")
});

export const accessInput = z.strictObject({
  device:z.strictObject({source,id,kind:z.enum(["damper","valve","other"]),ref,
    duty:z.enum(["manual_balance","water_isolation","restricted","unknown"]).optional()
      .describe("Use the device reference to identify its service and purpose. Restricted includes fixed, fire/smoke, medical, control and other special functions. Only verified manual air or water shutoff duties may yield routine move options.")}),
  scope:z.strictObject({sources:z.array(source).min(1).max(48),complete:z.boolean(),ref})
    .describe("All relevant source instances for the test, including host 0. Each option covers all of them."),
  minimumIn:size.optional().describe("Project coordination screen in inches. Defaults to 24 by 24, centered under the service point."),
  options:z.array(option).min(1).max(8)
    .describe("Current device first. Then measured alternatives along the same dedicated run. Include the entire service-to-floor volume.")
});

export type AccessInput = z.infer<typeof accessInput>;
type Option = AccessInput["options"][number];
type Hit = z.infer<typeof hit> & {source:number};
type Material = "act"|"hard"|"open"|"unknown";
type Resolution = "clear"|"blocked"|"unknown";
type WidthDepth = [number,number];
const tolerance = 1e-6;

function material(h:Hit):Material|"mixed" {
  const text = [h.family,h.type].join(" ").replace(/([a-z])([A-Z])/g,"$1 $2").toUpperCase().replace(/[^A-Z0-9]+/g," ");
  const act = /\b(?:ACT|ACOUSTIC(?:AL)? (?:CEILING )?TILES?|LAY IN(?: CEILING| TILE)?|REMOVABLE (?:CEILING )?TILES?)\b/.test(text);
  const hard = /\b(?:GWB|GYPSUM|DRY ?WALL|HARD (?:LID|CEILING)|PLASTER|CONCRETE|MONOLITHIC)\b/.test(text);
  if (act && (hard || /\b(?:GLUED|ADHERED|DIRECT APPLIED|NON REMOVABLE|SEALED|FIXED)\b/.test(text))) return "mixed";
  return act ? "act" : hard ? "hard" : "unknown";
}

function ceilingCheck(o:Option, hits:Hit[], holds:Set<string>, blocks:Set<string>) {
  const ceilings=hits.filter(h=>h.kind==="ceiling"), doors=hits.filter(h=>h.kind==="hatch");
  const h=ceilings.length===1 ? ceilings[0] : undefined;
  const observed=h ? material(h) : "unknown";
  const measured=observed==="mixed" ? "unknown" : observed;
  const cited=o.ceilingRef && o.ceiling && o.ceiling!=="unknown" ? o.ceiling : undefined;
  const declared=o.ceiling==="unknown" ? undefined : o.ceiling;
  const conflict=declared && measured!=="unknown" && measured!==declared;
  let finish:Material=measured==="unknown" ? cited ?? "unknown" : measured;
  if (observed==="mixed" || conflict || (ceilings.length && declared==="open")) {
    finish="unknown";
    holds.add("Resolve conflicting ceiling evidence");
  }
  if (ceilings.length>1) holds.add("Resolve split or overlapping ceiling surfaces");
  if (h && (h.impact!=="solid" || h.cover!=="full")) holds.add("Verify the full ceiling footprint with solids");
  if (finish==="unknown") holds.add("Verify the ceiling material or documented open condition");
  const opening=o.hatch;
  if (opening || doors.length) {
    const d=doors.length===1 ? doors[0] : undefined;
    const integral=d && /\b(?:DUCTS?|DUCTWORK|VAV|AIR TERMINAL|AIR HANDL(?:ER|ING)|FIRE DAMPER|SMOKE DAMPER|MECHANICAL EQUIPMENT)\b/i
      .test([d.category,d.family,d.type].join(" ").replace(/[_-]+/g," "));
    if (integral) holds.add("Distinguish equipment panels from ceiling access");
    else if (!opening || !d || d.id!==opening.id || d.source!==opening.source || d.impact!=="solid" || d.cover!=="full") {
      holds.add("Resolve the actual hatch and clear opening");
    } else {
      const [x,y,z]=opening.centerFt;
      const inSpan=(q:Hit)=>q.spanFt[0]-tolerance<=z && q.spanFt[1]+tolerance>=z;
      const fits=opening.clearIn[0]+tolerance>=o.widthIn+24*Math.abs(o.pointFt[0]-x)
        && opening.clearIn[1]+tolerance>=o.depthIn+24*Math.abs(o.pointFt[1]-y);
      if (!inSpan(d) || h && !inSpan(h) || finish==="open") holds.add("Verify the hatch at this ceiling");
      else if (!fits) blocks.add("The measured opening misses part of the service footprint");
    }
  } else if (!ceilings.length && finish!=="open") {
    holds.add("Measure the ceiling over the service point");
  } else if (h && h.cover==="full" && h.impact==="solid" && finish==="hard") {
    blocks.add("Fixed ceiling needs an opening");
  }
  return {finish,h,opening,doors};
}

function zone(h:Hit, ceiling:Hit|undefined, floorFt:number) {
  if (h.kind==="ceiling" || h.kind==="hatch") return "ceiling";
  if (ceiling) {
    if (h.spanFt[0]>=ceiling.spanFt[1]-tolerance) return "overhead";
    if (h.spanFt[1]<=ceiling.spanFt[0]+tolerance) return "room";
    return "crosses_ceiling";
  }
  if (h.spanFt[0]<=floorFt+tolerance || h.kind==="movable") return "room";
  if (/\b(?:ducts?|pipes?|conduits?|cable trays?|ductwork|piping)\b/i.test(h.category)) return "overhead";
  return "path";
}

function brief(s?:string) {
  return s?.replace(/[\u0000-\u001f]/g," ").slice(0,60);
}

function assess(input:AccessInput, o:Option, index:number, minimum:WidthDepth) {
  const holds=new Set<string>(), blocks=new Set<string>(), sources=new Set(input.scope.sources);
  const surveyed=new Set<number>();
  const hits:Hit[]=[];
  const baseline=input.options[0];
  const samePoint=(a:number[],b:number[])=>a.every((v,i)=>Math.abs(v-b[i])<tolerance);
  if (!input.scope.complete || !sources.has(0) || !sources.has(input.device.source)) holds.add("Verify host and linked scope");
  if (!o.sideRef) holds.add("Verify the operating side");
  if (index && !o.branchRef) holds.add("Confirm the same dedicated branch");
  if (index && input.options.some((other,i)=>i!==index && samePoint(other.pointFt,o.pointFt))) {
    holds.add("Alternative repeats another point");
  }
  if (o.floorFt>=o.pointFt[2]-tolerance) holds.add("Verify the floor under the access point");
  if (o.widthIn<minimum[0] || o.depthIn<minimum[1]) holds.add("Survey the entire required rectangle");
  for (const layer of o.layers) {
    const s=layer.source;
    const base=baseline.layers.find(q=>q.source===s);
    if (surveyed.has(s) || !sources.has(s) || !base || layer.level!==base.level || layer.phase!==base.phase) {
      holds.add("Reconcile source, level and phase");
    }
    surveyed.add(s);
    if (layer.cut) holds.add("Complete the truncated layer");
    for (const h of layer.hits) {
      if (s===input.device.source && h.id===input.device.id) continue;
      const [low,high]=h.spanFt;
      if (high<=low) { holds.add("Verify the intersection span"); continue; }
      if (high<=o.floorFt+tolerance || low>=o.pointFt[2]-tolerance) continue;
      hits.push({...h,source:s});
    }
  }
  if ([...sources].some(s=>!surveyed.has(s))) holds.add("Read all host and link layers");
  const measured=holds.size===0;
  const {finish,h,opening,doors}=ceilingCheck(o,hits,holds,blocks);
  for (const q of hits) {
    if (q.kind==="hatch" || q.kind==="ceiling") continue;
    if (q.impact==="box") holds.add("Measure potential intersections with solid geometry");
    else if (q.kind==="fixed") blocks.add("Fixed obstruction in the service path");
    else if (q.kind==="movable") holds.add("Verify room for a ladder and operation with movable items");
    else holds.add("Classify intersecting elements");
  }
  const access:Resolution=!measured ? "unknown" : blocks.size ? "blocked" : holds.size ? "unknown" : "clear";
  const markup=access==="blocked" && !holds.size && blocks.size===1 && finish==="hard" && h
    && !opening && !doors.length && blocks.has("Fixed ceiling needs an opening")
    ? {
        ceiling:{source:h.source,id:h.id},
        centerFt:[o.pointFt[0],o.pointFt[1],(h.spanFt[0]+h.spanFt[1])/2],
        minimumClearIn:[o.widthIn,o.depthIn],
        note:"Coordinate an access door with the architect. Confirm opening, frame, swing and reach."
      } : undefined;
  const shift=Math.hypot(...o.pointFt.map((v,i)=>v-baseline.pointFt[i]));
  // Preserve actual obstructions even if a link, side, or remote trade is
  // still outstanding. The ranking only changes investigation order. A
  // partial hit still prevents an automatic pass or hatch recommendation.
  const fixed=hits.filter(q=>q.kind==="fixed" && q.impact==="solid");
  const center=fixed.filter(q=>q.alignment==="center" || q.cover==="full");
  const fringe=fixed.length>0 && fixed.every(q=>q.alignment==="edge" && q.cover!=="full");
  const screen=center.length ? "center_block" : fringe ? "edge_contact" : fixed.length ? "solid_contact"
    : blocks.has("Fixed ceiling needs an opening") ? "fixed_lid"
    : blocks.size ? "aperture_limit" : "no_proven_block";
  const priority=(q:Hit)=>q.kind==="fixed" && q.impact==="solid" ? center.includes(q) ? 0 : 1
    : q.kind==="ceiling" || q.kind==="hatch" ? 3 : 2;
  const observed=hits.sort((a,b)=>priority(a)-priority(b) || a.source-b.source || a.id-b.id).slice(0,4).map(q=>({
    source:q.source,id:q.id,kind:q.kind,impact:q.impact,alignment:q.alignment,cover:q.cover,spanFt:q.spanFt,
    zone:zone(q,h,o.floorFt),label:brief([q.category,q.type || q.family].filter(Boolean).join(" "))
  }));
  return {
    index,access,screen,fixedHits:fixed.length,centerHits:center.length,pointFt:o.pointFt,moveFt:shift,floorFt:o.floorFt,screenIn:[o.widthIn,o.depthIn],
    sideRef:brief(o.sideRef),branchRef:brief(o.branchRef),
    ceiling:finish,ceilingRef:brief(o.ceilingRef),hatchRef:brief(opening?.ref),
    blockers:[...blocks],holds:[...holds],observed,omitted:hits.length-observed.length,markup
  };
}

export function evaluateAccess(input:AccessInput) {
  const minimum:WidthDepth=input.minimumIn ?? [24,24];
  if (new Set(input.scope.sources).size!==input.scope.sources.length) throw new Error("Use each source instance once.");
  const checks=input.options.map((o,i)=>assess(input,o,i,minimum));
  const current=checks[0];
  const alternatives=checks.slice(1).filter(q=>q.access==="clear").sort((a,b)=>a.moveFt-b.moveFt || a.index-b.index);
  const canShift=input.device.kind==="damper" && input.device.duty==="manual_balance" ||
    input.device.kind==="valve" && input.device.duty==="water_isolation";
  const move=current.access==="blocked" && canShift ? alternatives[0] : undefined;
  const door=move || input.device.duty==="restricted" || !canShift && alternatives.length ? undefined : current.markup;
  const decision=current.access==="clear" ? "clear" : current.access==="unknown" ? "review"
    : move ? "move" : door ? "access_door" : "blocked";
  const selected=decision==="clear" || door ? 0 : move?.index;
  const summary={
    minimumIn:minimum, tested:checks.length, clearAlternatives:alternatives.length, canShift,
    unresolved:checks.filter(q=>q.access==="unknown").length,
    reason:move ? "Use the closest supported clear position on the same dedicated run, then recheck."
      : door ? "The fixed ceiling alone blocks the current path. No supported clear move was supplied."
      : decision==="clear" ? "The measured service path passes this coordination screen."
      : decision==="blocked" && !canShift ? "Confirm equipment function and service restrictions. Do not relocate from access geometry alone."
      : decision==="blocked" ? "Resolve obstructions or measure another position. An access door alone is insufficient."
      : "Verify the current service path before proposing a change."
  };
  const options=checks.map(({markup,...check})=>check);
  const result={
    device:{...input.device,ref:brief(input.device.ref)}, access:current.access,decision,selected,summary,door,options,
    scope:{
      ref:brief(input.scope.ref),sources:input.scope.sources,complete:input.scope.complete,
      note:"Screen only. Prioritize center blocks. Edge contact can still obstruct access. Verify operating reach, tile removal, ladder setup, controls, structure and manufacturer clearances."
    }
  };
  // Retain every decision, source ID and caveat, even on dense multi-link studies.
  while (Buffer.byteLength(JSON.stringify(result))>21000 && options.some(o=>o.observed.length>0)) {
    const row=options.reduce((a,b)=>a.observed.length>b.observed.length ? a : b);
    row.observed.pop();
    row.omitted++;
  }
  return result;
}

export const accessStudy={
  single:true,
  note:"Check a service-side point down to the floor, including the host and all relevant linked layers at the correct level and phase. Provide actual intersection solids, ceiling evidence and any measured clear hatch. Screen a 24 by 24 inch volume by default. Submit the current point first, then verified alternatives on the same branch. A ceiling opening helps only when the rest of the path is clear.",
  input:accessInput,
  calculate:evaluateAccess
};

export function guidance(request:string) {
  const text=request.toLowerCase().replace(/[-_/]/g," ");
  if (!/\b(?:valves?|dampers?|air terminals?|vavs?|air devices?|piping|hvac|plumbing|ductwork|mechanical equipment)\b/.test(text)) return "";
  if (!/\b(?:access(?:ible|ibility)?|inaccessible|maintenance|serviceable|service (?:path|clearance|side)|ladder|obstruction|obstructed|blocked|clear(?:ance)? below)\b/.test(text)) return "";
  if (/\b(?:rename|retag|relabel|access control|schedule|symbol)\b/.test(text) && !/\b(?:accessible|obstructed|blocked|ladder)\b/.test(text)) return "";
  return "Check physical service access using operator_survey_design access_path for one operating point and source at a time. Use origin_ft, floor_ft, width_in and depth_in. Exclude only the device itself on its own source. Send up to eight ordered readOperationIds or a single readOperationId to operator_design_study service_access with shared.device, shared.scope and shared.options evidence in point order. Use items for larger studies. Measure from the operating side to the floor through every host and linked layer, using 24 by 24 inches unless directed otherwise. Verify the actual ceiling material and clear opening. Verify device.duty and cite the service and function. Keep special services and fire or smoke components fixed for separate review. For ordinary water isolation and manual balancing try supported positions on the same dedicated branch before proposing an access door for the architect. An access door cannot resolve a duct or room obstruction. Retest any change.";
}
