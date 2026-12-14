import { facts, normalize, serviceFor, type Field } from "./utility_evidence.js";

type Route = "outlet" | "direct" | "via equipment" | "shared outlets" | "review";
export type PowerConnection = {
  route: Route;
  via: string[];
  serves: string[];
  roughInInches?: number;
  sources: string[];
  evidence: Field[];
};

const electrical = /^(?:electric|electrical|elec|power) (?:connection|conn)(?: type)?$/;
const generic = /^(?:connection|conn) type$/;
const roughIn = /^(?:(?:electric|electrical|elec|power)(?: conn| connection)? )?(?:ri|r i|rough in|roughin) (?:height|ht)(?: aff)?$/;
const remarks = /^(?:remarks?|notes?|comments?|utility notes?|power notes?|electrical notes?|(?:electric|electrical|power) remarks?)$/;
const tentative = /\b(?:no|not|except|without|optional|future|unless|maybe|may|if|tbd|possible|alternate|or)\b|\?/i;

function inches(text: string) {
  const m = /^(?:(\d{1,3})\s*['′]\s*-?\s*)?(\d{1,4}(?:\.\d+)?)\s*(?:"|″|in(?:ches)?\.?)(?:\s*a\.?f\.?f\.?)?$/i.exec(text.trim());
  if (!m || m[1] && Number(m[2]) >= 12) return;
  const n = Number(m[1] ?? 0) * 12 + Number(m[2]);
  return n > 0 ? n : undefined;
}

function items(target: string) {
  const via = target.replace(/^ITEMS?\s+/, "").split(/,|&|\bAND\b/).map(t => t.trim().replace(/^#\s*/, ""));
  if (via.length > 20 || !via.every(t => /^[A-Z0-9]{1,20}(?:-[A-Z0-9]{1,12})?$/.test(t) && !/^\d+-\d+$/.test(t))) return;
  return via;
}

// A parent item may serve several appliances AND supply convenience
// outlets. Keep the references for reconciliation, never as counts.
function serves(text: string) {
  const value = text.normalize("NFKC").trim().toUpperCase();
  if (tentative.test(value) || !/\bTO SERVE\b/.test(value)) return;
  const tail = /\b(?:TO SERVE|AND) ITEMS?\s+(#.+)/.exec(value)?.[1];
  if (tail) return items(tail.replace(/,?\s*&\s*\(\d+\)\s+(?:DUPLEX|CONV\.?|QUAD)\b.*$/, "").replace(/\.$/, ""));
}

// Only consume a complete, explicit list. Do not expand ranges, strip
// suffixes, or read "to serve item" in the reverse direction.
function supply(text: string): { route: Route; via: string[] } | undefined {
  const value = text.normalize("NFKC").toUpperCase().trim();
  const m = /\b(?:POWERED|SERVICED|SUPPLIED|FED)\s+(?:THRU|THROUGH|VIA)\s+(.+)/.exec(value);
  if (!m) return;
  const review = { route: "review" as const, via: [] };
  if (tentative.test(value) || /\b(?:CHECK|CONFIRM|VERIFY|VFY)\b/.test(value.slice(0, m.index))) return review;
  const target = m[1].replace(/[.]$/, "").trim();
  if (/^(?:VARIOUS|SHARED|GENERAL|CONVENIENCE)(?: [A-Z]+){0,3} (?:OUTLETS|RECEPTACLES)$/.test(target))
    return { route: "shared outlets", via: [] };
  if (!/^(?:ITEMS?\s|#)/.test(target)) return review;
  const via = items(target);
  return via ? { route: "via equipment", via } : review;
}

/** Identify the field connection described for one unit. Never infer
 * receptacle quantity, branch, connector or type from a rating. */
export function powerConnection(fields: Field[]): PowerConnection | undefined {
  const rows = fields.filter(f => f.value.trim()).map(f => ({
    f, name: normalize(f.name), service: f.service ?? serviceFor(f.name)
  }));
  const rated = rows.filter(r => r.service === "power" && /^(?:v|vac|(?:rated |line |supply |nominal )?volt(?:s|age)?)$/.test(r.name)
    && facts(r.f).some(f => f.volts));
  const mixed = rows.some(r => r.service && r.service !== "power");
  const routes = new Set<Route>(), heights = new Set<number>(), evidence = new Set<Field>();
  const feeds = new Map<string, NonNullable<ReturnType<typeof supply>>>();
  const children = new Set<string>();
  let conflict = false;
  for (const { f, name, service } of rows) {
    if (service && service !== "power") continue;
    const t = normalize(f.value);
    if (service === "power" && /\b(?:conn plug|plug nema|nema plug)$/.test(name)) evidence.add(f);
    if (service === "power" && /^(?:power|electric|electrical|elec)(?: required| service| supply)?$/.test(name) && /^(?:no|not required|false|none|n)$/.test(t)) {
      conflict = true;
      evidence.add(f);
    }
    if (electrical.test(name) || generic.test(name) && (service === "power" || f.origin === "schedule" && !mixed && rated.length)) {
      if (!t || /^(?:n a|na|tbd|unknown)$/.test(t)) continue;
      if (generic.test(name) && !service) for (const row of rated) evidence.add(row.f);
      evidence.add(f);
      const explicit = /^(?:NEMA\s*)?L?\d{1,2}[-‐‑–]\d{1,3}R$/i.test(f.value.trim());
      const outlet = /^(?:recept|receptacle|outlet|plug|cord (?:and )?plug|plug in)$/.test(t);
      const direct = /^(?:direct|hard ?wired?|direct (?:connection|wired?))$/.test(t);
      routes.add(tentative.test(f.value) ? "review" : explicit || outlet ? "outlet" : direct ? "direct" : "review");
    } else if (roughIn.test(name) && (!mixed || /^(?:electric|electrical|elec|power) /.test(name))) {
      const height = inches(f.value);
      if (height !== undefined) { heights.add(height); evidence.add(f); }
    }
  }
  for (const { f, name } of rows) {
    if (!remarks.test(name)) continue;
    for (const part of f.value.replace(/[ \t]+/g, " ").split(/[\n;]|\s\/\s/)) {
      if (!routes.size && !/\b(?:powered|electrical(?:ly)?|power)\b/i.test(part)) continue;
      if (part.length > 2048) { evidence.add(f); conflict = true; continue; }
      const downstream = serves(part);
      if (downstream) {
        evidence.add(f);
        for (const tag of downstream) children.add(tag);
      }
      const feed = supply(part);
      if (feed) {
        evidence.add(f);
        feeds.set(JSON.stringify(feed), feed);
      } else if (/\b(?:no power|power (?:is )?not (?:needed|required)|no (?:receptacle|outlet)|(?:hard[ -]?wired?|plug[ -]?in) (?:only|required))\b/i.test(part)) {
        evidence.add(f);
        conflict = true;
      }
    }
  }
  if (!routes.size && !feeds.size) return;
  const [feed] = feeds.values();
  const route = conflict || heights.size > 1 || routes.size > 1 || routes.has("review") || feeds.size > 1 ? "review" :
    (feed?.route ?? [...routes][0]);
  return {
    route, via: route === "via equipment" && feed ? feed.via : [], serves: [...children],
    ...(heights.size === 1 ? { roughInInches: [...heights][0] } : {}),
    sources: [...new Set([...evidence].map(f => f.source))], evidence: [...evidence]
  };
}
