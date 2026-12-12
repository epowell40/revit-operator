/**
 * A single visible appliance in an ordinary non-sleeping room.
 * Project must explicitly select NFPA 72 (2013), 18.5.5.1 and 18.5.5.4.1–7.
 * See pp. 72-109–111. https://cityofdevine.org/wp-content/uploads/2016/11/NFPA-72-National-Fire-Alarm-and-Signaling-Code-2013-ed-pdf.pdf#page=113
 * Feet above the local finished floor. Use axes parallel to the room walls.
 * This geometric screen does not determine device demand or certify coverage.
 */
type Point = { x: number; y: number };
type Wall = "left" | "right" | "bottom" | "top";
export interface StrobeStudy {
  edition: string;
  scope: "single-nonsleeping-room" | "other";
  // Enclosing rectangle of one unobstructed room. Irregular footprints need
  // separate checks for line of sight from each proposed point.
  box: { left: number; right: number; top: number; bottom: number };
  point: Point;
  surface: "ceiling" | "structure" | "suspended" | "assumed" | "wall";
  lensTopFt: number;
  wall?: Wall;
  lensBottomFt?: number;
  // Verified for the actual mounting orientation, voltage and product variant.
  product?: { reference: string; orientation: "wall" | "ceiling"; settingsCd: number[] };
  lensVerified: boolean;
  sightlinesVerified: boolean;
}

// (maximum lens AFF, limiting square side, effective cd), Table 18.5.5.4.1(b).
// A higher maximum height also admits a lower lens. Never interpolate.
const ceiling = [
  [10,20,15], [10,30,30], [10,40,60], [10,44,75],
  [20,20,30], [20,30,45], [20,44,75], [20,46,80],
  [30,20,55], [30,30,75], [30,50,95], [30,53,110], [30,55,115],
  [30,59,135], [30,63,150], [30,68,177], [30,70,185]
];
const wallSingle = [
  [20,15], [28,30], [30,34], [40,60], [45,75], [50,94], [54,110],
  [55,115], [60,135], [63,150], [68,177], [70,184], [80,240], [90,304],
  [100,375], [110,455], [120,540], [130,635]
];

export type Screen = {
  status: "unscored" | "provisional" | "screened";
  reasons: string[];
  squareFtSide?: number;
  minimumCd?: number;
  settingCd?: number;
  reference?: string;
};

export function screenStrobe(s: StrobeStudy): Screen {
  const skip = (reason: string): Screen => ({ status: "unscored", reasons: [reason] });
  if (s.edition !== "2013" || s.scope !== "single-nonsleeping-room") return skip("outside study profile");
  const { left, right, bottom, top } = s.box;
  const { x, y } = s.point;
  if (![x,y,left,right,bottom,top,s.lensTopFt].every(Number.isFinite) ||
      right <= left || top <= bottom || s.lensTopFt <= 0 ||
      x < left || x > right || y < bottom || y > top) return skip("invalid geometry or height");
  const dx = Math.max(x-left, right-x), dy = Math.max(y-bottom, top-y);
  const vertical = s.wall === "left" || s.wall === "right";
  const onWall = s.surface === "wall";
  let squareFtSide: number;
  let minimumCd: number | undefined;
  if (onWall) {
    if (!s.wall || !["left","right","top","bottom"].includes(s.wall) ||
        Math.abs((vertical ? x : y) - s.box[s.wall]) > 1e-6) return skip("wall projection required");
    if (!Number.isFinite(s.lensBottomFt) || s.lensBottomFt! < 80/12 ||
        s.lensTopFt > 96/12 || s.lensTopFt <= s.lensBottomFt!) return skip("verify whole wall lens height or alternate method");
    squareFtSide = vertical ? Math.max(right-left, 2*dy) : Math.max(top-bottom, 2*dx);
    minimumCd = wallSingle.find(([size]) => squareFtSide <= size)?.[1];
  } else {
    if (!["ceiling","suspended","structure","assumed"].includes(s.surface) ||
        x === left || x === right || y === top || y === bottom) return skip("verify overhead position");
    if (s.lensTopFt > 30) return skip("evaluate suspended or wall alternative");
    squareFtSide = 2*Math.max(dx,dy);
    minimumCd = ceiling.find(([height,size]) => s.lensTopFt <= height && squareFtSide <= size)?.[2];
  }
  if (!minimumCd) return skip("outside single appliance range");
  const reasons: string[] = [];
  if (!s.lensVerified || s.surface === "assumed") reasons.push("verify support and lens AFF");
  if (!s.sightlinesVerified) reasons.push("verify sightlines");
  const product = s.product;
  const settings = product?.reference.trim() && product.orientation === (onWall ? "wall" : "ceiling")
    ? product.settingsCd.filter(cd => Number.isFinite(cd) && cd > 0) : [];
  const settingCd = settings.filter(cd => cd >= minimumCd!).sort((a,b) => a-b)[0];
  if (!settingCd) reasons.push(settings.length ? "no qualifying setting" : "verify product and orientation");
  return { status: reasons.length ? "provisional" : "screened", squareFtSide, minimumCd,
    settingCd, reference: settingCd ? product?.reference : undefined, reasons };
}

