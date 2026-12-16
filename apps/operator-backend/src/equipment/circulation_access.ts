/** Optional convenience pass AFTER nominal cord reach has been planned.
 * Each index is an equal-area, reachable-space sample. Disconnected samples
 * still count in the denominator. The caller supplies routed distances using
 * the same method, including cord lead, for every measured and proposed low.
 * These are empirical planning choices, never circuit or code criteria.
 */
export interface RouteEvidence {
  /** Globally distinct physical floor, not a sheet or a view. */
  floor: string;
  cordFt: number;
  samples: number;
  contourFt: number;
  available: number;
  halfReach: number;
  secondLocation: number;
}

export interface RoutePoint {
  id: string;
  x: number;
  y: number;
  /** Indices within the full and half cord length, respectively. */
  full: readonly number[];
  half: readonly number[];
}
export interface RouteOption extends RoutePoint {
  specialReview: boolean;
}
interface RouteStudy {
  floor: string;
  cordFt: number;
  samples: number;
  /** Measured polygon perimeter including both sides and returns. */
  contourFt: number;
  existing: readonly RoutePoint[];
  candidates: readonly RouteOption[];
  allowReview: boolean;
}

const uniqueFloor = (name: string) => {
  if (typeof name !== "string" || name.length>240 || !name.trim()) throw Error("invalid floor");
  return name.trim().toUpperCase();
};

function validate(scope: Pick<RouteEvidence,"samples"|"contourFt"|"cordFt">) {
  if (!Number.isInteger(scope.samples) || scope.samples<1 || scope.samples>2_000_000 ||
      !Number.isFinite(scope.cordFt) || scope.cordFt<=0 ||
      !Number.isFinite(scope.contourFt) || scope.contourFt<=0) throw Error("invalid corridor measurements");
}
const median = (xs:number[])=>{
  const sorted=[...xs].sort((a,b)=>a-b);
  return sorted[Math.floor((xs.length-1)/2)]!/2 + sorted[Math.floor(xs.length/2)]!/2;
};

export function circulationTargets(target: Pick<RouteStudy,"floor"|"cordFt"|"contourFt"|"samples">,
                                   examples: readonly RouteEvidence[]) {
  validate(target);
  const known = new Set([uniqueFloor(target.floor)]);
  for (const q of examples) {
    validate(q);
    const id=uniqueFloor(q.floor);
    if (known.has(id)) throw Error("target floor or repeated example");
    known.add(id);
    if (q.cordFt !== target.cordFt || !Number.isSafeInteger(q.available) || q.available < 0 ||
        ![q.halfReach,q.secondLocation].every(n=>Number.isInteger(n)&&n>=0&&n<=q.samples) ||
        (!q.available && q.halfReach) || (q.available<2 && q.secondLocation))
      throw Error("incompatible reach observations");
  }
  if (examples.length<3) return null;
  // Floor-level medians prevent large podium plans from dominating. This
  // perimeter proxy limits optional spending. It is not an on-centre pitch.
  const density = median(examples.map(q=>2*q.available/q.contourFt));
  if (!density) return null;
  const allowance = Math.round(target.contourFt*density/2);
  if (!Number.isSafeInteger(allowance)) throw Error("invalid allowance");
  return {
    surveyed: examples.length, allowance,
    half: Math.round(target.samples*median(examples.map(q=>q.halfReach/q.samples))),
    other:Math.round(target.samples*median(examples.map(q=>q.secondLocation/q.samples)))
  };
}

function distance(a:RoutePoint,b:RoutePoint) {
  return Math.hypot(a.x-b.x,a.y-b.y);
}

// Two receptacles at the same station don't offer two useful locations.
// This separation is a planning parameter in feet, independent of power source.
const separate = 8;

function baseCoverage(s:RouteStudy) {
  const half=new Uint8Array(s.samples), full=new Uint8Array(s.samples);
  const members:Array<RoutePoint[]|undefined>=Array(s.samples);
  for(const p of s.existing) {
    for(const j of p.half) half[j]=1;
    for(const j of p.full) {
      if (full[j]===2) continue;
      const prior=members[j]??=[];
      if (prior.some(q=>distance(q,p)>=separate)) full[j]=2;
      else {full[j]=1; prior.push(p);}
    }
  }
  return {half,full};
}

function checkRows(s:RouteStudy) {
  const ids=new Set<string>();
  for (const p of [...s.existing,...s.candidates]) {
    if (typeof p.id!=="string" || !p.id.trim() || ids.has(p.id) ||
        !Number.isFinite(p.x) || !Number.isFinite(p.y)) throw Error("invalid route point");
    ids.add(p.id);
    const full=new Set(p.full), half=new Set(p.half);
    if (full.size!==p.full.length || half.size!==p.half.length ||
        p.full.some(i=>!Number.isInteger(i)||i<0||i>=s.samples) ||
        p.half.some(i=>!full.has(i))) throw Error("invalid routed sample index");
  }
  if (!s.candidates.every(q=>typeof q.specialReview==="boolean") || typeof s.allowReview!=="boolean")
    throw Error("wall review status required");
}

function total(mask:Uint8Array, at:number) {
  return mask.reduce((n,x)=>n+Number(x>=at),0);
}

export function circulationAccess(s:RouteStudy, examples:readonly RouteEvidence[]) {
  const targets=circulationTargets(s,examples);
  checkRows(s);
  const {half,full}=baseCoverage(s);
  const counts=()=>({short:total(half,1), alternative:total(full,2), nominal:total(full,1)});
  const before=counts();
  const selected:RouteOption[]=[];
  if (targets && targets.allowance>s.existing.length) {
    const cap=Math.min(s.candidates.length,targets.allowance-s.existing.length);
    if (cap>512) throw Error("split the optional access study into smaller areas");
    const candidates = s.candidates.filter(q=>(s.allowReview || !q.specialReview) &&
      s.existing.every(p=>distance(p,q)>=separate));
    // Require a material improvement compared with one typical service area.
    const minimum=Math.max(1,Math.round(0.12*s.samples/targets.allowance));
    while (selected.length<cap) {
      const now=counts();
      const short=Math.max(0,targets.half-now.short);
      const other=Math.max(0,targets.other-now.alternative);
      if (!short && !other) break;
      let best:RouteOption|undefined, merit=0, extra=0;
      for (const q of candidates) {
        if (selected.some(p=>distance(p,q)<separate)) continue;
        let second=0, near=0;
        for (const j of q.half) if(!half[j]) near++;
        for (const j of q.full) {
          if (full[j]===1) second++;
        }
        // Short lead and easier wall review each receive twice the weight.
        const score=(2*Math.min(near,short)+Math.min(second,other))/(q.specialReview?2:1);
        if (score<minimum) continue;
        const bonus=2*near+second;
        if (!best || score>merit || (score===merit && (bonus>extra || (bonus===extra && q.id<best.id)))) {
          best=q;merit=score;extra=bonus;
        }
      }
      if (!best) break;
      for(const j of best.half) half[j]=1;
      for(const j of best.full) full[j]=Math.min(2,full[j]!+1);
      selected.push(best);
    }
  }
  return {targets, before, after:counts(), selected:selected.map(p=>p.id),
    review:selected.filter(p=>p.specialReview).map(p=>p.id)};
}
