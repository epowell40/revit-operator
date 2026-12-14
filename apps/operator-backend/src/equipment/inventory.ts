import { powerConnection } from "./power_connection.js";
import { normalize, requirements, type Field } from "./utility_evidence.js";

type Point = { x: number; y: number; z?: number };
export type Room = { sourceScopedId: string; number: string; name: string; levelName: string; area: number; boundaryLoops: Point[][] };
export type Candidate = {
  id: number; source: "host" | "link"; linkInstanceId?: number | null; linkName?: string | null;
  category: string; family: string; type: string; name: string; level?: string | null;
  room?: string; room_status?: string;
};
type ParameterPageItem = {
  id: number; uniqueId: string; parameterDetails: {
    name: string; valueString?: string | null; value?: unknown; storageType: string; parameterId?: number
  }[]
};
export type Snapshot = {
  // All reads must be from the same host session. Keys are relative to this snapshot.
  rows: Candidate[];
  sourceCoverage: { complete: boolean; unavailableLinkInstances?: number; nestedLinkInstances?: number };
  geometry: { elementId: number; typeId: number; isNested?: boolean; geometry?: { locationPoint?: Point } }[];
  instances: ParameterPageItem[];
  types: ParameterPageItem[];
  linked: { sourceScopedId: string; uniqueId: string; point?: Point; parameters?: Record<string, unknown> }[];
  rooms: Room[];
  levelMap: Record<string, string>;
};

function indexBy<T, K>(items: T[], key: (item: T) => K) {
  const map = new Map<K, T>();
  for (const item of items) {
    const id = key(item);
    if (map.has(id)) throw Error("Duplicate snapshot identity " + id);
    map.set(id, item);
  }
  return map;
}

function key(row: Candidate) {
  if (!Number.isSafeInteger(row.id) || row.id <= 0) throw Error("Missing element identity");
  if (row.source === "host") return "host:" + row.id;
  if (row.source !== "link" || !Number.isSafeInteger(row.linkInstanceId) || Number(row.linkInstanceId) <= 0)
    throw Error("Missing link identity");
  return "link:" + row.linkInstanceId + ":" + row.id;
}

// A point on a shared wall is unresolved. Odd/even parity supports shafts and islands.
function contains(p: Point, loops: Point[][]) {
  let inside = false;
  for (const loop of loops) {
    if (loop.length < 3) return false;
    for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
      const a = loop[j], b = loop[i], dx = b.x - a.x, dy = b.y - a.y;
      if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
      if (!dx && !dy) continue;
      const t = Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
      if (Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) < 1e-5) return false;
      if ((a.y > p.y) !== (b.y > p.y) && p.x < a.x + (p.y - a.y) * dx / dy) inside = !inside;
    }
  }
  return inside;
}

export function assignRoom(row: Candidate, p: Point | undefined, rooms: Room[], levelMap: Record<string, string>) {
  const level = row.level && (levelMap[row.level] ?? row.level);
  const native = row.room_status === "resolved" && row.room ? row.room : "";
  const matches = p && level ? rooms.filter(r => r.area > 0 && r.levelName === level && contains(p, r.boundaryLoops)) : [];
  const candidates = matches.map(r => r.sourceScopedId);
  // A repeated room number and name can identify a space label without
  // identifying its phase-specific room instance. Keep every candidate ID.
  const single = matches.length && matches[0].number && matches.every(r => r.number === matches[0].number && r.name === matches[0].name)
    ? matches[0] : undefined;
  if (native && (!matches.length || (single && native.split(/\s+/)[0] === single.number)))
    return { label: native, method: "native", candidates };
  if (native || (!single && matches.length > 1)) return { label: "", method: "ambiguous", candidates };
  return single ? { label: single.number + " " + single.name, method: matches.length > 1 ? "shared label" : "plan footprint", candidates } :
    { label: "", method: "unresolved", candidates };
}

