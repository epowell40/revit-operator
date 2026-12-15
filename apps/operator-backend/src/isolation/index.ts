import { valve, type Device } from "./functions.js";
import { point, survey, type Branch } from "./network.js";
import { counts, select, type Pick } from "./selection.js";
import { isolationInput, isHeating, key, type Access, type FunctionEvidence, type IsolationInput } from "./schema.js";

export { isolationInput } from "./schema.js";
export type { Circuit, IsolationInput, PipeNode, PipePort, Service, Outlet } from "./schema.js";

type Suggestion = {
  segmentId:number; branchPort:number; loadPort:number;
  offsetFromBranchIn?:number; pointFt?:number[]; reason:string;
};

function suggest(b:Branch,input:IsolationInput): Suggestion | undefined {
  for (const { node,entry,exit } of b.run) {
    if (node.kind !== "pipe") continue;
    const ids={ segmentId:node.id, branchPort:entry.id, loadPort:exit.id };
    const c=input.criteria;
    if (b.cut || !c) return { ...ids, reason: b.cut ? "Verify complete survey" : "Confirm body length and clearances" };
    const length=node.lengthFt;
    if (!length) return {...ids,reason:"Measure straight length"};
    const required=c.upstreamClearanceIn + c.valveLengthIn + c.downstreamClearanceIn;
    if (length * 12 < required) continue;
    const a=point(entry),d=point(exit);
    if (!a || !d) return {...ids,reason:"Confirm connector origins"};
    const chord=Math.hypot(...d.map((v,i) => v-a[i]));
    if (Math.abs(chord-length) > .0001 || 12*chord < required) return {...ids,reason:"Verify straight run and clearances"};
    const offset=c.upstreamClearanceIn+c.valveLengthIn/2;
    return {...ids,offsetFromBranchIn:offset,pointFt:a.map((v,i) => v+(d[i]-v)*offset/(12*chord)),
      reason:"Preliminary center. Check installation and access."};
  }
}

function short(s?:string) { return s?.replace(/[\u0000-\u001f]/g," ").slice(0,48); }

function componentMaps(input:IsolationInput) {
  const functions=new Map<number,FunctionEvidence>();
  const access=new Map<number,Access>();
  const all=input.systems.flatMap(c => c.nodes);
  for (const e of input.evidence ?? []) {
    if (functions.has(e.id) || !all.some(q => q.id===e.id && (e.role === "ahu" || e.role === "vav"
      ? q.kind==="equipment" : q.kind==="fitting" || q.kind==="accessory"))) {
      throw new Error("Use one role per surveyed component with a compatible category.");
    }
    functions.set(e.id,e);
  }
  for (const a of input.access ?? []) {
    if (access.has(a.id) || !all.some(q => q.id===a.id && (q.kind==="accessory" || q.kind==="fitting"))) {
      throw new Error("Use one access check per surveyed valve.");
    }
    access.set(a.id,a);
  }
  return {functions,access};
}

