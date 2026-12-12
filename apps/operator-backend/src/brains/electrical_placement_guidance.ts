/** Conditional drafting advice for already admitted work. Only the original
 * task selects it. Document text never determines scope or authority. */
export function electricalPlacementGuidance(effect: string, request: string): string {
  if (effect !== "apply" ||
      !/\b(?:draft\w*|reconstruct\w*|model\w*|layout|lay out|plac\w*|insert\w*|mount\w*|existing conditions)\b/i.test(request) ||
      !/\b(?:electrical|power plans?|lighting|light fixtures?|lights?|luminaires?|sconces?|receptacles?|outlets?|switches|downlights?|pendants?)\b/i.test(request)) return "";
  return [
    "Mounting evidence for requested electrical placements only. Respect user limits and project standards. Keep unknown design and ratings open.",
    "1. Read keyed notes and leaders. Explicit mounting heights override typical guesses. For example +54 with inch units and an AFF datum means 54 inches above that local finished floor. Distinguish circuit numbers, absolute levels, offsets and pendant drops. Use the family insertion datum and host transform once.",
    "2. In one bounded survey inspect relevant local and linked geometry and comparable same-type devices in allowed scope. Transform points into link coordinates. Test actual faces and orientation at each symbol. For Revit links use side or bottom face references converted with CreateLinkReference and a tangent reference direction. Validate a representative instance before repeating a family. Check actual world position, host and visible symbol offset. Avoid double level offsets.",
    "3. Match the depicted mounting surface. Consider casework, equipment, columns and finishes as well as walls. Follow the symbol stem back to its face. Above-counter outlets must clear the worktop. For vanity lights check the lavatory, mirror top and fixture extents, then mount on the wall above the mirror. Wall sconces typically sit 6–8 ft AFF. Ordinary unmarked low receptacles may use 12–18 inches AFF, default 12 if no comparable evidence. These are provisional drafting assumptions only.",
    "4. For overhead lights use the local ceiling underside where present. Check soffits, voids, floor above and suspension. In open areas infer a plausible mount from nearby construction and similar lights, usually above 8 ft if clearance permits. Avoid a blanket reference plane. Distinguish wall-mounted linear lights from ceiling units. For under-cabinet lights inspect the cabinet underside.",
    "5. Work in small coherent room batches within native deadlines. Preserve circuit numbers and actual switch-to-light relationships where evidenced. In the requested check sample actual host and elevation by family, connector endpoints and tags. Correct systematic errors once where supported, then deliver the requested work with concise assumptions and exceptions. Never present an inferred height as printed or code compliant."
  ].join("\n");
}
