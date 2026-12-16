import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { prepareAssignmentTurn } from "../src/assignments/turn_preparation.js";
import { getAssignmentKernelSnapshotV2 } from "../src/assignments/assignment_kernel_v2_store.js";
import { openAssignmentKernelOperationV2 } from "../src/assignments/assignment_kernel_v2_execution.js";
import { __closeForTests } from "../src/memory/sqlite_store.js";
import { __testOnlyResetGoalListCache } from "../src/goals/service.js";
import assert from "node:assert/strict";
import test from "node:test";
import { requestedArtifactExportPaths } from "../src/artifact_export_intent.js";
import { buildTeammateTurnContract } from "../src/teammate_loop_runtime.js";

test("explicit output filename grants only PDF export, including when model edits are excluded", () => {
  for (const text of [
    "Native API only. Print our six office sheets as Office_Set_02.pdf at full size, mechanical first, then electrical. Check the result.",
    "Export A101 to Plans-2.pdf.",
    "Please print these sheets into 'Review Set.PDF'. Do not edit the model.",
    'Could you please export the plans as "Issue Set 01.pdf"?',
    "Review the plans, then export sheets named Issue.pdf. Do not change the Revit model."
  ]) {
    assert.deepEqual(requestedArtifactExportPaths(text), ["/revit/export-pdf"], text);
    assert.deepEqual(buildTeammateTurnContract({user_text:text, context:{}} as any).file_export_paths,
      ["/revit/export-pdf"], text);
  }
});

test("input files, physical printing, negation, instructions and deferrals do not grant filename-only PDF authority", () => {
  for (const text of [
    "Can I print the sheets to Review.pdf?", "Print Review.pdf.", "Print the pages from Review.pdf.",
    "Plot sheets on the office printer as Review.pdf.", "Print sheets to the printer using Review.pdf.",
    "Print sheets as Review.pdf with a plotter.", "Export the plans as Review.pdf.exe.",
    "Is it possible to export the sheets as Review.pdf?", "Explain how to print sheets as Review.pdf.",
    "Check the copy named Review.pdf.", "Inspect Review.pdf. Do not create files.",
    "Check these plans. Don't export them as Review.pdf.", "Print sheets to Review.pdf. Never save.",
    "Export sheets as Review.pdf after I approve.", "Preview only. Print the sheets to Review.pdf.",
    "If needed, print the plans as Review.pdf.", "Read-only. Export the sheets as Review.pdf.",
    "Print A101 as Review.pdf. Do not print anything.", "Export A101 as Review.pdf. Do not create files.",
    "Export sheets as Review.pdf if requested.", "Print sheets as Review.pdf. Wait for approval.",
    "Approve first. Print sheets as Review.pdf.", "Just explain. Export sheets as Review.pdf.",
    "Print plans as Review.pdf. Check only.", "Export sheets as Review.pdf/part2", "Do not print sheets as Review.pdf.", "Print the sheets to a printer."
  ]) assert.deepEqual(requestedArtifactExportPaths(text), [], text);
});

test("named review set passes native PDF admission with no other effect authority", () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"named-pdf-"));
  const keys=["OPERATOR_WORKSPACE_ROOT","OPERATOR_ASSIGNMENT_KERNEL_V2"];
  const before=keys.map(k=>process.env[k]);
  process.env.OPERATOR_WORKSPACE_ROOT=root;
  process.env.OPERATOR_ASSIGNMENT_KERNEL_V2="1";
  __testOnlyResetGoalListCache();
  try {
    const userText="Print these sheets as Plan_Review_02.pdf at full size. Check the result. Do not change the model.";
    const context={ revit: {source:{live:true},process_id:42,document:{
      title:"Demo",path:"C:/fixture/Demo.rvt",projectIdentity:{fingerprint:"fixture"}
    }}};
    const turn=prepareAssignmentTurn({sessionId:"print-name",messageId:"one",userText,
      toolResults:[],source:"chat",createdBy:"principal",requestContext:context})!;
    const snapshot=getAssignmentKernelSnapshotV2(turn.assignmentId)!;
    const op={snapshot,provider_turn_id:"turn",classified_effect:"apply"};
    for (const denied of ["/revit/export-elements-xlsx","/revit/save-as","/revit/delete","/revit/set-parameters"]) {
      assert.throws(()=>openAssignmentKernelOperationV2({...op,controller_request_id:denied,
        capability_id:"revit_call_tool",arguments:{method:"POST",path:denied,body:{elementIds:[42]}}}),
        /user_no_model_write_limit|explicit_workbook_export_authority_required/);
    }
    assert(openAssignmentKernelOperationV2({...op,controller_request_id:"print",
      capability_id:"revit_export_pdf",arguments:{viewIds:[42],combine:true,baseFileName:"Plan_Review_02",dryRun:false}}));
  } finally {
    __closeForTests();
    __testOnlyResetGoalListCache();
    keys.forEach((key,i)=>{if(before[i]===undefined)delete process.env[key];else process.env[key]=before[i]});
    fs.rmSync(root,{recursive:true,force:true});
  }
});
