/**
 * Compare the location of one inferred low outlet in a through room.
 * The caller verifies every option has physical support and measures all
 * options on the same obstacle-aware grid in feet including outlet lead.
 * The actual entrance work areas, rather than door family insertion points,
 * must appear in the samples. This is a convenience study only.
 */
export interface Reach {
  samples:number;
  reached:number;
  worstFt:number;
  meanFt:number;
  farDoorFt:number;
}
export interface RoomAccess {
  allowance:"provisional"|"requested"|"dedicated";
  onlyService:boolean;
  /** Inward unit normals. Do not omit other entrances. */
  doors:readonly (readonly [number,number])[];
  current:Reach;
  options:readonly (Reach & {clear:boolean})[];
}

function measurement(a:Reach,samples:number) {
  if (!Number.isSafeInteger(samples)||samples<=0||a.samples!==samples||
      !Number.isSafeInteger(a.reached)||a.reached<0||a.reached>samples||
      ![a.worstFt,a.meanFt,a.farDoorFt].every(v=>Number.isFinite(v)&&v>=0&&v<=a.worstFt))
    throw Error("Use a common room grid and comparable routed distances");
}

export function balanceAccess(input:RoomAccess) {
  const {doors,current,options}=input;
  if(input.allowance!=="provisional"||input.onlyService!==true||doors.length!==2)return null;
  if (!doors.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Math.abs(Math.hypot(...p)-1)<1e-4))
    throw Error("Check the two inward door normals");
  // Distinguish a pass-through from a pair of side-by-side entrances or a
  // corner where a particular latch may be the most useful location.
  const [a,b]=doors;
  if (a[0]*b[0]+a[1]*b[1]>-.5)return null;
  measurement(current,current.samples);
  if (current.reached!==current.samples)return null;
  let selected:number|undefined;
  for (const [i,q] of options.entries()) {
    measurement(q,current.samples);
    if (q.clear!==true||q.reached!==q.samples) continue;
    // Avoid trading away reach in the rest of the room to improve a doorway.
    // A one-foot deadband suppresses layout churn at the survey resolution.
    if (q.worstFt+1>current.worstFt||q.meanFt>current.meanFt||q.farDoorFt+1>current.farDoorFt)continue;
    const best=selected===undefined?null:options[selected];
    if(!best || q.worstFt<best.worstFt ||
      q.worstFt===best.worstFt && (q.meanFt<best.meanFt || q.meanFt===best.meanFt && q.farDoorFt<best.farDoorFt))
      selected=i;
  }
  if (selected===undefined)return null;
  const q=options[selected];
  return {index:selected,shorterFt:current.worstFt-q.worstFt,doorGainFt:current.farDoorFt-q.farDoorFt,
    review:"Confirm door swings, wall detail, equipment access and any special protection."};
}
