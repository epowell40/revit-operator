/** Count usable plug positions in one complete group of workstations.
 * This is an inventory bound. It cannot infer load, branch, rating, cable
 * path, furniture distribution, or permission to install anything.
 */
type Tier = "equipment" | "access";
type Feed = "normal" | "emergency";
interface Need {
  key:string;
  tier:Tier;
  plugs:number|null;
  estimate:boolean;
  required?:Feed;
}
interface Outlet {
  key:string;
  tier:Tier|"unspecified";
  kind:"duplex"|"quad"|"scheduled"|"feed"|"data";
  positions?:number;
  reserved:number;
  state:"present"|"layout"|"unknown";
  source:Feed|"unknown";
}
interface Path {
  need:string;
  outlet:string;
  lengthFt:number;
  limitFt?:number;
  complete:boolean;
}
export interface StationCapacity {
  needs:readonly Need[];
  outlets:readonly Outlet[];
  paths:readonly Path[];
}

function positions(o:Outlet) {
  if((o.kind==="scheduled")!==(o.positions!==undefined))
    throw Error("Only a scheduled outlet requires an explicit position count");
  const n=o.kind==="duplex"?2:o.kind==="quad"?4:o.kind==="scheduled"?o.positions!:0;
  if(!Number.isInteger(n)||n<0||n>32||!Number.isInteger(o.reserved)||o.reserved<0||o.reserved>n)
    throw Error("Check outlet positions and reservations");
  return o.tier==="unspecified"||o.state==="unknown"?0:n-o.reserved;
}

function index(group: readonly {key:string}[]) {
  const byKey=new Map(group.map((row,i)=>[row.key,i]));
  if(byKey.size!==group.length)throw Error("Use each physical identity once");
  return byKey;
}

/**
 * Bipartite flow with integer residual capacities. Later needs may reroute
 * earlier ones to another qualified outlet but cannot take away their count.
 * A row can represent several independent plugs. Use a dedicated reservation
 * for inseparable, exclusive or incompatible connections.
 */
function allocate(needs:readonly Need[], supply:readonly number[], edges:number[][], includeEstimates:boolean, seed?:number[][]) {
  const assigned=needs.map(()=>supply.map(()=>0));
  const left=supply.slice();
  if(seed)for(const entry of seed) {
    const i=entry[0]!, j=entry[1]!, n=entry[2]!;
    assigned[i]![j]=n;
    left[j] = left[j]! - n;
  }
  function add(i:number,visited:Set<number>,seen:Set<number>):boolean {
    if(visited.has(i))return false;
    visited.add(i);
    for(const j of edges[i]!) {
      if(seen.has(j))continue;
      if(left[j]!>0) {
        left[j] = left[j]! - 1;
        assigned[i]![j] = assigned[i]![j]! + 1;
        return true;
      }
    }
    for(const j of edges[i]!) {
      if(seen.has(j))continue;
      seen.add(j);
      for(let k=0;k<needs.length;k++) {
        if(assigned[k]![j]!>0&&add(k,visited,seen)) {
          assigned[k]![j] = assigned[k]![j]! - 1;
          assigned[i]![j] = assigned[i]![j]! + 1;
          return true;
        }
      }
    }
    return false;
  }
  const priority=needs.map((_,i)=>i).sort((a,b)=>
    Number(needs[a]!.estimate)-Number(needs[b]!.estimate)||edges[a]!.length-edges[b]!.length||a-b);
  for(const i of priority) {
    const need=needs[i]!;
    if(need.plugs===null||(!includeEstimates&&need.estimate))continue;
    const existing=assigned[i]!.reduce((a,b)=>a+b,0);
    for(let n=existing;n<need.plugs;n++)if(!add(i,new Set(),new Set()))break;
  }
  const links=assigned.flatMap((row,i)=>row.flatMap((v,j)=>v?[[i,j,v]]:[]));
  return {counts:assigned.map(r=>r.reduce((a,b)=>a+b,0)),links};
}

