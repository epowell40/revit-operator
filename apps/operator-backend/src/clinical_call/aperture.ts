import { z } from "zod";

// One selected mounting face, one axis-aligned rectangular assembly.
// This only tests necessary conditions. No automatic opening assignment.
const id = z.int().positive(), count = z.int().nonnegative();
const coord = z.number().min(-1e7).max(1e7);
const size = z.number().positive().max(240);
const text = z.string().trim().min(1).max(192);
const xy = z.tuple([coord, coord]);
const point = z.tuple([coord, coord, coord]);
const cut = z.tuple([coord, coord, size, size, z.number().positive().max(1.001), point, z.boolean()]);
const survey = z.strictObject({
  source: count, element: id, room: id,
  floorOriginFt: point, right: xy, inward: xy, solids: id, smallLoops: count, geometryGaps: count,
  columns: text, limits: z.string().max(512),
  planes: z.array(z.strictObject({
    depthIn: coord, cuts: z.array(cut).min(1).max(512)
  })).min(1).max(64)
}).refine(s => {
  const [nx, ny] = s.inward;
  if (s.room===s.element || Math.abs(Math.hypot(nx, ny) - 1) > .00001 ||
    Math.hypot(s.right[0] + ny, s.right[1] - nx) > .00001) return false;
  let n = 0;
  return s.planes.every((p, i) => {
    if (i && s.planes[i-1].depthIn <= p.depthIn) return false;
    return p.cuts.every(([x, y, , , , at]) => {
      const u = at.map((q, j) => (q - s.floorOriginFt[j]) * 12);
      return ++n <= 512 && Math.abs(u[2] - y) < .002 &&
        Math.abs(u[0]*nx + u[1]*ny - p.depthIn) < .01 &&
        Math.abs(-u[0]*ny + u[1]*nx - x) < .002;
    });
  });
}, "Check panel basis, level, depth order, center transforms and survey size.");
const probe = z.strictObject({
  role: text, front: count.describe("Zero-based cut index on the chosen plane."),
  deeper: z.array(z.tuple([count,count])).max(8)
    .describe("Explicit matching [plane,cut] pairs checked in section. Zero-based. Never pair by row index alone."),
  association: z.enum(["supported", "conflicting", "unverified", "reserved"]),
  levelIn: coord.optional().describe("Independent proposed center above source level. Resolve finish offset first.")
});
const input = z.strictObject({
  survey: survey.describe("Original current operator_survey_design openings result."),
  plane: count.describe("Zero-based mounting plane index. Verify intended surface in elevation."),
  evidence: text.describe("Hardware geometry source, intended mount detail and proposed assignment basis."),
  coverIn: z.tuple([size, size]).describe("Measured flush cover width and height. Use one undivided plate."),
  through: z.strictObject({
    sizeIn: z.tuple([size, size, size]).describe("Full rectangular section passing through face, width, height and depth."),
    offsetIn: xy.describe("Body center minus cover center in survey right and up axes.")
  }).optional().describe("Omit for unknown throat, rear-installed boxes or an unverified mounting system."),
  edgeIn: z.number().nonnegative().max(12).describe("Specified cover overlap per edge. Zero tests geometric limits only."),
  gapIn: z.number().nonnegative().max(12).describe("Specified penetration clearance per edge. Zero tests geometric limits only."),
  probes: z.array(probe).max(8).describe("Explicit alternatives to inspect. Leave empty for an elimination pass only.")
});
type P = z.infer<typeof input>;
type Cut = z.infer<typeof cut>;
type Pair = [number,number];
const round = (x:number) => Math.round(x*1e4)/1e4;
const pair = (fn:(j:0|1)=>number):Pair => [fn(0),fn(1)];
const eps = .01; // Numerical review band, never an installation allowance.

