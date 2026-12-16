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

test("source and family hints follow the question and preserve read-only reporting",async()=>{
 const {observationHints}=await import("../src/assignments/observation_hints.js");
 assert.deepEqual(observationHints("Count doors in both floors."),[]);
 const docs=observationHints("Are the imported Word specifications still current?").join(" ");
 for(const s of ["manifestElementId","sourceIdentity","sourcePath","Never guess","retained evidence"])assert.ok(docs.includes(s));
 assert.doesNotMatch(docs,/family editor/);
 const fill=observationHints("Does any sheet rely on that hatch, including nested symbols?").join(" ");
 for(const s of ["cannot establish","modal warning","stop native calls","unchecked scope"])assert.ok(fill.includes(s));
 assert.doesNotMatch(fill,/sourcePath/);
 const mixed=observationHints("Compare DOCX with native notes and find the desk.").join(" ");
 assert.match(mixed,/room_shapes/);assert.match(mixed,/sourcePath/);
 assert.match(DESKTOP_READ_GUIDANCE,/track the questions in context/);
 assert.doesNotMatch(DESKTOP_READ_GUIDANCE,/native__operator_manage_work_plan|verified checklist updates|complete_inspection_item_id/);
 assert.match(DESKTOP_EXECUTION_EFFICIENCY_GUIDANCE,/native__operator_manage_work_plan/);
});

test("ask for a model survey only when a physical work surface is in scope",async()=>{
 const {observationHints}=await import("../src/assignments/observation_hints.js");
 for(const prompt of ["Is the desktop app installed?","Estimate both options at the work surface. Show your basis."])
  assert.deepEqual(observationHints(prompt),[]);
 for(const prompt of ["Measure the desktop height.","How deep is that work surface?","Check for DirectShapes in the room."]){
  const hints=observationHints(prompt).join(" ");
  assert.match(hints,/operator_survey_design/);
  assert.match(hints,/route search cannot find it/);
  assert.match(hints,/link phase map alone/);
 }
});

test("face-hosted placement and explicit level repairs distinguish schedule and physical height", async () => {
  const { observationHints } = await import("../src/assignments/observation_hints.js");
  for (const task of [
    "Install a duplex receptacle.",
    "Add a display. Give it power and data behind the screen.",
    "Put a data jack next to the monitor.",
    "Place two wall sconces.",
    "Finish the air terminals.",
    "Complete the thermostat installation.",
    "Correct the schedule levels for the devices on this floor.",
    "Populate the missing level on this face-hosted instance."
  ]) {
    const hint = observationHints(task, "apply").join(" ");
    for (const expected of ["INSTANCE_SCHEDULE_ONLY_LEVEL_PARAM", "Element.LevelId can stay invalid", "without a level filter", "unique host Level",
        "transforming linked datums", "writable ElementId", "Elevation from Level", "finished floor",
        "displayed zero", "XYZ, host or connections", "read-only or ambiguous"]) assert.ok(hint.includes(expected), task);
    assert.ok(!hint.includes(task));
    for (const effect of ["read", "preview", undefined]) assert.doesNotMatch(observationHints(task, effect).join(" "), /SCHEDULE_ONLY/);
  }
  for (const task of [
    "Add a TV to the wall.",
    "Place receptacle tags in both views.",
    "Insert the air terminal schedule.",
    "Complete the lighting fixture inventory.",
    "Set the switch label.",
    "Place a note about power and data.",
    "Circuit the TV outlets.",
    "Fix the device schedule sort order."
  ]) assert.doesNotMatch(observationHints(task, "apply").join(" "), /SCHEDULE_ONLY/, task);
});
