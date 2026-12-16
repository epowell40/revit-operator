import { z } from "zod";

export const id = z.string().trim().min(1).max(96);
export const duty = z.enum(["requested", "likely"]);

const capability = z.strictObject({
  hardwired: z.enum(["yes", "no", "unknown"]),
  wireless: z.enum(["yes", "no", "unknown"]),
  path: z.enum(["network", "option", "equipment_link", "unknown"]).describe(
    "Read the actual row. Network is a standard building network interface. Option includes upgrades and alternate serial protocols. An equipment_link terminates at a separate host or peripheral."
  )
}).describe("Equipment capability from a schedule or equipment record, independent of project service. Preserve blank fields as unknown.");

const observation = z.strictObject({
  ref: id.describe("Unique element or detail reference, including link instance or sheet."),
  source: z.enum(["equipment", "plate", "raceway", "detail", "schedule", "owner", "precedent"]),
  label: z.string().trim().min(1).max(420).describe("Family + type + use or a short documented observation."),
  service: z.enum(["wired", "rough_in_now", "none", "wireless_only", "undecided"]).optional()
    .describe("Explicit evidence only. On a plate, wired/none means the active data type flag is on/off. Use rough_in_now only for a current owner or project-detail directive to provide infrastructure without confirming active data."),
  notes: z.string().trim().min(1).max(600).optional().describe("Pertinent connection notes from the same row or detail."),
  capability: capability.optional(),
  state: z.enum(["active", "future", "removed", "component", "mobile"]).optional()
});

const input = z.strictObject({
  endpoint: id.describe("Scoped physical service ID. Bundle only verified counterparts or a documented shared outlet."),
  observations: z.array(observation).min(1).max(12)
});

type Duty = z.infer<typeof duty>;
type Observation = z.infer<typeof observation>;

// A service category or explicit outlet noun makes an ambiguous endpoint.
// This is a triage hint only. It cannot identify which services a box provides.
export function outletHint(label: string, category = "") {
  const c = category.toLowerCase().replace(/^ost_|[\s_-]/g, "");
  return /^(?:electricalfixtures?|datadevices?|communicationdevices?|telephonedevices?)$/.test(c)
    || /\b(?:plate|jack|outlet|receptacle|junction box|back ?box|rough in)\b/i.test(label.replace(/[-_]/g, " "));
}

function role(label: string) {
  const s = label.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // Resolve qualifiers before matching a broad equipment noun. A TV control, a
  // display bracket and a box for a television are three different things.
  if (/\b(tvc|tv control|television control|pillow speaker|nurse call|37 pin)\b/.test(s)) return "other_system";
  if (/\b((?:pneumatic|pnuematic|p) tube(?: station| system)?|tube station)\b/.test(s)) return "tube";
  if (/\b(arms?|bracket|stand|mounting kit|extension (cabinet|unit)|auxiliary cabinet|flex ?lock|peripheral|cpu holder|microphone)\b/.test(s)) return "component";
  if (/\b(mouse|keyboard)\b/.test(s) && !/\b(computer|pc|all in one)\b/.test(s)) return "component";
  if (/\b(camera|cctv|access control|card reader|badge reader|wap|wireless access point|wi fi|wifi|intercom|security)\b/.test(s)) return "owner";
  if (/\b(physio\w*|patient|vital signs?|telemetry)\b/.test(s) && /\bmonitors?\b/.test(s)) return "clinical_monitor";
  if (/\b(computer desk|computer support|computer table|laptop cart|television cabinet|tv wall mount)\b/.test(s)) return "component";
  if (/\b(computer|pc|thin client|desktop workstation|workstation computer|all in one)\b/.test(s)) return "computer";
  if (/\b(television|tv|flat screen|(?:digital|smart) signage|digital room sign)\b/.test(s)) return "display";
  if (/\b(printer|copier|mfp)\b/.test(s)) return "printer";
  if (/\b(telephone|phone|voip|ip handset)\b/.test(s)) return "phone";
  if (/\b(omni ?cell|pyxis|med(?:ication)? (dispenser|dispensing|cabinet)|automated dispensing)\b/.test(s)) return "dispenser";
  if (/\b(refrigerators?|freezers?|fridge|refrigeration)\b/.test(s)) return "refrigeration";
  if (/\b(sterilizer|steriliser|bas panel|bas control panel|building automation|bms|digital clock|time clock|kiosk|scanner)\b/.test(s)) return "specialist";
  if (/\b(monitor|display|screen)\b/.test(s)) return "monitor";
  return "unspecified";
}

function classify(o: Observation) {
  const use = role(o.label);
  const plate = o.source === "plate" || (o.source === "equipment" && outletHint(o.label));
  const kind = plate && use !== "component" && use !== "other_system" ? "service_marker" : use;
  const nonFixed = o.state === "future" || o.state === "mobile"
    || /\b(future|mobile|on wheels|portable|transport|wireless only|wow)\b/i.test(o.label.replace(/[_-]/g, " "));
  const component = o.state === "component" || kind === "component" || kind === "other_system";
  const direct = o.service === "wired" && o.source !== "raceway" && o.source !== "precedent" && !nonFixed && o.state !== "component";
  const likely = o.source === "equipment" && !nonFixed && !component
    && ["display", "computer", "printer", "phone", "dispenser"].includes(kind);
  return { ...o, kind, direct, likely, nonFixed, component, plate };
}

