import { combinedVolumeOption, integralHint, notesFor, observe, terminalUnit, type Observation } from "./evidence.js";
import { balancingInput, type BalancingInput, type BalancingEvidence, type BalancingPort } from "./schema.js";
import { Network, type Trace } from "./trace.js";
import { checkConnection } from "./connection.js";
import { acousticGuidance } from "../design/air_preferences.js";

export { balancingInput } from "./schema.js";
export type { BalancingInput, BalancingNode, BalancingPort, BalancingCriteria, BalancingEvidence } from "./schema.js";

type Status = "manual" | "obd" | "exception" | "missing" | "uncertain";
type Suggestion = {
  segmentId: number;
  upstreamPort: number;
  downstreamPort: number;
  reason: string;
  pointFt?: number[];
  offsetFromUpstreamIn?: number;
};

function xyz(p: BalancingPort) {
  return p.x == null || p.y == null || p.z == null ? undefined : [p.x, p.y, p.z];
}

function suggest(trace: Trace, input: BalancingInput): Suggestion | undefined {
  const criteria = input.criteria;
  for (const s of [...trace.segments].reverse()) {
    const ids = { segmentId: s.node.id, upstreamPort: s.upstream.id, downstreamPort: s.downstream.id };
    if (!criteria || input.incomplete) {
      return { ...ids, reason: input.incomplete ? "Verify full survey before choosing a point" : "Confirm setbacks and body length" };
    }
    const length = s.node.lengthFt;
    if (length == null || length <= 0) return { ...ids, reason: "Measure straight length" };
    if (12 * length < criteria.upstreamClearanceIn + criteria.downstreamClearanceIn + criteria.damperLengthIn) continue;
    const a = xyz(s.upstream), b = xyz(s.downstream);
    if (!a || !b) return { ...ids, reason: "Measure both connector origins" };
    const chord = Math.hypot(...b.map((v, i) => v - a[i]));
    if (!chord || Math.abs(chord - length) > 0.0001 || 12 * chord < criteria.upstreamClearanceIn + criteria.downstreamClearanceIn + criteria.damperLengthIn) return { ...ids, reason: "Check curvature or length disagreement" };
    const offset = criteria.upstreamClearanceIn + criteria.damperLengthIn / 2;
    const fraction = offset / (12 * chord);
    return { ...ids, pointFt: a.map((v, i) => v + fraction * (b[i] - v)), offsetFromUpstreamIn: offset,
      reason: "Preliminary center. Verify support, clearance, access and project detail." };
  }
}

function short(s: string | undefined) {
  return s?.replace(/[\u0000-\u001f]/g, " ").slice(0, 48);
}

