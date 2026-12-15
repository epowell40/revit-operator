import { z } from "zod";
import { add, distance, distinct, dot, id, minus, point, scale, unique } from "./common.js";
import type { Point } from "./common.js";
import { infer, isolationCareCue, purpose } from "./plan.js";
import type { Use } from "./plan.js";

const kind = z.enum(["bed", "bay", "headwall", "toilet", "shower", "shower_head", "tub",
  "door", "television", "receiver", "other"]);
const inventoryInput = z.strictObject({
  rooms: z.array(z.strictObject({
    id, name: id, use: purpose.optional(),
    ringsFt: z.array(z.array(point).min(3).max(384)).max(12)
      .describe("Closed footprint and holes as XY vertices in shared feet. Empty means unenclosed."),
  })).min(1).max(20),
  adjacent: z.array(z.strictObject({ id, name: id })).max(128).optional().describe(
    "Other rooms named by verified door joins. Context only. No fixture is assigned to an adjacent room without its own measured footprint."),
  items: z.array(z.strictObject({
    id,
    label: z.string().trim().min(1).max(300).describe("Family plus type. Exclude superseded phases, annotations and inactive options."),
    description: z.string().trim().max(240).optional().describe("Type or instance Description and fixture purpose, especially for vendor-named families"),
    category: id.optional().describe("Model category, e.g. Doors rather than an accessory cabinet door"),
    kind: kind.optional().describe("Override when a verified family has an ambiguous name"),
    xyFt: point,
    facing: point.optional().describe("XY family orientation for exact duplicate detection. Never infer room side from facing alone."),
    zFt: z.number().finite().optional(),
    servesFt: point.optional().describe("Optional verified served-side interior point. Prefer over family facing."),
    doorNormal: point.optional().describe("Either direction perpendicular to the door. Both sides will be tested."),
    joins: z.tuple([id, id]).optional().describe("Only for doors. Prefer proven adjacency over probing."),
  })).max(64),
  toleranceFt: z.number().nonnegative().max(1).describe("Limit for a provisional nearest boundary association. Use zero to require containment."),
  probeFt: z.number().positive().max(4).optional().describe("Distance on each side of a door for adjacency inference"),
}).refine(v => distinct([...v.rooms, ...(v.adjacent ?? []), ...v.items].map(i => i.id)), "Qualify IDs and de-duplicate physical instances first");

type Batch = z.infer<typeof inventoryInput>;
type Item = Batch["items"][number];
type Room = Batch["rooms"][number];
type Kind = z.infer<typeof kind>;
type Anchor = { id: string; at: string; xyFt: Point };
type Finding = { id: string; reason: string };

function identify(item: Item): Kind {
  if (item.kind) return item.kind;
  // A fixture assembly may mention accessories in its description. Conversely, a hose or valve
  // may name the fixture it serves. Preserve an explicit family identity in either direction.
  return identifyText(item.label, item.category) ?? identifyText(item.description ?? "") ?? "other";
}

