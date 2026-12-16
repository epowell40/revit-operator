import { compare, page, requireUnique } from "./output.js";
import type { TraceInput } from "./schema.js";

type Node = TraceInput["nodes"][number];
type Port = Node["ports"][number];
type Link = { to:Node; here:Port; there:Port };
type Unit = {
  node:Node;
  issues:Set<string>;
  outlets:Node[];
  seen:Set<Port>;
  upstream:boolean;
};
type Observation = { unit?:string; reason?:string; issues:string[]; route?:string[] };

function distinct(values:Iterable<string>) {
  return [...new Set(values)].sort(compare);
}

// A multi-port diffuser, unspecified equipment, or a multi-stream family
// cannot be treated as a duct. Never join circuits using one shared owner ID.
function passage(n:Node) {
  return (n.kind==="path" || (n.kind==="outlet" && n.ports.length===1))
    && n.ports.length>0 && n.ports.every(p=>p[0]==="supply");
}
function direction(link:Link) {
  if(link.here[1]==="in" || link.there[1]==="out")return "conflicting direction";
  if(link.here[1]!=="out" || link.there[1]!=="in")return "unverified direction";
  return "";
}

/** Trace only existing physical supply branches. The same owner ID must be
 * reported as a peer by both inputs. Omitted, open and duplicate connections
 * are evidence gaps. A shared upstream main cannot join two terminal zones.
 */