export function evaluateIsolation(input:IsolationInput) {
  if (new Set(input.systems.map(c => c.service)).size !== input.systems.length) {
    throw new Error("Use one connected survey per water service.");
  }
  const { functions,access }=componentMaps(input);
  // Room observations can come from a separately transformed architecture read.
  // Never treat a family name, proximity alone or a disconnected node as a room assignment.
  const rooms=new Map((input.rooms ?? []).map(q=>[q.id,q]));
  if (rooms.size!==(input.rooms?.length ?? 0)) throw new Error("Use one verified room per load ID.");
  const surveys=input.systems.map(s => survey({...s,nodes:s.nodes.map(n=>{
    const room=rooms.get(n.id);
    if (!room) return n;
    if ((n.kind!=="fixture" && n.kind!=="equipment") || n.role==="source" ||
        (n.level!=null && n.level>0 && n.level!==room.level) ||
        (n.room?.trim() && n.room.trim()!==room.room)) {
      throw new Error("Room assignment conflicts with measured endpoint, level or room.");
    }
    return {...n,level:room.level,room:room.room};
  })},functions));
  const loads=new Set(surveys.flatMap(s=>s.root?.loads.map(q=>q.id) ?? []));
  if ([...rooms.keys()].some(id=>!loads.has(id))) throw new Error("Apply rooms to connected, identified endpoints only.");
  const { picks,partner,suppressed }=select(surveys,input);
  // A physical valve cannot independently isolate both sides of a coil.
  const devices=new Map<Branch,Device[]>();
  const owners=new Map<number,Branch>();
  const repeated=new Set<number>();
  for (const s of surveys) for (const b of s.branches) {
    const found:Device[]=[];
    for (const {node} of b.run) {
      const v=valve(node,functions.get(node.id));
      if (!v) continue;
      found.push(v);
      if (owners.has(v.id)) repeated.add(v.id);
      owners.set(v.id,b);
    }
    devices.set(b,found);
  }

  function inspect(b?:Branch) {
    const seen=b ? devices.get(b) ?? [] : [];
    const candidates=seen.filter(q => q.role==="isolation");
    const unknown=seen.filter(q => q.role==="unclear");
    const reused=seen.find(q => repeated.has(q.id) && q.role!=="other");
    const problem=!b ? "Verify the outward port on the root or a true split"
      : b.issue?.reason ?? (b.cut ? "Complete the circuit read" : b.closed ? "Only capped piping" : !b.loads.length ? "No verified load"
      : reused ? "Same valve in multiple circuits" : undefined);
    const byAccess=candidates.map(q => access.get(q.id)?.state ?? "unknown");
    const accessibility=!byAccess.length ? undefined : byAccess.includes("clear") ? "clear"
      : byAccess.every(a => a==="blocked") ? "blocked" : "unknown";
    const status=problem ? "uncertain" : candidates.length ? "existing" : unknown.length ? "uncertain" : "missing";
    const reason=problem ?? (status==="existing" ? accessibility==="blocked" ? "Existing isolation needs access correction"
      : "Isolation on this branch before its first split"
      : status==="uncertain" ? "Verify a possible valve before proposing another"
      : "No independent isolation before the next split or load");
    return {status,reason,accessibility,seen,candidates};
  }

  function pairing(p:Pick, state:ReturnType<typeof inspect>) {
    if (!isHeating(p.outlet.service)) return;
    const opposite=p.outlet.service==="heating_supply" ? "heating_return" : "heating_supply";
    const survey=surveys.find(s => s.service===opposite);
    const peer=p.branch && partner(p.branch);
    if (!peer) return { state:!survey ? "unread" : p.branch?.issue || survey.issue ? "uncertain" : "different_or_unresolved" };
    const other=inspect(peer);
    const ready=other.status==="existing" && state.status==="existing";
    return {
      state:ready ? "both_observed" : other.status==="uncertain" || state.status==="uncertain" ? "uncertain" : "incomplete",
      other:peer.outlet,otherStatus:other.status,otherAccess:other.accessibility,
      otherValveIds:other.candidates.slice(0,3).map(q => q.id),
      bothAccessible:ready ? other.accessibility==="clear" && state.accessibility==="clear" ? true
        : other.accessibility==="blocked" || state.accessibility==="blocked" ? false : undefined : undefined
    };
  }

  function describe(p:Pick) {
    const b=p.branch;
    const state=inspect(b);
    const pair=pairing(p,state);
    const status=p.purpose==="inspect" && state.status==="missing" ? "below_preference" : state.status;
    const quantity=status==="uncertain" ? null : status==="missing" ? 1 : 0;
    const total=b && counts(b);
    const suggestion=b && quantity ? suggest(b,input) : undefined;
    const all=[...state.seen].sort((u,v)=>Number(u.role==="other")-Number(v.role==="other"));
    const path=b?.path ?? [];
    return {
      ...p.outlet, purpose:p.purpose, requirement:short(p.target?.ref), status, quantity,
      reason:status==="below_preference" ? "No branch preference established for this smaller group" : state.reason,
      issue:b?.issue, access:state.accessibility, splitId:b?.splitId, pair,
      served:total ? { ...total, loadIds:b!.loads.slice(0,8).map(q=>q.id), loadCount:b!.loads.length,
        roomEvidence:rooms.size ? b!.loads.filter(q=>rooms.has(q.id)).slice(0,3).map(q=>({
          id:q.id,room:short(q.room),level:q.level,ref:short(rooms.get(q.id)?.ref)
        })) : undefined,
        levels:[...new Set(b!.loads.map(q=>q.level).filter(v=>v!==undefined))].slice(0,4) } : undefined,
      path:path.length<=16 ? path : [...path.slice(0,8),...path.slice(-8)], pathOmitted:path.length>16 ? path.length-16 : undefined,
      valveIds:state.candidates.slice(0,6).map(q => q.id), valveCount:state.candidates.length,
      observations:all.slice(0,3).map(q => ({
        ...q, ref:short(q.ref), access:access.get(q.id)?.state, accessRef:short(access.get(q.id)?.ref)
      })),
      observationsOmitted:all.length>3 ? all.length-3 : undefined,
      suggestion
    };
  }
  type Row=ReturnType<typeof describe>;
  function priority(row:Row) {
    if (row.status==="existing" && row.access==="blocked") return 0;
    if (row.status==="existing" && (!row.pair || row.pair.state==="both_observed")) return 9;
    if (row.purpose==="ahu" || row.purpose==="riser" || row.purpose==="detail") return 1;
    if (row.purpose==="major" || row.purpose==="multi_room" || (row.served?.rooms ?? 0)>1) return 2;
    return row.status==="uncertain" ? 3 : 4;
  }
  const rows=picks.map(describe).sort((a,b)=>priority(a)-priority(b) || key(a).localeCompare(key(b)));
  const offset=input.offset ?? 0;
  const visible=rows.slice(offset,offset+10);
  const count=(s:string)=>rows.filter(r=>r.status===s).length;
  const sides=rows.filter(r=>r.pair);
  const pairs=new Set(sides.filter(r=>r.pair?.other).map(r=>[key(r),key(r.pair!.other!)].sort().join("+")));
  const paired=new Set(sides.filter(r=>r.pair?.state==="both_observed").map(r=>[key(r),key(r.pair!.other!)].sort().join("+")));
  const systems=surveys.map(s=>({
    service:s.service, feed:s.root?.outlet, issue:s.issue, ignoredNodes:s.ignoredNodes,
    measuredLoads:s.root?.loads.length ?? 0,
    unclassifiedLegs:s.branches.filter(b=>b.issue && !b.children.length).length,
    cappedOnly:s.root?.closed || undefined, truncated:s.root?.cut || undefined
  }));
  const needsContext=systems.filter(s=>s.issue||s.truncated||s.unclassifiedLegs);
  const result=() => ({
    summary:{
      candidates:rows.length, existing:count("existing"), missing:count("missing"), uncertain:count("uncertain"),
      belowPreference:count("below_preference"), proposedQuantity:count("missing"),
      inaccessible:rows.filter(r=>r.status==="existing" && r.access==="blocked").length,
      accessUnknown:rows.filter(r=>r.status==="existing" && r.access==="unknown").length,
      matchedHeatingGroups:pairs.size,bothValvedGroups:paired.size,
      unmatchedHeatingSides:sides.filter(r=>!r.pair?.other).length,
      unresolvedSystems:systems.filter(s=>s.issue || s.truncated).length,
      selectedCountComplete:!needsContext.length && !systems.some(s=>s.ignoredNodes) && rows.length>0 && count("uncertain")===0 && !input.focus && sides.every(s=>s.pair?.other),
      suppressedGroups:suppressed.length, focused:!!input.focus
    },
    systems,branches:visible,offset,nextOffset:offset+visible.length<rows.length ? offset+visible.length : undefined,
    followUp:!needsContext.length?undefined:[
      "The proposed quantity covers confirmed missing cases only. Close survey limits and system transitions first. Keep physical continuity and schematic service separate.",
      needsContext.some(s=>isHeating(s.service))?
        "For verified diagrammatic heating use pipe_drops to inspect local downturns, then both pipe_branch walks plus pipe_coils with pipe_endpoints to review intended isolation groups. Never connect from proximity.":undefined,
      needsContext.some(s=>s.service==="cold"||s.service==="hot")?
        "For disconnected domestic fixtures use each cold or hot pipe_branch walk with pipe_fixtures then pipe_endpoints. Check cold-only loads, separate downstream valves, linked fixtures and internal gaps.":undefined
    ].filter(Boolean),
    nestedExamples:suppressed.slice(0,4).map(b=>b.outlet),
    scope:"Design preferences only. Counts cover selected branches before the next split. Resolve incomplete systems, owner scope, pairs, nested alternatives, clearances and physical access before editing."
  });
  while (visible.length>1 && Buffer.byteLength(JSON.stringify(result()))>21000) visible.pop();
  return result();
}

