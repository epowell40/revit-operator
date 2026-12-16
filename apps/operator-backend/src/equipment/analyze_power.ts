import { powerScope, surveyGuidance } from "./power_scope.js";
import { generalPowerGuidance } from "./general_power.js";
import { POWER_STUDIES } from "./power_studies.js";

const limit = 64;
const bytes = 256 * 1024;
const replyLimit = 24 * 1024;
type Method = keyof typeof POWER_STUDIES;
type Row = Record<string,unknown>;

export const ANALYZE_POWER_TOOL = {
  type: "function",
  name: "operator_analyze_power",
  deferLoading: true,
  description: "Compute preliminary receptacle layout options from your supplied observations. Send method alone once for exact item schema and units. Then batch independent items in order. Common fields may go in shared and must be absent from each item. Up to 64 items and 256 KiB expanded. To avoid retyping a prior survey, an authorized C# read can return JSON with schema 'operator.power-input.v1', method, items and optional shared. Then pass method and readOperationId alone in this task before changes. No Revit calls, edits, circuit design, code check or verification. Keep explicit duties and unresolved conflicts visible.",
  inputSchema: {
    type: "object", additionalProperties: false, required: ["method"],
    properties: {
      method:{type:"string", enum:Object.keys(POWER_STUDIES)},
      readOperationId:{type:"string",minLength:1,maxLength:512},
      shared:{type:"object", maxProperties:24},
      items:{type:"array", minItems:1, maxItems:limit, items:{type:"object", maxProperties:24}}
    }
  }
} as const;

export function powerStudyGuidance(request:string, desktop:boolean) {
  const scope=powerScope(request);
  const survey=surveyGuidance(request,desktop);
  if (scope==="televisions" || scope==="equipment") return survey;
  const guidance=generalPowerGuidance(request);
  if (!guidance) return survey;
  const how=desktop ? "Use native__describe_tool then native__invoke for operator_analyze_power." :
    "Use operator_analyze_power directly when available. This host calculator is outside the Revit route index.";
  return [
    survey, desktop ? "" : guidance, how,
    "Start with explicit requirements and equipment for the entire scope. For clinical work account by bed and use assembly_outlets for measured repeated units. Keep plate counts, plug positions and verified circuits separate. Check the selected type against the intended variant, each face against its served room and power sources against the criterion. A generic emergency mark is not proof of critical-branch service. Group identical conflicts once with the affected IDs. Preserve open duties even if the room total looks good. Then cover workstations and ordinary needs. For discretionary choices explain the reason and accept workable alternatives. Do not spend the remaining run refining corridor location, redundancy or density unless asked. Stop after a bounded verification and report unresolved service.",
    "For a requested receptacle layout, use measured room faces, equipment and explicit design information first. The study can check room side, typical offsets, single-use matches, appliances, desk returns, plate markings, assembly support, seating, storage and routed cord reach. In a through room compare provisional door-side allowance against full room reach with room_access. Preserve requested and dedicated locations. Use station_inventory on complete desk groups before station_capacity. For fixed counters use worktop_paths to check measured openings and intervening panels before proposing paths to lower outlets. Treat each path as provisional. Distinguish floor feeds from usable outlets and separate powered furniture, computers, monitors, printers and user access. Count each available plug once. For a moving or uncertain desk, pass movement to worktop. Protect local service and check the travel envelope before consolidating.",
    "If the user requests detailed corridor analysis, use corridor_layout with measured walkable loops and unreserved low wall options. Account for door cuts, obstacles and review surfaces.",
    "Send a method alone for its units and schema, then batch comparable rooms. Use readOperationId with a current operator.power-input.v1 survey to avoid transcribing coordinates. A null proposal leaves work unresolved. Stop at the supported scope and report concrete holds once. Verify actual placements separately."
  ].filter(Boolean).join(" ");
}

function object(value:unknown):value is Row {
  return !!value && typeof value==="object" && !Array.isArray(value)
    && [Object.prototype,null].includes(Object.getPrototypeOf(value)) && Object.keys(value).length<=24;
}

function size(value:unknown) {
  return Buffer.byteLength(JSON.stringify(value, (key,x)=>{
    if (["__proto__","constructor","prototype"].includes(key) ||
        typeof x==="number" && !Number.isFinite(x)) throw Error("Invalid study data");
    return x;
  }));
}

/** Stateless calculation only. Never interpret input as paths, tools, IDs to
 * retrieve, executable expressions or independent observations of the model. */
export function analyzePower(input:unknown) {
  if (!object(input) || Object.keys(input).some(k=>!["method","items","shared"].includes(k)) ||
      typeof input.method!=="string" || !Object.hasOwn(POWER_STUDIES,input.method))
    throw Error("Choose a listed power method");
  const method=input.method as Method;
  const study=POWER_STUDIES[method];
  if (input.items===undefined && input.shared===undefined) return {method, ...study.describe()};
  const common=input.shared===undefined ? {} : input.shared;
  const items=input.items;
  if (!object(common) || !Array.isArray(items) || !items.length || items.length>limit ||
      size(input)+(items.length-1)*size(common)>bytes) throw Error("Provide a bounded batch of 1 to 64 items within 256 KiB expanded");
  if ((method==="corridor" || method==="corridor_layout") && items.length>1) throw Error("Use one corridor floor per call");
  const rows=items.map((item,i)=>{
    if (!object(item) || Object.keys(item).some(k=>Object.hasOwn(common,k)))
      throw Error("Supply distinct shared and item fields at index "+i);
    try {
      return study.run({...common,...item});
    } catch (e) {
      const reason=e instanceof Error ? e.message.slice(0,160) : "Check measurements";
      throw Error("Check "+method+" item "+i+". "+reason);
    }
  });
  const result={method, rows, scope:"Preliminary calculations on supplied inputs only. Verify against source and model. Null proposals need review."};
  if (size(result)>replyLimit) throw Error("Study result exceeds 24 KiB. Split the input.");
  return result;
}
