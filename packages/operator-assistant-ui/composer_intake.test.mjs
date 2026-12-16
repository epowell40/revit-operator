import assert from 'node:assert/strict';
import test from 'node:test';
import { selectChatSubmissionMode, routeSavedChatSubmission } from './composer_intake.mjs';
import { excludesComputerUse } from './composer_intake.mjs';
const capability = { schema: 'revit-operator.local-executor-capability/v1', source: 'backend_configuration',
  profile: 'codex_v2_advisory_v1', executor: 'codex', assignment_kernel: 2, execution_policy: 'local_advisory_v1' };
const state = { localExecutor: capability, backendLocal: true, backendAuthMode: 'shared_token',
  backendAvailable: true, backendConfigStatus: 'ready', computerUseAvailable: true };

test('confirmed saved executor replaces fresh/default routing without replacing task or input',()=>{
 const submission={mode:'backend',newComputerConversation:true,text:'Continue',attachments:[{id:'source'}],assignmentBindingV2:{assignment_id:'retained'},assignmentResumeControl:{command_id:'resume'}};
 for(const executor of ['computer','backend']){
  const result=routeSavedChatSubmission(submission,executor);
  assert.equal(result.mode,executor==='computer'?'computer-run':'backend');
  assert.equal(result.newComputerConversation,false);
  for(const key of ['text','attachments','assignmentBindingV2','assignmentResumeControl'])assert.equal(result[key],submission[key]);
 }
 assert.equal(submission.newComputerConversation,true,'caller input is not mutated');
 for(const bad of [null,{...submission,transportStarted:true},{...submission,optimisticMessage:{}}])assert.throws(()=>routeSavedChatSubmission(bad,'computer'));
 for(const owner of [null,'unknown','computer-interject'])assert.throws(()=>routeSavedChatSubmission(submission,owner));
});

test('fresh ordinary work gets the available computer-capable owner without UI keywords', () => {
  for (const prompt of ['Match this schedule to the attached example.', 'Inspect and fix the blank row; preserve text sizes. Save Schedule Correction.rvt.', 'Pick up these redlines.', 'Export this sheet to PDF']) {
    assert.equal(selectChatSubmissionMode(state, prompt), 'computer-run', prompt);
    for (const change of [{ sessionId: 'saved' }, { taskNavigationAssignmentId: 'retained' },
      { streaming: true, activeRunKind: 'backend' }, { computerUseAvailable: false }]) {
      assert.equal(selectChatSubmissionMode({ ...state, ...change }, prompt), 'backend');
    }
  }
});

test('fresh local work uses available computer capability and otherwise the configured backend', () => {
  for (const available of [true, false]) assert.equal(selectChatSubmissionMode({ ...state, computerUseAvailable: available }), available ? 'computer-run' : 'backend');
});
test('hosted, incomplete or unrelated capabilities do not select local executor', () => {
  for (const change of [{ backendLocal: false }, { backendAuthMode: 'principal_jwt' }, { localExecutor: null },
    ...Object.keys(capability).map(key => ({ localExecutor: { ...capability, [key]: 'other' } }))]) {
    assert.equal(selectChatSubmissionMode({ ...state, ...change }), 'computer-run');
  }
});
test('stale selected capability fails before submission instead of falling back', () => {
  for (const change of [{ backendAvailable: false }, { backendConfigStatus: 'timeout' }, { backendConfigStatus: 'partial' }]) {
    assert.throws(() => selectChatSubmissionMode({ ...state, ...change }), /Reconnect/);
  }
});
test('running computer turn retains interjection owner across capability refresh', () => {
  assert.equal(selectChatSubmissionMode({ ...state, streaming: true, activeRunKind: 'computer' }), 'computer-interject');
});
test('unselected installation retains existing transport choices', () => {
  assert.equal(selectChatSubmissionMode({ computerUseAvailable: false }), 'backend');
  assert.equal(selectChatSubmissionMode({ computerUseAvailable: true }), 'computer-run');
});


