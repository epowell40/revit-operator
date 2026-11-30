import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const source=fileURLToPath(new URL('../scripts/desktop.ps1',import.meta.url));
// Execute the production wrapper AND action switch. No production Add-Type,
// imports or top-level desktop setup run. Every reachable OS boundary is a spy.
const driver=String.raw`
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($env:SOURCE,[ref]$tokens,[ref]$errors)
if($errors.Count){throw $errors[0]}
$helper=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-OperatorMouseModifiers'},$true)
Invoke-Expression $helper.Extent.Text
$dragAst=[Management.Automation.Language.Parser]::ParseFile((Join-Path (Split-Path $env:SOURCE) 'computer_drag.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw $errors[0]}
foreach($name in @('Resolve-OperatorDragPath','Invoke-OperatorDrag')) {
 $fn=$dragAst.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
 Invoke-Expression $fn.Extent.Text
}
foreach($name in @('Get-MouseButtonFlagPair','ConvertTo-OperatorMouseWheelData')) {
 $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
 Invoke-Expression $fn.Extent.Text
}
$call=$ast.Find({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Invoke-OperatorMouseModifiers'},$true)
if(!$call){throw 'missing production wrapper'}
Add-Type @"
public static class NativeInput {
 public static System.Collections.Generic.List<string> Events=new System.Collections.Generic.List<string>();
 public static int Held;
 public static bool FailDown,FailRelease;
 public static void mouse_event(uint flags,uint x,uint y,uint data,System.UIntPtr extra) { Events.Add("mouse:"+flags); }
 public static short GetAsyncKeyState(int key) { return key==Held ? (short)-32768 : (short)0; }
 public static void keybd_event(byte key,byte scan,uint flags,System.UIntPtr extra) {
  Events.Add(key+":"+flags);
  if(flags==0 && FailDown) throw new System.Exception("key_down_uncertain");
  if(flags==2 && FailRelease) throw new System.Exception("key_release_uncertain");
 }
}
"@
[NativeInput]::Held=[int]$env:HELD
[NativeInput]::FailDown=$env:FAIL_DOWN -eq '1'
[NativeInput]::FailRelease=$env:FAIL_RELEASE -eq '1'
$script:checks=0;$script:clicks=0;$script:moves=0
function Check { $script:checks++;if($script:checks -eq [int]$env:DENY_AT){throw 'paused_or_target_changed'} }
function Assert-ForegroundInputAllowed { Check }
function Assert-PointInputAllowed {param($PointX,$PointY) Check }
function Assert-OperatorScopedPointerStep {param($PointX,$PointY) Check }
function Invoke-OperatorNativeCaptionActivation {param($PointX,$PointY,$MouseButton) return $false}
function Move-OperatorCursor {param($PointX,$PointY,$Direct,$ValidateStep,$MinDuration,$MaxDuration) &$ValidateStep $PointX $PointY;$script:moves++}
function Invoke-MouseClick {param($MouseButton,$PointX,$PointY) Assert-PointInputAllowed $PointX $PointY;$script:clicks++}
function Start-Sleep {param($Milliseconds)}
$Action=$env:ACTION;$X=25;$Y=30;$Button='left';$ExpectedRevitProcessId=0
$ScrollX=120;$ScrollY=-120;$DragPathJsonBase64=''
$desktopArguments=@{X=25;Y=30;EndX=80;EndY=90}
$mouseFlags=@{LeftDown=2;LeftUp=4;Wheel=2048;HorizontalWheel=4096}
$MouseModifiersBase64=$env:KEYS
$errorText=$null
try { Invoke-Expression $call.Extent.Text } catch { $errorText=$_.Exception.Message }
@{events=@([NativeInput]::Events);checks=$script:checks;clicks=$script:clicks;moves=$script:moves;error=$errorText;os_input_sent=$false}|ConvertTo-Json -Compress
`;
function run({keys=['CTRL','SHIFT'],deny=0,held=0,down=false,release=false,action='click'}={}) {
 const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',driver],{
  encoding:'utf8',windowsHide:true,timeout:15000,
  env:{...process.env,SOURCE:source,ACTION:action,KEYS:Buffer.from(JSON.stringify(keys)).toString('base64'),DENY_AT:String(deny),HELD:String(held),FAIL_DOWN:down?'1':'0',FAIL_RELEASE:release?'1':'0'}
 });
 assert.equal(p.status,0,p.stderr);const result=JSON.parse(p.stdout);assert.equal(result.os_input_sent,false);return result;
}
const windows={skip:process.platform!=='win32'};
test('actual wrapper holds modifiers through click and releases in reverse order',windows,()=>{
 const r=run();assert.equal(r.error,null);assert.equal(r.clicks,1);assert.deepEqual(r.events,['17:0','16:0','16:2','17:2']);
});
test('single modifier survives Windows PowerShell JSON array unrolling',windows,()=>{
 const r=run({keys:['SHIFT']});assert.equal(r.error,null);assert.equal(r.clicks,1);assert.deepEqual(r.events,['16:0','16:2']);
});
for(const deny of [1,3,5,7,8,9])test(`Pause/target loss at check ${deny} prevents click and releases admitted keys`,windows,()=>{
 const r=run({deny});assert.match(r.error,/paused_or_target_changed/);assert.equal(r.clicks,0);
 const downs=r.events.filter(x=>x.endsWith(':0')).map(x=>x.split(':')[0]);
 assert.deepEqual(r.events.filter(x=>x.endsWith(':2')).map(x=>x.split(':')[0]),downs.reverse());
});
test('preheld key is not released or duplicated',windows,()=>{
 const r=run({held:16});assert.match(r.error,/already held/);assert.equal(r.clicks,0);assert.deepEqual(r.events,[]);
});
test('possible key-down failure still attempts release and never clicks',windows,()=>{
 const r=run({down:true});assert.match(r.error,/key_down_uncertain/);assert.deepEqual(r.events,['17:0','17:2']);assert.equal(r.clicks,0);
});
test('failed release retains failure and attempts every owned key release',windows,()=>{
 const r=run({release:true});assert.match(r.error,/key_release_uncertain/);assert.deepEqual(r.events,['17:0','16:0','16:2','17:2']);
});
for(const keys of [['WIN'],['CTRL','CTRL'],'CTRL',[null]])test(`driver rejects invalid chord ${JSON.stringify(keys)}`,windows,()=>{
 const r=run({keys});assert.match(r.error,/Invalid mouse/);assert.equal(r.clicks,0);assert.deepEqual(r.events,[]);
});
test('drag uses original endpoint arguments and releases modifiers after mouse-up',windows,()=>{
 const r=run({action:'drag'});assert.equal(r.error,null);assert.equal(r.moves,2);
 assert.deepEqual(r.events,['17:0','16:0','mouse:2','mouse:4','16:2','17:2']);
});
test('drag segment denial releases mouse button and both modifiers',windows,()=>{
 const r=run({action:'drag',deny:11});assert.match(r.error,/paused_or_target_changed/);
 assert.deepEqual(r.events,['17:0','16:0','mouse:2','mouse:4','16:2','17:2']);
});
test('scroll holds modifiers across both guarded axes',windows,()=>{
 const r=run({action:'scroll'});assert.equal(r.error,null);
 assert.deepEqual(r.events,['17:0','16:0','mouse:2048','mouse:4096','16:2','17:2']);
});
test('scroll second-axis denial releases keys while retaining first-axis effect',windows,()=>{
 const r=run({action:'scroll',deny:10});assert.match(r.error,/paused_or_target_changed/);
 assert.deepEqual(r.events,['17:0','16:0','mouse:2048','16:2','17:2']);
});