function identifyText(label: string, category?: string): Kind | undefined {
  const name = label.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  if (/\b(FUTURE|SPARE|DEMO|EXISTING TO REMOVE|RECEPTACLE|PROVISION|JACK|JUNCTION|SYMBOL|TAG|DISPENSER|PARTITION|PAPER|ACCESS PANEL|GRAB|HOLDER)\b/.test(name)) return "other";
  if (/\b(CABINET|CASEWORK|COUNTER|COUNTERTOP|COUNTER TOP)\b/.test(name)) return "other";
  if (category?.toLowerCase() === "doors" || /\b(DOOR|DOORS)\b/.test(name)) return "door";
  if (/\b(OVERBED|SOFA|SLEEPER|BUMPERS?|BEDPAN|BEDSIDE|BED PAN|TABLE|CHAIR|LINEN|RACK|BED LOCATOR|BED CONNECTOR|BASSINET)\b/.test(name)) return "other";
  if (/\bHEAD ?WALL\b/.test(name)) return "headwall";
  if (/\b(PATIENT|HOSPITAL|MED SURG|CARE|MEDICAL|ICU) BED\b|\bBED (?:PATIENT|HOSPITAL|MED SURG|ICU)\b/.test(name)) return "bed";
  if (/\b(POD|STALL|PARTITON|SEAT|COVER|FLUSH|VALVE|JANITOR|MOP|BASIN|ROD|HOSE|TRACK|SPRAY|SHELF|SLIDE BAR|CURTAIN)\b/.test(name)) return "other";
  if (/\b(WATER ?CLOSET|WC|TOILET)\b/.test(name)) return "toilet";
  if (/\b(SHOWER|SHOWERHEAD)\b/.test(name)) return /\b(SHOWERHEAD|HAND SHOWER|HEAD)\b/.test(name) ? "shower_head" : "shower";
  if (/\b(BATHTUB|BATH TUB)\b/.test(name)) return "tub";
  if (/\b(TV|TELEVISION)\b/.test(name) && !/\b(CONTROL|BRACKET|SUPPORT|OUTLET|POWER)\b/.test(name)) return "television";
  return undefined;
}

// Signed distance to the nearest boundary, negative inside. Even-odd fill handles voids and islands.
export function boundary(pt: Point, room: Pick<Room,"ringsFt">) {
  let inside = false, nearest = Infinity;
  for (const ring of room.ringsFt) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const v = minus(b, a);
      const n = dot(v, v);
      if (n < 1e-12) continue;
      const t = Math.max(0, Math.min(1, dot(minus(pt, a), v) / n));
      nearest = Math.min(nearest, distance(pt, add(a, scale(v, t))));
      if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < a[0] + v[0] * (pt[1] - a[1]) / v[1]) inside = !inside;
    }
  }
  return inside ? -nearest : nearest;
}

function locate(pt: Point, rooms: Room[], tolerance: number) {
  const candidates = rooms.map(room => ({ room, d: boundary(pt, room) })).filter(c => c.d <= tolerance)
    .sort((a, b) => a.d - b.d);
  const [first, next] = candidates;
  if (!first || (next && (next.d <= 0 || next.d - first.d < 0.001))) return;
  return first;
}

function adjacency(item: Item, p: Batch) {
  if (item.joins) return item.joins.map(id => p.rooms.find(r => r.id === id) ?? p.adjacent?.find(r => r.id === id));
  const normal = item.doorNormal;
  if (!normal || !p.probeFt || Math.hypot(...normal) < 0.001) return [];
  const delta = scale(normal, p.probeFt / Math.hypot(...normal));
  return [add(item.xyFt, delta), minus(item.xyFt, delta)].map(pt => locate(pt, p.rooms, 0)?.room);
}

