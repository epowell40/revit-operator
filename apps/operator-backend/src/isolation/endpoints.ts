import { z } from "zod";
import { load, serviceMismatch, valve, wrongDirection } from "./functions.js";
import { point, survey, type Branch } from "./network.js";
import { isolationInput, isHeating, type Circuit, type PipeNode, type PipePort, type Service } from "./schema.js";

const id = z.int().positive();
const ref = z.string().trim().min(1).max(160);
const feet = z.number().min(-1e7).max(1e7);
const limit = z.number().positive().max(100);
const system = isolationInput.shape.systems.element;
const node = system.shape.nodes.element;
const outside = z.strictObject({
  service:system.shape.service.or(z.literal("unknown")), id, port:z.int().nonnegative(), level:id, pointFt:z.tuple([feet,feet,feet])
});

export const pipeEndpointsInput = z.strictObject({
  systems:z.array(system).min(1).max(2).describe("Branch walks selected toward loads. Use heating supply AND return. For domestic water use cold or hot separately, or both for paired fixtures."),
  endpoints:z.array(node).max(192).describe("Physical equipment or fixture candidates from the same source and phase. Preserve every competing port and peer."),
  scope:z.strictObject({
    source:z.int().nonnegative(),phase:id,level:id,bandFt:z.tuple([feet,feet]),complete:z.boolean(),ref
  }).describe("True only with verified water services and complete candidate endpoints AND competing open ends in this level and elevation band. Include competitors outside the selected runs."),
  tolerance:z.strictObject({planFt:limit,verticalFt:limit,ref})
    .describe("Explicit project screening tolerances from an open pipe end to the actual equipment port. Cite their basis."),
  outside:z.array(outside).max(512).optional().describe("Other open pipe or component ends. Unknown service competes on both sides. They compete but can never create a match."),
  pairedDrops:z.strictObject({ref,maxSeparationFt:limit,breakWithinIn:z.number().positive().max(12)})
    .optional().describe("Only for documented projects where two heating pipes drop near the coil without connecting. Supply a maximum spacing for the pair and a separate short-gap threshold for possible pipe breaks. No hydraulic credit."),
  rooms:isolationInput.shape.rooms,
  criteria:isolationInput.shape.criteria,
  breakWithinIn:z.number().positive().max(12).optional().describe("Optional domestic or general screen for nearby mid-run breaks, in inches. Use the pairedDrops value instead if present."),
  offset:z.int().nonnegative().max(192).optional()
});

export type PipeEndpointsInput = z.infer<typeof pipeEndpointsInput>;
type Location = {id:number;port:number;service:Service;xyz:number[]};
type End = Omit<Location,"service"> & {service:Service|"unknown";branch?:Branch; competitors:number};
type Socket = Location & {owner:PipeNode; suitable:boolean; ends:End[]};
type Group = {owners:number[];branch:Branch};
const address=(id:number,port:number)=>id+"/"+port;

function classification(p:PipePort):Service|undefined {
  switch (p.system?.toLowerCase().replace(/[^a-z]/g,"")) {
    case "supplyhydronic": case "hydronicsupply": case "heatingsupply": return "heating_supply";
    case "returnhydronic": case "hydronicreturn": case "heatingreturn": return "heating_return";
    case "domesticcoldwater": case "cold": return "cold";
    case "domestichotwater": case "hot": return "hot";
  }
}

function foreign(n:PipeNode, service:Service) {
  // Hydronic classification alone also covers chilled water. A domestic hot
  // connector may be a recirculation takeoff. Preserve the project type check.
  const name=(n.system ?? "").toUpperCase().replace(/[^A-Z0-9]+/g," ");
  return isHeating(service)
    ? /\b(?:CHILLED|CONDENSER|CHWS?|CHWR|CHS|CHR|GLYCOL)\b/.test(name)
    : /\b(?:HWR|DHWR|RECIRC[A-Z]*|HOT WATER RETURN)\b/.test(name);
}

