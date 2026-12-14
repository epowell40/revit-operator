import { typicalServiceOffsets, type ServiceExample } from "./general_power.js";

/** Derive a possible power location from matching architectural equipment.
 * Samples are measured in inches from an equipment datum in its local frame.
 * Include empty and ambiguous examples in the denominator. A positive vote
 * proposes geometry only. Connection, protection and circuit are independent.
 */
export type ApplianceIdentity = {
  category: string; family: string; type: string; description: string;
};
export type ApplianceSample = {
  key: string; space: string; level: string; identity: ApplianceIdentity;
  /** Unclaimed direct markers near this datum. One marker can support at most one observation. */
  markers: readonly {
    id: string; kind: "duplex"|"quad"; alongIn: number; normalIn: number;
    affIn: number; facing: number; exclusive: boolean;
  }[];
};
export type ApplianceQuestion = {
  target: Pick<ApplianceSample,"key"|"space"|"level"|"identity">;
  service: "unknown"|"none"|"direct"|"receptacle"|"conflict";
  occupied: boolean;
  examples: readonly ApplianceSample[];
};

const clean=(s:string)=>s.normalize("NFKC").trim().replace(/\s+/gu," ").toUpperCase();
const terms=(s:string)=>clean(s).replace(/[^\p{L}\p{N}]+/gu," ").trim();
const identity=(a:ApplianceIdentity)=>JSON.stringify([a.category,a.family,a.type,a.description].map(clean));
const labels=[
  ["warming cabinet", /\b(?:WARM(?:ING|ER)|HEATED) (?:BLANKET |FLUID |SOLUTION )?CABINET\b|\bCABINET (?:BLANKET )?WARMER\b/u],
  ["cold storage", /\b(?:REFRIG(?:ERATOR|ERATED)?|FREEZER|FRIDGE)\b/u],
  ["ice dispenser", /\bICE (?:WATER|MAKER|MACHINE|DISPENSER)\b/u],
  ["medication dispenser", /\b(?:MED|MEDICATION|PHARMACY) DISPENS(?:ER|ING (?:UNIT|SYSTEM|CABINET))\b/u],
  ["office printer", /\b(?:OFFICE PRINTER|LASERJET|COPIER)\b/u],
  ["microwave", /\bMICROWAVE\b/u],
] as const;

export function applianceUse(a:ApplianceIdentity){
  // A model number alone is insufficient. Do not use unrelated comments,
  // unconverted parameter doubles or a nearby accessory as the power request.
  if (![a.family,a.type,a.category].every(v=>typeof v==="string"&&v.trim())||typeof a.description!=="string")
    throw Error("Incomplete appliance identity");
  if (!/^(?:SPECIALTY|MEDICAL|MECHANICAL|ELECTRICAL) EQUIPMENT$|^PLUMBING FIXTURES$/u.test(terms(a.category)))
    return null;
  const s=terms([a.family,a.type,a.description].join(" "));
  if (/\b(?:UNPOWERED|NON ELECTRIC|NO POWER|NO ELECTRIC(?:AL)?|NOT REQUIRED|CART|TRANSPORT|PORTABLE|MOBILE|BATTERY|BRACKET|SHROUD|SHELVING|COUNTERTOP SUPPORT|CUTOUT|ENCLOSURE|COVER|PLACEHOLDER|FILTER|SPARE|ROUGH IN|ACCESSORY|ADAPTER|CUP DISP(?:ENSER)?|STAND|POWER OUTLET|RECEPTACLE)\b/u.test(s))return null;
  const uses=labels.filter(([,re])=>re.test(s));
  return uses.length===1?uses[0]![0]:null;
}

const required=(s:string)=>typeof s==="string"&&!!s.trim();
function scope(a:ApplianceQuestion["target"]){
  if(![a.key,a.space,a.level].every(required))throw Error("Missing appliance scope");
}
export function appliancePrecedent(q:ApplianceQuestion){
  const {target,examples}=q;
  scope(target);
  const use=applianceUse(target.identity);
  if (!use||q.occupied!==false||!["unknown","receptacle"].includes(q.service))return null;
  const familyType=identity(target.identity);
  const rooms=new Set<string>(), keys=new Set<string>(), invalid=new Set<string>();
  const evidence:ServiceExample[]=[];
  const claimed=new Map<string,number>();
  for(const a of examples){
    scope(a);
    if(clean(a.level)===clean(target.level)||clean(a.space)===clean(target.space)||a.key===target.key)
      throw Error("Examples must be independent of the target");
    if(identity(a.identity)!==familyType)continue;
    if(keys.has(a.key))throw Error("Duplicate appliance example");
    keys.add(a.key);
    for(const point of a.markers){
      if(!required(point.id)||![point.alongIn,point.normalIn,point.affIn,point.facing].every(Number.isFinite)||
        Math.abs(point.facing)>1.00001||point.affIn<=0||!["duplex","quad"].includes(point.kind))
        throw Error("Invalid architectural observation");
      claimed.set(point.id,1+(claimed.get(point.id)??0));
    }
  }
  for(const a of examples){
    if(identity(a.identity)!==familyType)continue;
    const room=clean(a.space);
    rooms.add(room);
    const p=a.markers[0];
    if(!p||a.markers.length!==1||p.exclusive!==true||claimed.get(p.id)!==1||
      p.facing<.99||Math.abs(p.normalIn)>8||Math.abs(p.alongIn)>15||p.affIn<12||p.affIn>60){
      invalid.add(room);
      continue;
    }
    evidence.push({object:a.key,room,use,familyType,
      points:[{alongIn:p.alongIn,affIn:p.affIn,kind:p.kind,hint:"unknown"}]});
  }
  const profile=typicalServiceOffsets({room:clean(target.space),use,familyType},evidence.filter(p=>!invalid.has(p.room)));
  if(!profile||profile.points.length!==1||profile.rooms.length<3||profile.rooms.length*4<3*rooms.size)return null;
  return {
    use, point:profile.points[0]!, rooms:profile.rooms, observedRooms:rooms.size,
    review:"Provisional power location. Verify equipment submittal, usable backing, access, connection and source."
  };
}
