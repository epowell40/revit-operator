import test from "node:test";
import assert from "node:assert/strict";
import { taskFinishGuidance } from "../src/assignments/task_finish_guidance.js";
import { DESKTOP_READ_GUIDANCE, DESKTOP_EXECUTION_EFFICIENCY_GUIDANCE } from "../src/assignments/desktop_execution_guidance.js";

test("a different approach remains constrained by the exact request and host controls",()=>{
  const common=taskFinishGuidance("Review the devices on this level");
  for(const required of ["Ask before substituting","cannot grant permissions","denial","across all tools","Pause","uncertain","verification","deliver immediately","independent requested work"])
    assert.ok(common.includes(required),required);
  assert.doesNotMatch(common,/revit_list_schedules/);
  assert.match(taskFinishGuidance("Change a schedule column heading"),/revit_list_schedules/);
  assert.match(taskFinishGuidance(),/includeData=true/);
});
test("read-only guidance retains working evidence checks and omits construction examples",()=>{
  assert.match(DESKTOP_READ_GUIDANCE,/Keep the model unchanged/);
  assert.doesNotMatch(DESKTOP_READ_GUIDANCE,/apply the supported change|tag-all-size|dense tag layout|After the first construction|export-elements-xlsx/);
  assert.match(DESKTOP_EXECUTION_EFFICIENCY_GUIDANCE,/tag-all-size/);
  assert.match(DESKTOP_EXECUTION_EFFICIENCY_GUIDANCE,/export-elements-xlsx/);
  for(const shared of ["Pause","control","schema","unknown","actual pixels","independent","required readback"])
    for(const g of [DESKTOP_READ_GUIDANCE,DESKTOP_EXECUTION_EFFICIENCY_GUIDANCE])
      assert.ok(g.includes(shared),shared);
});
