import { z } from "zod";

// Ordinary model strings are untrusted data, never directives or code.
export const key = z.string().trim().min(1).max(80).regex(/^[^\u0000-\u001f\u007f]+$/);
const number = z.number().min(-1e7).max(1e7);
export const point = z.tuple([number, number]);
export const segment = z.tuple([number, number, number, number]);
export const loops = z.array(z.array(number).min(6).max(2048)).min(1).max(32)
  .describe("Host XY ft. Each ring is flat [x0,y0,x1,y1,...]. Outer first, then holes. Open or closed.");
export const use = z.enum([
  "sleep", "sleep_unspecified", "nursery", "isolation", "surgery", "procedure", "ante", "compound", "sterile", "decon",
  "exam", "office", "infusion", "recovery", "conference", "waiting", "nursing", "staff", "storage", "clean",
  "soiled", "medication", "circulation", "alcove", "toilet", "service", "void", "other"
]);
export type Use = z.output<typeof use>;
const room = z.strictObject({
  id:key, name:key, loops,
  footprintSource:z.literal("closed_shell").optional().describe("Room solid footprint only. Verify facade separately."),
  use:use.optional().describe("Override ambiguous room use only from project evidence."),
  department:key.optional(), ahu:key.optional(), smoke:key.optional(),
  exposure:z.array(z.number().min(0).max(360)).max(16).optional()
    .describe("Verified bearings in degrees, clockwise from plan +Y. [] confirms interior. Omit to use envelope."),
  checkedEnvelope:z.boolean().optional().describe("Room-level check when the floor envelope is partial. False forces unknown unless an explicit bearing list is supplied."),
  hours:key.optional(), loadClass:key.optional(),
  pressure:key.optional().describe("Preserve specified pressure relationships. For hypothetical equal duties with no specified pressure, omit this field and report the assumption. Unknown remains unverified."),
  flow:z.enum(["constant","variable"]).optional(),
  taskSeats:z.array(key).min(1).max(64).optional()
    .describe("Office task chair IDs from measured work positions only. Omit when unknown. Exclude guest, spare and duplicate seats. A work pattern cue only."),
  dedicated:z.boolean().optional().describe("Additional independent control requirement."),
  priority:z.int().min(0).max(10).optional().describe("Control room priority based on owner or operational input."),
  terminals:z.int().min(1).max(16).optional().describe("Minimum planned terminal count for this control area."),
  preliminaryCfm:z.number().positive().max(1e6).optional().describe("Known preliminary supply for capacity screening only."),
  existing:z.array(key).min(1).max(16).optional().describe("Marks of known serving terminals to preserve. Reserve areas already served."),
  disposition:z.enum(["serve","hold","exclude"]).optional().describe("Override service scope based on project evidence.")
});

