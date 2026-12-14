/**
 * Plan a coordination allowance in an empty support room, using complete
 * project examples from different physical floors. Nothing here resolves a
 * circuit or authorizes a wall penetration. Callers must supply the entire
 * comparable population, including known zeros and unresolved callouts.
 */
interface Space {
  key: string;
  level: string;
  name: string;
  areaFt2: number;
}
export interface SupportTarget extends Space {
  occupiedOrReserved: boolean;
}
export interface SupportExample extends Space {
  /** True only after resolving enlarged plans, duplicate views and conflicts. */
  complete: boolean;
  /** Include other, nonstandard plates as "other". */
  marks: readonly {
    id: string;
    kind: "lowDuplex" | "other";
    hint: "normal" | "emergency" | "unknown";
  }[];
}

export function supportUse(name: string) {
  const n = name.toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
  if (/^(?:ELEC(?:T|TRICAL)?|ELECTRICAL DISTRIBUTION|ELEC DISTR)(?: (?:ROOM|RM|CLOSET|CL))?$/.test(n)) return "distribution";
  if (/^(?:FIRE ALARM|FACP)(?: (?:ROOM|RM|CLOSET|CL))?$/.test(n)) return "alarm";
  if (/^(?:ERRCS|ERCES|B ?D ?A|EMERGENCY RESPONDER RADIO COVERAGE)(?: (?:ROOM|RM|CLOSET|CL))?$/.test(n)) return "radio";
  return null;
}

const clean = (s: string) => {
  if (typeof s !== "string" || !s.trim() || s.length > 256) throw Error("invalid space identity");
  return s.trim().toUpperCase();
};
function check(r: Space) {
  if (!Number.isFinite(r.areaFt2) || !(r.areaFt2 > 0)) throw Error("invalid support room size");
  clean(r.name);
  clean(r.key);
  clean(r.level);
}

export function supportProgram(target: SupportTarget, examples: readonly SupportExample[]) {
  check(target);
  const use = supportUse(target.name);
  if (!use || target.occupiedOrReserved !== false || target.areaFt2 < 12 ||
      target.areaFt2 > (use === "distribution" ? 250 : 90)) return null;
  const rooms = new Set<string>(), marks = new Set<string>();
  const complete: SupportExample[] = [];
  let unresolved = 0;
  for (const r of examples) {
    check(r);
    const id = clean(r.key), level = clean(r.level);
    if (id === clean(target.key) || level === clean(target.level)) throw Error("target in support examples");
    if (rooms.has(id)) throw Error("repeated support room");
    rooms.add(id);
    if (supportUse(r.name) !== use || r.areaFt2 / target.areaFt2 < 0.5 ||
        r.areaFt2 / target.areaFt2 > 2 || r.areaFt2 > (use === "distribution" ? 250 : 90) || r.areaFt2 < 12) continue;
    if (r.complete !== true) {
      unresolved++;
      continue;
    }
    for (const m of r.marks) {
      const key = clean(m.id);
      if (marks.has(key)) throw Error("duplicated plate across support details");
      marks.add(key);
      if (!["lowDuplex","other"].includes(m.kind) ||
          !["normal","emergency","unknown"].includes(m.hint)) throw Error("unrecognized example");
    }
    complete.push(r);
  }
  if (!complete.length || unresolved > complete.length / 2) return null;

  // Decide on the whole number of devices together, independent of branch.
  // Known zero and mixed profile rooms vote against further provisions.
  for (const count of [1,2]) {
    const agree = complete.filter(r => r.marks.length === count && r.marks.every(m => m.kind === "lowDuplex"));
    const levels = new Set(agree.map(r => clean(r.level)));
    if (levels.size < 2 || 3 * agree.length < 2 * complete.length) continue;
    const hints = agree.map(r => r.marks.map(m => m.hint).sort().join("/"));
    const mix = hints.every(h => h === hints[0] && !h.includes("unknown")) ? hints[0]! : null;
    return {
      use, count, mix, comparable: complete.length, unresolved,
      samples: agree.map(r => r.key).sort(), levels: levels.size,
      disposition: "coordination-only" as const
    };
  }
  return null;
}
