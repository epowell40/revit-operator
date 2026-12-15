import { isHeating, type FunctionEvidence, type PipeNode, type PipePort, type Service } from "./schema.js";

function clean(s: string) {
  return s.replace(/([a-z])([A-Z])/g, "$1 $2").toUpperCase().replace(/[^0-9A-Z]+/g," ").trim();
}

function label(n: PipeNode) {
  return clean([n.family, n.type, n.description, n.partType].join(" "));
}

export function closedEnd(n: PipeNode) {
  return n.kind === "fitting" && n.ports.length === 1 && /\b(?:CAP|ENDCAP|PLUG|BLIND FLANGE)\b/.test(label(n));
}

export function serviceMismatch(service: Service, n: PipeNode, p: PipePort): boolean {
  // Revit installations can classify both domestic hot water and its circulation
  // loop as DomesticHotWater. The explicit service and project system name matter.
  const s = clean(p.system ?? "").replace(/ /g,"");
  const name = clean(n.system ?? "");
  const flags = {
    cold: /\b(?:COLD WATER|DCW)\b/.test(name),
    hotSupply: /\b(?:DHWS|DHW SUPPLY|DOMESTIC HOT WATER SUPPLY|HOT WATER SUPPLY DOMESTIC)\b/.test(name),
    recirc: /\b(?:RECIRC(?:ULATION|ULATING)?|DHWR|DHWC|HWRP|DHW R|DHW RETURN|DOMESTIC HOT WATER RETURN|HOT WATER RETURN DOMESTIC)\b/.test(name),
    supply: /\b(?:HHWS|HEATING (?:HOT )?WATER SUPPLY|HYDRONIC SUPPLY)\b/.test(name),
    ret: /\b(?:HHWR|HEATING (?:HOT )?WATER RETURN|HYDRONIC RETURN)\b/.test(name)
  };
  const multiple = n.kind === "fixture" || n.kind === "equipment";
  if (!multiple) {
    if (/\b(?:CHILLED WATER|CHW[SR]?|CONDENSER WATER|SANITARY|STORM|NATURAL GAS|MEDICAL GAS|FIRE PROTECTION)\b/.test(name)) return true;
    if (service === "cold" && /\b(?:DOMESTIC HOT WATER|DHW|DHWS)\b/.test(name)) return true;
    if (service === "recirc" && /\bDOMESTIC HOT WATER\b/.test(name) && !flags.recirc) return true;
    if (flags.hotSupply && service !== "hot" || flags.ret && /\bHEATING\b/.test(name) && service !== "heating_return") return true;
    if (flags.cold && service !== "cold" || flags.recirc && service !== "recirc") return true;
    if (flags.supply && service !== "heating_supply" || flags.ret && service !== "heating_return" && service !== "recirc") return true;
    if (isHeating(service) && /\b(?:DOMESTIC|DHW|DHWS)\b/.test(name)) return true;
  }
  switch (s) {
    // Neutral connector classifications are not proof of service. They are
    // traversable only within a circuit with an independently selected feed.
    case "FITTING": case "GLOBAL": case "": case "UNDEFINED": case "UNDEFINEDSYSTEMTYPE": case "OTHERPIPE": case "OTHER": case "UNKNOWN":
      return false;
    case "DOMESTICCOLDWATER": case "COLD": return service !== "cold";
    case "DOMESTICHOTWATER": case "HOT": return service !== "hot" && service !== "recirc";
    case "DOMESTICHOTWATERRETURN": case "RECIRC": return service !== "recirc";
    case "SUPPLYHYDRONIC": case "HYDRONICSUPPLY": case "HEATINGSUPPLY": return service !== "heating_supply";
    case "RETURNHYDRONIC": case "HYDRONICRETURN": case "HEATINGRETURN":
      return service !== "heating_return" && !(service === "recirc" && (flags.recirc || multiple));
    default: return true;
  }
}

export function wrongDirection(service: Service, p: PipePort, outward: boolean) {
  const d = p.direction?.trim().toLowerCase();
  const returns = service === "recirc" || service === "heating_return";
  return (d === "in" || d === "out") && (d === "out") !== (outward !== returns);
}

export type Load = { id: number; kind: "ahu" | "vav" | "fixture"; room?: string; level?: number };

