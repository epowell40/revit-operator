import { closedEnd, load, serviceMismatch, wrongDirection, type Load } from "./functions.js";
import { key, type Circuit, type FunctionEvidence, type Outlet, type PipeNode, type PipePort } from "./schema.js";

export type Issue = { id:number; reason:string; port?:number; neighbor?:number };
type Stop = { issue?: Issue; cap?:boolean; load?: Load; links: Edge[] };
type Edge = { from:PipeNode; port:PipePort; node?:PipeNode; entry?:PipePort; next:Stop };
export type Run = { node:PipeNode; entry:PipePort; exit:PipePort };
export type Branch = {
  outlet:Outlet;
  path:number[];
  run:Run[];
  loads:Load[];
  children:Branch[];
  parent?:Branch;
  issue?:Issue;
  closed:boolean;
  riser?: "floor" | "continuation";
  cut:boolean;
  splitId?:number;
};

export type Survey = {
  service:Circuit["service"];
  root?:Branch;
  branches:Branch[];
  issue?:Issue;
  ignoredNodes:number;
};

export function point(p: PipePort): number[] | undefined {
  return p.x == null || p.y == null || p.z == null ? undefined : [p.x,p.y,p.z];
}

// Evidence of an in-line vertical continuation past an intermediate horizontal
// takeoff. A level name, a vertical elbow or a single drop is insufficient.
function levels(at: Edge, group: Branch) {
  if (!at.entry || !at.node || !["pipe","fitting"].includes(at.node.kind)) return;
  const origin = point(at.entry);
  if (!origin) return;
  const outlets = group.children.map(b => ({
    branch:b,
    at:point(at.node!.ports.find(p => p.id === b.outlet.port)!)
  }));
  const vertical = outlets.filter(({at:p}) => p && Math.hypot(p[0]-origin[0],p[1]-origin[1]) < .01
    && Math.abs(p[2]-origin[2]) > .1);
  if (vertical.length !== 1) return;
  const through = vertical[0].at!;
  for (const {branch,at:p} of outlets) {
    if (!p || (p[2]-origin[2])*(p[2]-through[2]) >= 0) continue;
    const first = branch.run.find(r => r.node.kind === "pipe");
    if (!first || !branch.loads.length || branch.loads.some(q => q.level === undefined)
        || new Set(branch.loads.map(q => q.level)).size !== 1) continue;
    const a = point(first.entry), b = point(first.exit);
    if (!a || !b || Math.abs(a[2]-b[2]) > .01 || Math.abs(a[2]-p[2]) > .1 || Math.hypot(b[0]-a[0],b[1]-a[1]) < .1) continue;
    branch.riser = "floor";
    vertical[0].branch.riser = "continuation";
  }
}