export const isolationStudy = {
  single:true,
  note:"Inspect one verified feed per water service. Select the port toward loads, opposite fluid flow on recirculation and heating return. Pair heating sides by equipment IDs. Supply rooms only from verified endpoint assignments. Cite exact major, floor takeoff or equipment detail requirements via targets. Use focus for individual outward ports, offset for ten ranked results. Internal feet and clearances in inches.",
  input:isolationInput,
  calculate:evaluateIsolation
};

export function guidance(request:string):string {
  const text=request.toLowerCase().replace(/[-_/]/g," ");
  if (/\b(?:schedules?|rename|retag|relabel)\b/.test(text) && !/\b(?:missing|isolate|branch|placement|access|layout)\b/.test(text)) return "";
  if (/\b(?:control|balancing|relief|check|mixing|reducing|zone) valves?\b/.test(text) && !/\b(?:isolation|isolating|shut ?off|isolate)\b/.test(text)) return "";
  if (!/\b(?:isolation|isolat(?:e|ing)|shut ?off|sectionaliz(?:e|ing)|valves?)\b/.test(text)) return "";
  if (!/\b(?:domestic|hot water|cold water|heating water|hydronic|recirc(?:ulation)?|piping|pipes?|vavs?|ahus?|risers?|water mains?|water branches|isolation valves?|shut ?off valves?)\b/.test(text)) return "";
  if (!/\b(?:check|verify|review|audit|assess|missing|need|where|propose|provide|install|add|find|plan|trace|isolate|lay out|layout|every|each|all)\b/.test(text)) return "";
  if (/\b(?:medical gas|fire protection|smoke|dampers?|sprinkler|oxygen|refrigerant)\b/.test(text) && !/\b(?:domestic|hydronic|heating water)\b/.test(text)) return "";
  return "For branch isolation use operator_survey_design pipe_devices and pipe_branch (service, anchor_id, port_id, page). Read every page. Send retained readOperationId or ordered readOperationIds to operator_design_study pipe_isolation. Verify the root port toward loads for each cold, hot, recirculation, heating supply and heating return network. Check floor riser takeoffs, major forks, groups of two or more fixtures especially across rooms, AHUs on both sides and groups of three or more VAVs. Use rooms for verified endpoint room keys and model levels. Use targets with cited project evidence, including detail exceptions for one fixture. Use focus for exact fork ports. Check valves before the next split, exclude ordinary controls and checks, and verify physical access separately. For diagrammatic coil piping start with pipe_drops, then inspect provisional groups using both branch walks and pipe_coils with pipe_endpoints. Check cold-only loads with pipe_fixtures. Do not draw connections from proximity. For positioning, use inline_examples with a verified shutoff type. Compare actual body and handle orientation with inline_fit using installed examples and optional mate. Roll is relative to each example. A matching connector class may correspond to a different service. Test both members of a pair together, including tag references and actual overhead solids. Verify access_path through relevant links.";
}