export function strobeGuidance(request: string): string {
  if (!/\b(?:strobes?|candela|visible notification|visual notification|speaker[- ]?strobes?)\b/i.test(request)) return "";
  const lines = [
    "For strobe studies, separate the requested scope, device demand, coverage, mounting and physical coordination. Use the project edition, amendments, approved criteria and listed product settings. Report a calculated minimum separately from a selectable rating. Never infer a product setting from a family default.",
    "Use the local finished floor and actual lens height, including offsets. Verify the underside of the linked or host ceiling at the candidate point and its phase. If absent inspect structure and suspension options, then suitable walls and the wall-specific rule. A plausible scenario from neighboring rooms is provisional. Report its basis and sensitivity and do not commit a guessed support or rating as verified.",
    "For a single appliance and a simple room polygon, check the sightline past each reentrant corner using the ordered inward edge half-planes. Inspect openings and internal obstructions independently. At tile or wall alternatives recalculate the effective side and rating. If a suitable point is unavailable, flag a layout review.",
    "Compare working same-family examples for visibility flags, including directional Horn Right/Left/Top/Bottom switches and candela text. A new instance may display two symbols. Match the intended function and mounting without changing shared types. Inspect the rendered plan for duplicate symbols or obscured room tags. Repair only identified differences.",
    "Check the full room after moving to a free tile or aligning with hard ceiling fixtures. Use physical footprints, not oversized annotation or clearance geometry. Respect holes, occlusion, other devices, and missing links. Keep corridors, sleeping areas, multiple devices, synchronization and performance-based alternatives separate. Read back instance cd, mount flags and world positions. Do not change shared types or claim code compliance."
  ];
  if (/\bNFPA\s*72\s*(?:[-,:/( ]\s*)?(?:edition\s*)?2013\b/i.test(request) &&
      !/\b(?:199\d|20(?:0\d|1[0-24-9]|[2-9]\d))\b/.test(request)) {
    lines.push("For explicitly scoped single-strobe ordinary nonsleeping rooms or individual unobstructed square subdivisions in those rooms under NFPA 72 (2013) 18.5.5.4, use feet. Ceiling square side = twice the greatest perpendicular wall distance. Check sightlines separately. Use the first row meeting BOTH limits [maximum lens AFF, maximum side, minimum cd]: " + JSON.stringify(ceiling),
      "For a wall lens entirely within 80–96 inches AFF take the larger of perpendicular room depth and twice the greater along-wall distance to a side wall. Single wall light [maximum side ft, minimum cd]: " + JSON.stringify(wallSingle),
      "No extrapolation. For lens above 30 ft consider suspension or wall. Verify special cases separately. Source https://cityofdevine.org/wp-content/uploads/2016/11/NFPA-72-National-Fire-Alarm-and-Signaling-Code-2013-ed-pdf.pdf#page=113");
  }
  return lines.join("\n");
}
