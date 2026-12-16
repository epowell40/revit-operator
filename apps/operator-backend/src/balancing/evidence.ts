import type { BalancingEvidence, BalancingInput, BalancingNode } from "./schema.js";

function words(s: string): string {
  return s.replace(/([a-z])([A-Z])/g, "$1 $2").toUpperCase()
    .replace(/\b([OMF])\.\s*([BVSD])\.\s*D\b/g, "$1$2D")
    .replace(/[^A-Z0-9]+/g, " ").trim();
}

function label(n: BalancingNode): string {
  // A mark is an identifier. It might describe the system or the adjacent device.
  return words([n.family, n.type, n.description, n.partType].join(" "));
}

export function cap(n: BalancingNode): boolean {
  return n.kind === "fitting" && n.ports.length === 1 && /\b(?:END ?CAP|CAP|PLUG|BLANK END)\b/.test(label(n));
}

export function terminalUnit(n: BalancingNode): boolean {
  const s = label(n);
  if (n.kind !== "equipment" && n.kind !== "accessory") return false;
  if (/\b(?:DAMPER|AHU|AIR HANDLING UNIT|FAN COIL|EXHAUST FAN|FCU)\b/.test(s)) return false;
  return /\b(?:AIR TERMINAL UNIT|AIR TERMINAL BOX|VAV BOX|CAV BOX|VARIABLE AIR VOLUME BOX|FAN POWERED BOX|VAV TERMINAL)\b/.test(s)
    || n.kind === "equipment" && /\b(?:VAV|CAV|ATU|FPB|VARIABLE AIR VOLUME TERMINAL)\b/.test(s);
}

export type Observation = { id: number; role: "manual" | "other" | "unclear"; reason: string; ref?: string };

const notBalancing = /\b(?:FIRE|SMOKE|LIFE SAFETY|FSD|FD|SD|COMBINATION FIRE|BACK ?DRAFT|BDD|GRAVITY|RELIEF|BAROMETRIC|ISOLATION|SHUT ?OFF|MOTORIZED|MOTORISED|ACTUATED|ACTUATOR|AUTOMATIC|MODULATING|PNEUMATIC|ELECTRIC|CONTROL VALVE|NON MANUAL)\b/;
const damper = /\b(?:DAMPERS?|MBD|MVD|MVCD|MCD|OBD|VD|VCD|FSD|SD|FD|BDD|BD|MD)\b/;
const manual = /\b(?:MBD|MVD|MVCD|BALANC(?:E|ING) DAMPERS?|MANUAL (?:AIR )?(?:VOLUME )?(?:CONTROL )?DAMPERS?|DAMPER MANUAL|HAND QUADRANT)\b/;
const qualification = /\b(?:NO|NOT|NEVER|WITHOUT|W O|EXCLUDE|OMIT|EXCEPT|UNLESS|OPTIONAL|OPTION|IF|WHERE|MAY|TBD|VERIFY|BY OTHERS|AS REQUIRED|ALTERNATE|OR)\b/;

export function observe(n: BalancingNode, evidence?: BalancingEvidence): Observation | undefined {
  if (n.kind !== "accessory" && n.kind !== "fitting") return;
  const s = label(n);
  const info = { id: n.id, ref: evidence?.ref };
  const hasDamper = damper.test(s);
  const affirmative = manual.test(s) && hasDamper;
  const negative = /\b(?:WITHOUT|NO|W O|LESS|OMIT)\b.{0,23}\b(?:DAMPER|MBD|VD|MVD|VCD)\b/.test(s);
  if (notBalancing.test(s) || negative) {
    if (evidence?.role === "manual" || affirmative && !negative) {
      return { ...info, role: "unclear", reason: "Conflicting manual and non-balancing evidence" };
    }
    return { ...info, role: "other", reason: negative ? "Damper excluded by type" : "Other damper function" };
  }
  if (evidence) {
    if (evidence.role === "other" && affirmative) {
      return { ...info, role: "unclear", reason: "Manual label conflicts with cited function" };
    }
    return { ...info, role: evidence.role, reason: "Cited component function" };
  }
  if (affirmative && !qualification.test(s)) return { id: n.id, role: "manual", reason: "Manual balancing designation" };
  if (hasDamper || n.kind === "accessory" && !/\b(?:SILENCER|ATTENUATOR|SENSOR|SOUND TRAP|FILTER|ACCESS DOOR|FLEXIBLE CONNECTOR|AIR FLOW STATION|COIL|HUMIDIFIER)\b/.test(s)) {
    return { id: n.id, role: "unclear", reason: "Confirm manual function or rule out this component" };
  }
}

