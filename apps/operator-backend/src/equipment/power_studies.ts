import { z } from "zod";
import { assemblyOutlets } from "./assembly_outlets.js";
import { appliancePrecedent } from "./appliance_service.js";
import { circulationAccess, circulationTargets } from "./circulation_access.js";
import { corridorLayout } from "./corridor_layout.js";
import { reconcileOutletRoles, roomSide, routeDistances, typicalServiceOffsets } from "./general_power.js";
import { plateConvention } from "./plate_convention.js";
import { balanceAccess } from "./room_access.js";
import { seatingAccess } from "./seating_access.js";
import { stationReconciliation } from "./station_alignment.js";
import { stationCapacity } from "./station_capacity.js";
import { stationInventory } from "./station_inventory.js";
import { storageFrontage } from "./storage_frontage.js";
import { supportProgram } from "./support_program.js";
import { fitSupportedSpan } from "./supported_span.js";
import { worktopPaths } from "./worktop_paths.js";

// Keep the advertised tool small. Describe and validate each method from the
// same closed schema. Units at this boundary match the source calculations.
function study<T extends z.ZodType>(note: string, input: T, calculate: (value: z.output<T>) => unknown) {
  return {
    describe: () => ({ note, itemSchema: z.toJSONSchema(input, {io:"input", target:"draft-7"}) }),
    run(value: unknown) {
      const parsed = input.safeParse(value);
      if (!parsed.success) {
        const issue = parsed.error.issues[0]!;
        // Only field paths from closed schemas, never the supplied value.
        throw Error("Invalid " + (issue.path.join(".") || "item") + " (" + issue.code + ")");
      }
      return calculate(parsed.data);
    }
  };
}

const key = z.string().trim().min(1).max(240);
const value = z.number().min(-1e7).max(1e7);
const positive = z.number().positive().max(1e7);
const height = z.number().min(0).lt(10000);
const count = z.int().min(0).max(2_000_000);
const xy = z.tuple([value, value]);
const point = z.strictObject({x:value, y:value});
const kind = z.enum(["duplex","quad"]);
const hint = z.enum(["normal","emergency","unknown"]);
const flag = z.boolean();
const intent = point.extend({kind:key, aff:height, emergency:flag.optional()});
const space = z.strictObject({key, level:key, name:key});
const footprint = z.strictObject({xy, seats:z.array(count).max(256)});
const route = z.strictObject({floor:key, cordFt:positive, contourFt:positive, samples:count.min(1)});
const routeExamples = z.array(route.extend({
  available:count, halfReach:count, secondLocation:count
})).max(100);
const reach=z.strictObject({
  samples:count.min(1), reached:count, worstFt:value.min(0), meanFt:value.min(0), farDoorFt:value.min(0)
});
const location = point.extend({id:key, full:z.array(count).max(20000), half:z.array(count).max(20000)});
const routeSite=route.extend({
  samples:count.min(1).max(20000),
  existing:z.array(location.extend({specialReview:flag.optional()})).max(128),
  candidates:z.array(location.extend({specialReview:flag})).max(768),
  allowReview:flag,
  sampleEncoding:z.enum(["indices","gap_length"]).optional()
});

// Whole-floor reach sets repeat long stretches of adjacent sample indices.
// Accept lossless runs while bounding expanded data and optional selections.
// The caller remains responsible for the measurement behind every bit.
function roomRoutes(target:z.output<typeof routeSite>, examples:z.output<typeof routeExamples>) {
  let remainingIndices=1_000_000;
  function decode(values:number[]) {
    if (target.sampleEncoding!=="gap_length") {
      if ((remainingIndices-=values.length)<0) throw Error("Subdivide the measured area");
      return values;
    }
    if (values.length%2) throw Error("Each run needs a gap and a length");
    const out:number[]=[];
    let cursor=0;
    for (let i=0;i<values.length;i+=2) {
      const start=cursor+values[i]!, length=values[i+1]!;
      if (!length || start+length>target.samples || (remainingIndices-=length)<0)
        throw Error("Check run extents and subdivide large measurements");
      cursor=start+length;
      for(let j=start;j<cursor;j++) out.push(j);
    }
    return out;
  }
  const decodePoint=<T extends z.output<typeof location>>(p:T) => ({...p,full:decode(p.full),half:decode(p.half)});
  const reach=circulationTargets(target,examples);
  const count=Math.min(target.candidates.length,Math.max(0,(reach?.allowance??0)-target.existing.length));
  if (count>64) throw Error("Subdivide the optional corridor comparison");
  const existing=target.existing.map(decodePoint);
  const candidates=target.candidates.map(decodePoint);
  return circulationAccess({...target,existing,candidates},examples);
}

