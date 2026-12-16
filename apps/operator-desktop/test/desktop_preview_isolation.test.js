import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
const begin=source.indexOf('app.get("/api/desktop/screenshot",');
const route=source.slice(begin,source.indexOf('\napp.post("/api/desktop/action"',begin));
function harness(state){
 let handler,captures=0; const headers={};
 const res={statusCode:200,setHeader:(k,v)=>headers[k]=v,send:v=>res.body=v};
 runInNewContext(route,{Buffer,computerState:state,app:{get:(_p,h)=>handler=h},desktopScreenshotTestRunner:null,
  runDesktopScript:async()=>{captures++;if(state.running){state.stopRequested=true;throw Error('provider still admitted');}return JSON.stringify({imageBase64:Buffer.from('idle').toString('base64'),width:2,height:2});},
  sendJsonError:(_res,error,code)=>{res.statusCode=code;res.error=String(error);}});
 return {run:()=>handler({},res),res,headers,captures:()=>captures};
}
test('actual browser preview route never dispatches capture or stops a task while provider work is admitted',async()=>{
 const state={running:true,desktopCaptureSuppressed:false,screenshotBuffer:Buffer.from('retained actor pixels'),screenshotVersion:3,
  screenshotCapturedAt:'2026-11-28T12:00:00.000Z',screen:{width:3520,height:1080},stopRequested:false};
 const h=harness(state);await h.run();
 assert.equal(h.captures(),0);assert.equal(state.stopRequested,false);assert.equal(h.res.statusCode,200);
 assert.equal(h.res.body.toString(),'retained actor pixels');assert.equal(h.headers['x-operator-capture-source'],'retained-task');
 assert.equal(h.headers['x-operator-captured-at'],state.screenshotCapturedAt);
 assert.equal(JSON.parse(Buffer.from(h.headers['x-operator-screen'],'base64')).width,3520);
});
test('active task without retained pixels fails unavailable without fresh capture',async()=>{
 const h=harness({running:true,desktopCaptureSuppressed:false,screenshotBuffer:null,screenshotVersion:0});await h.run();
 assert.equal(h.res.statusCode,409);assert.equal(h.captures(),0);
});
test('suppressed task does not expose retained pixels or capture',async()=>{
 const h=harness({running:true,desktopCaptureSuppressed:true,screenshotBuffer:Buffer.from('hidden')});await h.run();
 assert.equal(h.res.statusCode,409);assert.equal(h.captures(),0);assert.equal(h.res.body,undefined);
});
test('idle preview retains its original capture path',async()=>{
 const h=harness({running:false});await h.run();assert.equal(h.captures(),1);assert.equal(h.res.body.toString(),'idle');
});
test('browser polling keeps the actual retained capture timestamp rather than claiming freshly captured pixels',()=>{
 const ui=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
 assert.match(ui,/state\.screenCapturedAt = response\.headers\.get\("x-operator-captured-at"\) \|\| new Date\(\)\.toISOString\(\)/);
});

import { excludesComputerUse } from '../public/composer_intake.mjs';
import { affirmativeRevitLaunchIntent } from '../revit_launch_intent.mjs';

test('fresh server admission suppresses the preview even with launch language or retained pixels', async () => {
  const file = source.replace(/\r\n/g, '\n');
  const start = file.indexOf('function parseRevitLaunchRequest(');
  const end = file.indexOf('function parseFastSheetNameUpdate(', start);
  const admission = file.indexOf('const automaticDirectRevitDelegate =');
  const ready = file.indexOf('computerState.error =', admission);
  assert.ok(start >= 0 && end > start && admission > end && ready > admission);
  const policy = file.slice(start, end) + file.slice(admission, ready);
  for (const [prompt, restricted] of [
    ['Do not use computer control. Read the active model.', true],
    ['Open Revit 2024 without taking screenshots.', true],
    ['Use computer control to open Revit 2024.', false]
  ]) {
    const computerState = { screenshotBuffer: Buffer.from('retained'), screenshotVersion: 2, screen: {} };
    const delegate = runInNewContext(policy + '\nautomaticDirectRevitDelegate', { prompt, attachments: [],
      savedBinding: null, retainedDirection: null, clarificationContinuation: null, phase4CBPdfTransport: false,
      computerState, excludesComputerUse, affirmativeRevitLaunchIntent, AbortController });
    assert.equal(delegate, restricted, prompt);
    const h = harness(computerState);
    await h.run();
    assert.equal(h.res.statusCode, restricted ? 409 : 200);
    assert.equal(h.captures(), 0);
    if (restricted) assert.equal(h.res.body, undefined);
  }
});

