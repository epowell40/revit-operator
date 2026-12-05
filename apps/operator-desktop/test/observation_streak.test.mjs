import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { appendObservationStreakFeedback } from '../observation_streak.mjs';

const binding = { assignment_id: 'assignment', session_id: 'session', run_id: 'run', generation: 1 };
const getActions = call => call.actions ?? (call.action ? [call.action] : []);
function turn(n, overrides = {}) {
  return {
    assignment: { ...binding, goal_id: binding.assignment_id, kernel_version: 2 },
    retained: { status: 'retained', execution_continuation: {
      schema: 'operator.execution-continuation.v1', state: 'ready', binding: { ...binding }
    } },
    response: { id: `response-${n}`, output: [{ type: 'computer_call', call_id: `call-${n}`, actions: [{ type: 'screenshot' }] }] },
    toolOutputs: [{ type: 'computer_call_output', call_id: `call-${n}`,
      output: { type: 'computer_screenshot', image_url: `data:image/png;base64,fresh-${n}`, detail: 'original' } }],
    getActions, ...overrides
  };
}
const advance = (tracker, n, overrides) => appendObservationStreakFeedback(tracker, turn(n, overrides));

test('hint once on third completed observation turn; no repeated hint or duplicate response counting', () => {
  const tracker = {};
  assert.equal(advance(tracker, 1), false);
  assert.equal(advance(tracker, 1), false);
  assert.equal(advance(tracker, 2), false);
  const third = turn(3), original = structuredClone(third.toolOutputs), image = third.toolOutputs[0];
  assert.equal(appendObservationStreakFeedback(tracker, third), true);
  assert.strictEqual(third.toolOutputs[0], image);
  assert.deepEqual(third.toolOutputs.slice(0, 1), original);
  assert.match(third.toolOutputs[1].content[0].text, /does not establish that the screen was unchanged/);
  for (let n = 4; n < 12; n++) assert.equal(advance(tracker, n), false);
});

test('real action, function call, wait and mixed batches reset the streak', () => {
  for (const output of [
    [{ type: 'computer_call', call_id: 'call-3', actions: [{ type: 'click' }, { type: 'screenshot' }] }],
    [{ type: 'function_call', call_id: 'fn', name: 'review_current_work' }],
    [{ type: 'computer_call', call_id: 'call-3', actions: [{ type: 'wait' }] }],
    [...turn(3).response.output, { type: 'function_call', call_id: 'fn', name: 'inspect' }]
  ]) {
    const tracker = {};
    advance(tracker, 1); advance(tracker, 2);
    assert.equal(advance(tracker, 3, { response: { id: 'mixed', output } }), false);
    assert.equal(advance(tracker, 4), false);
    assert.equal(advance(tracker, 5), false);
    assert.equal(advance(tracker, 6), true);
  }
});

test('batched screenshots count once, and preserve each exact fresh image', () => {
  const tracker = {}, t = turn(1);
  t.response.output.push(...turn(2).response.output, ...turn(3).response.output);
  t.toolOutputs.push(...turn(2).toolOutputs, ...turn(3).toolOutputs);
  const before = structuredClone(t.toolOutputs);
  assert.equal(appendObservationStreakFeedback(tracker, t), false);
  assert.equal(tracker.count, 1);
  assert.deepEqual(t.toolOutputs, before);
  assert.equal(advance(tracker, 4), false);
  assert.equal(advance(tracker, 5), true);
});

test('Pause, unknown effects, missing readiness and failed actions suppress and reset', () => {
  for (const mutate of [
    t => { t.retained.execution_continuation.state = 'hold'; t.retained.execution_continuation.reason = 'paused'; },
    t => { t.retained.execution_continuation.state = 'hold'; t.retained.execution_continuation.reason = 'unknown_effects'; },
    t => { t.retained = null; },
    t => { t.retained.execution_continuation.state = 'not_ready'; },
    t => { t.blocked = true; },
    t => { t.toolOutputs = []; },
    t => { t.toolOutputs[0].output.image_url = ''; },
    t => { t.retained.execution_continuation.binding.run_id = 'stale'; }
  ]) {
    const tracker = {}; advance(tracker, 1); advance(tracker, 2);
    const t = turn(3); mutate(t); const before = structuredClone(t.toolOutputs);
    assert.equal(appendObservationStreakFeedback(tracker, t), false);
    assert.deepEqual(t.toolOutputs, before);
    assert.equal(advance(tracker, 4), false);
    assert.equal(advance(tracker, 5), false);
    assert.equal(advance(tracker, 6), true);
  }
});

test('all four binding fields isolate progress; a real action rearms once-per-streak hint', () => {
  for (const key of Object.keys(binding)) {
    const tracker = {}; advance(tracker, 1); advance(tracker, 2);
    const t = turn(3), value = key === 'generation' ? 2 : `new-${key}`;
    t.assignment[key] = value;
    if (key === 'assignment_id') t.assignment.goal_id = value;
    t.retained.execution_continuation.binding[key] = value;
    assert.equal(appendObservationStreakFeedback(tracker, t), false);
    assert.equal(tracker.count, 1);
  }
  const tracker = {}; advance(tracker, 1); advance(tracker, 2); assert.equal(advance(tracker, 3), true);
  advance(tracker, 4, { response: { id: 'action', output: [{ type: 'function_call' }] } });
  advance(tracker, 5); advance(tracker, 6); assert.equal(advance(tracker, 7), true);
});

test('actual continuation hook preserves failure/steering/image outputs and adds no model request', () => {
  const source = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  const start = source.indexOf('    appendObservationStreakFeedback(observationStreak, {');
  const end = source.indexOf('\n    });', start) + '\n    });'.length;
  assert(start > 0 && end > start);
  const hook = source.slice(start, end), tracker = {};
  function execute(t, extra = {}) {
    const inputs = { appendObservationStreakFeedback, observationStreak: tracker,
      computerState: { sidecarAssignment: t.assignment, stopRequested: false },
      retainedContext: t.retained, response: t.response, toolOutputs: t.toolOutputs,
      getComputerActions: getActions, observationFailed: false, steeringInput: null, ...extra };
    runInNewContext(hook, inputs); return t.toolOutputs;
  }
  execute(turn(1)); execute(turn(2));
  const failure = { role: 'user', content: [{ type: 'input_text', text: 'Existing failure feedback' }] };
  const failed = turn(3); failed.toolOutputs.push(failure);
  const before = structuredClone(failed.toolOutputs);
  execute(failed, { observationFailed: true });
  assert.deepEqual(failed.toolOutputs, before);
  execute(turn(4)); execute(turn(5));
  const third = turn(6); const fresh = third.toolOutputs[0];
  assert.equal(execute(third).length, 2);
  assert.strictEqual(third.toolOutputs[0], fresh);
  execute(turn(7), { steeringInput: { role: 'user' } });
  assert.equal(tracker.count, 0);
});