function gap(a:{xyz:number[]},b:{xyz:number[]}) {
  return {planFt:Math.hypot(a.xyz[0]-b.xyz[0],a.xyz[1]-b.xyz[1]),verticalFt:Math.abs(a.xyz[2]-b.xyz[2])};
}

function branches(b:Branch,paired:Map<Branch,number>,out:Group[]):number[]|undefined {
  const owner=paired.get(b);
  if (owner!==undefined) {
    out.push({owners:[owner],branch:b});
    return [owner];
  }
  if (!b.children.length) return;
  const children=b.children.map(a=>branches(a,paired,out));
  if (children.some(a=>!a)) return;
  const owners=children.flatMap(a=>a!).sort((a,b)=>a-b);
  out.push({owners,branch:b});
  return owners;
}

function groupings(roots:(Branch|undefined)[], paired:Map<Branch,number>, roles:Map<number,string>, rooms:Map<number,string>, review=false, criteria?:PipeEndpointsInput["criteria"]) {
  const groups=roots.map(root=>{
    const entries:Group[]=[];
    if (root) branches(root,paired,entries);
    return new Map(entries.map(q=>[q.owners.join("/"),q]));
  });
  const matches=[];
  function leg(b:Branch) {
    const observedIsolationIds=b.run.filter(r=>valve(r.node)?.role==="isolation").slice(0,4).map(r=>r.node.id);
    const uncertain=b.run.some(r=>valve(r.node)?.role==="unclear");
    const spans=b.run.filter(r=>r.node.kind==="pipe" && r.node.lengthFt && r.node.lengthFt>0)
      .map(r=>({id:r.node.id,inches:r.node.lengthFt!*12})).sort((a,b)=>b.inches-a.inches);
    // A separately valved leg does not isolate the common branch. Preserve
    // both observations before considering a redundant upstream shutoff.
    function covered(child:Branch):boolean {
      return child.run.some(r=>valve(r.node)?.role==="isolation") ||
        child.children.length>0 && child.children.every(covered);
    }
    const protectedLegs=b.children.filter(covered).length;
    const allProtected=b.children.length>0 && protectedLegs===b.children.length;
    const need=criteria ? criteria.upstreamClearanceIn+criteria.valveLengthIn+criteria.downstreamClearanceIn : undefined;
    const options=spans.filter(s=>need===undefined||s.inches>need+.00001);
    const assessment=observedIsolationIds.length?"observed":uncertain?"resolve_component":
      allProtected?"separate_downstream_isolation":!options.length?"no_common_span":"review_for_isolation";
    return {...b.outlet, split:b.splitId, observedIsolationIds,
      ...(review?{isolationCheck:assessment,downstreamLegs:b.children.length,individuallyCovered:protectedLegs,
        longestIn:spans[0]?.inches??0,requiredIn:need,
        inspectRunIds:assessment==="review_for_isolation"?options.slice(0,4).map(r=>r.id):undefined}:{})};
  }
  for (const [k,a] of groups[0]) {
    const b=groups[1]?.get(k) ?? (groups.length===1 ? a : undefined);
    if (!b) continue;
    const n=a.owners.length;
    const roomKeys=a.owners.map(i=>rooms.get(i)).filter(Boolean);
    const roomCount=new Set(roomKeys).size;
    const all=(role:string)=>a.owners.every(i=>roles.get(i)===role);
    const reason=all("ahu") && n===1 ? "ahu" : all("vav") && n>=3 ? "vav_group"
      : all("fixture") && n>=2 ? roomCount>1 ? "multi_room" : "fixtures" : undefined;
    if (reason) matches.push({reason,owners:a.owners,roomCount,unknownRoom:n-roomKeys.length,legs:groups.length===1?[leg(a.branch)]:[leg(a.branch),leg(b.branch)]});
  }
  // Never stack requests along a serial run. Keep independent substantial forks.
  const selected:typeof matches=[];
  matches.sort((a,b)=>b.owners.length-a.owners.length || a.owners[0]-b.owners[0]);
  for (const q of matches) {
    if (selected.some(row=>q.owners.some(id=>row.owners.includes(id)))) continue;
    const nested=matches.filter(r=>r!==q && r.owners.every(id=>q.owners.includes(id)));
    if (nested.some(a=>nested.some(b=>!a.owners.some(id=>b.owners.includes(id))))) continue;
    selected.push(q);
  }
  return {count:selected.length, suppressed:matches.length-selected.length,
    examples:selected.slice(0,6).map(({owners,...q})=>({...q,ownerCount:owners.length,ownerIds:owners.slice(0,12)}))};
}