function fields(item: ParameterPageItem | undefined, origin: "instance" | "type"): Field[] {
  return item?.parameterDetails.flatMap(p => {
    // A raw Revit double may be in internal units.
    const value = p.valueString ?? (p.storageType === "String" ? p.value : null);
    return typeof value === "string" ? [{ origin, source: "host:" + item.id + "#" + (p.parameterId ?? p.name), name: p.name, value }] : [];
  }) ?? [];
}

export function inventory(input: Snapshot) {
  const geometry = indexBy(input.geometry, i => i.elementId);
  const instances = indexBy(input.instances, i => i.id), types = indexBy(input.types, i => i.id);
  const linked = indexBy(input.linked, i => i.sourceScopedId);
  const rows = Array.from(indexBy(input.rows, key), ([id, row]) => {
    const host = row.source === "host";
    const geo = host ? geometry.get(row.id) : undefined;
    const instance = host ? instances.get(row.id) : undefined;
    const type = geo ? types.get(geo.typeId) : undefined;
    const link = host ? undefined : linked.get(id);
    const evidence = host ? [...fields(instance, "instance"), ...fields(type, "type")] :
      Object.entries(link?.parameters ?? {}).flatMap(([name, value]): Field[] => typeof value === "string" ?
        [{ origin: "linked", source: id, name: name.replace(/([a-z])([A-Z])/g, "$1 $2"), value }] : []);
    const get = (...names: string[]) => evidence.find(f => names.includes(normalize(f.name)) && f.value.trim())?.value ?? "";
    const point = geo?.geometry?.locationPoint ?? link?.point;
    return {
      id, row, uniqueId: instance?.uniqueId ?? link?.uniqueId, point,
      room: assignRoom(row, point, input.rooms, input.levelMap), nested: geo?.isNested,
      parameterScope: host ? instance ? (type ? "instance + type" : "instance only") : type ? "type only" : "missing" :
        link?.parameters ? "linked summary" : "missing",
      designation: get("desig", "designation", "equipment id", "equipment number", "type mark"),
      manufacturer: get("manufacturer"), model: get("model", "model number"),
      description: get("description"), phase: get("phase created"), demolished: get("phase demolished"),
      workset: get("workset"), services: requirements(evidence), powerConnection: powerConnection(evidence)
    };
  });
  return { coverage: input.sourceCoverage, rows };
}

export function equipmentInventoryGuidance(request: string) {
  if (!/\b(?:inventory|utilities|utility|equipment (?:list|schedule)|connection requirements)\b/i.test(request)
    || !/\b(?:equipment|fixtures?|water coolers?|bottle ?fillers?|drinking fountains?|ahu[s]?|vav[s]?|blower coils?)\b/i.test(request)) return "";
  return [
    "Equipment inventory. Respect the requested scope. Check host, loaded links and unavailable sources. Keep link instance and element IDs together. Include mechanical equipment, plumbing fixtures, specialty, medical and electrical equipment where relevant.",
    "Use read-only native queries. Inspect each document’s placed instances, types, formatted values, connectors, phase, workset, system classification, manufacturer and model. GetLinkDocument and GetTotalTransform help compare linked examples in host coordinates. Never query a linked ID as a host ID. Split truncated reads by category. Count tag variants separately. A category or repeated tag is not a physical unit count.",
    "Keep power/data, ventilation, hydronic, heat, plumbing and gas clues separate. Record raw ratings (including 120 V or 120V), CW, drain, CFM and remarks with source. Check legends, revision, room, full tag with suffix and model before merging. Distinguish field outlets, direct wiring, shared outlets and equipment fed through another item. Trace both ends. A missing connector does not rule out a service. Distinguish X/yes, explicit no, conflicts and blank/zero/unknown. Ratings and notes alone do not authorize a connection. Report unavailable sources once, with bounded results, and stop when requested evidence is covered."
  ].join("\n");
}
