import type { BalancingInput, BalancingNode as Node, BalancingPort as Port } from "./schema.js";
import { cap, terminalUnit } from "./evidence.js";

export type BoundaryKind = "shared" | "equipment" | "partial" | "unwitnessed" | "incomplete"
  | "open" | "loop" | "conflict" | "unknown";
export type Boundary = {
  kind: BoundaryKind;
  id: number;
  reason: string;
  siblingId?: number;
  feederId?: number;
  cutId?: number;
};
export type Segment = { node: Node; downstream: Port; upstream: Port };
export type Trace = {
  path: number[];
  dedicated: Node[];
  junctions: Node[];
  segments: Segment[];
  boundary: Boundary;
  singleOutlet: boolean;
  capped: number;
};

type End = { node: Node; port: Port };
type Fault = { kind: "open" | "conflict" | "incomplete" | "unknown" | "loop"; reason: string; cutId?: number };
type Leg = { first: Port; air?: string; source?: number; sibling?: number; capped: number; fault?: Fault };

function system(name: string | null | undefined) {
  const s = name?.replace(/[^a-z0-9]/gi, "").toLowerCase();
  if (!s || /^(?:undefined.*|other(?:air)?|none|invalid.*|unknown|unassigned)$/.test(s)) return;
  return s.replace(/^(supply|return|exhaust)air$/, "$1");
}

function air(node: Node, port: Port) {
  return system(port.system) ?? system(node.system)
    ?? (!equipment(node) ? node.ports.map(p => system(p.system)).find(Boolean) : undefined);
}

function flow(port: Port): "in" | "out" | undefined {
  const d = port.direction?.trim().toLowerCase();
  if (d === "in" || d === "out") return d;
}

function equipment(node: Node) {
  return node.kind === "equipment" || terminalUnit(node);
}

function fault(node: Node): Fault | undefined {
  if (node.incomplete || node.ports.some(p => p.incomplete)) {
    return { kind: "incomplete", reason: "Incomplete connector inventory", cutId: node.id };
  }
  if (node.kind === "other") return { kind: "unknown", reason: "Resolve the intervening component", cutId: node.id };
  if (equipment(node)) return;
  // A unit may have several distinct systems. Never bridge them through it.
  const systems = new Set(node.ports.map(p => system(p.system) ?? system(node.system)).filter(Boolean));
  if (systems.size > 1) return { kind: "conflict", reason: "Multiple systems on one component", cutId: node.id };
}

function isSingleOutlet(node: Node, entry: Port): boolean {
  // On return and exhaust the device faces the unit's inlet. Do not count
  // HVAC outlets by geometric proximity, terminal grouping or equipment name.
  const service = air(node, entry);
  const side = service==="supply" ? "out" : service==="exhaust" || service==="return" ? "in" : undefined;
  const other = side==="in" ? "out" : "in";
  return terminalUnit(node) && !!side && flow(entry)===side && node.ports.length>=2 &&
    node.ports.every(p => p===entry || flow(p)===other && p.refs.length===1 &&
      (!air(node,p) || air(node,p)===service));
}

function trueCap(leg: Leg) {
  return leg.capped > 0 && !leg.fault && !leg.source && !leg.sibling;
}

export class Network {
  readonly nodes = new Map<number, Node>();
  constructor(nodes: Node[]) {
    for (const n of nodes) {
      if (this.nodes.has(n.id)) throw new Error("Use unique source element IDs in one document.");
      if (new Set(n.ports.map(p => p.id)).size !== n.ports.length) throw new Error("Duplicate connector ID on one element.");
      this.nodes.set(n.id, n);
    }
  }

