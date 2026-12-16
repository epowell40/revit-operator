import { corridorReadHelp, expandCorridorRead } from "./power_corridor_input.js";
import { type AssignmentSnapshotV2 } from "../domain/assignment-kernel/index.js";
import { retainedNativeReadTextV2 } from "./native_program_result_presentation_v2.js";
import { analyzePower } from "../equipment/analyze_power.js";

const packet="operator.power-input.v1";
const missing="Use the operation ID of a current completed C# read returning a matching operator.power-input.v1 batch. Alternatively provide measured items.";

// Only resolve an existing, same-task read. No paths, Evidence IDs,
// overrides, nested operation lookups or raw-text fallback.
export function analyzePowerInput(args:unknown, active:()=>AssignmentSnapshotV2|null) {
  if (!args || typeof args!=="object" || !Object.hasOwn(args,"readOperationId")) {
    const result=analyzePower(args);
    return result.method==="corridor_layout" && "itemSchema" in result
      ? {...result, retainedSurvey:corridorReadHelp} : result;
  }
  const {method,readOperationId}=args as Record<string,unknown>;
  if (Array.isArray(args) || Object.keys(args).length!==2 || typeof method!=="string" ||
      typeof readOperationId!=="string" || !readOperationId.trim() || readOperationId.length>512) throw Error(missing);
  const snapshot=active();
  const text=snapshot && retainedNativeReadTextV2(snapshot,readOperationId);
  if (!text) throw Error(missing);
  let data;
  try {data=JSON.parse(text);}
  catch {throw Error(missing);}
  if (!data || Array.isArray(data) || data.schema!==packet || data.method!==method || !Array.isArray(data.items))
    throw Error(missing);
  const {schema,...input}=data;
  return {...analyzePower(expandCorridorRead(input)),readOperationId};
}
