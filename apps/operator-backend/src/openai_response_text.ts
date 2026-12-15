/**
 * Responses output_text can concatenate progress with the final answer.
 * Only complete assistant text may feed a decision parser or result display.
 * This projection never mutates the output items required for continuation.
 */
export function finalResponseText(response: any): string {
  const status = responseStatusForRelay(response);
  return status != null && status !== "completed" ? "" : responseTextForRelay(response);
}

/** A partial message or call also invalidates its containing decision. */
export function responseStatusForRelay(response: any): string | undefined {
  if (!response || response.error != null) return "failed";
  if (response.status != null && response.status !== "completed")
    return typeof response.status === "string" ? response.status : "failed";
  const items: any[] = Array.isArray(response.output) ? response.output : [];
  if (response.incomplete_details != null || items.some(item =>
      ["message", "computer_call", "function_call"].includes(item?.type)
      && item.status != null && item.status !== "completed")) return "incomplete";
  return response.status ?? undefined;
}

/**
 * Transport evidence can include a partial answer. The relay carries status
 * alongside this text and the original items. Call finalResponseText when
 * consuming an answer here, or check the whole turn before dispatch.
 */
export function responseTextForRelay(response: any): string {
  if (!response) return "";
  const items: any[] = Array.isArray(response.output) ? response.output : [];
  const messages = items.filter(item => item?.type === "message");
  if (messages.length) {
    const assistant = messages.filter(item => item.role == null || item.role === "assistant");
    const hasFinal = assistant.some(item => item.phase === "final_answer");
    const selected = assistant.filter(item => hasFinal ? item.phase === "final_answer" : item.phase == null);
    const content = selected.flatMap(item => Array.isArray(item.content) ? item.content : []);
    if (content.some(item => item?.type === "refusal")) return "";
    return content.filter(item => item?.type === "output_text" && typeof item.text === "string")
      .map(item => item.text).join("");
  }

  // Older adapters may supply just one convenience field. Never fall back to
  // these fields when a message was explicitly phased, refused or incomplete.
  if (typeof response.output_text === "string" && response.output_text.trim()) return response.output_text;
  if (response.output_parsed != null) {
    try {
      return JSON.stringify(response.output_parsed) ?? "";
    } catch {
      return "";
    }
  }
  return "";
}
