import type {RoomInput, Use} from "./schema.js";

export function words(name:string) {
  return name.trim().toUpperCase().replace(/[^A-Z0-9]+/g," ").trim();
}

/** Conservative first-pass interpretations only. Prefer an explicit project designation.
 * Parse the function first. A named unit or department can qualify many different rooms.
 */
export function purpose(name:string):Use {
  const s=words(name);
  if(/\b(TOILET|RESTROOM|TLT|TOIL|SHOWER|T SH|WC|W C|BATH|BATHROOM)\b/.test(s))return "toilet";
  if(/\b(ANTE|ANTEROOM)\b/.test(s))return "ante";
  if(/\b(CORRIDOR|CORR|HALL|HALLWAY|PASSAGE)\b/.test(s))return "circulation";
  if(/\b(ALCOVE|ALC|CART PARKING)\b/.test(s))return "alcove";
  if(/\b(LOBBY|WAITING|WAIT|SEATING)\b/.test(s))return "waiting";
  if(/\b(OFFICE|OFC|OFF|NURSE MGR|NURSE MANAGER)\b/.test(s))return "office";
  if(/\b(CONFERENCE|HUDDLE|MEETING|MULTI PURPOSE|MULTIPURPOSE|TRAINING|CONSULTATION|CONSULT)\b/.test(s))return "conference";
  if(/\b(DECONTAMINATION|DECONTAM|DECON|DIRTY (SIDE|SPD))\b/.test(s))return "decon";
  if(/\b(STERILE PROCESSING|STERILIZER|SPD|CSPD|CENTRAL STERILE)\b/.test(s))return "sterile";
  if(/\b(COMPOUND|COMPOUNDING|CLEANROOM|PHARMACY CLEAN|CLEAN CHEMO|CHEMO PREP|HAZARDOUS PREP|IV PREP)\b/.test(s))
    return "compound";
  if(/\b(SOILED|DIRTY)\b/.test(s))return "soiled";
  if(/\b(CLEAN)\b/.test(s))return "clean";
  if(/\b(MEDS?|MEDICATIONS?|OMNICELL)\b/.test(s) && !/\bMED (SURG|SURGICAL)\b/.test(s))return "medication";
  if(/\b(STORAGE|STOR|EQUIPMENT|EQUIP|EQ|SUPPLY|LINEN)\b/.test(s))return "storage";
  if(/\b(TEAM STATION|NURS(?:E|ES|ING) (?:STA|STN|STATION)|CARE (?:STATION|STN)|TOUCH ?DOWN|WORKSTATION|CHECK IN)\b/.test(s))return "nursing";
  if(/\b(BREAK ?ROOM|LOUNGE|LOCKER|LOCKERS|STAFF WORK|DICTATION|NOURISH|NOURISHMENT|NOUR)\b/.test(s))return "staff";
  if(/\b(ELEC|ELECTRICAL|MECH|MECHANICAL|TELECOM|IDF|EIDF|IT|TDR|EVS|JANITOR|STAIRS?|VESTIBULE|VEST|FIRE ALARM|FIRE PUMP|FIRE COMMAND|EMERGENCY POWER|NORMAL POWER|ELEV MACH)\b/.test(s)
     && !/\b(CHASE|SHAFT)\b/.test(s))return "service";
  if(/\b(CHASE|SHAFT|OPEN TO BELOW|COURTYARD|ELEV|ELEVATOR|UNENCLOSED)\b/.test(s))return "void";
  if(/\b(OPERATING|OPERATING ROOM|SURGERY)\b/.test(s)||/^O ?R(\s*(?:RM|ROOM|\d+|HYBRID))*$/.test(s))return "surgery";
  if(/\b(PROCEDURE|PROCEDURES|ENDOSCOPY|CATH LAB|TRAUMA|BRONCHOSCOPY)\b/.test(s))return "procedure";
  if(/\b(AII|AIIR|ISOLATION|ISO|NEG PRESSURE)\b/.test(s))return "isolation";
  if(/\b(EXAM|EXAMINATION)\b/.test(s))return "exam";
  if(/\b(PACU|POST ANESTHESIA CARE|PREP (?:AND )?RECOVERY|PRE OP BAY|RECOVERY BAY|PREOPERATIVE BAY)\b/.test(s))return "recovery";
  if(/\b(INFUSION|CHEMO BAY)\b/.test(s))return "infusion";
  if(/\b(PAT(?:IENT)? (?:ROOM|RM|SLEEPING)|SLEEPING ROOM|MED SURG|M S PATIENT)\b/.test(s)
      ||/^(?:ADA |BARIATRIC |POS |IOS )?(?:NICU|PICU|ICU|PCU|CCU)(?: (?:BED|ROOM|RM|FLEX|\d+))*$/.test(s))
    return "sleep";
  return "other";
}

export const patient=(use:Use)=>use==="sleep"||use==="isolation";
const dedicated = new Set<Use>(["sleep","isolation","ante","surgery","procedure","compound","sterile","decon"]);
const reviewServices = new Set<Use>(["service","other","toilet","alcove"]);
export const special=(use:Use)=>dedicated.has(use);
export function disposition(r:RoomInput, use:Use) {
  if(r.existing)return "protected";
  if(r.disposition)return r.disposition;
  if(use==="void")return "exclude";
  if(r.dedicated || r.terminals || r.preliminaryCfm)return "serve";
  return reviewServices.has(use)?"hold":"serve";
}

// A limit on sharing controls is a design preference. It is not a design airflow.
export function shareLimit(r:RoomInput,use:Use) {
  if(r.dedicated || r.terminals || special(use))return 1;
  switch(use){
    case "office": case "infusion": case "clean": case "soiled": case "medication": return 2;
    case "exam": return 5;
    case "storage": case "waiting": case "circulation": return 4;
    case "staff": case "nursing": return 2;
    default:return 1;
  }
}

// Positive evidence only. A quiet desk office and a staffed workroom can
// have identical names, areas and department labels. Omission means unknown.
export function officePattern(r:RoomInput){
  return !r.taskSeats?"unknown":r.taskSeats.length===1?"single":"multiple";
}

export function likeUse(a:Use,b:Use,ra:RoomInput,rb:RoomInput){
  if(a!==b)return false;
  if(a==="office")return officePattern(ra)===officePattern(rb);
  if(["exam","infusion","circulation","nursing","waiting"].includes(a)) return true;
  if(ra.loadClass && rb.loadClass)return ra.loadClass===rb.loadClass;
  const descriptive=(name:string)=>words(name).replace(/\s+\d+$/,"");
  return descriptive(ra.name)===descriptive(rb.name);
}

export function compatible(a:RoomInput,b:RoomInput){
  // One known value and one unknown is a conflict pending clarification.
  for(const key of ["ahu","smoke","department","hours","loadClass","pressure","flow"] as const){
    if((a[key]??"").trim().toUpperCase()!==(b[key]??"").trim().toUpperCase())return false;
  }
  return true;
}
