// Trigger only for service layout, plumbing inventory or drawing reconciliation.
// Ordinary fixtures, an electrical panel schedule and a domestic hot-water
// recirculation design do not themselves authorize a cold-water tree.
export function distributionGuidance(request:string){
  const q=request.toLowerCase().replace(/[-_–—/]+/g," ").replace(/\s+/g," ");
  const water=/\b(?:domestic cold(?: water)?|cold water|potable cold|dcw|cw (?:main|branch|valve|riser|to|distribution))\b/.test(q);
  const things=/\b(?:plumbing fixtures?|plumbing (?:markers?|tags?|dots?)|plumbing schedules?|fixture (?:marks?|tags?|dots?|schedules?|markers?|types?)|sanitary fixtures?|lavator(?:y|ies)|sinks?|water closets?|toilets?|urinals?)\b/.test(q);
  const pipe=/\b(?:rout\w*|tree|run|draw|extend|serv\w*|pip\w*|distribut\w*|connect\w*|lay\s?out|branch\w*|trunk|takeoff\w*|risers?|mains?)\b/.test(q);
  const coverage=/\b(?:miss(?:ed|ing)?|omit(?:ted|ting)?|(?:un)?accounted(?: for)?|line\s*up|align(?:ed)?|correspond\w*|(?:get|got|include[ds]?|captur(?:e|ed)|cover(?:ed)?)\s+(?:them\s+)?(?:every|all)|anything left out)\b/.test(q);
  const inventory=coverage||/\b(?:inspect|read|check|compar\w*|schedul\w*|show|collect|match\w*|pair|find|reconcil\w*|inventory|list|tag\w*|count|coordinate|audit|identif\w*|register|types?|designations?|markers?|locat\w*)\b/.test(q);
  const explicit=/\b(?:plumbing|sanitary)\s+(?:fixtures?|markers?|schedules?|tags?|dots?)\b/.test(q);
  const related=explicit||things&&!/\b(?:light\w*|electrical|luminaire\w*|fire alarm|sprinkler\w*)\b/.test(q);
  if(!water&&!(related&&(inventory||pipe)))return "";
  return [
    water&&pipe?"For a domestic cold-water layout, locate the verified floor valve and service targets. Use water_layout for a preliminary horizontal tree. Prefer a clear accessible main with short branches. Compare material, longest paired paths and the shared detour branches on both options. Verify branch starts before considering a change. Supply circulation, uncertain voids, obstacles and the full insulated rack width. Keep out of stairs, lifts, shafts, electrical and technology rooms. Report assumptions and holds separately. Check drops, isolation, height, access, service eligibility and sizing before modeling. No inferred hot, return or gas service.":"",
    (water&&pipe)||related?"Use water_fixtures for host marker and linked body reconciliation in one aligned scope. Keep separate element IDs at coincident sites. Review side, package, real inlet count and offsets. Disconnected scheduling markers can be intentional. For fixture_schedule use fixture_inventory reads of the host and linked sources. Check for below-level inserts when using a band. Compare marks and service evidence, retaining the exact schedule suffix, source revision and unknown fields.":""
  ].filter(Boolean).join(" ");
}

export function registerGuidance(request:string){
  const q=request.toLowerCase().replace(/[-_–—/]+/g," ");
  const index=/\b(?:(?:drawings?|sheets?|plans?|printed)\s+(?:index|indices|list|register)|table of drawings)\b/.test(q);
  const pdfIndex=/\bpdfs?\b/.test(q)&&/\b(?:index|indices|register)\b/.test(q)&&/\b(?:sheets?|drawings?|plans?|title\s?blocks?)\b/.test(q);
  const printed=/\b(?:pdfs?|printed (?:pages?|sheets?|sets?)|plotted|print sets?|plots?|actual pages?)\b/.test(q);
  const compare=/\b(?:compar\w*|missing|differ\w*|match\w*|reconcil\w*|audit|omitt\w*|discrepanc\w*|versus|against)\b/.test(q);
  const title=/\btitle\s?blocks?\b/.test(q);
  return (index||pdfIndex||title&&printed)&&(printed||compare||index&&/\b(?:verify|check|files?)\b/.test(q))?
    "Use project_register to compare the visible drawing index and actual plotted title blocks from a single issue. Preserve printed numbers, raw dimensions and scope. Supply paperFrame only when known. Do not pre-rotate a PDF page or guess the frame. Treat index-only entries as questions, never automatic sheet creation.":"";
}
