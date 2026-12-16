import {roomUseGuidance} from "./hospital_rooms.js";
// Plan-only studies. All distances in host feet, on one phase and level.
// The caller supplies project criteria, never infer occupancy from a room name.
export type XY = { x: number; y: number };
type Anchor = XY & { id: string };
const valid = (p: XY) => Number.isFinite(p.x) && Number.isFinite(p.y);
const distance = (p: XY, q: XY) => Math.hypot(q.x-p.x,q.y-p.y);

export function openingDistance(p: XY, center: XY, along: XY, widthFt: number) {
  if (![p,center,along].every(valid) || !Number.isFinite(widthFt) || widthFt <= 0 ||
      Math.abs(Math.hypot(along.x,along.y)-1)>1e-5) throw Error("invalid opening");
  const d = (p.x-center.x)*along.x+(p.y-center.y)*along.y;
  const t = Math.max(-widthFt/2,Math.min(d,widthFt/2));
  return distance(p,{x:center.x+t*along.x,y:center.y+t*along.y});
}

// Deliberately reject competing assignments. A count or a nearest neighbor
// cannot tell which system a device serves in a crowded shaft.
export function associate(assets: Anchor[], devices: Anchor[], tolerance: number,
  measure: (a: Anchor, d: Anchor) => number = distance) {
  for (const list of [assets,devices]) {
    if (!list.every(p=>p.id && valid(p)) || new Set(list.map(p=>p.id)).size !== list.length)
      throw Error("invalid or duplicate scoped identity");
  }
  if (!Number.isFinite(tolerance) || tolerance < 0) throw Error("invalid tolerance");
  const claims = new Map<string,number>();
  const rows = assets.map(a=>{
    const candidates = devices.map(d=>({id:d.id,ft:measure(a,d)})).filter(d=>{
      if (!Number.isFinite(d.ft) || d.ft<0) throw Error("invalid association distance");
      return d.ft <= tolerance;
    }).sort((a,b)=>a.ft-b.ft);
    for (const d of candidates) claims.set(d.id,(claims.get(d.id)??0)+1);
    return {id:a.id,candidates};
  });
  return rows.map(r=>({...r,match:r.candidates.length===1 && claims.get(r.candidates[0].id)===1
    ? r.candidates[0] : null}));
}

type Region = XY[][];
const cross = (a: XY,b: XY,p: XY) => (b.x-a.x)*(p.y-a.y)-(p.x-a.x)*(b.y-a.y);
function segments(region: Region) {
  return region.flatMap(loop=>loop.map((a,i)=>[a,loop[(i+1)%loop.length]]));
}
export function insideRoom(q: XY, region: Region) {
  let inside = false;
  for (const loop of region) for (let i=0,j=loop.length-1;i<loop.length;j=i++) {
    const a=loop[i], b=loop[j];
    if ((a.y>q.y)!==(b.y>q.y) && q.x < a.x+(q.y-a.y)*(b.x-a.x)/(b.y-a.y)) inside=!inside;
  }
  return inside;
}

type Footprint = Anchor & { shape:"square"|"disk"; reachFt:number };
// Weighted grid of interior samples. Split at room vertices to capture narrow
// orthogonal returns. Rays touching an intervening vertex get no credit.
// This can reject grazing rays. Never interpret zero misses as a proof.
export function sampleRoom(region: Region, devices: Footprint[], stepFt=0.5) {
  if (!region.length || region.some(l=>l.length<3 || !l.every(valid)) ||
      !(stepFt>0 && Number.isFinite(stepFt)) || !devices.every(d=>valid(d) &&
        Number.isFinite(d.reachFt) && d.reachFt>0 && ["square","disk"].includes(d.shape)))
    throw Error("invalid study geometry");
  const walls = segments(region);
  const points = region.flat();
  const axis = (key:"x"|"y") => {
    const cuts = [...new Set(points.map(p=>p[key]))].sort((a,b)=>a-b);
    const out: {mid:number; width:number}[]=[];
    for (let i=1;i<cuts.length;i++) {
      const span=cuts[i]-cuts[i-1];
      if (span<1e-7) continue;
      const n=Math.ceil(span/stepFt);
      if (n+out.length>10000) throw Error("study extent too large");
      for (let j=0;j<n;j++) out.push({mid:cuts[i-1]+(j+.5)*span/n,width:span/n});
    }
    return out;
  };
  const xs=axis("x"), ys=axis("y");
  if (xs.length*ys.length>500000) throw Error("subdivide the study");
  const active=devices.filter(p=>insideRoom(p,region) && !walls.some(([a,b])=>
    Math.abs(cross(a,b,p))<1e-8 && (p.x-a.x)*(p.x-b.x)+(p.y-a.y)*(p.y-b.y)<=0));
  const missed: XY[]=[];
  let sampledFt2=0, missedFt2=0, samples=0;
  for (const x of xs) for (const y of ys) {
    const p={x:x.mid,y:y.mid};
    if (!insideRoom(p,region)) continue;
    const area=x.width*y.width;
    sampledFt2+=area;
    samples++;
    if (!active.some(d=>{
      const radius=d.shape==="square" ? Math.max(Math.abs(p.x-d.x),Math.abs(p.y-d.y)) : distance(p,d);
      if (radius>d.reachFt) return false;
      return !walls.some(([a,b])=>cross(d,p,a)*cross(d,p,b)<=0 && cross(a,b,p)*cross(a,b,d)<0);
    })) {
      missed.push(p);
      missedFt2+=area;
    }
  }
  if (!samples) throw Error("no interior samples");
  return {sampledFt2,missedFt2,samples,missed,excluded:devices.filter(d=>!active.includes(d)).map(d=>d.id)};
}

