import { z } from "zod";
import { reconcileOutletRoles } from "../equipment/general_power.js";
import { checkService, familyEvidence, service } from "./service.js";
import { id } from "./inventory.js";

const point = z.strictObject({
  key: id.max(64),
  room: id, role: id,
  side: id.optional().describe("Verified serving-side key. Omit for a plan-only comparison."),
  x: z.number().min(-1e6).max(1e6),
  y: z.number().min(-1e6).max(1e6),
  affIn: z.number().min(-2400).max(2400).optional()
});
const input = z.strictObject({
  scope: id.describe("A measured area on one level and phase after link transforms."),
  maxIn: z.number().min(0).max(480),
  tieIn: z.number().min(0).max(120),
  expected: z.array(point).min(1).max(16),
  requiredService: service.optional().describe("One service per comparison. Requires outlet evidence on each eligible observation. Defaults to data when family evidence is supplied."),
  observed: z.array(point.extend({ family: familyEvidence.optional() })).max(24)
});

type Point = z.infer<typeof point>;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y) * 12;

// Use the existing maximum cardinality planner on a common plan plane.
// Real elevations can be absent, generic defaults or deliberate alternatives.
// Retain them separately and never treat a geometric pair as wired service.
function project(p: Point) {
  return { x: p.x, y: p.y, kind: JSON.stringify([p.room, p.role, p.side ?? null]), aff: 0 };
}

function calculate({ scope, maxIn, tieIn, expected, observed, requiredService }: z.infer<typeof input>) {
  for (const group of [expected, observed]) {
    if (new Set(group.map(p => p.key)).size !== group.length) throw new Error("Resolve duplicate source IDs first.");
  }
  // Filter before allocation so an incompatible near neighbor cannot win
  // or create a false tie. Preserve all original indices and leftovers.
  const required = requiredService ?? (observed.some(p => p.family) ? "data" : undefined);
  const withheld: { key: string; reason: string }[] = [];
  const a = expected.map(project), b = observed.map(p => {
    const q = project(p);
    if (required) {
      const service = checkService(required, p.family);
      if (!service.supported) {
        withheld.push({ key: p.key, reason: service.basis });
        q.kind = "withheld"; // Expected kinds are JSON tuples.
      }
    }
    return q;
  });
  const { requestByRole, unmatched } = reconcileOutletRoles(a, b, maxIn / 12);
  function eligible(i: number, j: number) {
    return a[i].kind === b[j].kind && distance(expected[i], observed[j]) <= maxIn + 1e-8;
  }
  const rows = expected.map((p, i) => {
    const j = requestByRole[i];
    if (j === null) {
      return { expected: p.key, status: observed.some((_, k) => eligible(i, k)) ? "contested" : "no_candidate" };
    }
    const q = observed[j];
    const deltaIn = distance(p, q);
    // A maximum-cardinality allocation alone cannot resolve ties, redundant
    // source objects or a non-nearest pairing. Surface these for inspection.
    const ambiguous = observed.some((r, k) => k !== j && eligible(i, k) && distance(p, r) <= deltaIn + tieIn)
      || expected.some((r, k) => k !== i && eligible(k, j) && distance(q, r) <= deltaIn + tieIn);
    return {
      expected: p.key, observed: q.key, deltaIn,
      status: ambiguous ? "ambiguous" : p.side ? "candidate" : "plan_only",
      heightDeltaIn: p.affIn === undefined || q.affIn === undefined ? null : q.affIn - p.affIn
    };
  });
  return { scope, rows, ...(required && { requiredService: required, withheld }), leftOver: unmatched.map(j => observed[j].key) };
}

export const reconcile = {
  input,
  calculate,
  note: "Compare two inventories one-to-one, including duplicates and gaps. Plan XY in feet, distances and optional AFF in inches. Require registered scale at the measured crop, never an estimated pixel scale. Check the actual work position before using a distance match. Match within the same room, role and serving side. Omit side on both lists only for plan-only hints. Include all competing observations in the same item. Ambiguous assignments need inspection. Supply requiredService and observed family evidence to screen service boxes. Otherwise compare geometry only. No pair establishes service or authorizes reuse or deletion."
};