export function evaluateTerminal(input: BalancingInput, network: Network, terminalId: number, evidence: Map<number, BalancingEvidence>) {
  const terminal = network.nodes.get(terminalId);
  const trace = network.trace(terminalId);
  const { path, boundary } = trace;
  const complete = boundary.kind === "equipment" || boundary.kind === "shared";
  const observations: Observation[] = [];
  for (const n of trace.dedicated) {
    const o = observe(n, evidence.get(n.id));
    if (o) observations.push(o);
  }
  const manualIds = observations.filter(o => o.role === "manual").map(o => o.id);
  const uncertain = observations.some(o => o.role === "unclear");
  const atSplit = trace.junctions.map(n => observe(n, evidence.get(n.id))).find(q => q && q.role !== "other");
  const notes = notesFor(input, terminalId);
  const clauses = new Set(notes.map(n => n.clause));
  const face = clauses.has("face");
  const specified = clauses.has("option");
  const indicated = combinedVolumeOption(terminal?.typeRemarks);
  // A generic OBD paraphrase cannot turn an adjustable-link remark into
  // evidence of a different device. Reconcile the actual rows first.
  const conflict = clauses.has("review") || face && (clauses.has("required") || indicated || specified)
    || specified && clauses.has("required");
  const citedSingle = clauses.has("singleUnit");
  const policy = input.singleUnitPolicy ?? "one_device";
  const required = clauses.has("required") || policy==="require_damper";
  const single = policy==="one_device" || citedSingle;
  const unit = boundary.kind==="equipment" && terminalUnit(network.nodes.get(boundary.id)!);
  const hinted = terminal && integralHint(terminal);
  const volumeOption = !conflict && !required && !terminal?.incomplete && terminal?.kind === "terminal"
    ? specified ? "scoped_note" : indicated ? "type_remark" : undefined
    : undefined;
  let status: Status, reason: string;
  let suggestion: Suggestion | undefined;
  if (terminal?.kind !== "terminal") {
    status = "uncertain";
    reason = "Verify selected air device";
  } else if (manualIds.length && (complete || boundary.kind === "partial")) {
    status = "manual";
    reason = manualIds.length > 1 ? "Multiple manual devices on this run. Check for duplication."
      : face || conflict || uncertain ? "Dedicated manual found. Reconcile other device or note evidence."
      : "Manual balancing device on the dedicated run";
  } else if (conflict) {
    status = "uncertain";
    reason = "Resolve ambiguous or conflicting note scope";
  } else if (face && !manualIds.length) {
    status = "obd";
    reason = "Scoped face damper provision. Verify actual accessory and access separately.";
  } else if (!complete) {
    status = "uncertain";
    reason = boundary.reason;
  } else if (citedSingle && required && trace.singleOutlet) {
    status = "uncertain";
    reason = "Resolve conflicting project instructions for a single-device terminal unit";
  } else if (single && trace.singleOutlet && !required) {
    status = "exception";
    reason = citedSingle ? "Scoped single-device terminal-unit exception" :
      "One proven air device. The terminal unit provides balancing under the design preference.";
  } else if (single && boundary.kind === "equipment" && !trace.singleOutlet && !required && (unit || citedSingle)) {
    status = "uncertain";
    reason = "Confirm the terminal unit serves just one air device. Check flow and every unit port.";
  } else if (volumeOption) {
    status = "uncertain";
    reason = "A volume control is indicated. Check the exact option, inlet, module and adjustment access before adding or crediting hardware.";
  } else if (uncertain || hinted || atSplit || specified) {
    status = "uncertain";
    reason = hinted ? "Verify the indicated adjustment or face option against the exact type and schedule. A safety function alone cannot establish balancing."
      : atSplit ? "Confirm which junction leg the component serves" : "Resolve possible existing balancing device";
  } else {
    status = "missing";
    suggestion = suggest(trace, input);
    reason = suggestion ? "No dedicated manual found. Check the upstream rigid segment."
      : "No dedicated manual found. Check an integrated takeoff or revise the run.";
  }
  // A break far upstream must not hide a real damper between two verified
  // peers on the exclusive run. Do not give this credit to the last object
  // before an open port, a cap, a conflicting graph or a loop.
  const connectedManual = boundary.kind !== "loop" && boundary.kind !== "conflict" &&
    manualIds.some(id => {
      const index = path.indexOf(id);
      const next = index > 0 ? network.nodes.get(path[index+1]) : undefined;
      return next && next.kind !== "other" && next.kind !== "terminal" &&
        !next.incomplete && next.ports.length > 0 && !next.ports.some(p=>p.incomplete) &&
        !(next.kind === "fitting" && next.ports.length === 1);
    });
  const faceNote = face && !conflict;
  const provision = connectedManual ? faceNote ? "manual_and_face" : "manual"
    : faceNote ? "face" : status === "exception" ? "exception" : "unresolved";
  const nextCheck = status === "missing" ? trace.singleOutlet && !required ? "single_outlet_detail" : "dedicated_run"
    : !complete ? "upstream" : provision === "manual_and_face" || conflict || uncertain || hinted || volumeOption || manualIds.length > 1
      ? "device_or_note" : undefined;
  const shown = [...observations].sort((a,b) => Number(a.role === "other") - Number(b.role === "other")).slice(0, 4);
  const preferred = trace.segments.at(-1);
  const downstreamOf = status === "manual" && preferred && path.indexOf(preferred.node.id) > path.indexOf(manualIds.at(-1)!);
  return {
    terminalId, status, quantity: status === "uncertain" ? null : status === "missing" ? 1 : 0,
    reason, boundary, routeComplete: complete, provision, nextCheck,
    connection:checkConnection(input,network,trace,terminalId,manualIds,provision,suggestion?.segmentId),
    volumeOption: provision === "unresolved" && !manualIds.length ? volumeOption : undefined,
    terminalUnitBalance: status==="exception" ? {id:boundary.id,basis:citedSingle?"scoped_note":"one_device"} : undefined,
    path: path.length <= 24 ? path : [...path.slice(0, 12), ...path.slice(-12)],
    pathOmitted: path.length > 24 ? path.length - 24 : undefined,
    cappedBranches: trace.capped || undefined,
    manualIds, manualCount: manualIds.length,
    observations: shown.length ? shown.map(q => ({...q, ref:short(q.ref)})) : undefined,
    observationsOmitted: observations.length > shown.length ? observations.length - shown.length : undefined,
    junctionDevice: atSplit ? { ...atSplit, ref: short(atSplit.ref) } : undefined,
    notes: notes.length ? notes.slice(0, 3).map(n => ({ ...n, ref: short(n.ref) })) : undefined,
    notesOmitted: notes.length > 3 ? notes.length - 3 : undefined,
    checkUpstreamSegmentId: downstreamOf ? preferred.node.id : undefined, suggestion
  };
}