export function stationCapacity({needs,outlets,paths}:StationCapacity) {
  const targets=index(needs), sources=index(outlets);
  const eligible=outlets.map(positions);
  const evidence=needs.map(()=>[] as number[]), possible=needs.map(()=>[] as number[]);
  const seen=new Set<number>();
  for(const n of needs) {
    if(n.plugs!==null && (!Number.isSafeInteger(n.plugs)||n.plugs<1||n.plugs>32))
      throw Error("Specify a positive number of independent plugs or null");
  }
  for(const edge of paths.slice().sort((a,b)=>Number(b.complete)-Number(a.complete)||a.lengthFt-b.lengthFt)) {
    const i=targets.get(edge.need), j=sources.get(edge.outlet);
    if(i===undefined||j===undefined)throw Error("Unknown endpoint on a route");
    const id=i*outlets.length+j;
    if(seen.has(id))throw Error("Choose a single route per pair");
    seen.add(id);
    if(!Number.isFinite(edge.lengthFt)||edge.lengthFt<0||
       (edge.limitFt!==undefined&&(!Number.isFinite(edge.limitFt)||edge.limitFt<=0)))
      throw Error("Check route and usable cord lengths");
    const o=outlets[j]!, n=needs[i]!;
    if(!eligible[j]||o.tier!==n.tier||(n.required&&o.source!==n.required)||
       (edge.limitFt!==undefined&&edge.lengthFt>edge.limitFt))continue;
    possible[i]!.push(j);
    if(o.state==="present"&&edge.complete&&edge.limitFt!==undefined)evidence[i]!.push(j);
  }
  // Prefer a single outlet or one stated supply where the routes allow it.
  // These are only tie breaks. The count remains an upper bound and may
  // still require an unconfirmed combination of supplies.
  function rank(set:number[][]) {
    for(const [i,row] of set.entries()) {
      const qty=needs[i]!.plugs??0;
      const available=new Map<string,number>();
      for(const j of row){
        const source=outlets[j]!.source;
        available.set(source,(available.get(source)??0)+eligible[j]!);
      }
      const first=row.find(j=>outlets[j]!.source!=="unknown" && available.get(outlets[j]!.source)!>=qty);
      function score(j:number){
        if(eligible[j]!>=qty)return 0;
        return first!==undefined&&outlets[j]!.source===outlets[first]!.source ? 1:2;
      }
      row.sort((a,b)=>score(a)-score(b));
    }
    return set;
  }
  const measured=allocate(needs,eligible,rank(evidence),false);
  const potential=allocate(needs,eligible,rank(possible),true,measured.links);
  function mixed(links:number[][]) {
    const groups=needs.map(()=>new Set<string>());
    for(const link of links)groups[link[0]!]!.add(outlets[link[1]!]!.source);
    return groups.flatMap((s,i)=>s.size>1?[i]:[]);
  }
  const known=needs.reduce((sum,n)=>sum+(n.estimate?0:n.plugs??0),0);
  const assumed=needs.reduce((sum,n)=>sum+(n.estimate?(n.plugs??0):0),0);
  const total=(r:number[])=>r.reduce((sum,n)=>sum+n,0);
  return {
    known,assumed,unknown:needs.flatMap((n,i)=>n.plugs===null?[i]:[]),
    measured:total(measured.counts),potential:total(potential.counts),
    remaining:needs.map((v,i)=>v.plugs===null?null:v.plugs-potential.counts[i]!),
    measuredLinks:measured.links,possibleLinks:potential.links,
    measuredMixed:mixed(measured.links),possibleMixed:mixed(potential.links),
    excluded:eligible.flatMap((n,j)=>n===0?[j]:[]),
    review:"Separate alternatives. Review multiple or unknown sources, actual cords, distribution, compatibility and electrical capacity."
  };
}