test('polling after a suppressed run cannot request a fresh idle screenshot', () => {
  const ui = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const start = ui.indexOf('const nextScreenshotVersion = Number(payload.screenshotVersion)');
  const end = ui.indexOf('if (signature !== state.lastComputerSignature)', start);
  assert.ok(start >= 0 && end > start);
  for (const [wasBlocked, running, version, expected] of [
    [true, false, 0, 0], [true, false, 1, 0], [true, true, 2, 1], [false, true, 2, 1]
  ]) {
    let calls = 0;
    const state = { lastScreenshotVersion: 1, computerRunSubmissionPending: false, desktopCaptureSuppressed: false };
    runInNewContext(ui.slice(start, end), { state, wasDesktopPreviewCaptureBlocked: wasBlocked,
      desktopPreviewCaptureBlocked: (pending, suppressed) => pending || suppressed,
      payload: { running, screenshotVersion: version }, refreshScreen: () => { calls++; } });
    assert.equal(calls, expected);
    assert.equal(state.lastScreenshotVersion, version);
  }
});

test('saved Resume and same-task replies retain explicit native-only scope through admission and dispatch', async () => {
  const file = source.replace(/\r\n/g, '\n');
  const part = (from, to) => {
    const start = file.indexOf(from), end = file.indexOf(to, start);
    assert.ok(start >= 0 && end > start, from);
    return file.slice(start, end);
  };
  const policy = part('function deterministicDelegateOnlyTurnPolicy(', 'function parseFastSheetNameUpdate(');
  const admission = part('const automaticDirectRevitDelegate =', 'computerState.error =');
  const restore = part('let restrictedContinuation = false;', '} else if (sidecarOwnsAssignment && clarificationContinuation)');
  const dispatch = part('const desktopCaptureSuppressed = restrictedContinuation ||', '// A native stop can return');
  const control = 'Continue the existing task using its saved answers and evidence.';
  const restrictedRequest = 'Native API only. Model a wall device.';
  const direction = 'user_direction_' + 'a'.repeat(32);
  for (const [kind, original, prompt, inputs, restricted] of [
    ['resume', restrictedRequest, control, {}, true],
    ['direction', restrictedRequest, 'Use a generic device at 48 inches.', {}, true],
    ['direction', 'Check it.', 'Use only the Revit API.', {}, true],
    ['resume', 'Check it.', control, { [direction]: 'Do not use the desktop.' }, true],
    ['resume', 'Check it.', control, { imported_text: restrictedRequest }, false],
    ['resume', 'Check it.', control, {}, false]
  ]) {
    const state = {}, promptSnapshot = {spec:{source_user_request:original},input_values:inputs};
    let restores=0, reply, invocation;
    const context = { prompt, excludesComputerUse, AbortController, computerState:state, attachments:[],
      savedBinding:kind==='resume'?{}:null,retainedDirection:kind==='direction'?{binding:{}}:null,
      clarificationContinuation:null,phase4CBPdfTransport:false,roomReceptacleAnalogTransport:false,
      documentTopologyTransport:false,mepServiceAccessoryTransport:false,scheduleCellUpdateTransport:false,
      groupedScheduleClarificationTransport:false,sidecarOwnsAssignment:true,computerRunTestHooks:null,
      req:{body:{}},messageId:'control',resumeActivity:null,readBackendJson(){},buildHybridBackendContext(){},
      addComputerMessage(){},addComputerEvent(){},res:{json:v=>{reply=v;}},assignmentExecutionStarted:false,
      restoreSavedComputerAssignment:async(_b,_c,options)=>{restores++;assert.equal(state.desktopCaptureSuppressed,true);options.observeRestoredPolicy(promptSnapshot);},
      executeComputerLoop:async opts=>{invocation=opts;} };
    await runInNewContext(policy + '\n(async()=>{\n' + admission + restore + '}\n' + dispatch + '})()',context);
    assert.equal(restores,1);
    assert.equal(reply.desktopCaptureSuppressed, restricted);
    assert.equal(state.desktopCaptureSuppressed, restricted);
    assert.equal(invocation.directRevitDelegate, restricted);
    assert.equal(invocation.restrictedContinuation, restricted);
  }
});
