// Recognition and project policy are separate. Never infer isolation,
// pressure, patient size, occupancy or device requirements from a modifier.
export const hospitalUses = [
  "exam","patient","critical-care","treatment","procedure","recovery","infusion",
  "care-team","work-area","support","technical","fire-pump","toilet","circulation",
  "public","office","storage","building-service","unknown"
] as const;
export type HospitalUse = typeof hospitalUses[number];
type Rule = readonly [Exclude<HospitalUse,"unknown">, RegExp];

// Specific room functions outrank department prefixes. Exact local aliases
// and scoped room IDs are how a project resolves an exceptional use.
const rules: Rule[] = [
  ["toilet", /\b(?:TLT|WC|TOILET|RESTROOM|BATHROOM|SHOWER|LAVATORY)\b/],
  ["circulation", /\b(?:CORR|CORRIDOR|PASSAGEWAY|HALLWAY)\b/],
  ["care-team", /\b(?:CARE TEAM|NURS(?:E|ES|ING) STATION|TEAM STATION|NURSE STA)\b/],
  ["storage", /\b(?:STORAGE|STOR|CLEAN LINEN|SUPPLIES)\b/],
  ["building-service", /\b(?:SHAFT|STAIR|ELEVATOR CAR|WATER ENTRY|SPRINKLER|DRY PIPE)\b/],
  ["technical", /\b(?:IT INTEGRATION|ELECTRICAL|ELEC RM|TELECOM|IDF|MDF|DATA CLOSET|CONTROL ROOM|FA PANEL|EQUIPMENT ROOM)\b|^TR(?: |$)/],
  ["office", /\b(?:OFFICE|OFF|MGR|MANAGER)\b/],
  ["work-area", /\b(?:WORK ?(?:AREA|ROOM)|WRKRM|CONTROL DESK|CHARTING|DOCUMENTATION)\b/],
  ["public", /\b(?:WAITING|RECEPTION|LOBBY|VESTIBULE|VEST|LOUNGE|CHECK OUT|CONFERENCE|MULTI ?PURPOSE ROOM)\b/],
  ["fire-pump", /\b(?:FIRE ?PUMP|FP PUMP)\b/],
  ["support", /\b(?:NOUR|NOURISHMENT|PHLEBOTOMY|LAB|EVS|CLEAN CORE|MEDS|SOILED HOLDING|CLEAN|CLEANWORK|DECONTAM|BIOMED|PORT DRAW|KITCHEN|SCRUB|UTILITY|LACTATION|LOCKERS|LKRS|COPY|ANTE|ALCOVE|ALC|POINT OF CARE|SECURITY|FACILITIES SERVICES)\b/],
  ["procedure", /\b(?:PROCEDURE|OPERATING ROOM|SURGERY)\b|^OR(?: \d+| ROOM| RM)?$/],
  ["exam", /\b(?:EXAM(?:INATION)?|EXAMRM)\b/],
  ["critical-care", /\b(?:ICU|NICU|PICU|MICU|SICU|CICU|INTENSIVE CARE(?: UNIT)?)\b/],
  ["patient", /\b(?:PATIENT|PAT|PT) (?:RM|ROOM|BEDROOM)\b|^(?:PATIENT|PATIENT PATIENT)(?: \d+)?$/],
  ["recovery", /\b(?:RECOVERY|PACU|PREP POST|POST ANESTHESIA)\b/],
  ["treatment", /\b(?:TREATMENT|TRTMNT|RESUSCITATION|TRIAGE|CONSULT|INTAKE|ULTRASOUND|IMAGING PREP)\b/],
  ["infusion", /\bINFUSION\b/]
];
export function normalizeRoomLabel(value:string) {
  return value.normalize("NFKC").toUpperCase()
    .replace(/\b(?:[A-Z]\.){2,}[A-Z]?/g,m=>m.replace(/\./g,""))
    .replace(/([A-Z])(\d)/g,"$1 $2").replace(/(\d)([A-Z])/g,"$1 $2")
    .replace(/[^A-Z0-9]+/g," ").trim();
}
export function hospitalMatrix(aliases:ReadonlyArray<readonly [string,HospitalUse]>=[],
  overrides:ReadonlyMap<string,HospitalUse>=new Map()) {
  const names=new Map<string,HospitalUse>();
  for(const [label,use] of aliases){
    const k=normalizeRoomLabel(label);
    if(!k||!hospitalUses.includes(use)||(names.has(k)&&names.get(k)!==use))throw Error("invalid or conflicting room alias");
    names.set(k,use);
  }
  const ids=new Map(overrides);
  for(const [id,use] of ids)if(!id.trim()||!hospitalUses.includes(use))throw Error("invalid scoped room exception");
  return (label:string,scopedId?:string)=>{
    const normalized=normalizeRoomLabel(label);
    const byId=scopedId?ids.get(scopedId):undefined,byName=names.get(normalized);
    const candidates=rules.filter(([,r])=>r.test(normalized)).map(([use])=>use);
    const modifiers:string[]=normalized.match(/\b(?:POS|AII|AIIR|ADA|BH|SANE|IOS|ISOLATION|BARIATRIC)\b/g)??[];
    const sizeTerms:string[]=modifiers.flatMap(m=>m==="IOS"?["individual of size"]:m==="POS"?["patient of size"]:[]);
    const ambiguous=modifiers.includes("POS") && !["patient","exam","critical-care","procedure","treatment","recovery"].includes(candidates[0]);
    const source=byId?"room":byName?"alias":candidates.length?"pattern":"unresolved";
    const use:HospitalUse=byId??byName??candidates[0]??"unknown";
    if(ambiguous)sizeTerms.splice(0,sizeTerms.length,...sizeTerms.filter(t=>t!=="patient of size"));
    return {label,normalized,use,source,modifiers,sizeTerms,ambiguous,candidates};
  };
}
export const roomUseGuidance =
 "Separate room use from department and modifiers. Recognize exam or patient rooms despite prefixes, suffixes, numbers and punctuation. Preserve AII and ICU specificity. In hospital clinical room labels POS means patient of size and IOS means individual of size. Preserve original labels. Do not infer pressure, dimensions or requirements from those terms. For a clinical leader or manager, check room area and furniture for a single workstation and visitor seating before inferring private office use. Distinguish a care team station, toilet, office, equipment room or corridor from the patient area it serves. Prefer documented project aliases and scoped room exceptions. Apply the project room matrix separately. Resolve unknowns with plans, schedules or peers and group unresolved uses without guessing requirements.";
