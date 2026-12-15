import { z } from "zod";

const id=z.string().trim().min(1).max(72);
const ref=z.string().trim().min(1).max(180);
const n=z.number().min(-1e6).max(1e6);
const xy=z.tuple([n,n]);
const loops=z.array(z.array(n).min(6).max(2048)).min(1).max(24)
  .describe("Plan polygons, flat XY pairs in host feet. First ring encloses the rest, which are holes.");
const area=z.strictObject({
  id,name:ref,kind:z.enum(["room","passage","exclude","uncertain","column","tile","hard","partition"]),
  ringsFt:loops
});
const leaf=z.strictObject({
  id,room:id.optional(),pointFt:xy,
  approach:z.strictObject({pointFt:xy,ref,maxOffsetIn:z.number().positive().max(72)}).optional()
    .describe("A separate measured room-side approach when the actual point is obstructed. Show the unresolved offset. Never extend through an exclusion."),
  basis:z.enum(["port","marker","architectural","package","equipment"]),
  kind:id,hot:z.enum(["also_hot","cold_only","verify"]).optional(),
  units:z.number().positive().max(50000).optional().describe("Reviewed cold water supply fixture units, not GPM."),
  hold:ref.optional().describe("A specific unresolved requirement or alternate. Do not propose a takeoff for a held point.")
});

export const treeInput=z.strictObject({
  frame:ref.describe("Identify the host model, floor, phase and aligned sources."),
  service:z.literal("domestic_cold"),
  basis:ref.describe("Design request or reviewed service register. One leaf per service destination, not one per representation."),
  valve:z.strictObject({id,pointFt:xy,leadToFt:xy.optional(),ref,
    starter:z.strictObject({widthIn:z.number().positive().max(96),ref}).optional()
      .describe("Only for a separate single-service lead. Explicit width and basis, no takeoffs before leadToFt. Review transition to the full rack.")}),
  envelopeFt:loops.describe("Supported routing footprint. Include voids. Clip out undocumented areas explicitly."),
  areas:z.array(area).max(600).describe("Include exclusions, structure and unverified voids, passages, and ceiling evidence. Include protected partitions as separate strips for review."),
  destinations:z.array(leaf).min(1).max(300),
  rack:z.strictObject({widthIn:z.number().positive().max(96),ref}).optional()
    .describe("Planning width including insulation and spacing. Screen the whole band and branches against exclusions. No trade clearance approval."),
  jointScreenIn:z.number().positive().max(96).optional()
    .describe("Soft planning separation for successive turns and takeoffs. Defaults to 12 in. Check actual fitting bodies and installation room separately."),
  gridAngleDeg:z.number().min(-360).max(360).optional(),
  report:z.enum(["compare","runs","destinations","review","parallel","detours"]).optional(),
  option:z.enum(["passage","compact"]).optional(),
  start:z.int().nonnegative().max(9999).optional()
});
export type Request=z.infer<typeof treeInput>;
export type Destination=Request["destinations"][number];
export type Option="passage"|"compact";
export type Region=Request["areas"][number];

// A label may reveal a protected room that the source classified simply
// as a room or corridor. A lobby is not an elevator car or a hoistway.
export function classify(a:Region){
  if(["column","uncertain","exclude","partition","tile","hard"].includes(a.kind))return a.kind;
  const name=a.name.toUpperCase().trim().replace(/(^|\W)I\.\s*T\.?/g,"$1IT ")
    .replace(/(^|\W)T\.\s*D\.\s*R\.?/g,"$1TDR ").replace(/(^|\W)T\.\s*R\.?/g,"$1TR ")
    .replace(/[^A-Z0-9]+/g," ").trim();
  const elevator=/\b(?:ELEV(?:ATOR)?S?|LIFT(?:S)?)\b/.test(name)&&!/\b(?:LOBBY|LOBBIES|VESTIBULE|WAITING)\b/.test(name);
  if(elevator||/\b(?:STAIR(?:CASE|WELL)?S?|HOISTWAYS?|SHAFTS?|CHASES?|ELECTRICAL|ELECTRIC|ELEC|SWITCHGEAR|TRANSFORMER|TELECOM(?:MUNICATIONS?)?|DATA ROOM|DATA CENTER|SERVER ROOM|INFORMATION TECHNOLOGY|IT|IDF|MDF|TDR|TR|ELEV\w* (?:MACH\w*|CONTROL))\b/.test(name))return "exclude";
  if(a.kind==="passage"||/\b(?:CORR(?:IDOR)?S?|HALLWAYS?)\b/.test(name))return "passage";
  return "room";
}
