/** Resolve ONE measured assembly. Keys are scoped to the source instance.
 * Coordinates are inches in the face frame. A component is not necessarily
 * a plate. An outlet behind the unit may serve an entirely different room.
 * This is a design inventory, never a count of confirmed electrical feeds.
 */
type Side = "front" | "back" | "unknown";
type Source = "normal" | "critical" | "emergency" | "unknown";
type Kind = "contact" | "single" | "duplex" | "quad" | "unresolved";
interface Part {
  key: string;
  side: Side;
  room: string | null;
  kind: Kind;
  source: Source;
  x: number;
  depth: number;
  z: number;
  parent?: string;
  pattern?: string;
}
interface Pitch {
  key: string;
  axis: "vertical" | "horizontal";
  spacing: number;
  tolerance: number;
}
export interface AssemblyOutlets {
  room: string;
  selectedType?: string;
  requestedType?: string;
  patterns: readonly Pitch[];
  parts: readonly Part[];
}
type Issue = "unlocated" | "wrong-room" | "unidentified" | "no-template" | "ambiguous"
  | "unpaired" | "conflicting-source" | "inconsistent-children" | "overlap";
type Plate = {
  indices: number[];
  side: "front" | "back";
  kind: "single" | "duplex" | "quad";
  source: Source;
  room: string;
  center: number[];
  inferred: boolean;
};
const sockets = {single:1, duplex:2, quad:4} as const;
function source(parts: Part[]) {
  const seen = new Set(parts.map(q => q.source).filter(s => s !== "unknown"));
  return seen.size > 1 ? null : seen.values().next().value ?? "unknown";
}

function spaced(a: Part, b: Part, rule: Pitch) {
  const dx = Math.abs(a.x-b.x), dz = Math.abs(a.z-b.z);
  const [along,cross] = rule.axis === "vertical" ? [dz,dx] : [dx,dz];
  return Math.hypot(along-rule.spacing,cross,a.depth-b.depth) <= rule.tolerance + 1e-7;
}

export function assemblyOutlets({room,parts,patterns,requestedType,selectedType}: AssemblyOutlets) {
  const rules = new Map(patterns.map(p => [p.key,p]));
  const index = new Map(parts.map((p,i)=>[p.key,i]));
  if (rules.size !== patterns.length || index.size !== parts.length)
    throw Error("Use distinct pattern and physical member keys");
  for (const rule of patterns) {
    if (rule.spacing <= 0 || rule.tolerance < 0 || rule.tolerance >= rule.spacing/2)
      throw Error("Supply measured pitch and a tolerance below half the pitch");
  }
  const held: {index:number, reason:Issue}[] = [];
  const plates: Plate[] = [];
  const kids = new Map<number,number[]>();
  const loose: number[] = [];
  function hold(indices: number[],reason:Issue) {
    for (const i of indices) held.push({index:i,reason});
  }
  for (const [i,p] of parts.entries()) {
    if (p.pattern && (p.kind!=="contact" || p.parent || !rules.has(p.pattern)))
      throw Error("Patterns are for independent contact components only");
    if (!p.parent) continue;
    const j = index.get(p.parent);
    if (p.kind!=="contact" || j===undefined || parts[j]!.parent || parts[j]!.kind==="contact")
      throw Error("Supply the enclosing receptacle exactly once, without cycles");
    kids.set(j, [...(kids.get(j) ?? []),i]);
  }
  function add(i:number,indices:number[],inferred:boolean) {
    const a = parts[i]!;
    const kind = inferred ? "duplex" : a.kind;
    if (!a.room || a.side==="unknown") return hold(indices,"unlocated");
    if (a.side==="front" ? a.room!==room : a.room===room) return hold(indices,"wrong-room");
    if (kind==="unresolved" || kind==="contact") return hold(indices,"unidentified");
    const members=indices.map(k=>parts[k]!);
    const power=source(members);
    if (!power) return hold(indices,"conflicting-source");
    if (!inferred && members.length>1 && (members.length-1 !== sockets[kind] ||
        members.some(b => b.room!==a.room || b.side!==a.side)))
      return hold(indices,"inconsistent-children");
    const center = (["x","depth","z"] as const).map(axis=>inferred
      ? members.reduce((n,p)=>n+p[axis],0)/members.length : a[axis]);
    plates.push({indices,side:a.side,room:a.room,kind,source:power,center,inferred});
  }
  for (const [i,p] of parts.entries()) {
    if (p.parent) continue;
    if (p.kind!=="contact") add(i,[i,...(kids.get(i)??[])],false);
    else if (!p.room || p.side==="unknown") hold([i],"unlocated");
    else if (!p.pattern) hold([i],"no-template");
    else loose.push(i);
  }
  // Only isolated two-member components are defensible. A greedy nearest
  // match would silently pair a run of three or four from one arbitrary end.
  const neighbors = new Map<number,number[]>();
  for (const i of loose) {
    const a=parts[i]!;
    const rule=rules.get(a.pattern!)!;
    neighbors.set(i,loose.filter(j=>{
      const b=parts[j]!;
      return i!==j && a.pattern===b.pattern && a.room===b.room && a.side===b.side && spaced(a,b,rule);
    }));
  }
  for (const i of loose) {
    const next=neighbors.get(i)!;
    if (!next.length) hold([i],"unpaired");
    else if (next.length!==1 || neighbors.get(next[0]!)!.length!==1) hold([i],"ambiguous");
    else if (next[0]!>i) add(i,[i,next[0]!],true);
  }
  // Independent plates at the very same location are conflicting evidence,
  // not additional usable faces. Opposing faces are intentionally separate.
  const usable = plates.filter((q,i)=>{
    const overlap=plates.some((r,j)=>i!==j && q.side===r.side &&
      q.center.every((x,k)=>Math.abs(x-r.center[k]!)<=0.01));
    if (overlap) hold(q.indices,"overlap");
    return !overlap;
  });
  const front=usable.filter(p=>p.side==="front");
  const grouped=(k:Source)=>front.filter(p=>p.source===k).length;
  return {
    typeReview: !requestedType ? "no-request" : !selectedType ? "unconfirmed" :
      selectedType===requestedType ? "same" : "different",
    front: {
      plates:front.length, positions:front.reduce((n,p)=>n+sockets[p.kind],0),
      inferred:front.filter(p=>p.inferred).length,
      sources:{normal:grouped("normal"),critical:grouped("critical"),emergency:grouped("emergency"),unknown:grouped("unknown")}
    },
    plates: usable, held: held.sort((a,b)=>a.index-b.index)
  };
}