// A volume-adjustable rated accessory can be specified for balancing. The
// wording establishes intent only. Never infer a balancing function from a
// fire rating, a fusible link alone, an accessory list, or a product name.
export function combinedVolumeOption(text?: string | null): boolean {
  if (!text) return false;
  const s = words(text);
  if (qualification.test(s) || /\b(?:REPLACE|REMOVE|EXISTING|DELETE|EXCLUDED|OMITTED|LESS|NONE|ONLY|INSTEAD|ISOLATION|ACTUATED|MOTORI[ZS]ED|AUTOMATIC|SMOKE|ALSO|AND)\b/.test(s)) return false;
  return /\b(?:FUSIBLE VOLUME ADJUSTMENT CONTROL|VOLUME ADJUST[AI]BLE (?:FUSIBLE )?LINK (?:FIRE |RADIATION )?DAMPER|(?:FIRE|RADIATION) DAMPER WITH (?:A )?VOLUME ADJUST[AI]BLE (?:FUSIBLE )?LINK)\b/.test(s);
}

export type Clause = "option" | "face" | "singleUnit" | "required" | "review";
const face = /\b(?:OBD|OPPOSED BLADE DAMPER|FACE ADJUSTABLE DAMPER|FACE ADJUSTED DAMPER|DAMPER ADJUSTABLE (?:AT|FROM) (?:THE )?FACE)\b/;
export function integralHint(n: BalancingNode): boolean {
  // A type can mention an adjustable link or a combined safety device.
  // Request a check before adding another damper. Never infer a service
  // credit or any safety function from this signal.
  const s=words(label(n)+" "+(n.typeRemarks??""));
  return face.test(s) || /\b(?:VOLUME|BALANCING|FLOW)\b/.test(s)
    && /\b(?:ADJUST\w*|MANUAL|REGULAT\w*)\b/.test(s)
    && /\b(?:DAMPERS?|DAMPERED|BLADES?|OBD|MVD|VD)\b/.test(s);
}

function clause(text: string): Clause {
  const s = words(text);
  if (combinedVolumeOption(text)) return "option";
  if (face.test(s)) {
    if (qualification.test(s) || notBalancing.test(s) || /\b(?:REPLACE|REMOVE|EXISTING|IN DUCT|BRANCH DAMPER|ALSO|AND|IN ADDITION|MBD|MVD|MANUAL BALANCING)\b/.test(s)) return "review";
    return "face";
  }
  if (/\b(?:DAMPERS? (?:ARE |IS )?NOT REQUIRED|(?:MAY )?OMIT (?:BALANCING )?DAMPERS?) DOWNSTREAM OF (?:A )?(?:AIR )?TERMINAL UNITS? SERVING (?:ONLY )?(?:A SINGLE|ONE|1) AIR DEVICE\b/.test(s)
      && !/\b(?:UNLESS|EXCEPT|ONLY IF|WHERE|BUT|IF|OR|AND)\b/.test(s)) return "singleUnit";
  if (/\b(?:PROVIDE|INSTALL|REQUIRED|REQUIRE)\b/.test(s)
      && /\b(?:BALANCING DAMPERS?|MVD|MBD|MANUAL (?:VOLUME )?DAMPERS?)\b/.test(s)
      && !qualification.test(s)) return "required";
  return "review";
}

export function notesFor(input: BalancingInput, id: number) {
  return (input.notes ?? []).filter(n => n.terminalIds.includes(id))
    .map(n => ({ ref: n.ref, clause: clause(n.text) }));
}