test('fresh printer request selects available computer lane while preserving existing owners and freshness', () => {
  const prompt = 'Print sheet M000 to the selected printer using the current project print settings.';
  assert.equal(selectChatSubmissionMode(state, prompt), 'computer-run');
  for (const change of [{ sessionId: 'saved' }, { taskNavigationAssignmentId: 'old' },
    { streaming: true, activeRunKind: 'backend' }, { computerUseAvailable: false }]) {
    assert.equal(selectChatSubmissionMode({ ...state, ...change }, prompt), 'backend');
  }
  assert.equal(selectChatSubmissionMode(state, 'Export M000 to PDF'), 'computer-run');
  assert.throws(() => selectChatSubmissionMode({ ...state, backendConfigStatus: 'timeout' }, prompt), /Reconnect/);
  assert.equal(selectChatSubmissionMode({ ...state, streaming: true, activeRunKind: 'computer' }, prompt), 'computer-interject');
});

import { startsFreshComputerConversation } from './composer_intake.mjs';
test('fresh computer conversation requires empty session, empty saved assignment and idle composer',()=>{
 assert.equal(startsFreshComputerConversation({}),true);
 for(const state of [{sessionId:'old'},{taskNavigationAssignmentId:'old'},{streaming:true}])assert.equal(startsFreshComputerConversation(state),false);
});

test('fresh work does not need UI keywords and explicit API-only restrictions remain effective',()=>{
 for(const prompt of ['Use Revit UI to adjust the schedule.', 'Remove the header gap using the Revit Appearance dialog.', 'Open the schedule Appearance dialog and inspect its grid settings.', 'Click the ribbon button.', 'Match the air-device schedule to this office example.']){
  assert.equal(excludesComputerUse(prompt),false);assert.equal(selectChatSubmissionMode(state,prompt),'computer-run');
  for(const change of [{sessionId:'saved'}, {taskNavigationAssignmentId:'retained'}, {streaming:true,activeRunKind:'backend'}, {computerUseAvailable:false}])assert.equal(selectChatSubmissionMode({...state,...change},prompt),'backend');
  assert.throws(()=>selectChatSubmissionMode({...state,backendConfigStatus:'timeout'},prompt),/Reconnect/);
 }
 for(const prompt of ['Use native API only; do not open the Appearance dialog.', 'Adjust widths without using Revit UI.', "Do not use computer-use; inspect the menu through native API only.", 'Only use the API to inspect the schedule.', 'Adjust it without opening the user interface.']){
  assert.equal(excludesComputerUse(prompt),true);assert.equal(selectChatSubmissionMode(state,prompt),'backend');
  assert.equal(selectChatSubmissionMode({computerUseAvailable:true},prompt),'backend');
  assert.equal(selectChatSubmissionMode({...state,streaming:true,activeRunKind:'computer'},prompt),'computer-interject');
 }
});

test('explicit computer and screen restrictions select a native fresh owner in both modes', () => {
  for (const prompt of [
    'Do not use computer control.', 'No computer-control.', 'Don’t control my computer.',
    'Without taking control of the desktop, inspect the model.', 'Avoid using computer use.',
    'Inspect without opening computer-use.', 'Never use computer control tools.',
    'No desktop screen capture.', 'No screenshots.', 'Do not take any desktop screenshots.',
    "Don't take a screenshot.", 'Do not use desktop screen-capture.', 'Do not screenshot the desktop.',
    'Do not capture my screen.', 'Without capturing the desktop, count the walls.',
    'Use the native Revit API-only.', 'API‑only please.', 'Use only the Revit API.'
  ]) {
    assert.equal(excludesComputerUse(prompt), true, prompt);
    for (const mode of [state, { computerUseAvailable: true }])
      assert.equal(selectChatSubmissionMode(mode, prompt), 'backend', prompt);
    assert.equal(selectChatSubmissionMode({ ...state, streaming: true, activeRunKind: 'computer' }, prompt), 'computer-interject');
  }
});

test('positive requests and incidental nouns do not veto available computer capability', () => {
  for (const prompt of [
    'Use computer control to check the dialog.', 'Take a screenshot of the desktop.',
    'Read the attached desktop screenshot.', 'Use the native Revit API where practical.',
    'Use the API only if the dialog fails.', 'No screenshots are attached. Use computer control.',
    'Do not use the Desktop folder. Open the UI.', 'No computer control panel goes on this wall.',
    'Review the devices without changing the project.'
  ]) assert.equal(selectChatSubmissionMode(state, prompt), 'computer-run', prompt);
});