export function survey(circuit: Circuit, functions: Map<number,FunctionEvidence>): Survey {
  const { service, nodes } = circuit;
  const byId = new Map(nodes.map(n => [n.id,n]));
  if (byId.size !== nodes.length) throw new Error("Each service needs unique element IDs.");
  for (const n of nodes) {
    if (new Set(n.ports.map(p => p.id)).size !== n.ports.length) throw new Error("Duplicate connector ID on one element.");
  }
  const branches:Branch[] = [];
  const held = (issue:Issue):Survey => ({service,branches,issue,ignoredNodes:nodes.length});
  const sources = nodes.filter(n => n.role === "source");
  const feed = circuit.feed ?? (sources.length === 1 && sources[0].ports.length === 1
    ? { id:sources[0].id, port:sources[0].ports[0].id } : undefined);
  if (!feed) return held({ id:sources[0]?.id ?? nodes[0].id, reason:"Identify the upstream root and its exact load-facing port" });
  const anchor = byId.get(feed.id);
  const port = anchor?.ports.find(p => p.id === feed.port);
  if (!anchor || !port || anchor.incomplete) return held({ ...feed, reason:"Verify the root and selected outlet" });
  const seen = new Map<number,Stop>();

  function walk(from: PipeNode, outlet: PipePort): Edge {
    const next:Stop = { links:[] };
    const edge:Edge = {from, port:outlet, next};
    const bad = (reason:string, neighbor?:number) => {
      next.issue = { id:from.id, port:outlet.id, reason, neighbor };
      return edge;
    };
    if (outlet.incomplete) return bad("Incomplete outlet");
    if (serviceMismatch(service,from,outlet)) return bad("Outlet does not match the selected water service");
    if (wrongDirection(service,outlet,true)) return bad("Outlet flow contradicts the selected feed");
    if (outlet.refs.length !== 1) return bad(outlet.refs.length ? "Several neighbors share one port" : "Unconnected end");
    const link = outlet.refs[0];
    const n = byId.get(link.id);
    const entry = n?.ports.find(p => p.id === link.port);
    if (!n || !entry || entry.incomplete || n.incomplete) return bad("Incomplete branch. Extend the read", link.id);
    if (entry.refs.length !== 1 || entry.refs[0].id !== from.id || entry.refs[0].port !== outlet.id) {
      return bad("Nonreciprocal connection",link.id);
    }
    if (serviceMismatch(service,n,entry)) return bad("Different water service",link.id);
    if (wrongDirection(service,entry,false)) return bad("Entry flow contradicts the selected feed", link.id);
    const earlier = seen.get(n.id);
    if (n.id === feed!.id || earlier) {
      if (earlier) earlier.issue = { id:n.id, reason:"Loop or second path into this branch" };
      return bad("Loop or repeated load. Resolve alternate supply",n.id);
    }
    seen.set(n.id,next);
    edge.node = n;
    edge.entry = entry;
    if (n.role === "source") return bad("Another source is connected",n.id);
    if (n.kind === "equipment" || n.kind === "fixture") {
      // A second connected supply on a multi-coil unit can be outside this
      // survey. Matching just the owner ID would overstate whole-unit isolation.
      if (n.ports.some(p => p!==entry && (p.incomplete || p.refs.length>0) && !serviceMismatch(service,n,p))) {
        return bad("Check additional same-service connections at the endpoint",n.id);
      }
      next.load = load(service,n,functions.get(n.id));
      return next.load ? edge : bad("Resolve the endpoint service or equipment class",n.id);
    }
    if (closedEnd(n)) { next.cap = true; return edge; }
    if (n.kind === "other") return bad("Unknown intervening element",n.id);
    if (n.ports.length < 2) return bad("Unknown termination",n.id);
    if (n.kind === "accessory" && n.ports.length > 2) {
      return bad("Confirm flow paths through multi-port accessory",n.id);
    }
    next.links = n.ports.filter(p => p !== entry).sort((a,b) => a.id-b.id).map(p => walk(n,p));
    return edge;
  }

  const first = walk(anchor,port);
  // A converging path can mark a previously visited leg. Finalize closures and
  // load sets only after traversal. A capped stub has no isolation demand.
  const closed = new Set<Stop>();
  function close(s: Stop): boolean {
    const children = s.links.map(e => close(e.next));
    const dead = !s.issue && (s.cap || children.length > 0 && children.every(Boolean));
    if (dead) closed.add(s);
    return dead;
  }
  close(first.next);

  function collect(start:Edge,parent?:Branch):Branch {
    const b:Branch = {
      outlet:{ service, id:start.from.id, port:start.port.id }, parent,
      path:[],run:[],loads:[],children:[],closed:closed.has(start.next),cut:!!circuit.incomplete
    };
    branches.push(b);
    for (let e=start;;) {
      const {node,entry,next} = e;
      if (node) b.path.push(node.id);
      if (next.issue || closed.has(next) || !node || !entry) { b.issue=next.issue; break; }
      if (next.load) { b.loads.push(next.load); break; }
      const active = next.links.filter(k => !closed.has(k.next));
      if (active.length !== 1) {
        b.splitId=node.id;
        b.children = active.map(k => collect(k,b));
        for (const child of b.children) {
          b.loads.push(...child.loads);
          b.issue ??= child.issue;
        }
        levels(e,b);
        break;
      }
      if (node.ports.length === 2) b.run.push({node,entry,exit:active[0].port});
      e=active[0];
    }
    return b;
  }
  const root=collect(first);
  const keys = new Set(branches.map(b => key(b.outlet)));
  if (keys.size !== branches.length) throw new Error("Duplicate outward branches.");
  return { service, root, branches, issue:root.issue, ignoredNodes:nodes.length-1-seen.size };
}
