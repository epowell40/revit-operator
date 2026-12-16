/** Source facts, never a connection design. A nonzero rating is a clue, not a yes. */
export type Service = "power" | "data" | "ventilation" | "water" | "coldWater" | "hotWater" | "treatedWater" |
  "waste" | "steam" | "compressedAir" | "medicalGas" | "hydronic" | "heatGain";
export type Origin = "instance" | "type" | "linked" | "schedule" | "cutSheet";
export interface Field {
  origin: Origin;
  source: string;
  name: string;
  value: string;
  service?: Service;
}
export interface Fact extends Field {
  service: Service;
  signal: "yes" | "no" | "rating" | "note" | "unknown";
  volts?: string;
}
export type Finding = {
  status: "specified" | "excluded" | "indicated" | "multiple ratings" | "conflict" | "unknown";
  evidence: Fact[];
};

const headers: [Service, RegExp][] = [
  ["power", /^(?:(?:electrical|electric|elec|power)(?: supply| power| service| (?:connection|conn)(?: type)?| load| rating| req| reqd| req d| required)?|v|vac|volts?|voltage|conn plug(?: nema)?|(?:conn )?nema plug|plug nema|rated volts?|rated voltage|line voltage|supply voltage|electrical potential|electrical voltage|nominal voltage|(?:indoor |outdoor )?volts? phase (?:hz|hertz)|volts? (?:hertz|hz)|voltage v|volts? v|v ph hz|apparent load|full load amps|fl amps|amps|fla|mca|input watts|power watts|kw|kva)$/],
  ["data", /^(?:data|network|ethernet|rj ?45|lan|telecom)(?: jack| drop| outlet| connection| required)?$/],
  ["ventilation", /^(?:ventilation|exhaust|exhaust air|supply air|return air|outside air|fresh air|airflow|air flow|cfm|oa|ea|sa)(?: required| connection| rate| flow| volume| cfm)?$|^(?:min|max|design|minimum|maximum) (?:oa |supply |exhaust )?(?:cfm|airflow|air flow)$/],
  ["hydronic", /^(?:hs hr|chw|chws|chwr|hhw|hhws|hhwr|chilled water|heating water|condenser water)(?: flow| connection| supply| return| gpm| size)?$/],
  ["coldWater", /^(?:cold water|domestic cold water|cw|dcw|c w)(?: supply| connection| size| required| gpm)?$/],
  ["hotWater", /^(?:hot water|domestic hot water|hw|dhw|h w)(?: supply| connection| size| required| gpm)?$/],
  ["treatedWater", /^(?:pure water|ro water|di water|purified water|treated water|ro di|deionized water)$/],
  ["water", /^(?:domestic )?water(?: supply| connection| required| service| req| reqd| req d| inlet)?$/],
  ["waste", /^(?:drain|floor drain|drainage|direct waste|indirect waste|sanitary|sanitary waste|waste|san|condensate drain)(?: required| connection| size| outlet)?$/],
  ["steam", /^(?:steam|lps|hps|low pressure steam|high pressure steam)(?: supply| required| connection)?$/],
  ["compressedAir", /^(?:compressed air|instrument air|shop air)(?: connection| required)?$/],
  ["medicalGas", /^(?:med(?:ical)? gas(?:es)?|medical air|medical vacuum|oxygen|nitrous oxide)(?: required| outlet| connection)?$/],
  ["heatGain", /^(?:heat (?:gain|loss|rejection|dissipation)(?: total| btu hr| watts)?|sensible heat)$/]
];
export const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[’']/g, "").replace(/[^a-z0-9]+/g, " ").trim();
export function serviceFor(name: string): Service | undefined {
  const s = normalize(name).replace(/^(?:requires?|needs?) /, "").replace(/ (?:yes no|y n|reqd|req|required|needed)$/, "");
  return headers.find(([, rx]) => rx.test(s))?.[0];
}

function voltage(name: string, value: string): string | undefined {
  // Require a unit in prose. Bare numbers count only in explicit voltage fields.
  const withUnit = /(?:^|[^\d.,-])(\d{1,4}(?:\.\d+)?(?:\s*\/\s*\d{2,4})?)\s*(?:v(?:ac|dc)?|volts?)\b/i.exec(value);
  const bare = /^(?:v|vac|v ph hz|.*\bvolt(?:s|age)?(?: v| hz| hertz| phase (?:hz|hertz))?)$/.test(name)
    ? /^(\d{1,4}(?:\.\d+)?(?:\s*\/\s*\d{2,4})?)(?:\s*[/\-]\s*[13]\s*[/\-]\s*(?:50|60))?$/.exec(value) : null;
  if (withUnit && /\b\d+(?:\.\d+)?\s*(?:v(?:ac|dc)?|volts?)\b/i.test(value.slice(withUnit.index + withUnit[0].length))) return;
  const level = (withUnit?.[1] ?? bare?.[1])?.replace(/\s/g, "");
  if (/\d\s*v(?:ac|dc)?\s*[-–/]\s*\d(?!\d*\s*hz\b)/i.test(value)) return;
  if (!level || !level.split("/").every(v => Number(v) > 0)) return;
  return level.split("/").map(Number).join("/");
}

export function facts(field: Field): Fact[] {
  const raw = field.value.trim(), label = normalize(field.name);
  const kind = field.service ?? serviceFor(field.name);
  const volts = voltage(label, raw);
  if (kind) {
    const fact = { ...field, service: kind };
    if (!raw || /^(?:[-—–.]+|tbd|unknown|n\/?a|by others|verify|see notes?|pending|\?+)$/i.test(raw))
      return [{ ...fact, signal: "unknown" }];
    if (/^(?:no|n|false|none|not required|not needed|not applicable|☐)$/i.test(raw))
      return [{ ...fact, signal: /^(?:☐|not applicable)$/i.test(raw) ? "unknown" : "no" }];
    if (/^(?:yes|y|true|x|✓|✔|☒|☑|required|provided)$/i.test(raw))
      return [{ ...fact, signal: /provided/i.test(raw) ? "note" : "yes" }];
    if (/\b(?:optional|if|may|verify|no|not|without|future|tbd)\b/i.test(raw)) return [{ ...fact, signal: "note" }];
    if (kind === "power" && volts) return [{ ...fact, signal: "rating", volts }];
    // Empty, zero and placeholder sizes often appear on every family. Do not
    // infer a load from a nonempty parameter name, or interpret 0 as No.
    if (/^(?:0+(?:\.0+)?(?:\s*(?:v|vac|vdc|va|w|kw|kva|cfm|gpm|a|amps?|btu\/hr|["′″']))?|0'\s*-\s*0")$/i.test(raw))
      return [{ ...fact, signal: "unknown" }];
    if (/^\s*[1-9]\d*(?:\.\d+)?(?:\s+\d+\/\d+|\/\d+)?(?:\s*(?:v|w|va|kw|kva|a|amps?|cfm|gpm|btu\/hr|mm|in|["″]))?$/i.test(raw))
      return [{ ...fact, signal: "rating" }];
    return [{ ...fact, signal: "note" }];
  }
  if (!/^(?:notes?|remarks?|comments?|description|utility notes?|utilities|utility requirements|connections?|service requirements|system classification|electrical requirements|power requirements|specification)$/.test(label)) return [];
  const result: Fact[] = [];
  for (const part of raw.split(/[\n;,]+|\s+\band\b\s+/i)) {
    const v = voltage(label, part);
    const terms: [Service, RegExp][] = [
      ["power", /\b(?:power|electric(?:al|ally)?|receptacle|duplex|junction box|plug|hardwired)\b/i],
      ["ventilation", /\b(?:ventilation|exhaust|vented|supply air|return air|outside air|cfm)\b/i],
      ["data", /\b(?:data(?: (?:outlet|drop|jack))?|network (?:port|jack|drop)|ethernet|RJ-?45)\b/i],
      ["hydronic", /\b(?:(?:chilled|heating|condenser) water|hydronic (?:supply|return))\b/i],
      ["coldWater", /\b(?:cold water|dcw)\b/i], ["hotWater", /\b(?:hot water|dhw)\b/i],
      ["treatedWater", /\b(?:pure|treated|ro|di|purified) water\b/i],
      ["water", /\b(?:water (?:connection|supply|required|not required)|(?:requires?|no) water)\b/i],
      ["waste", /\b(?:drain|sanitary|indirect waste|drainage)\b/i],
      ["compressedAir", /\b(?:compressed|instrument) air\b/i], ["steam", /\bsteam\b/i],
      ["medicalGas", /\b(?:medical air|medical vacuum|oxygen|med(?:ical)? gas)\b/i]
    ];
    const hits = terms.filter(([s, re]) => re.test(part) || (s === "power" && v));
    for (const [service] of hits) {
      if (service === "water" && hits.some(([s]) => ["coldWater", "hotWater", "hydronic", "treatedWater"].includes(s))) continue;
      const negative = /\b(?:no|not|without|none)\b/i.test(part);
      const tentative = /\b(?:optional|if|may|tbd|verify|confirm|possible|future)\b/i.test(part);
      const explicit = hits.length === 1 && !tentative;
      // Leave compound or indirect statements ("not supplied", "no space
      // for power", conditions, instructions to others) as reviewable notes.
      const direct = /^(?:(?:power|water|ventilation|exhaust|data|drain|steam|cold water|hot water) (?:is )?not (?:required|needed)|no (?:power|water|ventilation|exhaust|data|drain|steam|cold water|hot water)(?: (?:connection|needed|required))?)[.!]?$/i;
      const signal = explicit && negative && direct.test(part.trim()) ? "no" :
        explicit && !negative && /^(?:requires?|needs?|provide)\s| (?:required|needed)[.!]?$/i.test(part.trim()) ? "yes" :
          service === "power" && v && !negative && !tentative ? "rating" : "note";
      result.push({ ...field, service, signal, ...(service === "power" && v && !negative && !tentative ? { volts: v } : {}) });
    }
  }
  return result;
}

export function requirements(fields: Field[]): Partial<Record<Service, Finding>> {
  const result: Partial<Record<Service, Finding>> = {};
  for (const f of fields.flatMap(facts)) {
    const list: Finding = result[f.service] ?? { status: "unknown", evidence: [] };
    if (!list.evidence.some(e => e.source === f.source && e.signal === f.signal && e.value === f.value && e.volts === f.volts && e.name === f.name))
      list.evidence.push(f);
    result[f.service] = list;
  }
  for (const item of Object.values(result)) {
    const yes = item.evidence.some(f => f.signal === "yes");
    const no = item.evidence.some(f => f.signal === "no");
    const rated = item.evidence.some(f => f.signal === "rating");
    const note = item.evidence.some(f => f.signal === "note");
    const voltages = new Set(item.evidence.map(f => f.volts).filter(Boolean));
    item.status = no && (yes || rated || note) ? "conflict" : voltages.size > 1 ? "multiple ratings" : yes ? "specified" : no ? "excluded" :
      rated || note ? "indicated" : "unknown";
  }
  return result;
}
