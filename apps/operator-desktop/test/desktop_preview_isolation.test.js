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