  // A physical connection is a reciprocal pair of named connectors. Coordinates,
  // matching system labels and nearby graphics do not make a connection.
  private cross(from: Node, exit: Port): End | Fault {
    if (exit.incomplete) return { kind: "incomplete", reason: "Incomplete port", cutId: from.id };
    if (!exit.refs.length) return { kind: "open", reason: "Unconnected HVAC port", cutId: from.id };
    if (exit.refs.length > 1) return { kind: "conflict", reason: "Several references on a single port", cutId: from.id };
    const link = exit.refs[0];
    if (link.id === from.id) return { kind: "loop", reason: "Self-reference", cutId: from.id };
    const node = this.nodes.get(link.id);
    if (!node) return { kind: "incomplete", reason: "Referenced neighbor outside this read", cutId: link.id };
    const port = node.ports.find(p => p.id === link.port);
    if (!port || port.incomplete) return { kind: "incomplete", reason: "Missing reciprocal port", cutId: node.id };
    if (port.refs.length !== 1 || port.refs[0].id !== from.id || port.refs[0].port !== exit.id) {
      return { kind: "conflict", reason: "Nonreciprocal connection", cutId: node.id };
    }
    const a = air(from, exit), b = air(node, port);
    if (a && b && a !== b) return { kind: "conflict", reason: "Incompatible air systems", cutId: node.id };
    if (flow(port) && flow(port) === flow(exit)) {
      return { kind: "conflict", reason: "Incompatible connector flow directions", cutId: node.id };
    }
    return { node, port };
  }

  // Inspect a junction leg without using anything encountered there as the
  // target's damper. Stop at equipment boundaries, even if several ports exist.
  private inspect(from: Node, first: Port, blocked: Set<number>, airSystem?: string): Leg {
    const leg: Leg = { first, air: airSystem, capped: 0 };
    const pending = [{ node: from, port: first }];
    const seen = new Set<number>();
    for (let i = 0; i < pending.length; i++) {
      const { node: parent, port: output } = pending[i];
      const end = this.cross(parent, output);
      if ("reason" in end) {
        if (!leg.fault || leg.fault.kind === "incomplete") leg.fault = end;
        continue;
      }
      const { node, port } = end;
      if (blocked.has(node.id) || seen.has(node.id)) {
        leg.fault = { kind: "loop", reason: "Junction legs rejoin or loop", cutId: node.id };
        return leg;
      }
      seen.add(node.id);
      const systemAtEnd = air(node, port);
      const problem = fault(node);
      if (systemAtEnd && leg.air && systemAtEnd !== leg.air) {
        leg.fault = { kind: "conflict", reason: "Air system changes along branch", cutId: node.id };
      } else if (problem) {
        if (!leg.fault || leg.fault.kind === "incomplete") leg.fault = problem;
      } else if (equipment(node)) {
        leg.source ??= node.id;
      } else if (node.kind === "terminal" && node.ports.length === 1) {
        leg.sibling ??= node.id;
      } else if (cap(node)) {
        leg.capped++;
      } else if (node.kind === "terminal" || node.ports.length < 2) {
        leg.fault ??= { kind: "unknown", reason: "Unresolved branch endpoint", cutId: node.id };
      } else {
        for (const p of node.ports) if (p !== port) pending.push({ node, port: p });
      }
      leg.air ??= systemAtEnd;
    }
    return leg;
  }