type OpenStop=Location & {kind:PipeNode["kind"];neutral:boolean};
type Walk={service:Service;root?:Branch;ignoredNodes:number};

// Inventory refs describe individual ports. The walks independently witness a
// route from each chosen cut. Neither the cuts nor the equipment duties are
// authenticated here. Never propagate a load across a nearby open pair.
function heatingReview(input:PipeEndpointsInput, walks:Walk[], complete:boolean,
                       stops:OpenStop[], ends:End[], measured:Set<number>) {
  const {scope,endpoints}=input;
  const [lo,hi]=scope.bandFt;
  const sides=["heating_supply","heating_return"] as const;
  const paired=new Map<number,PipePort[]>();
  const open=new Set(ends.map(e=>address(e.id,e.port)));
  const claims=new Set<string>();
  const conflicts=new Set<string>();
  for(const n of endpoints)for(const p of n.ports)for(const ref of p.refs){
    const id=address(ref.id,ref.port);
    if(open.has(id) || claims.has(id))conflicts.add(id);
    claims.add(id);
  }
  const inBand=(p:PipePort)=>!p.incomplete && !!point(p) && p.z!>=lo && p.z!<hi;
  for(const n of endpoints){
    if(n.level!==scope.level || n.incomplete || !load(sides[0],n) || foreign(n,sides[0]) ||
        n.ports.some(p=>p.incomplete || !classification(p)&&p.refs.length))continue;
    const ports=sides.map(s=>n.ports.filter(p=>classification(p)===s));
    if(ports.some((ps,i)=>ps.length!==1 || !inBand(ps[0]) || ps[0].refs.length>1 ||
        ps[0].refs.some(r=>r.id===n.id || conflicts.has(address(r.id,r.port))) ||
        ps[0].direction?.trim().toLowerCase()!==(i?"out":"in")))continue;
    paired.set(n.id,ports.map(ps=>ps[0]));
  }
  const ids=[...paired.keys()].sort((a,b)=>a-b);
  const bothRefs=ids.filter(id=>paired.get(id)!.every(p=>p.refs.length===1));
  const sideIds=sides.map((service,i)=>{
    const c=input.systems.find(s=>s.service===service)!;
    const walk=walks.find(w=>w.service===service)!;
    if(!complete || !paired.size || !walk.root || walk.ignoredNodes)return;
    const nodes=new Map(c.nodes.map(n=>[n.id,n]));
    const seen=new Set(walk.root.loads.map(n=>n.id));
    for(const n of c.nodes){
      const device=n.kind==="equipment" || n.kind==="fixture";
      if(device && n.id!==c.feed?.id){
        const p=paired.get(n.id)?.[i], q=n.ports.find(q=>q.id===p?.id);
        if(!seen.has(n.id) || !p || !q || !p.refs.length || n.level!==scope.level ||
            classification(q)!==service || foreign(n,service) || !inBand(q) ||
            q.refs.length!==1 || p.direction!==q.direction || p.refs[0].id!==q.refs[0].id || p.refs[0].port!==q.refs[0].port ||
            p.x!==q.x || p.y!==q.y || p.z!==q.z)return;
        continue;
      }
      for(const p of n.ports){
        if(n.id===c.feed?.id && p.id!==c.feed.port)continue;
        for(const link of p.refs){
          const q=nodes.get(link.id)?.ports.find(q=>q.id===link.port);
          if(!q || !inBand(p) || !inBand(q) || Math.hypot(p.x!-q.x!,p.y!-q.y!,p.z!-q.z!)>.0001)return;
        }
      }
    }
    // The inventory must not claim a peer inside a measured run that
    // the corresponding walk failed to reach, even on just one service.
    for(const [id,ports] of paired){
      const ref=ports[i].refs[0];
      if(ref && measured.has(ref.id) && !seen.has(id))return;
    }
    return seen;
  });
  const [supply,back]=sideIds;
  const count=(items:number[])=>({count:items.length,examples:items.slice(0,4)});
  const coverage=supply && back ? {
    both:count(ids.filter(id=>supply.has(id)&&back.has(id))),
    supplyOnly:count(ids.filter(id=>supply.has(id)&&!back.has(id))),
    returnOnly:count(ids.filter(id=>!supply.has(id)&&back.has(id))),
    dualRefsNotSeen:count(bothRefs.filter(id=>!supply.has(id)&&!back.has(id)))
  } : null;

  const limit=input.pairedDrops?.breakWithinIn??input.breakWithinIn;
  const recheck=limit===undefined ? undefined : sides.map(service=>{
    const examples=stops.filter(s=>s.service===service).flatMap(p=>{
      const inches=(e:End)=>Math.hypot(p.xyz[0]-e.xyz[0],p.xyz[1]-e.xyz[1],p.xyz[2]-e.xyz[2])*12;
      const nearby=ends.filter(e=>e.id!==p.id && (e.service==="unknown" || e.service===service) && inches(e)<=limit);
      const other=nearby.filter(e=>!measured.has(e.id)).sort((a,b)=>a.id-b.id||a.port-b.port);
      if(!other.length)return [];
      return [{id:p.id,port:p.port,kind:p.kind,neutral:p.neutral,nearby:nearby.length,
        otherOpen:other.length,examples:other.slice(0,2).map(q=>({id:q.id,port:q.port,unknown:q.service==="unknown",
          distanceIn:Math.round(inches(q)*10000)/10000}))}];
    });
    // Put component stops first. The existing rigid-end screen omits
    // these by design. Never rank neighbors by distance or infer a pair.
    const rigid=(q:OpenStop["kind"])=>Number(q==="pipe" || q==="flex");
    examples.sort((a,b)=>rigid(a.kind)-rigid(b.kind)||a.id-b.id||a.port-b.port);
    return {service,count:examples.length,stops:examples.slice(0,4)};
  });
  return {screenedEquipment:ids.length,excludedInventory:endpoints.length-ids.length,
    withBothPeerRefs:bothRefs.length,selectedWalks:coverage,
    unverifiedWalks:sides.filter((_,i)=>!sideIds[i]),recheck,
    note:"Use selectedWalks for equipment corroborated by the inventory. Raw branch loads may include unresolved stops. Verify floor taps and duty. Null coverage means unresolved. Review component stops first. Nearby ends prove neither alignment nor service. Trace each far side separately from a verified connected port toward loads."};
}

