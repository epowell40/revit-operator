/** Optional fallback for empty, dedicated mobile equipment storage.
 * All coordinates and spans are in feet, heights are inches above finish.
 * Inputs are from one project and comparable phase. Include empty examples.
 * A level identifier must identify a physical floor across linked models.
 * There is no inferred circuit, branch, load or code requirement.
 */
type XY = readonly [number, number];
interface Mark {
  point: XY;
  normal: XY;
  aff: number;
}
interface Space {
  key: string;
  level: string;
  name: string;
  area: number;
}
export interface StorageExample extends Space {
  /** Only distinct architectural requests for duplex outlets. */
  marks: readonly Mark[];
}
export interface StorageRequest extends Space {
  furnished: boolean;
  reserved: boolean;
  /** Explicit service or equipment excludes this option. Only entry access may remain. */
  hasSpecificService: boolean;
  entry: readonly XY[];
}
export interface StorageRun {
  /** Along one straight face. Each sample fits BOTH tiers and a clear route up. */
  stations: readonly XY[];
}
const dot = (p: XY, q: XY) => p[0]*q[0] + p[1]*q[1];
const diff = (p: XY, q: XY): XY => [p[0]-q[0], p[1]-q[1]];
const dist = (p: XY, q: XY) => Math.hypot(...diff(p,q));
const valid = (p: XY) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
const nearby = (a: Mark, b: Mark) => dot(a.normal,b.normal)>0.95 && dist(a.point,b.point)<0.24;
function supported(name: string) {
  return /^(?:(?:MOBILE|MEDICAL) )?EQ(?:UIP(?:MENT)?)? STOR(?:AGE)?(?: RM| ROOM)?$/
    .test(name.toUpperCase().replace(/[^A-Z0-9]+/g," ").trim());
}
function median(seq: number[]) {
  const xs = [...seq].sort((a,b)=>a-b);
  return (xs[Math.floor((xs.length-1)/2)] + xs[Math.floor(xs.length/2)])/2;
}
function check(s: Space) {
  if (typeof s.key!=="string" || !s.key.trim() || typeof s.level!=="string" || !s.level.trim()
      || !Number.isFinite(s.area) || s.area<=0 || typeof s.name!=="string")
    throw Error("Missing storage identity or dimensions");
}
export function storageAllowance(target: StorageRequest, examples: readonly StorageExample[]) {
  check(target);
  if (target.furnished!==false || target.reserved!==false || target.hasSpecificService!==false ||
      !supported(target.name) || target.area<100 || target.area>400 || target.entry.length>1 ||
      !target.entry.every(valid)) return null;
  const keys = new Set<string>(), floors = new Set<string>(), paired = new Set<string>();
  const bottom: number[] = [], top: number[] = [], pitch: number[] = [];
  let total=0, area=0, strongest=0, usable=0, lowCount=0;
  for (const s of examples) {
    check(s);
    if (s.key===target.key || s.level===target.level || !supported(s.name) || s.area<65 || s.area>450) continue;
    if (keys.has(s.key)) throw Error("Repeated equipment storage example");
    keys.add(s.key);
    floors.add(s.level);
    const marks=s.marks;
    if (!Array.isArray(marks) || marks.length>96 || marks.some((a,i)=>
        !valid(a.point) || !valid(a.normal) || Math.abs(Math.hypot(...a.normal)-1)>0.001 ||
        !Number.isFinite(a.aff) || a.aff<=0 ||
        marks.slice(0,i).some(b=>nearby(a,b) && Math.abs(a.aff-b.aff)<4)))
      throw Error("Invalid or duplicate storage mark");
    area+=s.area;
    total+=marks.length;
    strongest=Math.max(strongest,marks.length);
    if (marks.length>=2) usable++;
    const lows=marks.filter(p=>p.aff>=15 && p.aff<=26);
    const heights=marks.filter(p=>p.aff>=35 && p.aff<=50);
    lowCount+=lows.length;
    for (const a of lows) {
      const match=heights.filter(b=>nearby(a,b));
      if (match.length!==1 || lows.filter(p=>nearby(p,match[0])).length!==1) continue;
      bottom.push(a.aff);
      top.push(match[0].aff);
      paired.add(s.key);
      const gaps=lows.filter(p=>p!==a && dot(p.normal,a.normal)>0.97 &&
          Math.abs(dot(diff(p.point,a.point),a.normal))<0.12).map(p=>dist(p.point,a.point));
      const gap=Math.min(...gaps);
      if (gap>1.9 && gap<6) pitch.push(gap);
    }
  }
  if (keys.size<5 || floors.size<2 || usable<0.6*keys.size || paired.size<3 ||
      top.length<8 || top.length<lowCount*0.35 || pitch.length<2) return null;
  const low=median(bottom), high=median(top);
  const consistent=top.filter((v,i)=>Math.abs(v-high)<=1 && Math.abs(bottom[i]-low)<=1);
  if (consistent.length<top.length*2/3) return null;
  // Budget for paired stations, with empty rooms counted in area. Never
  // exceed the largest measured example or one station per 32 square feet.
  const rate=Math.min(1/32, total/(2*area));
  const pairs=Math.min(Math.floor((strongest-target.entry.length)/2), Math.ceil(rate*target.area));
  if (pairs<1) return null;
  return {
    pairs, low, high, pitch:Math.min(4.5,Math.max(3,median(pitch))),
    evidence:{rooms:keys.size,floors:floors.size,pairedRooms:paired.size,paired:top.length,
      requests:total,area,largest:strongest},
  };
}