export function evaluateBalancing(input: BalancingInput) {
  const network = new Network(input.nodes);
  const ids = input.terminalIds ?? input.nodes.filter(n => n.kind === "terminal").map(n => n.id);
  if (!ids.length || ids.length > 6 || new Set(ids).size !== ids.length) throw new Error("Select one to six distinct air devices.");
  for (const n of input.notes ?? []) {
    if (n.terminalIds.some(id => !ids.includes(id)) || new Set(n.terminalIds).size !== n.terminalIds.length) {
      throw new Error("Scope each verified note to distinct selected air devices only.");
    }
  }
  const scoped=new Set<number>();
  for(const entry of input.connectionRules??[])for(const id of entry.terminalIds){
    if(!ids.includes(id)||scoped.has(id))throw Error("Use at most one verified connection rule per selected air device.");
    scoped.add(id);
  }
  const evidence = new Map<number, BalancingEvidence>();
  for (const q of input.evidence ?? []) {
    const n = network.nodes.get(q.id);
    if (evidence.has(q.id) || !n || (n.kind !== "fitting" && n.kind !== "accessory")) {
      throw new Error("Cite one verified function per surveyed accessory or fitting.");
    }
    evidence.set(q.id, q);
  }
  const terminals = ids.map(id => evaluateTerminal(input, network, id, evidence));
  const count = (s: Status) => terminals.filter(q => q.status === s).length;
  const observed = new Set(terminals.filter(t => t.status === "manual").flatMap(t => t.manualIds));
  return {
    summary: { requested: ids.length, manual: count("manual"), obd: count("obd"), exception: count("exception"),
      missing: count("missing"), uncertain: count("uncertain"), proposedQuantity: count("missing"),
      localProvision: terminals.filter(t=>t.provision !== "unresolved" && t.provision !== "exception").length,
      bothManualAndFace: terminals.filter(t=>t.provision==="manual_and_face").length,
      checkSingleOutletDetails: terminals.filter(t=>t.nextCheck==="single_outlet_detail").length,
      distinctManual: observed.size, incompleteRoutes: terminals.filter(t => !t.routeComplete).length },
    terminals: terminals.map(t => ({ ...t, manualIds: t.manualIds.slice(0, 8) })),
    scope: "One preliminary balancing provision per selected air device. Provision records a local two-sided manual or applicable face note per device, counting overlap once. Check upstream continuity separately. Review single-outlet details before adding a damper. Verify hidden or integrated dampers, branch details, dimensions, access and actual installation. Flex lengths apply to the dedicated run only. firstStraight is a gross span before fittings. A section hint is not a verified profile. firstTap adds a separate centerline offset from the end of a tapped main. Lower bounds cannot confirm maximum length, acoustic performance or support. "+acousticGuidance
  };
}

export const balancingStudy = {
  single: true,
  note: "Follow physical HVAC connectors from up to six air devices to their first shared run or serving equipment. Separate dedicated manual dampers, scoped face provisions, single-unit exceptions, missing and uncertain. Include all ports and branch witnesses. Optional criteria use inches from both ends to body edges. Points are internal feet. Compare flex lengths and manual damper location separately. Optional connectionRules apply verified project details by terminal ID. "+acousticGuidance,
  input: balancingInput,
  calculate: evaluateBalancing
};

