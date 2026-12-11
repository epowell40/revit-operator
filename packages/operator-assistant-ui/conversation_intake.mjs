/** Fast conversational intake uses a model, not a text/keyword classifier.
 * Explicit task continuations keep their full agent lifecycle. Attachment
 * requests classify text permission here and always hand off for inspection. */
export async function tryConversationIntake(body, { authorize, readContext, route, onHandoff, signal, observationTimeoutMs = 1000, progressDelayMs = 1500 }) {
  if (typeof body?.user_text !== "string" || !body.user_text.trim() || body.user_text.length > 16000
    || body.assignment_id || body.assignment_run_id || body.assignment_generation != null
    || (Array.isArray(body.tool_results) && body.tool_results.length)) return null;
  const attachmentCount=[body.attachments,body.user_attachments,body.pending_attachments].reduce((n,items)=>n+(Array.isArray(items)?items.length:0),0);
  signal?.throwIfAborted();
  await authorize(body.session_id, signal);
  signal?.throwIfAborted();
  let startup;
  const unavailable=error=>Object.assign(new Error(startup ?? "I couldn’t finish understanding this request. Please try again; no model work has started."),{status:503,code:"conversation_classification_unavailable",cause:error});
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  let timer;
  let observation;
  const progressTimer=setTimeout(()=>onHandoff?.("Let me check."),progressDelayMs);
  try {
    observation = await Promise.race([
      readContext(controller.signal).catch(() => ({ ok: false })),
      new Promise(resolve => { timer = setTimeout(() => { controller.abort(); resolve({ ok: false }); }, observationTimeoutMs); })
    ]);
    clearTimeout(timer);signal?.removeEventListener("abort",abort);
    signal?.throwIfAborted();
    // Preserve the full original request. Never send a router summary as the
    // user's instruction, and never use caller-supplied model metadata.
    // Uploaded pixels can be megabytes and are untrusted data, not permission.
    // Keep the original composer body untouched for the normal worker upload.
    const response = await route({ ...body, context: undefined, attachments:undefined,user_attachments:undefined,pending_attachments:undefined,
      intake_attachment_count:Math.min(1000,attachmentCount),ui_observation: observation }, signal);
    signal?.throwIfAborted();
    if (response?.routing_status === "unavailable") {
      if (response.startup_phase === "awaiting_previous_close")
        startup = "The previous Operator worker has not finished closing. Wait for it to close before retrying. No Revit work started for this request.";
      if (response.startup_phase === "preparing_isolation")
        startup = "Operator could not prepare its temporary workspace. Check free space and folder access before retrying. No Revit work started for this request.";
    }
    if(response?.routing_status!=="accepted" || !["answer","inspect","task"].includes(response?.route)) throw unavailable();
    if(attachmentCount>0&&response.route!=="task")throw unavailable();
    if (response.route !== "answer") {
      onHandoff?.(response?.route === "inspect" ? "Let me check." : "I’ll work through that.");
      return null;
    }
    if(response.history_saved!==true || typeof response.assistant_message!=="string" || !response.assistant_message.trim() || response.assistant_message.length>3000)
      throw unavailable();
    return { text: response.assistant_message, historySaved: true };
  } catch (error) {
    if (signal?.aborted || [401, 403].includes(Number(error?.status))) throw error;
    throw unavailable(error);
  } finally {clearTimeout(progressTimer);clearTimeout(timer);signal?.removeEventListener("abort",abort);}
}
