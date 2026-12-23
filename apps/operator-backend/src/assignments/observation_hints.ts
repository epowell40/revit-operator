import {ductRouteIntent} from "../air_layout/duct_route_intent.js";
import {airLayoutGuidance} from "../air_layout/index.js";
import {runoutGuide, runoutGuidance} from "../air_layout/runout.js";
/** Prompt hints only. Tool visibility, task effect and evidence admission are
 * decided independently by the current host. Never reflect project strings. */
export const READ_SCOPE = "For this read, track the questions in context. Do not declare or update work-plan items. Answer each part from the evidence and state any gaps. Preserve the normal final reporting requirements.";

/** A local coordination move needs the existing joints. Avoid sending the
 * entire floor-layout workflow for a short slide. Advice only. */
function shiftExistingBranch(request:string){
  const s=request.toLowerCase().replace(/[-_\u2010-\u2015]+/g," ").replace(/\s+/g," ");
  if(/\b(?:lay ?out|whole|entire|all (?:the )?(?:ducts?|boxes|branches)|design|size|insulate|label only|tags? only|heating|reheat|hydronic|refrigerant|plumbing|piping|pipes?|water|conduit|thermostats?|sensors?|switches|controls?|voltage|junction box|pull box|wiring|circuit)\b/.test(s))return false;
  if(/\b(?:retag|tag|label|number|text|leader|note|schedule|symbol|name|annotation)s?\b/.test(s.split(/[.!?;]/).find(c=>/\b(?:move|shift|slide|relocate|nudge|fix)\b/.test(c))??""))return false;
  if(/\b(?:do not|don['’]t|never|without) (?:move|shift|slide|relocate|nudge|fix)\b/.test(s))return false;
  if(!/\b(?:move|shift|slide|relocate|nudge|fix)\b/.test(s)||
     !/\b(?:wall|partition|door|doorway|header|furring|casing|obstruction|clash|clearance)s?\b/.test(s))return false;
  return /\b(?:vavs?|air terminal units?|takeoffs?|ductwork|ducts?|(?:supply|exhaust|return|low pressure|medium pressure) (?:air )?(?:runs?|runouts?|mains?|branch(?:es)?|drops?|trunks?))\b/.test(s);
}

export function shapeContextRelevant(request:string) {
  if (/\b(?:desks?|furniture|furnishings?|casework|workstations?|direct ?shapes?|imported (?:cad|geometry)|room_shapes)\b/i.test(request)) return true;
  // "Desktop" can refer to the client. A work surface alone can be a
  // comparison plane for lighting, with no request to inspect a model.
  return /\b(?:work ?surfaces?|desktops?)\b/i.test(request)
    && /\b(?:measure\w*|geometry|dimensions?|height|width|depth|elevation|how (?:big|wide|high|deep|tall)|above (?:the )?floor|modelled|modeled|countertops?)\b/i.test(request);
}

// Advisory only. A room, view or service query may infer a level even when
// Properties shows no Schedule Level on the face-hosted instance.
function deviceLevelRelevant(request: string) {
  const devices = /\b(?:devices?|receptacles?|outlets?|data (?:jacks?|ports?|drops?)|power\s*(?:and|[&+/])\s*data|data\s*(?:and|[&+/])\s*power|switch(?:es)?|thermostats?|temperature transmitters?|diffusers?|grilles?|air terminals?|lights?|lighting fixtures?|luminaires?|sconces?|downlights?|troffers?|pendants?|leds?(?![ -](?:screens?|signs?|panels? for (?:tv|display)s?|monitors?|displays?|strips?))|detectors?|face[- ]hosted (?:instances?|famil(?:y|ies)))\b/i;
  if (!devices.test(request)) return false;
  if (/\b(?:fix|set|correct|repair|assign|populate|fill in|update|resolve)\b/i.test(request)
      && /\b(?:schedule levels?|elevation from level|(?:blank|missing|unset) levels?)\b/i.test(request)) return true;
  if (/\b(?:fix|restore|repair|resolve|correct)\b/i.test(request)
      && /\b(?:missing from|not (?:on|in|showing|appearing|listed)|aren['’]?t (?:on|in|showing|appearing|listed)|show up|appear on)\b/i.test(request)
      && /\b(?:levels?|schedules?|lists?)\b/i.test(request)) return true;
  // A mixed placement and annotation request still needs a host-level check.
  if (/\b(?:lay (?:\w+ )?out|place|put|swap|add|install|copy|replace|duplicate|array)\b[^.!?\n]{0,35}\b(?:downlights?|troffers?|luminaires?|lights?|diffusers?|receptacles?)\s+(?:and|then|with)\s+(?:also |the )?(?:tag|label|annotat)\w*/i.test(request)) return true;
  // Placing a tag, legend or schedule is a different task.
  if (/\b(?:add|place|insert|provide|update|finish|complete|swap|copy|array|duplicate|replace)\b[^.!?\n]{0,50}\b(?:tags?|labels?|inventor(?:y|ies)|legends?|notes?|schedules?|dimensions?)\b/i.test(request)) return false;
  return /\b(?:add|place|put|install|model|insert|mount|rehost|provide|lay (?:\w+ )?out|finish|complete|replace|swap|copy|duplicate|array|give it|give them)\b/i.test(request);
}

// A cutout seen on a reflected ceiling plan can belong to a different trade.
function ceilingCoordinationRelevant(request: string) {
  const ceiling = /\b(?:ceilings?|rcps?|act (?:tiles?|grids?)|cutouts?|lay[- ]in|troffers?|downlights?)\b/i.test(request);
  const device = /\b(?:lights?|lighting|luminaires?|fixtures?|troffers?|downlights?|diffusers?|grilles?|air terminals?|sprinklers?|detectors?|devices?|[24]\s*[x×]\s*[24]s?)\b/i.test(request);
  const location = /\b(?:align\w*|realign\w*|coordinat\w*|relocat\w*|lay\s+(?:[\w×-]+\s+){0,4}out|layouts?|placements?|positions?|move|place|swap|fit|clearances?|clash\w*|colli\w*|conflicts?|openings?|cutouts?|spots?|grids?|tiles?)\b/i.test(request);
  if (!device) return false;
  const lighting = /\b(?:[24]\s*[x×]\s*[24]s|lights?|lighting|luminaires?)\b/i.test(request);
  if (lighting && /\b(?:issue|install|lay\s+(?:[\w×-]+\s+){0,4}out|swap|relocate)\b/i.test(request)
      && !/\b(?:tags?|notes?|legends?|schedules?|switch(?:es|ing)?|circuits?|controls?)\b/i.test(request)) return true;
  if (!ceiling && !/\b(?:grid|tile)s?\b/i.test(request)) return false;
  if (location) return true;
  if (/\b(?:schedules?|quantities|count|tags?|legends?|labels?|notes?|inventory)\b/i.test(request)) return false;
  return /\b(?:review|inspect|check|compare|match|install|add|replace)\b/i.test(request);
}

// Graphic cleanup should not change a coordinated physical layout.
function deviceGraphicsRelevant(request: string) {
  const q = request.toLowerCase().replace(/[-_]/g, " ");
  if (!/\b(?:devices?|fixtures?|lights?|lighting|luminaires?|downlights?|troffers?|sconces?|diffusers?|grilles?|air terminals?|receptacles?|outlets?|sprinklers?|sensors?|detectors?|speakers?|paging|low voltage|telecom(?:munications)?|nurse call|fire alarm|card readers?|security cameras?|wireless access points?)\b/.test(q)) return false;
  if (/\b(?:room names?|room numbers?|tags?|labels?|text|annotations?)\b/.test(q) &&
      /\b(?:overlap\w*|obscur\w*|conflicts?|colli\w*|clash\w*|cover(?:s|ed|ing)|illegible)\b/.test(q)) return true;
  const task = q.replace(/\b(?:use|using|check|from|per|see|follow) (?:\w+ ){0,4}(?:schedules?|sheets?|legends?)\b/g, " ");
  if (/\b(?:tags?|labels?|legends?|schedules?|sheets?|inventor(?:y|ies)|lists?|notes?|spreadsheets?)\b/.test(task) &&
      !/\b(?:and|then) (?:also )?(?:tag|label|annotate)\b/.test(q)) return false;
  return /\b(?:lay(?:ing)? (?:\w+ ){0,3}out|layouts?|plac(?:e|ing)|install|add|position|align|arrange|provide|complete|finish|pick up|first pass|design|do the (?:rest|remaining|low voltage))\b/.test(q);
}

// An ordinary-looking instance field can control a filtered schedule even if hidden.
function scheduleInstanceRelevant(request: string) {
  const q = request.toLowerCase().replace(/[-_]/g, " ");
  if (/\b(?:set|write|edit|update|change|populate|fill|assign|replace|clear)\b/.test(q) &&
      /\b(?:instance (?:fields?|metadata|comments)|identity data|comments (?:parameter|field)|(?:set|populate|fill in|clear|update|write|edit|change|replace) (?:the )?comments)\b/.test(q)) return true;
  if (/\b(?:empty|blank|missing|absent|not showing|disappeared|excluded|omitt?ed)\b/.test(q) &&
      /\b(?:schedules?|scheduled rows?)\b/.test(q) &&
      /\b(?:boxes|units?|equipment|fixtures?|vavs?|pumps?|fans?|panels?|rows?|instances?|components?|devices?|filters?)\b/.test(q)) return true;
  const equipment = /\b(?:vavs?|atus?|terminal (?:units?|box(?:es)?)|air handling units?|ahus?|equipment|pumps?|fans?|boilers?|chillers?|panelboards?|transformers?|(?:plumbing|lighting) fixtures?)\b(?! (?:box(?:es)? )?(?:tags?|labels?|legends?|schedules?|notes?|inventor(?:y|ies)|symbols?)\b)/;
  const zoneBox = /\bbox(?:es)? (?:in|for|per|to) (?:(?:each|every|the|a|these|those|thermal|hvac) ){0,2}zones?\b/;
  return (equipment.test(q) || zoneBox.test(q)) && (/\b(?:add|place|put|insert|model|install|provide|copy|duplicate|replace|swap|lay out|pick up|siz(?:e|ing)|resize|select)\b/.test(q)
    || (/\b(?:fix|restore|correct|repair|update|populate)\b/.test(q) && /\b(?:comments|schedules?|metadata)\b/.test(q)));
}

// An existing outlet can cross a sizing band while still below its family maximum.
function supplyRevisionRelevant(request:string) {
  const q=request.toLowerCase().replace(/[-\u2010-\u2015]/g," ").replace(/\s+/g," ");
  if (!/(?:\d\s*cfm\b|\b(?:air ?flows?|cfm|air balance)\b)/.test(q) ||
      !/\b(?:suppl(?:y|ies)|diffusers?)\b/.test(q) ||
      /\b(?:slots?|linear|sidewall|displacement|hepa|specialty|as built|as shown|(?:tags?|labels?|flow|cfm|parameters?|schedules?) only|no (?:type changes?|resizing))\b/.test(q)) return false;
  const edit=/\b(?:update|change|revise|adjust|resize|set|raise|lower|increase|reduce|make) (?:(?:the|our|both|all|each|these|existing|supply|and|return|air|ceiling|louvered|flows?|airflows?|cfm|on|for|of) ){0,7}(?:diffusers?|devices?|air outlets?)\b(?!(?:['’]s?)? (?:tags?|labels?|schedules?|notes?|counts?|symbols?|locations?|positions?|report|legend)\b)/;
  return q.split(/[.!?;]/).some(c=>edit.test(c)&&
    !/\b(?:not|never|don['’]?t|without|avoid|how (?:to|do|can)|explain|copy|trace|capture)\b/.test(c));
}

export function observationHints(request: string, effect?: string) {
  const hints:string[]=[];
  if (/\b(?:3[\s-]?d|isometric)\b/i.test(request) &&
      /\b(?:recheck|inspect|verify|check|review|examine|look|compare|confirm|backcheck)\b/i.test(request) &&
      !/\b(?:print(?:ing|er)?|3d family|3d model file|point cloud|mesh file)\b/i.test(request)) {
    hints.push("For a 3D check inspect an existing view with /revit/export-image. Pair a clear view with targeted geometry or connector reads. A hidden link, clipped object or blocked angle leaves that check open.");
    if (effect === "apply" && !/\b(?:no (?:edits|changes|new views)|review only|read[ -]only|do not|don't|don’t|without (?:changes|editing|creating))\b/i.test(request)) {
      hints.push("Only if a separate review view is authorized and needed, duplicate one suitable 3D view with /revit/duplicate-view. Reuse the returned copy with /revit/visibility set_section_box after checking the box transform. Use box-local feet for boxMin and boxMax. Re-export and confirm the target is visible. Preserve the source and template.");
    }
  }
  // A view may return a flex run with a valid ID, two connected ends
  // and no body. Use model geometry as a distinct check from visibility.
  if (/\bflex(?:ible)?[ -]?duct(?:s|work)?\b|\bflex\b.{0,56}\b(?:diffusers?|takeoffs?|air devices?|grilles?|runouts?)\b/i.test(request)
      && !/\b(?:retag|rename|color|count|export|print) only\b/i.test(request)) {
    hints.push("For flex duct use operator_survey_design flex_geometry. Compare model solids with view visibility and both end connections. A view collector, bounding box in a view or matching CFM alone can miss empty or truncated sweeps. Group by route shape and inspect one affected run beside a similar healthy run.");
  }
  if (/\b(?:tags?|labels?|retag|annotat\w+)\b/i.test(request) &&
      /\b(?:duct\w*|grilles?|diffusers?|air (?:devices?|terminals?)|airflow)\b/i.test(request)) {
    hints.push("Keep air device tags horizontal, including the symbol and airflow. Move the whole label to clear space or use a short readable leader. Never turn a bubble sideways to make it fit. Plain text can follow a run. For existing air device tags after duct edits, use operator_survey_design tag_fit on the named plan. Send readOperationId to operator_design_study tag_fit. Apply allowed shifts to the measured tag heads only. Recheck the changed group then continue at next. Keep the devices fixed. Verify host association and rendered legibility.");
  }
  if (/\b(?:diffusers?|grilles?|air (?:terminals?|devices?|outlets?))\b/i.test(request) &&
      /\b(?:crowd(?:ed|ing)?|tight|cramped|compact|smaller|small|oversize[ds]?|too (?:big|large)|shrink|module[s]?|toilets?|restrooms?|bathrooms?)\b/i.test(request)) {
    hints.push("For a tight ceiling compare the whole module, face and neck separately. Survey air_devices on the current devices and on similar installations. Use module fields and ports. Plan bounds are conservative. Check the trim, ceiling grid or cutout, lights, access panels and the schedule including notes. Compare a smaller documented module at the same CFM and service, preserving neck, throw and sound criteria. Identical marks can hide different modules. When the schedule conflicts, show the option for review and keep the existing selection.");
  }
  if (shiftExistingBranch(request)) {
    hints.push("For a connected duct or box move, trace the existing joints first. For a named terminal unit start with pressure_ports on supply equipment using pressure_tag. Confirm the matched field and location. If ambiguous, narrow to local equipment and check designation instead of scanning every parameter on the floor. Survey duct_shift with the moving parts, adjacent straight cuts and taps. Pair it with duct_walls from the linked model using readOperationIds for study duct_shift. Include door headers and furring. Test signed offsets in inches. Check actual casing and access solids if family bounds overstate clearance. Keep the inlet straight for at least three diameters where practical. Cross walls square with rigid duct. Keep fittings and flex out of partitions. Preserve fixed endpoints, system, size and connectivity. Check actual joints, clearances and tag legibility after each local move. Keep symbols horizontal. Adjust only authorized labels.");
  } else if (ductRouteIntent(request) && !/\b(?:rename|retag|export|print|color|hide|count)\b/i.test(request)) {
    hints.push("For duct distribution inspect topology with operator_survey_design air_floor and local geometry with air_branch starting from Air Terminal IDs. Use terminal_review for VAV box IDs. Carry all partition axes through doorways to structure, including headers, low walls and furring. Cross square on straight rigid duct only. Keep boxes, access, fittings and flex off walls. Use project flex rules by service, typically up to 6 ft in accessible ceilings only. Check the ceiling over the path and both ends. Include branch balancing. Keep tag symbols horizontal. Recheck air device tags after routing with tag_fit in the drawing view. Adjust only authorized labels. These reads do not choose routes. For a single encoded floor use its readOperationId with the air_floor study. A takeoff can have a duct Curve port on the axis and a fitting end at the face, shifted along the duct. Check reciprocal physical references, matching air service, the host station and the actual fitting. An exact projected station or origin-distance cutoff can falsely drop a whole branch. Check ordinary end joints for alignment. For nearby host MEP bounds use route_envelope on short individual legs. For straight runs, measure one centerline range with survey duct_band. Send readOperationId to study duct_band instead of trying many positions inside Revit. Use route_contacts on specific host pairs in the active phase. Group conflicts by run. Separate path tracing from obstacle scans. Read changed IDs and immediate joins first. Check nearby geometry in a short separate pass. Screen flex bodies with flex_geometry after placing or changing them. Keep reducers for size changes. Use elbows and straight duct for major offsets. After each batch pair duct_fit (rigid, flex, air devices or boxes) with new duct_walls readOperationIds for study duct_fit. For flex, include devices and confirm the linked host types. Pass shared.flexPolicy for the project. Keep rigid through all walls. Fix walls between box ports and any duct running along a wall. Treat door headers and furring as walls up to structure. To move connected parts together, survey duct_shift with adjacent straight cuts and taps. Pair with duct_walls for study duct_shift. Check cuts under 12 in after fittings and allow space for 1.5W elbows. Check loaded types. Keep justified exceptions such as a required opening size at a rated partition and name the source. After changes, duct_offsets screens transitions. Review flagged shapes in section before repeating. Find notes in relevant views. A family may have no MEPModel or ConnectorManager. Keep those owners unresolved. Read DuctSystemType on HVAC connectors. In C# import Autodesk.Revit.DB.Mechanical for Duct and the DuctSystemType enum. Use BuiltInCategory.OST_DuctTerminal. To identify a supply duct d, inspect d.ConnectorManager.Connectors.Cast<Connector>().Any(c=>c.Domain==Domain.DomainHvac && c.ConnectorType==ConnectorType.End && c.DuctSystemType==DuctSystemType.SupplyAir). Read the selected duct type with d.GetTypeId(), the system type ID with d.get_Parameter(BuiltInParameter.RBS_DUCT_SYSTEM_TYPE_PARAM)?.AsElementId(). For each physical HVAC end check c.Shape explicitly. Radius for round, Width and Height for rectangular or oval only. Skip other profiles even on a VAV. Keep missing signals unresolved. In C# use XYZ operators for vector sums, category filters instead of typeof, and complete decimal literals such as 3.0. For up to six open upward terminals on one straight duct use survey duct_taps then operator_design_study method duct_taps with its readOperationId. Compare alternatives outside Revit. Check links, fittings and final connections. Keep unresolved pickups in design totals.");
    if (/\b(?:supply|shaft|medium[ -]pressure|vavs?|terminal units?)\b/i.test(request))
      hints.push("To check a supply feed, use operator_survey_design supply_tree with one verified outlet toward the known boxes. Send readOperationId to operator_design_study supply_tree. One outlet covers only its downstream path. On a split, trace the other feeds and count distinct boxes. Compare untraced and open units to the intended zone list. Treat inlet flows as provisional. Keep full demand when finishing an incomplete network.");
    if (effect === "apply") {
      hints.push("Sketch the main and service groups before individual joints. Work outward from the source. For each zone note the measured feed and port, box inlet and discharge, outlet IDs, design CFM and planned tap stations. Size inlets with terminal_feed and shared runs with duct_tree or return_tree. A duct_taps candidate alone establishes no capacity. Use slot_approach for side inlets. Favor short branches that step down with demand and avoid crossing back or shrinking then expanding without a reason. Reserve structure, ceiling limits, gravity slopes and equipment access first. Test high returns over lower supplies against actual elevations. Flag small movable pipe conflicts for coordination and keep other branches moving. Protect medical gases. Preserve retained runs and other trades unless changes are authorized. For slot diffusers read the physical inlet axis. If a slot faces away, consider rotating it about its center before routing, then recheck the opening, throw, tags and connections.");
      hints.push("Trace a typical zone from the retained feed through the box to outlets before repeating it. Check return and exhaust separately. Reserve overhead space for actual duct envelopes, insulation and service access. Check fitting take-up and the installed coil pipes. For a moved box, trace both coil legs to the first fixed joints. Check the new route against other pipes, ducts and its own return leg. An open end close to a tee can still run back through it. Group by shape, orientation and size. Test one short branch, then batch compatible runs. Include every intended segment and fitting in the flat result target list with a separate device map. Re-read affected joins, including other services, and keep clear of blocked routes. Preserve progress. A nearby pinned space is a risk, not proof a join will fail. Keep pins and safeguards intact. For an otherwise authorized connection to unprotected parts, try it separately. If rolled back, record the affected ID and continue other work. Never retry an unchanged block or an uncertain edit. Report connected counts separately from lengths drawn.");
      if (/\b(?:vavs?|terminal units?|boxes)\b/i.test(request) && /\b(?:siz(?:e|es|ing|ed)|airflows?|cfm|schedules?|duty|placeholder[s]?)\b/i.test(request))
        hints.push("Match a unit to its current rooms and airflow duty. Inspect the schedule columns and example selections, including minimum sizes in use and cooling-only variants. Keep connector flow, written settings and actual schedule membership distinct. An inlet velocity estimate alone cannot confirm sound, static loss, control range or coil duty. Label unconfirmed selections provisional.");
    }
  }
  if (/\b(?:docx?|word (?:file|document|spec|source|import)\w*|(?:imported|drawing|word)\s+spec(?:s|ifications?)?)\b/i.test(request)) {
    hints.push("For imported Word specs, discover the import and manifestElementId. A stored sourceIdentity, filename or digest identifies the earlier import. It is not a current file path. For inspect-drawing-spec use only a verified workspace sourcePath from the current attachments or a confirmed available source. Never guess directories or substitute a similar filename. If the file is missing, check the native notes against available retained evidence, identify what that proves and ask once for the missing originals. Distinguish current file comparison from historical identity, native formatting and printed appearance.");
  }
  if (/\b(?:hatch(?:es|ing)?|fill(?:ed)? (?:regions?|patterns?)|nested (?:famil(?:y|ies)|symbols?|annotations?)|family (?:content|geometry|editor))\b/i.test(request)) {
    hints.push("For family graphics check project instances and symbols, materials, regions, overrides and appropriate rendered views first. Inspect-family-content lists internal elements but cannot establish their fill assignments or drawn appearance. It and get-family-file-path may open a family editor and raise a modal warning. Use them only for supported facts that need the editor. If a dispatched inspection times out, stop native calls, preserve the warning and report the affected family and unchecked scope. Do not retry or assume Revit is idle.");
  }
  if (ceilingCoordinationRelevant(request)) {
    hints.push("For ceiling coordination use operator_survey_design. A cutout alone does not identify a light location. Before calling a miss or proposing a move, compare the actual RCP, grid and device evidence. Pair ceiling_context with air_context for the same source, level, phase, room_ids and height_in. For linked rooms include the host in air_context overlays as [0,hostPhase] plus relevant direct links with verified phases. Check existing_air, light, sprinkler and alarm boxFt at the opening in host XYZ. Boxes screen candidates, not exact fit or clearance. Keep unexplained voids unassigned. Avoid occupied modules.");
  }
  if (shapeContextRelevant(request)) {
    hints.push("For room furnishings, use the host tool operator_survey_design with sources and rooms if available. Revit route search cannot find it. room_context covers family instances. Use room_shapes for DirectShape furniture or casework and aggregate import bounds in the same source, level and phase. A link phase map alone does not establish view visibility. Empty family results do not establish an empty room. Check the actual geometry before treating a bounding box as a work surface or device host.");
  }
  if (effect === "apply" && supplyRevisionRelevant(request) && !airLayoutGuidance(request) && !runoutGuidance(request)) {
    hints.push("On a load revision check each supply at its new share of room CFM, even below the family Max Flow. "+runoutGuide+
      " If the preferred neck changes, check a matching loaded type, designation, fit and branch connection. Separate family range warnings from office sizes. Report conflicts with the selected type or schedule. Use air_runouts and air_runout to compare existing ordinary necks even before connecting. Keep shared types intact. Change only authorized instances or flag the conflict. Recheck type, connector, flow and tag after edits.");
  }
  if (effect === "apply" && deviceLevelRelevant(request)) {
    hints.push("For face-hosted devices you create or are asked to correct, check Schedule Level (INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM). Copying and arraying can lose it even on the correct linked face. Check every new instance after regeneration, including copies. Element.LevelId can stay invalid even when Schedule Level is correct. Resolve held cases by host ID without a level filter before adding. Map the serving floor to a unique host Level from floor and view evidence, transforming linked datums. Never copy a linked ID or guess by proximity. Set only a writable ElementId parameter when needed. Regenerate and read back Schedule Level, Elevation from Level and actual height above finished floor separately. A displayed zero alone never justifies moving a device. Roll back a level edit if XYZ, host or connections change. Report missing, read-only or ambiguous cases and preserve existing correct devices.");
  }
  if (effect === "apply" && scheduleInstanceRelevant(request)) {
    hints.push("Before filling Comments or similar fields, inspect applicable regular schedules (revit_list_schedules action=list, then action=detail with scheduleId and includeData=true). Check filter operators and values, including hidden fields, and compare in-scope sibling instances. Preserve metadata. Set only confirmed in-scope instance values. Keep working notes in the task. Never change schedules or shared types to force inclusion. Recheck member IDs (/revit/find-elements with schedule viewId and category), visible rows and unit values against the fields behind the headings. Flag unreadable filters or missing rows.");
  }
  if (effect === "apply" && deviceGraphicsRelevant(request)) {
    hints.push("Set physical locations first. For label overlap keep devices fixed. If authorized, shift editable host-view text or tag heads within the room, preserving associations. Recheck in view. Report link-owned, constrained or remaining conflicts without repeated moves.");
  }
  return hints;
}
