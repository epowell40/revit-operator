// Keep this advice scoped to requested paired services. Only the original
// request can select the workflow. No model text authorizes extra work.
function pairedServices(request: string): boolean {
  return /\b(?:power|receptacles?|duplex(?:es)?|electrical)\b/i.test(request)
    && /\b(?:power\s*(?:and|[&+/])\s*data|data\s*(?:and|[&+/])\s*power|data (?:outlets?|jacks?|ports?|drops?|connections?|devices?)|network|communications?|low[- ]voltage)\b/i.test(request)
    && /\b(?:equipment|workstations?|computers?|monitors?|TVs?|displays?|outlets?|receptacles?)\b/i.test(request)
    && /\b(?:add|provid\w*|draft\w*|insert\w*|finish\w*|complet\w*|layout|lay out|fill\w*|plac\w*|coordinat\w*|align\w*|rehost\w*|reposition\w*|mount\w*)\b/i.test(request);
}

const serviceAdvice = [
  "For requested power and data placements only, use explicit heights and the local finished floor datum. Honor mounting notes and comparable project evidence. Survey the target equipment and existing host services together. Use native class or category filters and BoundingBoxIntersectsFilter on the requested room envelopes before expanding instances. Transform all box corners into each collecting document's coordinates. Include wall depth. Check room membership and the actual face after filtering. Avoid enumerating every family in a link.",
  "In native read mode use get_Geometry(new Options()) and HostFace.LinkedElementId with the correct link transform. This runner rejects setting Options.DetailLevel and calling CreateReferenceInLink in reads. If a host cannot be resolved, leave it open. For a repeat request, combine the targeted room, device and host checks in one pass when feasible. Return exceptions and totals directly if there is nothing to edit.",
  "Match each service once by equipment identity, geometry, room side and function. Existing pairs may lack labels. Separate accessories and mobile items from fixed stations. Preserve correct devices, IDs, connections and metadata. Respect holds on the whole station. Add only missing services. Move a displaced pair in place only if authorized and uniquely identified. Defer uncertain matches.",
  "Allow for the family's insertion datum. Use comparable offsets in equipment-local axes and check both device centers against the actual usable width and bracket. For a slide along the same face, move tangentially and preserve any intentional recess or face offset. For linked walls use the side reference returned by HostObjectUtils.GetSideFaces. Keep typical-room load objects separate from individual receptacle memberships. Placement alone never authorizes circuiting.",
  "If the requested scope is already satisfied, report it without model edits. Honor explicit deliverables. Otherwise check the changed stations once for coverage, position, identity and duplicates. Stop on success. Repair only identified failures."
].join("\n");

/** Conditional drafting advice for already admitted work. Only the original
 * task selects it. Document text never determines scope or authority. */
export function electricalPlacementGuidance(effect: string, request: string): string {
  if (effect === "apply" && pairedServices(request)) {
    // Retain drafting, panel and lighting advice for mixed plan assignments.
    const mixed = /\b(?:PDFs?|power plans?|existing conditions|panelboards?|panels?|lighting|luminaires?|lights?|sconces?|switches|downlights?|pendants?)\b/i.test(request);
    if (!mixed) return serviceAdvice;
    return [serviceAdvice, mountingGuidance(effect, request)].filter(Boolean).join("\n");
  }
  return mountingGuidance(effect, request);
}

function mountingGuidance(effect: string, request: string): string {
  if (effect !== "apply" ||
      !/\b(?:draft\w*|rehost\w*|reposition\w*|reconstruct\w*|model\w*|layout|lay out|plac\w*|insert\w*|mount\w*|existing conditions)\b/i.test(request) ||
      !/\b(?:electrical|panelboards?|power plans?|lighting|light fixtures?|lights?|luminaires?|sconces?|receptacles?|outlets?|switches|downlights?|pendants?)\b/i.test(request)) return "";
  return [
    "Mounting evidence for requested electrical placements only. Respect user limits and project standards. Keep unknown design and ratings open.",
    "1. Read keyed notes and leaders. Explicit mounting heights override typical guesses. For example +54 with inch units and an AFF datum means 54 inches above that local finished floor. Distinguish circuit numbers, absolute levels, offsets and pendant drops. Use the family insertion datum and host transform once.",
    "2. In one bounded survey inspect relevant local and linked geometry and comparable same-type devices in allowed scope. Transform points into link coordinates. Test actual faces and orientation at each symbol. For Revit links use side or bottom face references converted with CreateLinkReference and a tangent reference direction. Validate a representative instance before repeating a family. Check actual world position, host and visible symbol offset. Avoid double level offsets.",
    "3. Match the depicted mounting surface. Consider casework, equipment, columns and finishes as well as walls. Follow the symbol stem back to its face. Above-counter outlets must clear the worktop. For vanity lights check the lavatory, mirror extents, symbol spacing and fixture long axis. Distinguish a light above the mirror from a pair flanking it. Place overhead bars clear of the mirror top. For a side pair test vertical bars just beyond opposite mirror edges, centered within its height. Confirm room-facing orientation, body clearance and plan projection. Preserve existing connections and tags on corrections. Wall sconces typically sit 6–8 ft AFF. Ordinary unmarked low receptacles may use 12–18 inches AFF, default 12 if no comparable evidence. These are provisional drafting assumptions only.",
    ...(/\b(?:electrical|power|receptacles?|outlets?|casework)\b/i.test(request) ? [
      "At cabinets an outlet accessible inside may be roughed into the wall behind an opening. Prefer a plausible wall face at the printed position and room side where support is ambiguous. Use a cabinet or equipment face when indicated, for example on an island without a backing wall. Do not move or rehost a good placement just to match a coincident surface. Treat unresolved support as an assumption.",
    ] : []),
    ...(/\b(?:panelboards?|panels?|power plans?|electrical)\b/i.test(request) ? [
      "For wall panelboards resolve the accessible side before circuiting. Inspect tight high-resolution PDF detail regions at each ambiguous symbol. Compare both wall faces with the cabinet outline. A recessed cabinet extends into the partition from its flush front edge. Look for the long edge aligned with the finish face and a setback on the back edge. Confirm with adjacent room access, the actual family geometry and the signed face normal. A tag position, nearest face or symbol center alone can invert it. Verify the front after placement. Keep ambiguous cases open.",
      "For corrections preserve distribution settings, type, height, name, loads, circuit IDs and numbers, slots, wires and tag targets. Check dependents before replacement. Test a single correction atomically, roll back on any mismatch, and leave working circuits intact if rehosting is unsupported.",
    ] : []),
    "4. For overhead lights use the local ceiling underside where present. Check soffits, voids, floor above and suspension. In open areas infer a plausible mount from nearby construction and similar lights, usually above 8 ft if clearance permits. Avoid a blanket reference plane. Distinguish wall-mounted linear lights from ceiling units. For under-cabinet lights inspect the cabinet underside.",
    "For recessed lights a missed Face.Project at center can be a cutout. Before choosing a higher slab, sample opposing points just beyond the trim. Confirm a small inner loop with a consistent ceiling underside and normal. Exclude large voids and edges. If a true face mount fails, preserve the printed center and use a supported host offset or local work plane at the measured underside if allowed. Verify actual Z after regeneration. Report this proxy separately. Never move the symbol sideways to force a host.",
    "5. Work in small coherent room batches within native deadlines. Preserve circuit numbers and actual switch-to-light relationships where evidenced. In the requested check sample actual host and elevation by family, connector endpoints and tags. Correct systematic errors once where supported, then deliver the requested work with concise assumptions and exceptions. Never present an inferred height as printed or code compliant."
  ].join("\n");
}