const appliance = z.strictObject({
  key, space:key, level:key,
  identity:z.strictObject({category:key, family:key, type:key, description:z.string().max(1024)})
});
const office = z.strictObject({
  space:key, floor:key, desktopCount:count, printerCount:count,
  marks:z.array(z.strictObject({
    key, along:value, aff:height, kind, source:hint, usb:flag,
    assigned:z.enum(["workstation","desk access","printer","reserved"]).optional()
  })).max(64)
});
const service = z.strictObject({room:key, familyType:key, use:key});

export const POWER_STUDIES = {
  assembly_outlets: study(
    "One complete, measured assembly. First separate front and reverse using face normals and room probes at each member. Supply the served front room, scoped member keys, measured local x, depth and z in inches. Exclude blanks, switches, data and bed locators. Use explicit kind for a full receptacle, unresolved for uncertain units, contact for a component, parent only for a nested receptacle's individual contacts. Only pair loose contacts of the same pattern using a measured or documented duplex spacing, axis and tolerance in inches. Verify kind against a detail. Use unknown for unresolved supplies. Emergency does not establish critical. A type mismatch needs reconciliation. Output indices are zero-based. Front plates and nominal plug positions are separate design counts. Inferred pairs, even at the requested count, establish neither installed service, hospital grade nor code compliance.",
    z.strictObject({
      room:key, selectedType:key.optional(), requestedType:key.optional(),
      patterns:z.array(z.strictObject({
        key,axis:z.enum(["vertical","horizontal"]), spacing:positive.max(12), tolerance:height.max(2)
      })).max(16),
      parts:z.array(z.strictObject({
        key, side:z.enum(["front","back","unknown"]), room:key.nullable(),
        kind:z.enum(["contact","single","duplex","quad","unresolved"]),
        source:z.enum(["normal","emergency","critical","unknown"]),
        x:value,depth:value,z:value,parent:key.optional(),pattern:key.optional()
      })).max(120)
    }), assemblyOutlets),
  room_side: study(
    "Feet. Use ordered room boundaries including holes and physical device origin. Calibrate the physical body direction first. Omit body if unknown. Keep conflicting probes unresolved.",
    z.strictObject({
      rooms:z.array(z.strictObject({id:key, loops:z.array(z.array(point).min(3).max(2048)).min(1).max(64)})).min(1).max(128),
      origin:point, body:point.optional(), sense:z.enum(["recessed","toward"]).optional()
    }),
    q => {
      if (new Set(q.rooms.map(r=>r.id)).size!==q.rooms.length) throw Error("Duplicate room");
      return roomSide(q.rooms,q.origin,q.body,q.sense);
    }),
  match_roles: study(
    "One room and compatible face or work zone per item. XY and radius in feet, aff in inches. Match each duty to at most one architectural request. Keep unmatched requests. Indices start at zero.",
    z.strictObject({roles:z.array(intent).max(96), requests:z.array(intent).max(96), radius:value.min(0)}),
    q => reconcileOutletRoles(q.roles,q.requests,q.radius)),
  typical: study(
    "Same use and family type. Supply the complete pattern for each example in the same local frame in inches, including mirrored axes where needed. Test fit separately. Keep conflicting or missing service provisional.",
    z.strictObject({
      target:service, examples:z.array(service.extend({
        object:key, points:z.array(z.strictObject({kind, alongIn:value, affIn:height, hint})).min(1).max(64)
      })).max(256)
    }), q => typicalServiceOffsets(q.target,q.examples)),
  appliance: study(
    "Use a fixed equipment datum. Measure unclaimed direct markers in signed local inches. Facing is a dot product. Include zeros and ambiguous examples on other floors. Never infer the connection type or circuit from a match.",
    z.strictObject({
      target:appliance, occupied:flag, service:z.enum(["unknown","none","direct","receptacle","conflict"]),
      examples:z.array(appliance.extend({
        markers:z.array(z.strictObject({
          id:key, kind, alongIn:value, normalIn:value, affIn:height, facing:value, exclusive:flag
        })).max(64)
      })).max(400)
    }), appliancePrecedent),
  worktop: study(
    "One continuous desk return. Along and aff in inches measured relative to the reserved printer and finish floor. Supply compatible marks per provisional duty. Omit movement only for a confirmed fixed surface. For adjustable or uncertain desks pass movement, even if empty. List only accessible user outlets on a stationary return. Crossing for equipment needs evidence of both lead travel and drive provision at that exact mark. Preserve every explicit request and retained placeholder.",
    z.strictObject({
      target:office.extend({
        singleWorktop:flag,
        movement:z.strictObject({
          stationaryAccess:z.array(key).max(64).optional(),
          coordinatedLow:z.strictObject({mark:key,leadEvidence:key,driveEvidence:key}).optional()
        }).optional(),
        placeholders:z.array(z.strictObject({
          key, duty:z.enum(["workstation","desk access"]), eligible:z.array(key).max(64)
        })).max(8)
      }), examples:z.array(office).max(256)
    }), ({target,examples}) => {
      const result=stationReconciliation(target,examples);
      const movement=target.movement;
      if(!movement||!result)return result;
      const access=movement.stationaryAccess??[];
      const low=movement.coordinatedLow?.mark;
      const eligible=(duty:string,id:string) => target.placeholders.some(p=>p.duty===duty&&p.eligible.includes(id))
        && target.marks.some(m=>m.key===id&&m.assigned===undefined);
      if(new Set(access).size!==access.length || access.some(id=>!eligible("desk access",id))
        || (low!==undefined && (!eligible("workstation",low)||access.includes(low))))
        throw Error("Check office movement evidence against unreserved candidates");
      const retain:string[]=[], changes=[];
      for(const change of result.changes) {
        if(change.duty==="workstation" ? low===change.use : access.includes(change.use))
          changes.push(change);
        else retain.push(change.remove);
      }
      return {...result,changes,retain,review:retain.length?
        "Keep local service. Check drive supply, travel and plug clearance. Do not assume a stationary return moves with the desk.":result.review};
    }),
  plate: study(
    "Use only when the project legend defines a transverse bar as above counter. All heights in inches above finish floor. Explicit cross and height come from independent marks. Unknown worktop differs from a checked open wall.",
    z.strictObject({
      aff:height, use:z.enum(["counter","below","display","charging","headwall","equipment","wall","unspecified"]),
      explicitCross:flag.optional(), explicitHeight:height.optional(), provisionalCross:flag.optional(),
      standardLow:height.optional(), surface:z.union([
        z.strictObject({state:z.enum(["open","unknown"])}),
        z.strictObject({state:z.literal("counter"), height})
      ])
    }), plateConvention),
  span: study(
    "Continuous support for an assembly. Each required backing height gets a row of usable [start,end] intervals in inches along one verified face relative to its requested start. Exclude openings and returns. Shift limit at most one quarter of length.",
    z.strictObject({lengthIn:positive, maxShiftIn:value.min(0), rows:z.array(z.array(xy).max(2048)).min(1).max(128)}),
    fitSupportedSpan),
  support: study(
    "Electrical support rooms. Use complete comparable floors with zeros, unresolved plans and nonstandard plates included. Mark incomplete evidence explicitly. Check equipment working space and access independently.",
    z.strictObject({
      target:space.extend({areaFt2:positive, occupiedOrReserved:flag}),
      examples:z.array(space.extend({
        areaFt2:positive, complete:flag, marks:z.array(z.strictObject({
          id:key, kind:z.enum(["lowDuplex","other"]), hint
        })).max(128)
      })).max(400)
    }), q => supportProgram(q.target,q.examples)),
  storage: study(
    "Empty dedicated equipment storage. Area in square feet, XY in feet, aff in inches. Use distinct duplex requests on other floors including empty rooms. Split straight runs at obstructions, glazing and turns. Every station fits both tiers and backing. Sample at most 0.5 ft apart. Use larger unless comparing density options.",
    z.strictObject({
      target:space.extend({area:positive, furnished:flag, reserved:flag, hasSpecificService:flag, entry:z.array(xy).max(64)}),
      examples:z.array(space.extend({
        area:positive, marks:z.array(z.strictObject({point:xy, normal:xy, aff:height})).max(128)
      })).max(250),
      runs:z.array(z.strictObject({stations:z.array(xy).min(1).max(5000)})).max(120),
      mode:z.enum(["pooled","upper","larger"]).optional()
    }), q => storageFrontage(q.target,q.examples,q.runs,q.mode)),
  seats: study(
    "One occupied seating group. XY in feet, area in square feet. Use only available lows and surveyed clear wall options. Supply zero-based seat indices with confirmed unobstructed access within 5 ft. Include comparable rooms with zero outlets. Charging is a proposal.",
    z.strictObject({
      key, floor:key, area:positive, seats:z.array(xy).max(512), fixed:z.array(footprint).max(128),
      options:z.array(footprint.extend({marginFt:value.min(0)})).max(2048),
      peers:z.array(z.strictObject({key, floor:key, outlets:count, charging:count})).max(512)
    }), seatingAccess),
  routes: study(
    "Undirected unobstructed walking segments only. Split at junctions and barriers. Edges and sources use zero-based node indices. Include outlet lead. All distances are feet. Null distance means disconnected.",
    z.strictObject({
      nodes:z.array(point).min(1).max(2048), edges:z.array(z.tuple([count,count])).max(8192),
      sources:z.array(z.strictObject({node:count, lead:value.min(0)})).max(256), cordFt:positive
    }), q => {
      const distances=routeDistances(q.nodes,q.edges,q.sources);
      return {
        distanceFt:distances.map(d=>Number.isFinite(d)?d:null),
        uncovered:distances.flatMap((d,i)=>d>q.cordFt?[i]:[])
      };
    }),
  station_inventory: study(
    "One complete furniture group. Use unique scoped keys and zero-based results. Give each PC, table or printer its own row. Collapse only integral parts via componentOf. Distinguish hosting from product membership. Use the actual type label including monitor count. A table needs an identified source to classify its drive. Zero is a manual drive. Keep other accessories separate. Pass estimates to station_capacity as assumptions only and keep null quantities open.",
    z.strictObject({products:z.array(z.strictObject({
      key,role:z.enum(["computer","table","printer","component"]),label:key,componentOf:key.optional(),
      motor:z.enum(["powered","manual"]).optional(),evidence:key.optional()
    })).min(1).max(160)}),stationInventory),
  worktop_paths: study(
    "One continuous fixed worktop. All XY pairs and heights are local inches, same datum. Supply exterior outline without repeated vertices, thickness via topIn and undersideIn, and riseIn from the top to the upper test path. Supply supported equipment exit projections, observed openings (insert means a fitting to verify), inward outlet unit vectors, and other solid obstructions as vertical prisms. Include intervening decks and dividers, not the pierced top or outlet host. Omit reserved outlets. Route horizontally to an opening, vertically to outlet AFF, then to its front. Optional limitFt is usable cord after slack. Routes are [equipment, outlet, opening, lengthFt] with zero-based indices and rounded-up lengths. Pending and outside index equipment, blocked indexes openings with no lower route. Candidates only. Use compatible links as incomplete paths in station_capacity once across the entire group. Check shared passage and accessories separately. No route does not prove infeasibility.",
    z.strictObject({
      topIn:positive, undersideIn:positive,riseIn:height,
      outline:z.array(xy).min(3).max(512),
      equipment:z.array(z.strictObject({key,at:xy,limitFt:positive.optional()})).max(32),
      openings:z.array(z.strictObject({key,at:xy,passage:z.enum(["opening","insert","closed"])})).max(24),
      outlets:z.array(z.strictObject({key,at:xy,inward:xy,affIn:height})).max(48),
      blocks:z.array(z.strictObject({lowIn:value,highIn:value,outline:z.array(xy).min(3).max(256)})).max(48)
    }), worktopPaths),
  station_capacity: study(
    "One connected group of desks per item. Give independent plugs needed per device or group. Count computers, screens and powered furniture separately when warranted. Use estimate for assumptions, null for unknown quantity. Access means separate user-facing service. Scheduled positions need explicit evidence of usable outlets. Feeds and data offer none. Reserve assigned or restricted plugs. Include only compatible, same-side paths in feet. Complete requires an unobstructed route including vertical travel and furniture movement. Limit is usable cord after slack. Measured counts present endpoints on complete bounded paths for stated quantities. Potential is a separate scenario admitting estimates, draft outlets and candidate routes. Link triples use zero-based need, outlet and plug count. Unknown, excluded and mixed lists contain indices. Mixed flags multiple source labels for one need and requires review. Never infer electrical capacity or permission to combine sources from counts.",
    z.strictObject({
      needs:z.array(z.strictObject({key,tier:z.enum(["equipment","access"]),plugs:count.min(1).max(32).nullable(),estimate:flag,
        required:z.enum(["normal","emergency"]).optional()})).min(1).max(48),
      outlets:z.array(z.strictObject({key,tier:z.enum(["equipment","access","unspecified"]),
        kind:z.enum(["duplex","quad","scheduled","feed","data"]),positions:count.min(1).max(32).optional(),
        reserved:count.max(32),state:z.enum(["present","layout","unknown"]),source:hint})).max(96),
      paths:z.array(z.strictObject({need:key,outlet:key,lengthFt:value.min(0),limitFt:positive.optional(),complete:flag})).max(512)
    }),stationCapacity),
  room_access: study(
    "Consider relocating one inferred low in a through room. Use both door approach areas and the same equal-area grid with obstacles and lead. Supply all inward unit door normals. Report sample count, count reached, longest, mean and farther door distance in feet for each supported station. Keep a dedicated, reserved or requested location. A null result keeps the existing layout.",
    z.strictObject({
      allowance:z.enum(["provisional","requested","dedicated"]), onlyService:flag,
      doors:z.array(xy).max(32), current:reach, options:z.array(reach.extend({clear:flag})).max(1024)
    }), balanceAccess),
  corridor_layout: study(
    "One connected study or floor. Supply measured walkable boundary loops in feet with door cuts, fixed obstructions and holes (even-odd fill). No crossing or shared edges. Optional offset [x,y] shifts the one-foot grid by fractions of a foot. Use actual usable wall sites, inward unit nx,ny and aff inches. Fixed means usable and retained. Clear means screened candidate. Review needs wall coordination. Exclude all reserved, dedicated, glazed or blocked points. Set allowReview and convenience explicitly. Nominal reach includes vertical lead. Reserve is 80% length, short half length. Alternative counts two points at least 8 ft apart. Optional gains only apply beyond half reach. Reconcile heldFixed before additions. Check missing samples, small pockets, narrow passages, all placements and wall reviews independently. No circuit or code inference.",
    z.strictObject({
      floor:key, cordFt:positive.max(150), allowReview:flag, convenience:flag,
      offset:xy.optional(),
      loops:z.array(z.array(xy).min(3).max(2048)).min(1).max(256),
      sites:z.array(point.extend({
        id:key.max(80), nx:value, ny:value, aff:height, use:z.enum(["fixed","clear","review"])
      })).max(896)
    }), corridorLayout),
  corridor_targets: study(
    "Equal-area routed samples. Contour is the full corridor perimeter including returns. Use distinct physical floors, same cord and lead convention. Available counts usable lows. HalfReach and secondLocation count samples reached at half cord or by two separate locations respectively.",
    z.strictObject({target:route, examples:routeExamples}),
    q => circulationTargets(q.target,q.examples)),
  corridor: study(
    "One floor per call. After nominal reach, compare optional access. Use corridor_targets measurements and zero-based full and half cord sample indices. With sampleEncoding gap_length, each list instead alternates a gap and a positive length, starting at zero. [2,3,1,2] describes indices 2,3,4,6,7. Keep disconnected samples. Exclude reserved power, obstacles and unsupported wall. Indicate required wall reviews.",
    z.strictObject({target:routeSite, examples:routeExamples}),
    q => roomRoutes(q.target,q.examples))
};