export function load(service: Service, node: PipeNode, e?: FunctionEvidence): Load | undefined {
  const role = e?.role ?? node.role;
  const s = label(node);
  const id = node.id;
  const scope = { id, level: node.level != null && node.level >= 0 ? node.level : undefined, room: node.room?.trim() || undefined };
  if (role && node.role && role !== node.role) return;
  if (!isHeating(service)) {
    if (node.kind === "fixture" && !role) return { ...scope, kind:"fixture" };
    return;
  }
  if (node.kind !== "equipment" || role && role !== "ahu" && role !== "vav") return;
  const ahu = /\b(?:AHU|AIR HANDLING UNIT|AIR HANDLER|AIR HANDLING SYSTEM)\b/.test(s);
  const vav = /\b(?:VAV|ATU|AIR TERMINAL UNIT|VARIABLE AIR VOLUME|FAN POWERED BOX)\b/.test(s);
  if ((ahu || role === "ahu") && (vav || role === "vav")) return;
  if (role === "ahu" || ahu) return { ...scope, kind: "ahu" };
  if (role === "vav" || vav) return { ...scope, kind: "vav" };
}

export type Device = { id: number; role: "isolation" | "other" | "unclear"; reason: string; ref?: string };

export function valve(n: PipeNode, evidence?: FunctionEvidence): Device | undefined {
  if (n.kind !== "fitting" && n.kind !== "accessory") return;
  const info = { id:n.id, ref:evidence?.ref };
  const s = label(n);
  const role = evidence?.role ?? n.role;
  const named = /\b(?:SHUT ?OFF|ISOLATION|ISOLATING|BALL|GATE|MANUAL BUTTERFLY|GEAR OPERATED BUTTERFLY) VALVES?\b/.test(s)
    || /\bVALVE (?:BALL|GATE|SHUT ?OFF|ISOLATION)\b/.test(s);
  // A shutoff in a gauge or instrument assembly can service just that tap.
  const instrument = /\b(?:GAUGE|GAGE|MANOMETER|SNUBBER|THERMOMETER|INSTRUMENT|TRANSDUCER)\b/.test(s);
  const excluded = /\b(?:CHECK|BACK ?FLOW|MIXING|MIXER|RELIEF|SAFETY|CONTROL|PICV|REGULAT(?:OR|ING)|REDUCING VALVE|PRV|AUTOFLOW|MOTORIZED|ACTUATOR|SOLENOID|AUTOMATIC|THERMOSTATIC|DRAIN|BLOW ?DOWN|BYPASS|TEST COCK|AIR VENT|NO VALVE|WITHOUT VALVE)\b/.test(s);
  const balancing = /\b(?:BALANC(?:E|ING)|CIRCUIT SETTER|FLOW LIMITER)\b/.test(s);
  const combined = balancing && /\b(?:SHUT ?OFF|ISOLATION)\b/.test(s);
  if (evidence && n.role && evidence.role !== n.role || role === "ahu" || role === "vav" || role === "source") {
    return { ...info, role:"unclear", reason:"Conflicting component roles" };
  }
  if (instrument && (named || role==="isolation")) return { ...info, role:"unclear", reason:"Verify full-run isolation separately from instrument service" };
  if (excluded || balancing && !combined) {
    if (role === "isolation" || named && !excluded) return { ...info, role:"unclear", reason:"Verify conflicting valve functions" };
    return { ...info, role:"other", reason:"Other service or control duty" };
  }
  if (role === "other") return { ...info, role:named ? "unclear" : "other", reason:named ? "Verify conflicting label" : "Non-isolating component" };
  if (role === "isolation") return { ...info, role:"isolation", reason:"Verified isolation function" };
  if (combined) return { ...info, role:"unclear", reason:"Confirm combined shut-off function" };
  if (named) return { ...info, role:"isolation", reason:"Isolation designation" };
  if (/\b(?:STRAINER|METER|UNION|SENSOR|GAUGE|EXPANSION JOINT|FLEXIBLE CONNECTOR)\b/.test(s) && !/\bVALVE\b/.test(s)) {
    return { ...info, role:"other", reason:"Non-valve accessory" };
  }
  if (n.kind === "accessory" || /\b(?:VALVES?|BV|BFV|GLOBE|SHUT ?OFF)\b/.test(s)) {
    return { ...info, role:"unclear", reason:"Confirm valve function" };
  }
}