export function evaluatePipeEndpoints(input:PipeEndpointsInput) {
  const {scope,tolerance,endpoints}=input;
  const [lo,hi]=scope.bandFt;
  const heating=isHeating(input.systems[0].service);
  const single=input.systems.length===1;
  const first=input.systems[0].service;
  if(single && first!=="hot" && first!=="cold")throw new Error("Single-service screens are for domestic cold or hot branches only.");
  const services:Service[]=single?[first]:heating?["heating_supply","heating_return"]:["cold","hot"];
  const circuits=services.map(s=>input.systems.find(c=>c.service===s));
  if (lo>=hi || circuits.some(q=>!q)) throw new Error("Use an ordered elevation band and one complete service pair.");
  const inBand=(p:number[])=>p[2]>=lo && p[2]<hi;
  const problems=new Set<string>();
  if (!scope.complete) problems.add("Complete the endpoint and open-end inventories before inferring service");
  if (input.pairedDrops && !heating) throw new Error("Check paired drops only on heating supply and return.");
  const ends=new Map<string,End>();
  const sockets:Socket[]=[];
  const owners=new Map<number,PipeNode>();
  const roles=new Map<number,string>();
  const rooms=new Map<number,string>();
  const measuredIds=new Set<number>();
  const stops:OpenStop[]=[];

  function trace(c:Circuit) {
    const {service,nodes,feed}=c;
    const s=survey(c,new Map());
    const byId=new Map(nodes.map(n=>[n.id,n]));
    const anchor=feed && byId.get(feed.id);
    const rootPort=anchor?.ports.find(p=>p.id===feed?.port);
    if (!s.root || !feed || !anchor || !rootPort || classification(rootPort)!==service ||
        anchor.level!==scope.level || !point(rootPort) || !inBand(point(rootPort)!)) {
      problems.add("Verify the selected service, level and exact feed port");
    }
    if (c.incomplete) problems.add("Complete the branch survey");
    const leaves=new Map<string,Branch>();
    let otherStops=0;
    for (const b of s.branches) {
      if (b.children.length || b.closed || b.loads.length) continue;
      const last=b.run.at(-1);
      if (!last || last.exit.refs.length || last.exit.incomplete || last.node.id!==b.issue?.id ||
          last.exit.id!==b.issue.port || wrongDirection(service,last.exit,true) || serviceMismatch(service,last.node,last.exit)) {
        problems.add("Resolve incomplete, crossed or ambiguous branch paths");
        continue;
      }
      const xyz=point(last.exit);
      if(heating && xyz && inBand(xyz) && last.node.level===scope.level && !foreign(last.node,service))
        stops.push({service,id:last.node.id,port:last.exit.id,kind:last.node.kind,xyz,neutral:!classification(last.exit)});
      if (last.node.kind!=="pipe" || classification(last.exit)!==service) { otherStops++; continue; }
      leaves.set(address(last.node.id,last.exit.id),b);
    }
    let tested=0;
    for (const n of nodes) {
      if (n.kind==="fixture" || n.kind==="equipment") continue;
      if (measuredIds.has(n.id)) problems.add("Reconcile shared pipe or fitting IDs across services");
      measuredIds.add(n.id);
      if (n.level!==scope.level || n.incomplete || foreign(n,service)) problems.add("Verify service type, actual level and completeness on both runs");
      for (const p of n.ports) {
        if (n===anchor && p!==rootPort) continue;
        const xyz=point(p);
        if (p.incomplete) {
          problems.add("Verify incomplete physical references or service boundaries");
          continue;
        }
        if (!xyz || !inBand(xyz)) {
          problems.add("Check all physical connector elevations and the selected band");
          continue;
        }
        if (p.refs.length) continue;
        if (n.kind!=="pipe" || classification(p)!==service) {
          // An open elbow, tail or unknown fitting in the measured graph
          // can compete for a port. Only a traced rigid end can claim it.
          ends.set(address(n.id,p.id),{service:classification(p)??"unknown",id:n.id,port:p.id,xyz,competitors:0});
          continue;
        }
        const k=address(n.id,p.id), branch=leaves.get(k);
        if (branch) tested++;
        ends.set(k,{service,id:n.id,port:p.id,xyz,branch,competitors:0});
      }
    }
    if (tested!==leaves.size) problems.add("Verify every open pipe end");
    return {root:s.root,service,feed,tested,otherStops,connectedLoads:s.root?.loads.length ?? 0,ignoredNodes:s.ignoredNodes};
  }
  const traces=circuits.map(q=>trace(q!));
  for (const e of input.outside ?? []) {
    if (e.service!=="unknown" && !services.includes(e.service)) throw new Error("Outside candidates must use the selected services.");
    if (e.level!==scope.level || !inBand(e.pointFt)) continue;
    const k=address(e.id,e.port), earlier=ends.get(k);
    if (earlier) {
      if (earlier.service!==e.service || earlier.xyz.some((v,i)=>Math.abs(v-e.pointFt[i])>1e-5)) throw new Error("Conflicting pipe end evidence.");
      continue;
    }
    if (measuredIds.has(e.id)) throw new Error("External evidence conflicts with a surveyed pipe.");
    ends.set(k,{id:e.id,port:e.port,xyz:e.pointFt,service:e.service,competitors:0});
  }

  for (const n of endpoints) {
    if (owners.has(n.id) || measuredIds.has(n.id) || !["equipment","fixture"].includes(n.kind)) {
      throw new Error("Supply each physical fixture or equipment ID once, separate from pipe IDs.");
    }
    owners.set(n.id,n);
    if (new Set(n.ports.map(p=>p.id)).size!==n.ports.length) throw new Error("Repeated endpoint connector ID.");
    if (!n.level || n.level<0) { problems.add("Verify the endpoint level assignment"); continue; }
    if (n.level!==scope.level) continue;
    if (n.incomplete) problems.add("Complete endpoint evidence. Preserve known ports as competitors");
    const role=load(services[0],n)?.kind;
    if (role) roles.set(n.id,role);
    if (n.room?.trim()) rooms.set(n.id,n.room.trim());
    for (const p of n.ports) {
      const s=classification(p);
      if (!s || !services.includes(s)) continue;
      const xyz=point(p);
      if (!xyz || p.incomplete) { problems.add("Resolve incomplete endpoint coordinates"); continue; }
      if (!inBand(xyz)) continue;
      const expected=s==="heating_return" ? "out" : "in";
      const suitable=!n.incomplete && !!role && p.direction?.trim().toLowerCase()===expected && !p.refs.length && !foreign(n,s);
      sockets.push({service:s,id:n.id,port:p.id,xyz,owner:n,suitable,ends:[]});
    }
  }
  const seenRooms=new Set<number>();
  for (const q of input.rooms ?? []) {
    const n=owners.get(q.id);
    if (!n || n.level!==q.level || q.level!==scope.level || seenRooms.has(q.id) || rooms.has(q.id) && rooms.get(q.id)!==q.room) {
      throw new Error("Use one compatible, measured room per endpoint in scope.");
    }
    rooms.set(q.id,q.room);
    seenRooms.add(q.id);
  }

  // Keep every candidate within the requested box and radius. A nearer
  // alternative does not resolve multiple choices on either side.
  const allEnds=[...ends.values()];
  const selected=allEnds.filter(e=>e.branch);
  for (const q of sockets) for (const p of allEnds) {
    if (p.service!=="unknown" && p.service!==q.service) continue;
    const d=gap(p,q);
    if (d.planFt>tolerance.planFt || d.verticalFt>tolerance.verticalFt) continue;
    q.ends.push(p);
    p.competitors++;
  }
  const paired=new Map<Branch,number>();
  const convention=input.pairedDrops;
  if (convention && input.breakWithinIn!==undefined)throw Error("Use one short-gap threshold only.");
  const limit=convention?.breakWithinIn??input.breakWithinIn;
  const isDrop=new Map<Branch,number>();
  // An orphan between a tee and a coil might look like an intentional
  // termination. Keep an independent list of nearby same-service breaks.
  const fragments=new Map<Branch,{id:number;port:number;distanceIn:number}>();
  if (limit) for (const p of selected) {
    for (const q of allEnds) {
      if (p.id===q.id || q.service!=="unknown" && p.service!==q.service) continue;
      const d=gap(p,q);
      const distanceIn=12*Math.hypot(d.planFt,d.verticalFt);
      if(distanceIn<=limit && distanceIn<(fragments.get(p.branch!)?.distanceIn??Infinity))
        fragments.set(p.branch!,{id:q.id,port:q.port,distanceIn});
    }
  }
  function drop(b:Branch) {
    const last=b.run.at(-1);
    if(!last || last.node.kind!=="pipe" || !last.node.lengthFt)return;
    const a=point(last.entry),z=point(last.exit);
    if(!a||!z)return;
    const fall=a[2]-z[2], slope=Math.hypot(a[0]-z[0],a[1]-z[1]);
    // One percent off a plumb line is a numerical screen, not a design
    // criterion. A horizontal stub or bare elbow remains provisional.
    if(fall<1e-4 || slope>fall*.01 || Math.abs(Math.hypot(fall,slope)-last.node.lengthFt)>.0001)return;
    return {fallFt:fall,xy:z.slice(0,2)};
  }
  const touched=[...new Set(sockets.filter(q=>q.ends.some(e=>e.branch)).map(q=>q.id))];
  const positions=touched.map(id=>{
    const sides=services.map(service=>{
      const ports=sockets.filter(q=>q.id===id && q.service===service);
      const q=ports.length===1 ? ports[0] : undefined;
      const p=q?.ends.length===1 ? q.ends[0] : undefined;
      const reason=!ports.length ? "no corresponding port" : !q ? "multiple equipment ports"
        : !q.suitable ? "verify unconnected port, direction and role"
        : !q.ends.length ? "no candidate pipe" : !p ? "multiple pipe ends" : !p.branch ? "outside branch"
        : p.competitors!==1 ? "multiple endpoint candidates" : undefined;
      return {
        service,port:q?.port,portCount:ports.length,reason,
        candidateEnds:ports.reduce((n,a)=>n+a.ends.length,0),candidatePorts:p?.competitors,
        pipeId:p?.id,pipePort:p?.port,fork:p?.branch?.outlet,
        gap:p && q ? gap(p,q) : undefined,
        branch:p?.branch
      };
    });
    const ready=!problems.size && sides.every(s=>!s.reason && s.branch && !fragments.has(s.branch));
    if (ready) for (const s of sides) paired.set(s.branch!,id);
    const conventionCheck=()=>{
      if(!convention)return;
      if(sides.some(s=>s.branch && fragments.has(s.branch)))return {status:"possible_break"};
      if(!ready || !["vav","ahu"].includes(roles.get(id)??""))return {status:"hold"};
      const [a,b]=sides.map(s=>drop(s.branch!));
      if(!a || !b)return {status:"check_drop_direction"};
      const separationFt=Math.hypot(a.xy[0]-b.xy[0],a.xy[1]-b.xy[1]);
      if(separationFt<1e-4 || separationFt>convention.maxSeparationFt)return {status:"check_spacing",separationFt};
      for(const s of sides)isDrop.set(s.branch!,id);
      return {status:"intended",separationFt,fallFt:[a.fallFt,b.fallFt]};
    };
    return {
      ...(convention?{drop:conventionCheck()}:{}),
      id, mark:owners.get(id)?.mark?.slice(0,48),kind:roles.get(id),room:rooms.get(id)?.slice(0,48),
      status:ready ? "provisional" : "held", sides:sides.map(({branch,...s})=>s)
    };
  }).sort((a,b)=>a.status.localeCompare(b.status)||a.id-b.id);

  // Surface a few exact stops for inspection. Never turn an adjacent fragment
  // or an unmatched outlet into a connection.
  const unresolvedEnds=selected.filter(p=>!paired.has(p.branch!))
    .sort((a,b)=>a.competitors-b.competitors || a.id-b.id || a.port-b.port)
    .slice(0,6).map(p=>({
      service:p.service,id:p.id,port:p.port,fork:p.branch!.outlet,candidatePorts:p.competitors,
      reason:p.competitors===0 ? "no endpoint inside screen"
        : p.competitors>1 ? "competing endpoint ports" : "unpaired or unresolved service",
      ownerExamples:sockets.filter(q=>q.ends.includes(p)).slice(0,3).map(q=>({id:q.id,port:q.port}))
    }));
  const complete=!problems.size;
  const offset=input.offset ?? 0;
  const visible=positions.slice(offset,offset+8);
  const publicTraces=traces.map(({root,...t})=>t);
  const heatingWalks=heating ? heatingReview(input,traces,complete,stops,allEnds,measuredIds) : undefined;
  const groups=groupings(traces.map(t=>t.root),paired,roles,rooms,!heating,input.criteria);
  const findings={
    possibleBreaks:fragments.size,
    breaks:[...fragments].slice(0,5).map(([b,q])=>({outlet:b.outlet,at:b.issue?.id,port:b.issue?.port,other:q})),
  };
  const intent=convention ? {
    ref:convention.ref, pairedOwners:isDrop.size/2,
    branches:groupings(traces.map(t=>t.root),isDrop,roles,rooms,true,input.criteria),
    ...findings,
    note:"Intended heating service only. Review both isolation legs before their first split. Do not infer a physical connection, hydraulic calculation or a requirement to reconnect an intentionally diagrammatic coil."
  } : undefined;
  const summary={
    complete,inventoryOwners:owners.size,selectedOpenEnds:selected.length,competingEnds:allEnds.length-selected.length,
    endsWithoutCandidate:selected.filter(e=>!e.competitors).length,
    endsWithMultiplePorts:selected.filter(e=>e.competitors>1).length,
    portsWithMultipleEnds:sockets.filter(q=>q.ends.some(p=>p.branch) && q.ends.length>1).length,
    touchedOwners:touched.length, provisionalPairs:single?0:paired.size/2, heldOwners:touched.length-paired.size/services.length,
    ...(single?{singleService:first,provisionalFixtures:paired.size}:{}),
    unpairedSelectedEnds:selected.length-paired.size,
    quantity:null, editsAuthorized:false
  };
  const result=()=>({
    summary,heatingWalks,intent,interruptions:!intent&&limit?findings:undefined,problems:[...problems],traces:publicTraces,groups,unresolvedEnds,positions:visible,offset,
    nextOffset:offset+visible.length<positions.length ? offset+visible.length : undefined,
    scope,tolerance,
    note:single?"Only the selected domestic service was screened. A match says nothing about other services, unmodeled fixtures or branch completeness. Use room evidence and verify the actual piping independently. No physical connections, valve counts or edits.":"Open pipe ends remain disconnected. Pairing is a preliminary service hypothesis only. Check actual coils, services, branch direction, terminal details, access and connections independently. No verified loads, valve counts or edits."
  });
  while (visible.length>1 && Buffer.byteLength(JSON.stringify(result()))>21000) visible.pop();
  return result();
}

