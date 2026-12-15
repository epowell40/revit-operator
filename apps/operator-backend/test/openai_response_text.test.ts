import test from "node:test";
import assert from "node:assert/strict";
import { finalResponseText, responseStatusForRelay, responseTextForRelay } from "../src/openai_response_text.js";
import { __testOnlyExtractResponsesApiOutputText } from "../src/brains/openai_brain.js";
import { __testOnlyExtractViewAlignmentResponseText } from "../src/redline/view_alignment.js";

const message = (text: string, phase?: string) => ({
  type: "message", role: "assistant", phase,
  content: [{ type: "output_text", text }]
});

for (const [route, read] of [
  ["response", finalResponseText],
  ["agent decision", __testOnlyExtractResponsesApiOutputText],
  ["alignment", __testOnlyExtractViewAlignmentResponseText],
] as const) {
  test(route + " ignores JSON embedded in progress and preserves all items for replay", () => {
    const draft = '{"actions":[{"type":"remove"}]}';
    const result = '{"actions":[]}';
    const response = {
      status: "completed",
      output_text: draft + result,
      output: [message(draft, "commentary"), {type:"reasoning"}, message(result, "final_answer")]
    };
    const before = structuredClone(response);
    assert.equal(read(response), result);
    assert.deepEqual(response, before);
    assert.equal(read({...response, output: [message(draft, "commentary"), message(result)]}), result);
    assert.equal(read({...response, output: [message(draft), message(result, "final_answer")]}), result);
    assert.equal(read({output_text: result}), result);
  });
  test(route + " never promotes commentary, refusal or an unfinished turn to a decision", () => {
    const draft = '{"actions":[{"type":"remove"}]}';
    const valid = message(draft, "final_answer");
    for (const override of [
      { status: "incomplete" }, { status: "cancelled" }, { status: "failed" },
      { incomplete_details: { reason: "max_output_tokens" } }, { error: {code: "error"} },
      { output: [message(draft, "commentary")] }, { output: [message(draft, "unknown")] },
      { output: [{...valid, role: "user"}] },
      { output: [{...valid, status: "incomplete"}] },
      { output: [valid, {type:"function_call", status:"in_progress"}] },
      { output: [{...valid, content:[{type: "refusal", refusal:"unavailable"}]}] }
    ]) {
      assert.equal(read({output: [valid], output_text: draft, output_parsed: JSON.parse(draft),
        status: "completed", ...override}), "");
    }
  });
}

test("a partial message remains transport evidence without becoming a completed review", () => {
  const partial = {status: "completed", output: [
    message("progress", "commentary"),
    {...message("review", "final_answer"), status: "incomplete"}
  ]};
  assert.equal(responseTextForRelay(partial), "review");
  assert.equal(responseStatusForRelay(partial), "incomplete");
  assert.equal(finalResponseText(partial), "");
});