  trace(id: number): Trace {
    const path = [id], visited = new Set(path);
    const dedicated: Node[] = [], junctions: Node[] = [], segments: Segment[] = [];
    let capped = 0;
    const finish = (boundary: Boundary, singleOutlet = false): Trace =>
      ({ path, dedicated, junctions, segments, boundary, singleOutlet, capped });
    const start = this.nodes.get(id);
    if (!start || start.kind !== "terminal") return finish({ id, kind: "unknown", reason: "Missing or invalid selected air device" });
    const problem = fault(start);
    if (problem) return finish({ id, ...problem });
    if (start.ports.length !== 1) return finish({ id, kind: start.ports.length ? "conflict" : "open", reason: "Expected one air-device connector" });
    let current: Node = start, exit = start.ports[0];
    let airSystem = air(start, exit);
    while (true) {
      const end = this.cross(current, exit);
      if ("reason" in end) return finish({ id: current.id, ...end });
      const { node, port: entry } = end;
      if (visited.has(node.id)) return finish({ id: node.id, kind: "loop", reason: "Repeated element on the run" });
      path.push(node.id);
      visited.add(node.id);
      const issue = fault(node);
      if (issue) return finish({ id: node.id, ...issue });
      const systemAtEnd = air(node, entry);
      if (systemAtEnd && airSystem && airSystem !== systemAtEnd) {
        return finish({ id: node.id, kind: "conflict", reason: "Air system changes along the run" });
      }
      airSystem ??= systemAtEnd;
      if (equipment(node)) {
        return finish({ id: node.id, kind: "equipment", reason: "Dedicated run reaches serving equipment" }, isSingleOutlet(node, entry));
      }
      if (node.kind === "terminal") return finish({ id: node.id, kind: "conflict", reason: "Connected to another terminal without a feeder" });
      if (node.ports.length < 2) {
        return finish({ id: node.id, kind: "open", reason: cap(node) ? "Run terminates at a cap" : "Missing continuation" });
      }
      const outgoing = node.ports.filter(p => p !== entry);
      if (outgoing.length > 1) {
        junctions.push(node);
        const legs = outgoing.map(p => this.inspect(node, p, visited, airSystem));
        const live = legs.filter(leg => !trueCap(leg));
        capped += legs.length - live.length;
        if (live.length === 0) return finish({ id: node.id, kind: "open", reason: "Only capped branches remain" });
        if (live.length > 1) {
          return finish(resolveBranch(node, entry, live));
        }
        // Segments carrying a side connection remain unsuitable point candidates
        // even when the side run is known to terminate at a cap.
        exit = live[0].first;
      } else {
        exit = outgoing[0];
        if (node.kind === "duct") segments.push({ node, downstream: entry, upstream: exit });
        dedicated.push(node);
      }
      current = node;
    }
  }
}

function resolveBranch(node: Node, entry: Port, live: Leg[]): Boundary {
  const id = node.id;
  const loop = live.find(l => l.fault?.kind === "loop")?.fault;
  if (loop) return { id, ...loop };
  const conflict = live.find(l => l.fault?.kind === "conflict")?.fault;
  if (conflict) return { id, ...conflict };
  if (new Set(live.map(l => l.air).filter(Boolean)).size > 1) {
    return { id, kind: "conflict", reason: "Different air systems across a junction" };
  }
  const feeds = live.filter(l => l.source);
  const siblings = live.filter(l => l.sibling && !l.source);
  if (feeds.length > 1) return { id, kind: "conflict", reason: "Multiple possible equipment feeds" };
  if (feeds.length === 1 && siblings.length) {
    const sourceFlow = flow(feeds[0].first), branchFlow = flow(entry);
    if (sourceFlow && sourceFlow === branchFlow || siblings.some(l => flow(l.first) && branchFlow && flow(l.first) !== branchFlow)) {
      return { id, kind: "conflict", reason: "Flow conflicts with sibling and feeder" };
    }
    return { id, kind: "shared", siblingId: siblings[0].sibling, feederId: feeds[0].source,
      reason: "Another air device and a separate equipment leg" };
  }
  const broken = live.find(l => l.fault && l.fault.kind !== "incomplete")?.fault;
  if (broken) return { id, ...broken };
  const cutoff = live.find(l => l.fault?.kind === "incomplete")?.fault;
  const branch = flow(entry);
  const inward = live.filter(l => flow(l.first) && flow(l.first) !== branch);
  if (cutoff && !feeds.length && branch && inward.length === 1 && inward[0].fault?.kind === "incomplete"
    && siblings.some(l => flow(l.first) === branch)) {
    return { id, kind: "partial", siblingId: siblings.find(l => flow(l.first) === branch)?.sibling,
      reason: "Sibling and flow direction seen. Extend the read to verify equipment.", cutId: cutoff.cutId };
  }
  return { id, kind: cutoff ? "incomplete" : "unwitnessed", cutId: cutoff?.cutId,
    reason: !siblings.length ? "No confirmed sibling on a separate leg" : "No confirmed equipment feed" };
}