export const pipeEndpointsStudy={
  single:true,
  note:"Explore intent at open rigid ends. Require one eligible port per selected service on the same owner. Heating requires both legs. A single domestic walk can screen cold-only fixtures or separate hot and cold branches. Supply all competing ports and external open pipe ends. No connection, valve requirement or authority to edit is inferred.",
  input:pipeEndpointsInput,
  calculate:evaluatePipeEndpoints
};

export function endpointGuidance(request:string) {
  const text=request.toLowerCase().replace(/[-_/]/g," ");
  if (!/\b(?:pipes?|piping|water|vavs?|ahus?|hydronic|heating coil|plumbing fixtures?)\b/.test(text) ||
      !/\b(?:open ends?|stub(?:s| outs?)?|unconnected|disconnected|dangling|diagrammatic|schematic drops?|paired drops?|pipe downs?|coil drops?|infer(?:red)?|likely served|provisional service|pipe endpoints?)\b/.test(text)) return "";
  return "For disconnected water runs only, use operator_design_study pipe_endpoints as a provisional sketch after pipe_isolation. Use ordered readOperationIds for both heating pipe_branch walks then the full pipe_coils survey, or cold or hot then pipe_fixtures. A single domestic branch may serve toilets or fixtures separately. Use actual fixture or equipment water ports, verified service, same source, phase, level and elevation band, plus explicit plan and vertical tolerances. For a whole heating floor with documented downward stubs start with operator_survey_design pipe_drops then operator_design_study pipe_drops. For branches use shared.pairedDrops to check both vertical stubs, pair spacing and possible breaks. Set shared.inventoryVerified (scope.complete on explicit items) true only after reading all competing owners AND open ends in the band, including outside the selected branches. If any page, link, service type, competing run or level is unresolved, keep it false. Never join by proximity, count confirmed loads or edit from this sketch.";
}
