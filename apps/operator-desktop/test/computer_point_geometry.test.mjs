import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

// Extract only the two actual production functions. No server is started and
// every control/input/event boundary is replaced. No OS observation or input.
const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');
const slice=(a,b)=>{
 const start=source.indexOf(a),end=source.indexOf(b,start+a.length);
 assert(start>=0&&end>start);return source.slice(start,end);
};
const dispatch=slice('async function executeComputerAction(action)','async function executeComputerActionSafely');
const mapping=slice('function toAbsoluteDesktopPoint(x, y)','function formatRelativeToDesktopPoint');
const normalize=runInNewContext(slice('function normalizeDesktopAction(body = {})','function addComputerEvent')+'\nnormalizeDesktopAction',{Buffer});
function fixture({origin={x:-1920,y:40},control,inputError}={}){
 const calls=[],state={stopRequested:false,desktopInputDispatched:false};
 const run=runInNewContext(mapping+'\n'+dispatch+'\nexecuteComputerAction',{
  Buffer,computerState:state,currentScreenOrigin:()=>origin,
  assertComputerActionControl:async()=>{await control?.(state);return [];},
  formatRelativeToDesktopPoint:()=>'',summarizeComputerAction:()=>'',addComputerEvent:()=>{},
  runDesktopScript:async args=>{calls.push(Array.from(args));if(inputError)throw Error(inputError);}
 });
 return {run,calls,state};
}
const arg=(args,key)=>args[args.indexOf(key)+1];
const types=['click','double_click','move','scroll'];
for(const type of types)test(`${type}: malformed point never becomes origin input`,async()=>{
 for(const bad of [undefined,null,'12','',true,NaN,Infinity,-Infinity,{},[]]){
  for(const axis of ['x','y']){
   const f=fixture();await assert.rejects(f.run({type,x:2000,y:400,[axis]:bad}),/coordinate/i);
   assert.equal(f.calls.length,0);assert.equal(f.state.desktopInputDispatched,false);
  }
 }
});
for(const type of types)test(`${type}: valid fractional and negative desktop geometry is preserved`,async()=>{
 const f=fixture();await f.run({type,x:100.6,y:200.2});
 assert.equal(f.calls.length,1);assert.equal(arg(f.calls[0],'-X'),'-1819');assert.equal(arg(f.calls[0],'-Y'),'240');
 assert.equal(arg(f.calls[0],'-Action'),type);
});
test('mapped point outside Windows integer range fails before dispatch claim',async()=>{
 for(const type of types)for(const x of [2147483648,-2147483649,Number.MAX_VALUE]){
  const f=fixture({origin:{x:0,y:0}});await assert.rejects(f.run({type,x,y:1}),/coordinate/i);
  assert.equal(f.calls.length,0);assert.equal(f.state.desktopInputDispatched,false);
 }
 const f=fixture({origin:{x:2147483647,y:0}});
 await assert.rejects(f.run({type:'click',x:1,y:1}),/coordinate/i);assert.equal(f.calls.length,0);
});
test('Pause across asynchronous control still prevents valid point input',async()=>{
 const f=fixture({control:async state=>{state.stopRequested=true;}});
 await assert.rejects(f.run({type:'click',x:1,y:1}),/Stopped by user/);
 assert.equal(f.calls.length,0);assert.equal(f.state.desktopInputDispatched,false);
});
test('possible valid input followed by lost acknowledgement remains dispatched without replay',async()=>{
 const f=fixture({inputError:'unknown outcome'});
 await assert.rejects(f.run({type:'click',x:1,y:1}),/unknown outcome/);
 assert.equal(f.calls.length,1);assert.equal(f.state.desktopInputDispatched,true);
});
test('manual desktop normalizer rejects omitted or malformed required pointer coordinates',()=>{
 for(const action of types)for(const value of [undefined,null,'12',true,NaN,Infinity,2147483648,-2147483649]){
  for(const axis of ['x','y'])assert.throws(()=>normalize({action,x:1,y:2,[axis]:value}),/coordinate/i);
 }
});
test('manual desktop normalizer preserves valid signed fractional coordinates',()=>{
 for(const action of types){
  const args=normalize({action,x:-100.6,y:200.2});
  assert.equal(arg(args,'-X'),'-101');assert.equal(arg(args,'-Y'),'200');
 }
});
