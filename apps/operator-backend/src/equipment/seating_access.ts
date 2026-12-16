/** Suggest discretionary guest or staff seating access on surveyed walls.
 * Distances and positions are in feet. The caller checks the room, face,
 * vertical support, work-space and unobstructed reach for every sample.
 * A proposed USB feature is an editable project assumption.
 */
type XY = readonly [number,number];
interface Footprint {
  xy: XY;
  seats: readonly number[];
}
interface Example {
  key: string;
  floor: string;
  outlets: number;
  charging: number;
}
export interface SeatAccess {
  key: string;
  floor: string;
  /** Floor area in square feet. Each multi-seat position is listed separately. */
  area: number;
  seats: readonly XY[];
  /** Existing low general service only. Reserved equipment does not qualify. */
  fixed: readonly Footprint[];
  /** Each candidate must already clear every fixed or held service. */
  options: readonly (Footprint & {marginFt:number})[];
  /** Comparable rooms in the same use group. Include empty rooms. */
  peers: readonly Example[];
}

function key(s: string) {
  return typeof s==="string" && s.trim().length>0;
}
function ok(p: XY) {
  return Array.isArray(p) && p.length===2 && p.every(Number.isFinite);
}
const gap=(p:XY,q:XY)=>Math.hypot(p[0]-q[0],p[1]-q[1]);

function custom(plan: SeatAccess) {
  const keys=new Set<string>(), floors=new Set<string>();
  let outlets=0, charging=0, withUsb=0;
  for (const p of plan.peers) {
    if (p.key===plan.key || p.floor===plan.floor) continue;
    if (!key(p.key)||!key(p.floor)||keys.has(p.key)||!Number.isSafeInteger(p.outlets)||
      p.outlets<0||p.outlets>5000||!Number.isSafeInteger(p.charging)||p.charging<0||p.charging>p.outlets)
      throw Error("Ambiguous seat example");
    keys.add(p.key);
    floors.add(p.floor);
    outlets+=p.outlets;
    charging+=p.charging;
    if (p.charging) withUsb++;
  }
  const usb=keys.size>=4 && floors.size>=2 && outlets>=8 && 3*charging>=2*outlets && 2*withUsb>=keys.size;
  return {rooms:keys.size, floors:floors.size, outlets, charging, usb};
}

export function seatingAccess(plan: SeatAccess) {
  const {seats, area, fixed, options}=plan;
  if (!key(plan.key) || !key(plan.floor) || !Number.isFinite(area) || area<=0 ||
      seats.length>5000 || !seats.every(ok) || options.length>50000)
    throw Error("Invalid seating group");
  const checked=(x:Footprint)=>{
    if (!ok(x.xy) || !Array.isArray(x.seats) || x.seats.some(i=>!Number.isInteger(i)||i<0||
        i>=seats.length||gap(x.xy,seats[i])>5.000001))
      throw Error("Unsupported seat claim");
    return [...new Set(x.seats)];
  };
  const served=new Set(fixed.flatMap(checked));
  const before=served.size;
  const candidates=options.map(p=>{
    if (!Number.isFinite(p.marginFt)||p.marginFt<0) throw Error("Invalid end clearance");
    return checked(p);
  });
  const evidence=custom(plan);
  // An upper bound, never a demand. Each selection must reach another seat.
  const max=Math.ceil(Math.min(seats.length/(seats.length>12?3:2),area/60));
  const remaining=Math.min(2,Math.max(0,max-fixed.length));
  const picks:{index:number;gain:number[]}[]=[];
  while(picks.length<remaining) {
    let best:{index:number; gain:number[]; score:number}|undefined;
    for (const [i,p] of options.entries()) {
      const gain=candidates[i].filter(j=>!served.has(j));
      if (!gain.length || fixed.some(q=>gap(q.xy,p.xy)<4.4) ||
          picks.some(q=>gap(options[q.index].xy,p.xy)<4.4)) continue;
      const score=Math.min(1.5,p.marginFt)*.4-gain.reduce((z,j)=>z+Math.abs(gap(p.xy,seats[j])-2.2),0);
      if (!best || gain.length>best.gain.length ||
          (gain.length===best.gain.length && score>best.score+1e-6)) best={index:i,gain,score};
    }
    if (!best) break;
    for (const j of best.gain) served.add(j);
    picks.push({index:best.index,gain:best.gain});
  }
  return {picks,before,after:served.size,unserved:seats.map((_,i)=>i).filter(i=>!served.has(i)),evidence};
}
