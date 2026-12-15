const keys=['assignment_id','session_id','run_id','generation'];
/** Provider continuation carries reasoning, not permission or native proof. */
export function providerContinuationInput(saved,binding,initialInput,profile){
 if(saved?.status==='unavailable')return {input:initialInput};
 if(saved?.status!=='ready'||!keys.every(k=>saved.binding?.[k]===binding?.[k])
   ||typeof saved.previous_response_id!=='string'||!saved.previous_response_id
   ||!Array.isArray(saved.input)||!saved.input.every(i=>['function_call_output','computer_call_output'].includes(i?.type)))
   throw Error('Saved provider continuation is incomplete or belongs to another task.');
 if(saved.model!==profile?.model||saved.reasoning_effort!==profile?.reasoning_effort)
   return {input:initialInput}; // A deliberate profile change starts fresh reasoning, never changes the requested profile.
 const latestUser=initialInput.findLast(i=>i?.role==='user');
 if(!latestUser)throw Error('Provider continuation requires the current user direction.');
 // The provider checkpoint predates saved-task steering. The final user
 // message can be the composer's generic Resume instruction, not the new
 // direction. Keep the already-bounded restored conversation and current
 // task state: dropping all but the last message silently loses that edit.
 // This is the existing input window, not full tool history or a new budget.
 // Pending tool outputs still settle exactly once before current context.
 return {previous_response_id:saved.previous_response_id,input:[...saved.input,...initialInput]};
}

/** Validate the whole provider result before the first UI or native call.
 * Partial batches and commentary cannot authorize work or settle an assignment.
 * Older test transports omit status. Existing action and settlement gates apply. */
export function requireFinishedProviderTurn(response) {
 if(response?.error!=null || response?.incomplete_details!=null || (response?.status!=null && response.status!=='completed'))throw Error('Provider returned an unfinished turn. No actions from this turn were dispatched.');
 if(Array.isArray(response?.output)&&response.output.some(item=>
    ['computer_call','function_call','message'].includes(item?.type)&&item.status!=null&&item.status!=='completed'))
   throw Error('Provider returned an incomplete action or message. No actions from this turn were dispatched.');
}
export function providerFinalText(response){
 const messages=(Array.isArray(response?.output)?response.output:[]).filter(m=>m?.type==='message'&&(!m.role||m.role==='assistant'));
 const phased=messages.some(m=>m.phase!=null);
 const hasFinal=messages.some(m=>m.phase==='final_answer');
 const text=phased?messages.filter(m=>hasFinal?m.phase==='final_answer':m.phase==null)
   .flatMap(m=>Array.isArray(m.content)?m.content:[]).filter(q=>q?.type==='output_text'&&typeof q.text==='string')
   .map(q=>q.text).join(''):response?.output_text;
 if(typeof text!=='string'||!text.trim())throw Error('The provider stopped without a final answer. The requested result remains unconfirmed.');
 return text.trim();
}
export function providerCompletedToolOutputs(outputs){
 return outputs.filter(i=>['function_call_output','computer_call_output'].includes(i?.type));
}

/** Compaction is not a native revision or an instruction to recapture a
 * passing region. Literal images remain subject to existing scope/currentness. */
export const COMPACTED_VISUAL_CONTINUATION='The provider compacted earlier context. Keep the same task and saved work. Literal reference/model images may remain in the current input; reuse them only where existing image-delivery, scope and native-currentness checks admit them. Compaction alone does not require another capture. If pixels are missing, the model changed, or this is recovery, retrieve the relevant reference crop and fresh corresponding Revit pixels before the next spatial edit. Never infer precise image details from opaque compacted memory or a file path. Use the saved source-linked work record and native elements, reconcile interrupted work, then continue the next discrepancy without rediscovering the entire sheet or repeating construction.';
