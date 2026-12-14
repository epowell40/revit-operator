/** Align a straight assembly to physical support on this same plane.
 * Distances are in inches along the source axis from the requested start.
 * Each row is a union of measured usable intervals for a required support.
 * Callers must already have excluded openings, returns, opposite faces and
 * neighboring constructions. A point by itself provides no length evidence.
 */
type Range = readonly [number,number];
export interface SpanStudy {
  lengthIn: number;
  maxShiftIn: number;
  rows: readonly (readonly Range[])[];
}

const eps = 1e-6;
function union(row: readonly Range[]) {
  const spans: [number, number][] = [];
  if (!Array.isArray(row) || row.length>4096) throw Error("Invalid support row");
  for (const q of row) {
    if (!Array.isArray(q) || q.length !== 2 || !Number.isFinite(q[0]) || !Number.isFinite(q[1])
        || q[1]<=q[0]) throw Error("Invalid interval");
  }
  for (const [a,b] of [...row].sort((x,y)=>x[0]-y[0])) {
    const prior = spans.at(-1);
    if (prior && prior[1]+eps>=a) prior[1]=Math.max(prior[1],b);
    else spans.push([a,b]);
  }
  return spans;
}

export function fitSupportedSpan(brief: SpanStudy) {
  const {lengthIn,maxShiftIn,rows}=brief;
  if (!Number.isFinite(lengthIn) || lengthIn<=eps || !Number.isFinite(maxShiftIn)
    || maxShiftIn<0 || maxShiftIn>lengthIn/4 || !Array.isArray(rows) || rows.length===0 || rows.length>256)
    throw Error("Missing or excessive support adjustment");
  let low=-maxShiftIn, high=maxShiftIn;
  for (const row of rows) {
    // All permitted placements share the middle half of the requested run.
    // At most one connected component per row can fit it.
    const span=union(row).find(([a,b])=>a<=high+eps && b>=low+lengthIn-eps && b-a>=lengthIn-eps);
    if (!span) return {status:"held",reason:"insufficient continuous support"} as const;
    low=Math.max(low,span[0]);
    high=Math.min(high,span[1]-lengthIn);
    if (low>high+eps) return {status:"held",reason:"no common start"} as const;
  }
  const shiftIn = Math.abs(low)<=eps || Math.abs(high)<=eps ? 0 : Math.max(low,Math.min(0,high));
  return {status:"supported",shiftIn,endIn:shiftIn+lengthIn} as const;
}