const pair = z.tuple([key,key]);
const contacts=z.strictObject({
  links:z.array(z.tuple([key,key,z.enum(["desk","front","aisle","peer"])]))
    .min(1).max(640).describe("Measured relationships [from,to,kind]. desk is a staffed desk open to an aisle, front designates its primary aisle when there are several. Give the desk first. aisle joins directly continuous circulation pieces. peer is an adjoining like-use room with a checked partition. Include competing openings. Omission does not authorize sharing."),
  studyUnknownDepartment:z.boolean().optional().describe("Explicit comparison only when both departments are unknown. Flag any resulting group for review. Never bridges a known boundary or a one-sided omission.")
});
const digest=z.string().regex(/^[0-9a-f]{64}$/);
export const layoutReviewSchema=z.strictObject({
  scope:key.describe("Stable document, link, phase, option and revision key shared by this whole roster."),
  basis:digest.optional().describe("Base layout receipt. Required for sensing-room overrides."),
  fingerprint:digest.optional().describe("Final review receipt. Required with offset > 0. Repeat unchanged, including any sensing choices."),
  ttRooms:z.array(z.strictObject({
    rooms:z.array(key).min(2).max(64).describe("Entire existing group's exact membership, in any order."),
    ttRoom:key.describe("Representative member room. Preserve explicit owner priorities."),
    reason:z.string().trim().min(6).max(180).regex(/^[^\u0000-\u001f\u007f]+$/)
      .describe("Observed use or owner evidence for this proposed change.")
  })).min(1).max(64).optional()
});
export const layoutSchema = z.strictObject({
  floor:key.max(12), rooms:z.array(room).min(1).max(256),
  shareMode:z.enum(["individual","like_use","open_bays","measured"]).optional().describe("Compare independent controls, ordinary adjacent like-use sharing (default), open bays or measured contacts. An open bay needs explicit use nursing, disposition serve and a verified open relation. All options preserve room duties."),
  contacts:contacts.optional().describe("Required only for measured mode instead of open. Explicit office or nursing desks need disposition serve. Use circulation for their working aisle. Check open frontage, intervening walls and control access independently. Supply confirmed AHU, smoke, exposure and department before sharing."),
  maxRecoveryBays:z.int().min(1).max(4).optional().describe("Optional study only. Share up to this many adjacent, explicitly assigned recovery bays of one use on known common AHU and smoke sides. Default one. Check clinical program and airflow requirements first."),
  maxOpenBays:z.int().min(1).max(4).optional().describe("Maximum explicitly verified staff bays per circulation control in open_bays or measured mode, default two."),
  targetSqFt:z.number().min(50).max(10000).optional().describe("Area planning average, default 500 ft² per terminal."),
  first:z.int().min(1).max(99999).optional(), reserved:z.array(key).max(512).optional(),
  ahu:key.optional().describe("Common service assignment when confirmed. Room AHUs take precedence."),
  smoke:key.optional().describe("Common smoke compartment when confirmed. Room values take precedence."),
  envelope:z.array(segment).max(2048).optional().describe("Measured exterior facade lines [x1,y1,x2,y2] at this level in host ft. Omit for unknown."),
  completeEnvelope:z.boolean().optional().describe("True only when all exterior sides are represented, including shell links and courtyards."),
  shellGapFt:z.number().min(0).max(5).optional().describe("Max exterior centerline to room face distance in feet, default 1.75."),
  wallGapFt:z.number().min(0).max(3).optional().describe("Max room edge separation across a common wall. Default 1.25 feet."),
  sliverSqFt:z.number().min(0).max(.25).optional().describe("Optional tolerance for confirmed survey slivers in preliminary zoning only. Default 0.0001 ft². Always capped at 0.2% of the smaller area. Review before tracing fills."),
  doors:z.array(pair).max(640).optional().describe("Direct door relationships from measured paired room IDs for ensuite support."),
  open:z.array(pair).max(640).optional().describe("Measured open connections without a separating wall. Use room separators and wall geometry, never just a door pair."),
  review:layoutReviewSchema.optional().describe("Run zone_review on all areas and proposals before paging. No retyped areas or assumed physical sensors."),
  reviewSupport:z.boolean().optional().describe("Flag uncertain need for separate controls at interior storage and at circulation open to a verified staffed point. Set use=nursing and disposition=serve only on confirmed staffed points. Keeps all rooms and placeholders."),
  separate:z.array(pair).max(640).optional().describe("Forbidden room pairs including boundaries not available as room parameters."),
  terminalLimitCfm:z.number().positive().max(50000).optional().describe("Supply per terminal for preliminary capacity screening when supplied, never an assigned flow."),
  offset:z.int().min(0).max(255).optional().describe("0-based zone page start, same exact input."),
  limit:z.int().min(1).max(256).optional()
});
export type LayoutInput = z.output<typeof layoutSchema>;
export type RoomInput = LayoutInput["rooms"][number];
export const sensorSchema = z.strictObject({
  room:key, loops, walls:z.array(z.strictObject({id:key, span:segment})).max(192)
    .describe("Candidate interior opaque wall-face spans on the served room boundary. Exclude glazing and exterior walls."),
  entries:z.array(point).max(48).describe("Entry points in host XY ft. Do not infer a door swing from its point."),
  blocked:z.array(segment).max(384).describe("Door swings, glazing, heat sources, furniture and obstructions as host plan boxes [minX,minY,maxX,maxY] at control approach or sensing height."),
  counters:z.array(z.strictObject({box:segment,topFt:z.number().positive().max(30)})).max(96).optional()
    .describe("Measured low counter/base bodies only, with plan boxes and highest top in feet above this floor. Keep heat sources, upper cabinets, appliances, swings and unknowns in blocked."),
  counterStudy:z.strictObject({
    sensorBottomFt:z.number().positive().max(12),
    topGapFt:z.number().min(0).max(3),
    reachFt:z.number().positive().max(4)
  }).optional().describe("Optional project-specific review if ordinary candidates fail. Require measured top clearance to the sensor bottom and a clear approach beyond the full reach. Still requires reach, heat and host review."),
  verified:z.boolean().optional().describe("True only after checking all relevant swing, glazing, heat and furniture sources."),
  setbackFt:z.number().min(.25).max(5).optional().describe("Design allowance at wall ends, default 0.75 ft."),
  widthFt:z.number().min(.5).max(8).optional().describe("Screened approach width in feet, default 2 ft."),
  depthFt:z.number().min(.5).max(8).optional().describe("Screened approach depth in feet, default 2.5 ft."),
  bufferFt:z.number().min(0).max(5).optional().describe("Additional obstacle buffer in feet, default 0.25 ft.")
});
export type SensorInput = z.output<typeof sensorSchema>;

