import type { UserInput } from "../codex/generated/app_server_0_157_0/v2/UserInput.js";
import { iesStudyGuidance } from "../assignments/lighting_upload.js";
import type { DynamicToolSpec } from "../codex/generated/app_server_0_157_0/v2/DynamicToolSpec.js";
import { shapeContextRelevant } from "../assignments/observation_hints.js";
import { designScope } from "../design/study.js";
import { powerScope } from "../equipment/power_scope.js";
import { generalPowerGuidance } from "../equipment/general_power.js";

/** Revit's route index cannot discover host calculators. Use only the
 * authorized assignment's stable brief and validated file hint for placement.
 * Keep all schemas, permissions, execution checks and capability hashing intact. */
export function assignmentStudyTools(brief: string, currentIes: boolean) {
  const design = !!designScope(brief);
  const power = !!powerScope(brief);
  return {
    operator_design_study: currentIes || design,
    operator_survey_design: design || shapeContextRelevant(brief),
    operator_survey_power: power,
    operator_analyze_power: !!generalPowerGuidance(brief)
  };
}

export type AssignmentStudyTools = ReturnType<typeof assignmentStudyTools>;

export function taskCatalog(base: DynamicToolSpec, studies?: AssignmentStudyTools): DynamicToolSpec {
  if (!studies || base.type !== "namespace" || base.name !== "revit_operator") return base;
  const names = new Set<string>();
  for (const name of ["operator_design_study","operator_survey_design","operator_survey_power","operator_analyze_power"] as const) {
    if (studies[name]) names.add(name);
  }
  if (!names.size) return base;
  // A namespace is cached across sessions. Never mutate it, add missing tools
  // or disambiguate a duplicate contract on the model's behalf.
  const tools = base.tools.map(tool =>
    tool.deferLoading === true && names.has(tool.name) &&
      base.tools.filter(candidate => candidate.name === tool.name).length === 1
      ? { ...tool, deferLoading: false } : tool);
  return tools.every((tool, i) => tool === base.tools[i]) ? base : { ...base, tools };
}

// A scoped helper receives only the owner's delegated brief. File discovery and
// study selection stay together on the desktop assignment owner.
export function prepareAssignmentStudies(
  input: UserInput[], current: Parameters<typeof iesStudyGuidance>[0], scopedHelper: unknown
): AssignmentStudyTools | undefined {
  if (!current || scopedHelper) return;
  const hint = iesStudyGuidance(current, "codex");
  if (hint) input.push({type:"text", text:hint, text_elements:[]});
  return assignmentStudyTools(current.snapshot.spec.source_user_request, !!hint);
}