export function guidance(request: string): string {
  const s = request.toLowerCase().replace(/[_.\-/]/g, " ").replace(/\s+/g, " ");
  if (/\b(?:rename|renumber|retag|move|rotate|mirror|delete|remove|hide|unhide|color|paint|export)\b/.test(s)
    && !/\b(?:missing|check|verify|audit|balancing coverage)\b/.test(s)) return "";
  const task = /\b(?:add|check|confirm|review|verify|audit|balance|count|each|all|every|find|identify|need|missing|lack|ensure|assess|propose|locate|trace|provide|place|install|lay out|layout|require|where|which|how many|do|does|have|has)\b/.test(s);
  const specific = /\b(?:(?:balanc(?:e|ing)|manual(?: volume(?: control)?| balancing)?) dampers?|mvd|mbd|obd|face adjustable damper|opposed blade damper|air balancing)\b/.test(s);
  const outlets = /\b(?:diffusers?|air (?:devices?|terminals?|branches?)|grilles?|registers?|branch (?:ducts?|runs?|take ?offs?)|dedicated (?:runs?|ducts?|branches?)|take ?offs?)\b/.test(s);
  const unrelated = /\b(?:fire|smoke|back ?draft|motorized|isolation|control|zone|security)\b/.test(s);
  // "Review the diffusers for balancing" does not prescribe a particular
  // device. Keep flow totals, hydronic balancing and other systems separate.
  const provision = /\b(?:for (?:manual |individual )?balancing|balancing (?:provisions?|coverage|means|device[s]?|check[s]?)|(?:be|are|is) (?:individually |manually )?balanced)\b/.test(s)
    && !/\b(?:hydronic|water|valves?|piping|plumbing|reports?|cfm totals?)\b/.test(s);
  const connections = /\b(?:flex(?:ible)?(?: duct(?:work)?| runs?| connections?| lengths?)?|rigid|hard duct(?:ing|ed)?|noise|noisy|acoustic[s]?|sound|final connections?|inlet conditions?)\b/.test(s)
    && (outlets || /\b(?:supply air|return air|exhaust (?:air|ducts?)|flex(?:ible)? duct(?:work)?)\b/.test(s))
    && !/\b(?:piping|hydronic|plumbing)\b/.test(s);
  if(connections&&task&&!specific&&!/\bdampers?\b/.test(s)){
    return "For air-device connections use operator_survey_design air_floor then operator_design_study air_floor report connections to group routes. Survey selected terminals with air_branch and use air_balance with all ordered reads. Use shared.connectionRules only with a verified detail and exact device IDs. Separate incomplete paths, missing length evidence, downstream rigid connections and adverse observations. Never infer length from a short chord. "+acousticGuidance;
  }
  if (!task || !specific && !connections && !(outlets && !unrelated && (provision || /\bdampers?\b/.test(s)))) return "";
  return "For floor-wide balancing, start with operator_survey_design air_floor. Reuse all ordered reads in operator_design_study air_floor. Check scope before reading further pages. If a level query reports unlocated terminals or disagrees with the plan, use a verified host band_ft [floor, next floor) and compare IDs. Discard the superseded selection. The summary traces all selected devices. nextOffset continues the inventory. next pages detail via shared.start on the same reads. Group recurring holds. For a count and placement review, check the specific missingIds and any disputed provisions. Stop once candidate legs and applicable notes are checked and holds explained. For selected air devices, page air_devices with offset and limit. Select one to six element_ids for air_branch and read every page starting at 1. Send the ordered readOperationId or readOperationIds to operator_design_study air_balance with optional shared notes, evidence and criteria. Trace reciprocal HVAC connector IDs from the selected terminals to equipment or a true shared branch. Read applicable plan leaders, schedule rows and details. Check takeoff-integrated devices and separate fire, smoke, control and backdraft dampers. Scope each face damper note to the exact devices. Preserve actual note wording. Report volumeOptions inside holds. Check adjustable links against the applicable schedule and manufacturer option, module and inlet. State intent separately from fit. Never rewrite an option as OBD or count a rated device by name. Reuse a verified type only via shared.confirmedTypes with source, typeId, role and ref. Count local provision once even with an additional face note. The terminal unit balances a single proven air device by default. Verify unit ports and project overrides. Use shared.singleUnitPolicy note_only or require_damper if applicable. Never borrow a shared trunk damper. Extend a truncated trace when new data could resolve it. Group actual breaks and conflicts separately. Avoid retracing settled branches or identical open ports. For a round family check round_profile across nominal sizes. Group repeated model geometry or loss-method concerns by type. Before interpreting collisions, confirm an overlarge cylinder is intentional. For round rigid candidates, use inline_examples with a verified manual type, then inline_fit to compare offsets and roll relative to a specific installation. Check flow, loss method and nearby tags. Verify rigid length, setbacks, access_path and the proposed center before any edit. "+acousticGuidance;
}