// Model inventory and plan visibility are different postconditions.
export function checkPlan(ids:string[], created:Map<string,string>, phase:string,
  visible:ReadonlySet<string>, complete:boolean) {
  if (!phase.trim() || !ids.length || new Set(ids).size!==ids.length || ids.some(id=>!id))
    throw Error("require target phase and distinct scoped IDs");
  return ids.map(id=>{
    const actual=created.get(id);
    const state=!actual ? "unknown-phase" : actual!==phase ? "wrong-phase" :
      visible.has(id) ? "in-view" : complete ? "absent" : "unknown-view";
    return {id,state};
  });
}

export function fireAlarmGuidance(request: string): string {
  if (!/\b(?:fire[- ]?alarm|pull stations?|manual (?:call points?|boxes)|smoke detect(?:ion|ors?)|duct[- ]smokes?|(?:sprinkler|waterflow|tamper) switches?|fire[- ]pump (?:room|monitoring|supervision)|(?:speaker|horn)[- ]?strobes?|speaker[- ]only|strobes?|candela)\b/i.test(request)) return "";
  const notes = [
    "Fire alarm work: stay within requested functions. Use the project basis, sequence, coordinated discipline sheets and adopted edition. Scope level, link transform, phase and design option. Check worksets and issued views for abandoned equipment. Use scoped source IDs. Count distinct obligations and show only material unresolved decisions. Never claim acceptance or compliance from a model comparison.",
    "For a floor layout, resolve physical locations from design criteria, coordination, support and grid first. Use actual trimmed underside loops and openings before relying on a ceiling outline. Check retained systems and phases for conflicts separately from demand. Prefer a coordinated alternative with equivalent coverage over stacking a new combined unit on an existing speaker. Recheck any change on the real face and grade gaps again. Freeze physical placements for the graphics pass. If a room tag obscures a device, move the editable host view tag within its own room, including a host tag on a linked room. Verify owner view, association, pinned/group/leader constraints, and clearance of the whole label against other graphics. Preserve room identity and device position. Never move a device solely to clear text. Where the label belongs to a link or has no safe location, retain it and report that documentation limit. Recheck rendered legibility.",
    "For a layout, start from served features. Preserve existing valid work. Before placement resolve the intended plan and its phase from the request or same-scope peers. New instances can inherit a future phase on a starting sheet. Set and verify CreatedPhaseId against the intended construction phase. After commit check each new ID in the target plan's view-scoped collector, including when that plan is inactive. If absent, diagnose phase and filters before reporting completion. Never change the plan or duplicate an invisible instance. Independently read back identity, type, host, location and graphic settings. Confirm symbol appearance and actual physical separation from nearby objects. Stop once scope is satisfied or a missing input prevents progress."
  ];
  const broad=/fire[- ]?alarm/i.test(request);
  if (broad || /pull station|manual /i.test(request)) notes.push(
    "Derive required exits from the life safety plan. Separate discharge, stair entry and vestibule. Match manual boxes to accessible approach sides and opening edges using actual clear width and route. Proximity to any door or the straight-line distance alone cannot establish service.");
  if (broad || /smoke detect|duct[- ]smoke/i.test(request)) notes.push(
    "Separate ordinary spot smoke detection from elevator, duct and door-release duties. For corridor studies include designated open areas, bends and ends. Screen the actual polygon and holes against the specified spacing method. Check ceiling changes, air outlets, obstructions and manufacturer instructions separately.",
    "For duct work start with active mechanical smoke and combination dampers. Exclude fire-only devices unless separately required. Trace same-system duct, airflow, section and detector location per detail. Resolve shared or ambiguous candidates before placement. A fire alarm damper symbol is a proxy. Keep air handler requirements separate.");
  if (broad || /tamper|sprinkler|waterflow/i.test(request)) notes.push(
    "For each sprinkler assembly use zone, riser, valve detail, keyed notes and function. Track waterflow, valve supervision, standpipe isolation, pressure and pump signals separately. A generic input module or count does not establish a physical switch or wiring. Avoid duplicate scope across disciplines.");
  if (broad || /fire[- ]pump|tamper|sprinkler|waterflow/i.test(request)) notes.push(
    "For a fire pump room reconcile enlarged protection and alarm plans, riser, monitoring matrix and exterior details. Map each valve and flow point separately from pump controller signals. Check detail lines and the rendered legend for unmodeled symbols. Verify any exterior alarm, water motor gong and key box by source, location, trade and function. Never infer a device or monitored point from the room name.");
  if (broad || /speaker|strobe|notification|candela/i.test(request)) notes.push(
    roomUseGuidance,
    "Count unique physical units once. Split speaker-only, strobe-only, speaker/strobe, chime/strobe and horn/strobe by verified type and legend. Shared Audio and Visual flags can appear on speakers alone. Zero or conflicting ratings remain unresolved. Compare audible and visual duties separately. Check Candela and Candela Value against annotations, mount, height and actual served area. Break count differences down by room selection, corridor segmentation and settings. Do not merge units or raise ratings to match totals. Preserve independent voice and visible service. Evaluate eligible corridors separately before using the room method. Trace actual continuous paths, ends, turns, partitions, doors and transitions to open areas. For tees and crossings use straight runs with separate ends. Count a shared point once and check unobstructed sight and spacing along each arm. Split on barriers, check width and recheck gaps after coordination. Room boundaries alone do not establish line of sight or service limits. Keep model and printed settings separate when they disagree.",
    "For multiple overhead strobes in a nonsleeping room under a square subdivision method, assign each its own visible subarea. Use actual lens AFF and the farthest perpendicular extent from each point. Cover corners and perimeter, test the union for gaps past returns and holes. Never add candela. Check synchronization, obstructions, audibility and intelligibility separately.");
  return notes.join("\n");
}