function calculate({ endpoint, observations }: z.infer<typeof input>) {
  const current = observations.filter(o => o.state !== "removed").map(classify);
  const facts = current.map(o => ({ ref: o.ref, kind: o.kind, ...(o.capability && { capability: o.capability }) }));
  const result = (duty: Duty | "hold" | "skip", reason: string) =>
    ({ endpoint, duty, reason, facts });
  if (new Set(observations.map(o => o.ref)).size !== observations.length) {
    return result("hold", "A repeated source ID must be resolved before counting.");
  }
  if (!current.length) return result("skip", "No active evidence.");
  const capabilities = current.flatMap(o => o.capability ? [o.capability] : []);
  if (current.some(o => o.capability && (o.service || !["schedule", "equipment"].includes(o.source)))) {
    return result("hold", "Keep equipment capability and project service in separate observations with their own evidence.");
  }
  // A checkbox and the connection notes can disagree. Flag the discrepancy
  // for review without interpreting a product-side cable as a new wall jack.
  const contradiction = current.some(o => {
    const note = o.notes?.toLowerCase().replace(/[-_]/g, " ");
    if (!note) return false;
    const mentions = /\b(?:data|network|ethernet|rj ?45|cat ?[56]a?)\b/.test(note);
    const excluded = /\b(?:wireless only|no (?:wired |separate |dedicated )?(?:data|network|ethernet)|(?:data|network) (?:connection )?not required)\b/.test(note);
    return (o.service === "wired" && excluded)
      || ((o.service === "none" || o.service === "wireless_only") && mentions && !excluded);
  });
  if (contradiction) return result("hold", "Connection notes may conflict with the stated service. Check the row and serving detail.");
  const positive = current.filter(o => o.direct);
  const provisions = current.filter(o => o.service === "rough_in_now");
  // Data=0 on a mixed-family symbol excludes that symbol, not the equipment
  // next to it. An explicit owner's exclusion applies to the endpoint.
  const negative = current.some(o => !o.plate && o.source !== "raceway" && o.source !== "precedent" && (!o.component || o.source === "owner")
    && (o.service === "none" || o.service === "wireless_only"));
  if (current.some(o => o.service === "undecided" || (o.source === "owner" && !o.service))) {
    return result("hold", "Resolve the open service decision.");
  }
  if (provisions.length) {
    if (provisions.some(o => (o.source !== "owner" && o.source !== "detail") || (o.nonFixed && o.state !== "active") || o.component)) {
      return result("hold", "Find a current rough-in directive. Record future equipment separately.");
    }
    if (negative || positive.length) return result("hold", "Reconcile active, excluded and future service scope.");
    return result("requested", "Provide current rough-in only. Verify pathway, box and location. No active data service established.");
  }
  if (negative && positive.length) return result("hold", "Reconcile conflicting wired and exclusion evidence.");
  if (negative) return result("skip", current.some(o => o.kind === "refrigeration")
    ? "Exclude appliance data. Check separate owner monitoring or counter service independently."
    : "Documented exclusion or wireless-only service.");
  // A network port can be optional or terminate at another device. A
  // Wi-Fi option does not mean wireless-only. Keep the accessory, host
  // and any separate building connection as distinct physical scopes.
  if (capabilities.some(c => c.path === "equipment_link")) {
    return result("hold", "Identify the host equipment and verify any separate building connection before adding a box.");
  }
  if (capabilities.some(c => c.hardwired === "no")) {
    return result("hold", "No hardwired capability on this record. Check for a separate dock, monitoring unit or conflicting service.");
  }
  if (positive.filter(o => o.plate).length > 1) {
    return result("hold", "Resolve separate plates versus duplicate representations.");
  }
  if (current.some(o => o.nonFixed) && !positive.some(o => ["owner", "detail", "plate"].includes(o.source))) {
    return result("hold", "Confirm future or mobile scope and any fixed connection.");
  }
  if (positive.length && current.every(o => o.component)) {
    return result("hold", "Confirm the separate wired endpoint for this accessory or other system.");
  }
  if (positive.length) return result("requested", "Preserve documented service. Verify box responsibility and pathway.");
  if (current.some(o => o.kind === "owner")) return result("hold", "Check the owner's system locations and scope.");
  if (current.some(o => o.kind === "refrigeration")) {
    return result("hold", "Check equipment and separate owner monitoring service. An adjacent outlet alone cannot establish either.");
  }
  if (capabilities.length) {
    if (capabilities.some(c => c.path === "option")) {
      return result("hold", "Confirm the selected interface or installed upgrade before proposing a separate network outlet.");
    }
    if (current.every(o => o.component)) return result("hold", "Confirm the separate service for this accessory.");
    if (capabilities.some(c => c.hardwired === "yes" && c.path === "network")) {
      return result("likely", "Network capability only. Check the selected connection and serving station with the owner.");
    }
    return result("hold", "Verify the wired interface and its destination. A capability field alone cannot establish building service.");
  }
  if (current.some(o => o.source === "precedent" && o.service === "wired" && !o.component)) {
    return result("likely", "Applicable example only. Verify equipment, serving face and scope.");
  }
  if (current.some(o => o.likely)) return result("likely", "Provisional equipment service. Check owner and existing data.");
  if (current.some(o => o.source === "raceway")) return result("hold", "A raceway does not identify outlet locations.");
  if (current.every(o => o.component || (o.plate && o.service === "none"))) {
    return result("skip", "Accessory, other system or inactive data flag.");
  }
  return result("hold", "Verify endpoint and wired need in details or equipment requirements.");
}

export const inventory = {
  input,
  calculate,
  note: "Triage one physical service at a time, independent of port count. Group verified duplicates, not nearby devices. Check phase, option and link transform. Match schedule ID and description and include connection notes. Use capability for device options, never as a project service order. Use service only for explicit evidence. Separate future equipment from current rough-in notes. A precedent is a verified applicable example, never current authority. Do not infer a plate from a family name, electrical power, or a displayed line of a raceway. These decisions describe demand only. Check serving types separately with data_service. Only requested and likely can progress to data_rough_in."
};