type Slot = {run: number; index: number};
interface Segment {
  run: number;
  width: number;
  offsets: number[];
}
function measure(s: StorageRun,run: number): Segment {
  const xs=s.stations;
  if (!xs.length || !xs.every(valid)) throw Error("Empty or invalid storage run");
  const offsets=xs.map(p=>dist(xs[0],p));
  for (let i=1;i<xs.length;i++) {
    const gap=dist(xs[i],xs[i-1]);
    if (gap<0.02 || gap>0.5+1e-6 || Math.abs(offsets[i]-offsets[i-1]-gap)>1e-6)
      throw Error("Split support at gaps, corners and reversals");
  }
  const span=offsets.at(-1)!;
  return {run,width:span+(xs.length>1 ? span/(xs.length-1) : 0),offsets};
}

/** Select actual samples. Never interpolate across an opening or reserve
 * part of a pair. Recheck both boxes and each riser against final geometry.
 */
export function storageSlots(target: StorageRequest, examples: readonly StorageExample[], runs: readonly StorageRun[]) {
  const budget=storageAllowance(target,examples);
  if (!budget) return {budget,stations:[] as Slot[]};
  const {pairs,pitch}=budget;
  const open=runs.map(measure).filter(r=>r.width>=2)
    .sort((a,b)=>b.width-a.width || a.run-b.run);
  const stations:Slot[]=[];
  const occupied=[...target.entry];
  const centerBank=(s:Segment,n:number) => {
    const last=s.offsets.at(-1)!;
    if ((n-1)*pitch>last+1e-6) return null;
    const result:Slot[]=[];
    const taken=[...occupied];
    for (let i=0;i<n;i++) {
      const ideal=last/2+(i-(n-1)/2)*pitch;
      const index=s.offsets.reduce((best,u,j)=>
        Math.abs(u-ideal)<Math.abs(s.offsets[best]-ideal)-1e-7 ? j : best,0);
      const xy=runs[s.run].stations[index];
      if (taken.some(p=>dist(p,xy)<pitch-0.4)) return null;
      result.push({run:s.run,index});
      taken.push(xy);
    }
    return result;
  };
  while (open.length && stations.length<pairs) {
    const available=open.reduce((a,s)=>a+s.width,0);
    const s=open.shift()!;
    const left=pairs-stations.length;
    const aim=Math.max(1,Math.round(left*s.width/available));
    const tries=Array.from({length:left},(_,j)=>j+1)
      .sort((a,b)=>Math.abs(a-aim)-Math.abs(b-aim) || b-a);
    for (const n of tries) {
      const next=centerBank(s,n);
      if (!next) continue;
      stations.push(...next);
      occupied.push(...next.map(q=>runs[q.run].stations[q.index]));
      break;
    }
  }
  return {budget,stations};
}