export function trace(x:TraceInput) {
  requireUnique(x.nodes.map(n=>n.id),"duct network ID");
  const nodes=[...x.nodes].sort((a,b)=>compare(a.id,b.id));
  const byId=new Map(nodes.map(n=>[n.id,n]));
  const units=new Map<Node,Unit>();
  const outlets=nodes.filter(n=>n.kind==="outlet");
  const answers=new Map<Node,Observation>();
  const issues=new Map<Node,Set<string>>();
  const links=new Map<Node,Link[]>();
  const ports=new Map<Node,Map<string,Port[]>>();
  const traversable=new Set(nodes.filter(passage));
  const focus=x.focusOutlet ? byId.get(x.focusOutlet) : undefined;
  if(x.focusOutlet && focus?.kind!=="outlet")throw Error("focusOutlet must identify a measured outlet");
  let open=0,missing=0,ambiguous=0,oneWay=0,unknown=0,unverified=0;
  for(const n of nodes) {
    const gaps=new Set<string>();
    issues.set(n,gaps);
    links.set(n,[]);
    const index=new Map<string,Port[]>();
    ports.set(n,index);
    if(n.incomplete)gaps.add("incomplete survey");
    if(!n.ports.length)gaps.add("no measured ports");
    if(n.kind==="unit")units.set(n,{node:n,issues:new Set(),outlets:[],seen:new Set(),upstream:false});
    if(n.kind==="outlet" && n.ports.length!==1)gaps.add("check outlet ports");
    for(const p of n.ports) {
      if(p[0]==="unknown")unknown++;
      if(p[1]==="unknown"||p[1]==="both")unverified++;
      if(p[0]!=="supply")gaps.add("unverified supply service");
      const peer=p[2];
      if(peer===null){
        open++;
        gaps.add("open port");
        continue;
      }
      const list=index.get(peer)??[];
      list.push(p);
      index.set(peer,list);
    }
  }
  for(const n of nodes) {
    const gaps=issues.get(n)!;
    for(const [key,list] of ports.get(n)!) {
      const q=byId.get(key);
      if(!q){missing++;gaps.add("peer outside read");continue;}
      const back=ports.get(q)!.get(n.id);
      if(!back){oneWay++;gaps.add("one-way reference");issues.get(q)!.add("one-way reference");continue;}
      if(q===n || list.length!==1 || back.length!==1){
        ambiguous++;gaps.add("ambiguous owner pair");continue;
      }
      const here=list[0],there=back[0];
      if(here[0]!=="supply" || there[0]!=="supply"){
        gaps.add("unverified supply service");continue;
      }
      links.get(n)!.push({to:q,here,there});
      if(!traversable.has(q) && q.kind!=="unit")gaps.add("system boundary");
    }
    if(n.kind==="unit"){
      const unit=units.get(n)!;
      unit.upstream=links.get(n)!.some(p=>p.here[1]==="in"&&p.there[1]==="out");
      if(n.incomplete)unit.issues.add("incomplete survey");
      if(n.ports.some(p=>p[0]==="unknown" || (p[0]==="supply" && (p[1]==="unknown"||p[1]==="both"))))
        unit.issues.add("unverified unit port");
      if(gaps.has("one-way reference"))unit.issues.add("one-way reference");
    }
  }

  // Each connected low-side component is inspected once. Stop at every unit,
  // AHU, uncertain channel or scope boundary. Count reciprocal paths only.
  const visited=new Set<Node>();
  for(const start of traversable) {
    if(visited.has(start))continue;
    const members=[start],tips:Node[]=[],sources:{unit:Unit;edge:Link}[]=[];
    const gaps=new Set<string>();
    let degree=0;
    visited.add(start);
    for(let i=0;i<members.length;i++) {
      const n=members[i];
      if(n.kind==="outlet")tips.push(n);
      for(const reason of issues.get(n)!)gaps.add(reason);
      for(const p of links.get(n)!) {
        if(p.to.kind==="unit") {
          const unit=units.get(p.to)!;
          sources.push({unit,edge:{to:n,here:p.there,there:p.here}});
          continue;
        }
        if(!traversable.has(p.to))continue;
        degree++;
        if(!visited.has(p.to)){members.push(p.to);visited.add(p.to);}
      }
    }
    const discharges=sources.filter(s=>s.edge.here[1]==="out");
    // A main with no outlets is irrelevant to the downstream branch.
    if(!tips.length && !discharges.length)continue;
    const stop=sources.length===0?"no measured unit":
      sources.length>1?"multiple unit connections":
      !discharges.length?"unit discharge unverified":
      degree/2>=members.length?"looped path":
      !tips.length?"no outlet reached":"";
    for(const {unit,edge} of discharges) {
      unit.seen.add(edge.here);
      for(const q of gaps)unit.issues.add(q);
      if(stop)unit.issues.add(stop);
    }
    if(stop){
      for(const tip of tips)answers.set(tip,{reason:stop,issues:distinct(gaps)});
      continue;
    }
    const {unit,edge}=discharges[0];
    const parent=new Map<Node,Node>([[edge.to,unit.node]]);
    const pending=[{current:edge.to,reason:direction(edge)}];
    for(let i=0;i<pending.length;i++) {
      const {current,reason}=pending[i];
      if(reason)unit.issues.add(reason);
      if(current.kind==="outlet"){
        const observation:Observation={issues:distinct(gaps)};
        if(reason)observation.reason=reason;
        else {
          unit.outlets.push(current);
          observation.unit=unit.node.id;
        }
        if(current===focus){
          const ids=[current.id];
          let item=current;
          while(parent.has(item)){
            item=parent.get(item)!;
            ids.push(item.id);
          }
          observation.route=ids.reverse();
        }
        answers.set(current,observation);
      } else {
        for(const p of links.get(current)!) {
          if(!traversable.has(p.to) || parent.has(p.to))continue;
          parent.set(p.to,current);
          pending.push({current:p.to,reason:reason||direction(p)});
        }
      }
    }
  }

  const unitRows=[...units.values()].map(unit=>{
    const {node,issues:problems}=unit;
    const branches=node.ports.filter(p=>p[0]==="supply"&&p[1]==="out");
    if(!branches.length)problems.add("no verified discharge");
    if(branches.some(p=>!unit.seen.has(p)))problems.add("missing discharge branch");
    if(!unit.outlets.length)problems.add("no traced supply outlets");
    const status=!unit.outlets.length?"unresolved":problems.size?"partial":"traced";
    const measured=unit.outlets.length>0 && unit.outlets.every(q=>q.cfm!==undefined&&q.cfm>=0);
    const sum=measured?unit.outlets.reduce((n,r)=>n+r.cfm!,0):undefined;
    const difference=sum!==undefined&&node.cfm!==undefined&&node.cfm>=0?sum-node.cfm:undefined;
    const flow=difference===undefined?"unknown":status!=="traced"?"incomplete":
      Math.abs(difference)<=(x.toleranceCfm??.5)?"match":"mismatch";
    const rooms=distinct(unit.outlets.flatMap(q=>q.room?[q.room]:[]));
    const unlocated=unit.outlets.filter(q=>!q.room).length;
    return {
      unit:node.id,mark:node.mark,controlRoom:node.controlRoom,status,
      inlet:unit.upstream?"linked":"unverified",
      outlets:unit.outlets.length,rooms:rooms.slice(0,24),
      ...(rooms.length>24?{moreRooms:rooms.length-24}:{}),
      ...(unlocated?{unlocated}:{}),
      ...(node.controlRoom?{outletInControlRoom:rooms.includes(node.controlRoom)?true:
        (unlocated||status!=="traced")?null:false}:{}),
      unitCfm:node.cfm,outletCfm:sum,differenceCfm:difference,flow,
      ...(problems.size?{issues:distinct(problems)}:{})
    };
  });
  const deviceRows=outlets.map(n=>{
    const a=answers.get(n);
    const found=a?.unit?units.get(byId.get(a.unit)!) : undefined;
    const problems=distinct([...(a?.issues??issues.get(n)!),...(found?.issues??[])]);
    return {
      outlet:n.id,room:n.room,cfm:n.cfm,unit:a?.unit,
      status:a?.unit?problems.length?"partial":"traced":"unresolved",
      ...(a?.reason?{reason:a.reason}:{}),
      ...(problems.length?{issues:problems}:{}),
      ...(a?.route?{path:a.route.slice(0,40),...(a.route.length>40?{morePathNodes:a.route.length-40}:{})}:{})
    };
  });
  const stats={
    units:unitRows.length,outlets:deviceRows.length,
    outletPaths:deviceRows.filter(r=>r.unit).length,
    unresolvedOutlets:deviceRows.filter(r=>!r.unit).length,
    tracedUnits:unitRows.filter(r=>r.status==="traced").length,
    partialUnits:unitRows.filter(r=>r.status==="partial").length,
    unresolvedUnits:unitRows.filter(r=>r.status==="unresolved").length,
    matchedFlows:unitRows.filter(r=>r.flow==="match").length,
    mismatchedFlows:unitRows.filter(r=>r.flow==="mismatch").length,
    boundaries:nodes.filter(n=>n.kind==="boundary").length,
    openPorts:open,missingPeers:missing,ambiguousRefs:ambiguous,oneWayRefs:oneWay,
    unknownServicePorts:unknown,unverifiedDirectionPorts:unverified
  };
  const records=focus?deviceRows.filter(r=>r.outlet===focus.id):[...unitRows,...deviceRows];
  return page({
    stats,verify:"Observed physical branches only. Inlets do not establish upstream service. Check exclusions, open ends, uncertain rooms and controls separately. A matching sum does not confirm design airflow."
  },records,x.offset,x.limit);
}