function calculate(q:P) {
  const { survey:s, through:b } = q;
  const face = s.planes[q.plane];
  if (!face) throw Error("Missing selected plane.");
  const context = { source:s.source, element:s.element, room:s.room, plane:q.plane, evidence:q.evidence };
  if (s.geometryGaps) return { ...context, status:"hold", reason:"Incomplete geometry. Recheck the panel before screening." };
  const base = {
    ...context, throughChecked:!!b, frontCuts:face.cuts.length, smallLoops:s.smallLoops, reviewBandIn:eps,
    limits:"Rectangular bounds only, installed square to panel. No free-slot inference. Check actual profile, mounting details, backing, other services, access and elevations."
  };
  // Solve the shared center coordinates exactly even if centered hardware
  // would fail. For each axis the trim must contain the entire front cut,
  // while each relevant cut must contain the full penetrating body.
  function screen(f:Cut, deeper:Cut[]) {
    const cover = pair(j => (q.coverIn[j] - f[j===0?2:3])/2 - q.edgeIn);
    const lo = pair(j => f[j] - cover[j]), hi = pair(j => f[j] + cover[j]);
    let body = false, area = false;
    for (const hole of b ? [f,...deeper] : []) {
      if (!b) break;
      for (const j of [0,1] as const) {
        const d = (hole[j===0?2:3] - b.sizeIn[j])/2 - q.gapIn;
        const u = hole[j] - b.offsetIn[j];
        if (d < -eps) body = true;
        lo[j] = Math.max(lo[j],u-d);
        hi[j] = Math.min(hi[j],u+d);
      }
      if (Math.max(0,b.sizeIn[0]-eps)*Math.max(0,b.sizeIn[1]-eps) > hole[2]*hole[3]*hole[4]) area = true;
    }
    const slack = pair(j => (hi[j]-lo[j])/2);
    const reasons = [
      ...(Math.min(...cover) < -eps ? ["cover_short"] : []),
      ...(body ? ["body_oversize"] : []),
      ...(area && !body ? ["body_area"] : [])
    ];
    if (!reasons.length && Math.min(...slack) < -eps) reasons.push("no_common_center");
    return { slack, reasons, lo, hi };
  }
  const rejected = face.cuts.map(c => screen(c,[]).reasons);
  const countReason = (k:string) => rejected.filter(r => r.includes(k)).length;
  const frontOnly = { impossible:rejected.filter(r=>r.length).length,
    cover:countReason("cover_short"), body:countReason("body_oversize"), area:countReason("body_area"),
    combined:countReason("no_common_center") };
  const alternatives = q.probes.map(p => {
    const f = face.cuts[p.front];
    if (!f) throw Error("Missing front opening.");
    const seen = new Set<number>();
    const issues:string[] = [];
    if (!f[6]) issues.push("review_room_side");
    if (p.association !== "supported") issues.push(p.association);
    if (!b) issues.push("verify_throat");
    if (f[4]<.999) issues.push("verify_profile");
    const deeper = p.deeper.flatMap(([index,k]) => {
      const plane = s.planes[index], c = plane?.cuts[k];
      if (!c || index<=q.plane || seen.has(index) ||
          Math.abs(c[0]-f[0])*2 >= c[2]+f[2] || Math.abs(c[1]-f[1])*2 >= c[3]+f[3])
        throw Error("Verify matching rear layers, one overlapping cut per deeper plane.");
      seen.add(index);
      if (!b) return [];
      const back = face.depthIn-plane.depthIn;
      if (Math.abs(back-b.sizeIn[2])<=eps) issues.push("review_depth");
      return back < b.sizeIn[2]-eps ? [c] : [];
    });
    if (b && s.planes.some((plane,i)=>i>q.plane && !seen.has(i) &&
          face.depthIn-plane.depthIn < b.sizeIn[2]+eps &&
          plane.cuts.some(c=> Math.abs(c[0]-f[0])*2 < c[2]+f[2] && Math.abs(c[1]-f[1])*2 < c[3]+f[3])))
      issues.push("verify_deeper_openings");
    if (deeper.some(c=>c[4]<.999)) issues.push("verify_rear_profile");
    const { reasons, slack, lo, hi } = screen(f,deeper);
    const alignment = pair(j => j===1 && p.levelIn!==undefined ? p.levelIn : f[j]);
    const out = pair(j=>Math.max(0,lo[j]-alignment[j],alignment[j]-hi[j]));
    if (!reasons.length && Math.max(...out)>eps) issues.push("proposed_center_outside");
    if (!reasons.length && (Math.min(...slack)<=eps || [0,1].some(j => Math.min(alignment[j]-lo[j],hi[j]-alignment[j])<=eps) && Math.max(...out)<=eps)) issues.push("edge_review");
    const layers = [f,...deeper];
    return {
      role:p.role, front:p.front, centerHostFt:f[5], levelIn:f[1], checkedLayers:layers.length,
      status:reasons.length ? "eliminated" : issues.length ? "hold" : "inspect",
      reasons, issues,
      minCoverIn:pair(j=>round(f[j===0?2:3]+2*q.edgeIn)),
      ...(b ? { maxCommonThroatIn:pair(j=>round(Math.max(0,
        Math.min(...layers.map(c=>c[j]+c[j===0?2:3]/2)) -
        Math.max(...layers.map(c=>c[j]-c[j===0?2:3]/2)) - 2*q.gapIn))) } : {}),
      ...(reasons.length || Math.min(...slack) < 0 ? {} : {
        centerWindowsIn:[0,1].map(j=>[round(lo[j]),round(hi[j])]), outsideByIn:out.map(round)
      })
    };
  });
  return { ...base, frontOnly, alternatives,
    action:frontOnly.impossible===face.cuts.length ?
      "No surveyed opening on this face fits these assumptions. Confirm trim, throat, adapter or alternate mounting with supplier once per verified assembly variant. Keep service demand." :
      "Inspect only independently assigned openings. Resolve all holds before any placement." };
}
export const callAperture = {
  note: "Screen one assembly face and one rectangular cover and through-body model. Test necessary fit on the observed front cuts. Check assigned rear layers, offsets and center elevations separately. A remaining interval never verifies installation or function.",
  single:true, input, calculate
};
