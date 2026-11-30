import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync(new URL('../server.js',import.meta.url),'utf8');
const start=source.indexOf('async function executeComputerAction(action)'),end=source.indexOf('async function executeComputerActionSafely',start);
function fixture() {
 const calls=[],state={stopRequested:false,desktopInputDispatched:false};
 const run=runInNewContext(source.slice(start,end)+';executeComputerAction',{
  computerState:state,Buffer,assertComputerActionControl:async()=>[],
  toAbsoluteDesktopPoint:(x,y)=>({x:x-1920,y:y+40}),
  formatRelativeToDesktopPoint:()=>'',summarizeComputerAction:()=>'',addComputerEvent:()=>{},
  runDesktopScript:async args=>calls.push(Array.from(args))
 });
 return {run,calls,state};
}
const arg=(args,name)=>args[args.indexOf(name)+1];
test('actual dispatcher translates Responses scroll axes and direction to Windows wheel input',async()=>{
 const f=fixture();await f.run({type:'scroll',x:2000,y:400,scroll_y:600,scroll_x:-240});
 assert.equal(f.calls.length,1);const args=f.calls[0];
 assert.equal(arg(args,'-X'),'80');assert.equal(arg(args,'-Y'),'440');
 assert.equal(arg(args,'-ScrollY'),'-600');assert.equal(arg(args,'-ScrollX'),'-240');
});
test('legacy internal wheel convention remains unchanged',async()=>{
 const f=fixture();await f.run({type:'scroll',x:2000,y:400,scrollY:120,scrollX:240});
 assert.equal(arg(f.calls[0],'-ScrollY'),'120');assert.equal(arg(f.calls[0],'-ScrollX'),'240');
});
test('malformed or conflicting scroll deltas fail before any dispatch',async()=>{
 for(const extra of [{scroll_y:NaN},{scroll_y:'600'},{scroll_x:Infinity},{scroll_y:2147483648},{scroll_y:120,scrollY:120}]){
  const f=fixture();await assert.rejects(f.run({type:'scroll',x:2000,y:400,...extra}),/scroll/i);
  assert.equal(f.calls.length,0);assert.equal(f.state.desktopInputDispatched,false);
 }
});
test('mouse modifiers reach the actual input dispatcher in one guarded action',async()=>{
 for(const type of ['click','double_click','move','scroll']){
  const f=fixture();await f.run({type,x:2000,y:400,keys:['CONTROL','SHIFT']});
  assert.deepEqual(JSON.parse(Buffer.from(arg(f.calls[0],'-MouseModifiersBase64'),'base64').toString()),['CTRL','SHIFT']);
  assert.equal(f.state.desktopInputDispatched,true);
 }
});
test('invalid mouse modifiers fail before dispatch',async()=>{
 for(const keys of [['WIN'],['ENTER'],['CTRL','CONTROL'],'SHIFT',[null],['shift']]){
  const f=fixture();await assert.rejects(f.run({type:'click',x:2000,y:400,keys}),/modifier/i);
  assert.equal(f.calls.length,0);assert.equal(f.state.desktopInputDispatched,false);
 }
});