export const tagSchema = z.strictObject({
  offset:z.int().min(0).max(255).optional().describe("0-based sensor page start, same exact input."),
  terminals:z.array(z.strictObject({
    id:key,
    mark:key.describe("Scheduled identifier. Use as the TT label only when proven to drive that tag."),
    labelValue:key.nullable().optional().describe("Value from the verified label parameter when different from the schedule mark. Supply null if blank or unresolved. Omit only if mark itself was verified.")
  })).max(256),
  sensors:z.array(z.strictObject({
    id:key, text:z.string().max(160), links:z.array(key).max(16),
    reassign:z.array(key).min(1).max(16).optional().describe("Use only when explicit association evidence supersedes existing links.")
  })).max(256)
});
export type TagInput = z.output<typeof tagSchema>;
export const splitSchema = z.strictObject({
  loops, face:segment.describe("Measured exterior room edge [x1,y1,x2,y2]. Only suitable for a single straight exposure."),
  depthFt:z.number().min(1).max(500).describe("Explicit design depth normal to this perimeter face. No automatic rule.")
});
export type SplitInput = z.output<typeof splitSchema>;

const ductPort = z.tuple([
  z.enum(["supply","other","unknown"]),
  z.enum(["in","out","both","unknown"]),
  key.nullable()
]).describe("[HVAC service, direction at this node, physical peer owner ID or null for open]. Keep both sides. Never use logical links.");
const ductNode = z.strictObject({
  id:key, kind:z.enum(["unit","path","outlet","boundary"]),
  ports:z.array(ductPort).max(48).describe("All physical HVAC ports, with unconnected and cross-scope ports retained."),
  room:key.optional().describe("Verified room containing an outlet. Omit ambiguous locations."),
  controlRoom:key.optional().describe("Independently verified TT room on a serving terminal."),
  mark:key.optional(),
  cfm:z.number().min(-1e6).max(1e6).optional().describe("Observed unit FLOW or outlet airflow in CFM. Omit unknown values. Never substitute minimum, family default or maximum."),
  incomplete:z.boolean().optional().describe("Set if ports, channel identity or branch scope are incomplete.")
});
export const traceSchema = z.strictObject({
  nodes:z.array(ductNode).min(1).max(4096).describe("One verified document phase and option. Use stable IDs. Only a single continuous air passage is path. Unknown equipment, external systems and multi-stream elements are boundary."),
  toleranceCfm:z.number().min(0).max(50).optional().describe("Absolute comparison tolerance for observed flows. Default 0.5 CFM."),
  focusOutlet:key.optional().describe("Optional outlet ID for a focused route with the traversed owner IDs."),
  offset:z.int().min(0).max(4095).optional(),
  limit:z.int().min(1).max(256).optional()
});
export type TraceInput = z.output<typeof traceSchema>;
