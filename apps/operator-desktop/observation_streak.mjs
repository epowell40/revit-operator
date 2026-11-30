// Advisory input only. This tracker never requests a model call or desktop action.
export function appendObservationStreakFeedback(tracker, {
  assignment, retained, response, toolOutputs, getActions, blocked = false
}) {
  const binding = assignment && {
    assignment_id: assignment.goal_id ?? assignment.assignment_id,
    session_id: assignment.session_id, run_id: assignment.run_id, generation: assignment.generation
  };
  const validBinding = assignment?.kernel_version === 2
    && ['assignment_id', 'session_id', 'run_id'].every(k => typeof binding[k] === 'string' && binding[k].length > 0)
    && Number.isSafeInteger(binding.generation) && binding.generation > 0;
  const key = validBinding ? JSON.stringify(binding) : null;
  const reset = () => { tracker.count = 0; tracker.notified = false; tracker.responseId = null; };
  if (tracker.binding !== key) { reset(); tracker.binding = key; }
  const continuation = retained?.execution_continuation;
  // Ordinary tasks already continue through the existing owner loop. Their
  // projector marks pacing as resource-only, not ready-work handoff. This exact
  // informational case can receive advice without changing that hold or any
  // provider/native admission. All actual holds still suppress the hint.
  const ordinaryAdvice = continuation?.state === 'hold'
    && continuation.reason === 'ordinary_task_reporting'
    && continuation.resource_advice_only === true
    && ['provider_calls', 'total_tokens', 'operations', 'active_execution_ms'].every(name => {
      const meter = continuation.remaining_resources?.[name];
      return meter && Number.isSafeInteger(meter.used) && meter.used >= 0
        && Number.isSafeInteger(meter.limit) && meter.limit > 0
        && Number.isSafeInteger(meter.remaining) && meter.remaining > 0
        && meter.remaining === Math.max(0, meter.limit - meter.used);
    });
  // Missing, stale, paused, unknown-effect and other held boundaries never hint.
  if (!key || blocked || retained?.status !== 'retained'
      || continuation?.schema !== 'operator.execution-continuation.v1'
      || (continuation.state !== 'ready' && !ordinaryAdvice)
      || !Object.keys(binding).every(k => continuation.binding?.[k] === binding[k])) {
    reset(); return false;
  }
  if (typeof response?.id !== 'string' || !response.id) { reset(); return false; }
  if (tracker.responseId === response.id) return false;
  const calls = (response.output ?? []).filter(item => item?.type?.endsWith('_call'));
  const screenshotOnly = calls.length > 0 && calls.every(call => {
    if (call.type !== 'computer_call') return false;
    const actions = getActions(call);
    const results = toolOutputs.filter(item => item?.type === 'computer_call_output' && item.call_id === call.call_id);
    return actions.length > 0 && actions.every(action => action?.type === 'screenshot')
      && results.length === 1 && results[0].output?.type === 'computer_screenshot'
      && /^data:image\/png;base64,.+/.test(results[0].output.image_url ?? '');
  });
  if (!screenshotOnly) { reset(); tracker.responseId = response.id; return false; }
  tracker.responseId = response.id;
  tracker.count = Math.min(3, (tracker.count ?? 0) + 1);
  if (tracker.count < 3 || tracker.notified) return false;
  tracker.notified = true;
  toolOutputs.push({ role: 'user', content: [{ type: 'input_text', text:
    'The last three completed tool turns requested only screenshots, with no other task action. '
    + 'Use the fresh screenshot to choose the next supported action, or identify the specific missing information and ask for clarification if needed. '
    + 'This observation does not establish that the screen was unchanged or that any work is complete. '
    + 'Keep all existing safety, Pause, unknown-effect, permission and budget requirements.' }] });
  return true;
}