function inventory(p: Batch) {
  const assigned = new Map<string, (Item & { type: Kind })[]>();
  type Context = Pick<Room, "id" | "name" | "use">;
  const doors = new Map<string, { item: Item; other: Context }[]>();
  const review: Finding[] = [];
  const mark = (id: string, reason: string) => review.push({ id, reason });
  const signatures = new Map<string, string>();
  const duplicates: { keep: string; duplicate: string }[] = [];
  let other = 0;
  for (const item of p.items) {
    const type = identify(item);
    if (type === "other") {
      other++;
      continue;
    }
    if (item.facing && Math.hypot(...item.facing) > 0.001 && item.zFt !== undefined) {
      const { id, ...identity } = item;
      const signature = JSON.stringify(identity);
      const first = signatures.get(signature);
      if (first) {
        duplicates.push({ keep: first, duplicate: id });
        continue;
      }
      signatures.set(signature, id);
    }
    if (type === "door") {
      const [a, b] = adjacency(item, p);
      if (!a || !b || a.id === b.id) {
        mark(item.id, "door_adjacency");
        continue;
      }
      for (const [r, other] of [[a, b], [b, a]]) {
        const links = doors.get(r.id) ?? [];
        links.push({ item, other });
        doors.set(r.id, links);
      }
      continue;
    }
    const target = locate(item.servesFt ?? item.xyFt, p.rooms, item.servesFt ? 0 : p.toleranceFt);
    if (!target) {
      mark(item.id, "missing_or_ambiguous_room");
      continue;
    }
    if (target.d >= -0.001) mark(item.id, "verify_boundary_side");
    const items = assigned.get(target.room.id) ?? [];
    items.push({ ...item, type });
    assigned.set(target.room.id, items);
  }
  const useOf = (r: Context): Use => r.use ?? infer(r);
  const isPatient = (r: Context) => ["inpatient", "critical_care", "care_bay"].includes(useOf(r));
  const rooms = p.rooms.map(room => {
    const links = doors.get(room.id) ?? [];
    const patients = unique(links.filter(link => isPatient(link.other)).map(link => link.other.id));
    const connectedPatientRoom = patients.length === 1 && !isPatient(room) ? patients[0] : undefined;
    const byName = infer({ name: room.name, connectedPatientRoom });
    const viaWaiting = byName === "unknown" && /\b(TLT|WC|TOILET|BATH\w*|RESTROOM)\b/i.test(room.name) &&
      links.some(l => /\b(WAIT|WAITING|LOBBY)\b/i.test(l.other.name));
    const use = room.use ?? (viaWaiting ? "public_bath" : byName);
    if (!room.use && viaWaiting) mark(room.id, "confirm_public_access");
    const items = assigned.get(room.id) ?? [];
    const anchors: Anchor[] = [];
    const anchor = (i: Item, at: string) => anchors.push({ id: i.id, at, xyFt: i.xyFt });
    if (!room.ringsFt.length) mark(room.id, "unenclosed_room");
    if (!isPatient(room) && items.some(i => i.type === "bed" || i.type === "headwall"))
      mark(room.id, "verify_patient_use");
    // Do not require a confirmed patient designation in order to observe a
    // door. Preserve the unknown use and patient-use review in this case.
    const possibleBed=use==="unknown"&&isolationCareCue(room.name)&&
      items.some(i=>i.type==="bed"||i.type==="headwall");
    if (isPatient(room) || possibleBed || use === "public_bath" || (use === "training" && items.some(i => i.type === "bed"))) {
      const corridor = links.filter(l => /\b(CORR\w*|HALL\w*|LOBBY|WAIT|WAITING)\b/i.test(l.other.name));
      const vestibule = links.filter(l => /\b(ANTE\w*|VEST\w*)\b/i.test(l.other.name));
      for (const { item } of corridor.length ? corridor : vestibule) anchor(item, "entry");
      if (corridor.length + vestibule.length > 1) mark(room.id, "confirm_primary_entry");
    }
    for (const [primary, secondary] of [["bed", "headwall"], ["shower", "shower_head"]] as const) {
      const actual = items.filter(i => i.type === primary);
      const supports = items.filter(i => i.type === secondary);
      actual.forEach(i => anchor(i, primary));
      if (supports.length && !actual.length) {
        supports.forEach(i => anchor(i, primary));
        mark(room.id, secondary + "_proxy");
      } else if (supports.length && (supports.length > 1 || actual.length !== supports.length))
        mark(room.id, "verify_" + secondary + "_association");
    }
    for (const i of items) {
      if (["toilet", "tub", "television", "receiver", "bay"].includes(i.type)) anchor(i, i.type);
    }
    if (use === "staff_bath" && links.some(l => useOf(l.other) === "training"))
      mark(room.id, "confirm_training_suite_intent");
    if (patients.length > 1 && (use === "patient_bath" || use === "unknown")) mark(room.id, "multiple_adjacent_patients");
    // A corridor may also connect to one patient room. Report the relationship only for wet rooms.
    const linked = connectedPatientRoom && (use === "patient_bath" || use === "public_bath" || use === "staff_bath");
    return { room: room.id, use, ...(linked ? { connectedPatientRoom } : {}), anchors };
  });
  return { rooms, review, other, duplicates };
}


