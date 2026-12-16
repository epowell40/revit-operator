/** Prompt hints only. Tool visibility, task effect and evidence admission are
 * decided independently by the current host. Never reflect project strings. */
export const READ_SCOPE = "For this read, track the questions in context. Do not declare or update work-plan items. Answer each part from the evidence and state any gaps. Preserve the normal final reporting requirements.";

export function shapeContextRelevant(request:string) {
  if (/\b(?:desks?|furniture|furnishings?|casework|workstations?|direct ?shapes?|imported (?:cad|geometry)|room_shapes)\b/i.test(request)) return true;
  // "Desktop" can refer to the client. A work surface alone can be a
  // comparison plane for lighting, with no request to inspect a model.
  return /\b(?:work ?surfaces?|desktops?)\b/i.test(request)
    && /\b(?:measure\w*|geometry|dimensions?|height|width|depth|elevation|how (?:big|wide|high|deep|tall)|above (?:the )?floor|modelled|modeled|countertops?)\b/i.test(request);
}

export function observationHints(request:string) {
  const hints:string[]=[];
  if (/\b(?:docx?|word (?:file|document|spec|source|import)\w*|(?:imported|drawing|word)\s+spec(?:s|ifications?)?)\b/i.test(request)) {
    hints.push("For imported Word specs, discover the import and manifestElementId. A stored sourceIdentity, filename or digest identifies the earlier import. It is not a current file path. For inspect-drawing-spec use only a verified workspace sourcePath from the current attachments or a confirmed available source. Never guess directories or substitute a similar filename. If the file is missing, check the native notes against available retained evidence, identify what that proves and ask once for the missing originals. Distinguish current file comparison from historical identity, native formatting and printed appearance.");
  }
  if (/\b(?:hatch(?:es|ing)?|fill(?:ed)? (?:regions?|patterns?)|nested (?:famil(?:y|ies)|symbols?|annotations?)|family (?:content|geometry|editor))\b/i.test(request)) {
    hints.push("For family graphics check project instances and symbols, materials, regions, overrides and appropriate rendered views first. Inspect-family-content lists internal elements but cannot establish their fill assignments or drawn appearance. It and get-family-file-path may open a family editor and raise a modal warning. Use them only for supported facts that need the editor. If a dispatched inspection times out, stop native calls, preserve the warning and report the affected family and unchecked scope. Do not retry or assume Revit is idle.");
  }
  if (shapeContextRelevant(request)) {
    hints.push("For room furnishings, use the host tool operator_survey_design with sources and rooms if available. Revit route search cannot find it. room_context covers family instances. Use room_shapes for DirectShape furniture or casework and aggregate import bounds in the same source, level and phase. A link phase map alone does not establish view visibility. Empty family results do not establish an empty room. Check the actual geometry before treating a bounding box as a work surface or device host.");
  }
  return hints;
}