// A measured body can corroborate an *existing* unambiguous association.
// Never let a family orientation assign a room or change an insertion point.
// These half-inch buffers, 12-inch throw and 30-degree angle are conservative
// screening assumptions for short offsets, not installation criteria.
export function corroborateSides(p: Batch, bodies: ReadonlyMap<string,Point>) {
  const initial=inventory(p);
  const sideEvidence:{id:string; room:string; support:string; insetIn:number}[]=[];
  const proven=new Map<string,Point>();
  const duplicate=new Set(initial.duplicates.flatMap(d=>[d.keep,d.duplicate]));
  const buffer=0.5/12;
  for(const {id,reason} of initial.review) {
    if(reason!=="verify_boundary_side"||duplicate.has(id))continue;
    const item=p.items.find(i=>i.id===id);
    const center=bodies.get(id);
    if(!item?.facing||!center||item.servesFt||item.joins)continue;
    const kind=identify(item);
    if(kind!=="television"&&kind!=="shower_head")continue;
    if(/\b(?:two|2|double)[ -]?(?:sided|face)|\bback[ -]?to[ -]?back\b/i.test(
          (item.label+" "+(item.description??"")).replace(/_/g," ")))continue;
    const own=locate(item.xyFt,p.rooms,p.toleranceFt)?.room;
    if(!own||p.rooms.some(r=>!r.ringsFt.length))continue;
    const current=initial.rooms.find(r=>r.room===own.id);
    if(!current)continue;
    const tv=kind==="television";
    if(tv?!["inpatient","critical_care"].includes(current.use):
        current.use!=="patient_bath"||!current.connectedPatientRoom)continue;
    const supports=current.anchors.filter(a=>a.at===(tv?"bed":"shower"));
    if(supports.length!==1||supports[0].id===id||!bodies.has(supports[0].id)||duplicate.has(supports[0].id))continue;
    const support=supports[0].id;
    if(tv&&(!current.anchors.some(a=>a.id===id)||current.anchors.filter(a=>a.at==="television").length!==1))continue;
    if(initial.review.some(f=>f.id===support||
        f.id===own.id&&/proxy|association|multiple_adjacent|unenclosed|patient_use/.test(f.reason)))continue;
    const delta=minus(center,item.xyFt);
    const length=Math.hypot(...delta),axis=Math.hypot(...item.facing);
    if(length<buffer||length>1||Math.abs(axis-1)>.01||
       Math.abs(dot(delta,item.facing)) < Math.cos(Math.PI/6)*axis*length)continue;
    const inset=-boundary(center,own);
    if(inset<buffer||boundary(minus(item.xyFt,delta),own)<buffer||
       inset+boundary(item.xyFt,own)<length*.75)continue;
    if(p.rooms.some(r=>r!==own&&(boundary(center,r)<buffer||boundary(item.xyFt,r)<-.001)))continue;
    proven.set(id,center);
    sideEvidence.push({id,room:own.id,support,insetIn:+(inset*12).toFixed(4)});
  }
  const batch=proven.size?{...p,items:p.items.map(item=>proven.has(item.id)?
    {...item,servesFt:proven.get(item.id)}:item)}:p;
  return {batch,sideEvidence};
}

export const callInventory = {
  note: "Infer provisional positions from one level and phase. Supply all adjacent rooms including corridors, active families in common feet, facing and zFt for duplicate checks, and door joins or normals plus probeFt. Verify duplicates, exclusions and side/proxy flags. A bed and its headwall or a shower and its handpiece are not separate positions. Confirm use and feed real anchors into call_plan.",
  input: inventoryInput,
  calculate: inventory,
};
