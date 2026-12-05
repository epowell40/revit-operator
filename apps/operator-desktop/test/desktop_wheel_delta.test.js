import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const source=fileURLToPath(new URL('../scripts/desktop.ps1',import.meta.url));
const sandbox=String.raw`
$ErrorActionPreference='Stop'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($env:WHEEL_SOURCE,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Production parser errors'}
$helper=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'ConvertTo-OperatorMouseWheelData'},$true)
Invoke-Expression $helper.Extent.Text
$main=$ast.Find({param($n) $n -is [Management.Automation.Language.SwitchStatementAst] -and $n.Condition.Extent.Text -eq '$Action'},$true)
$scroll=@($main.Clauses | Where-Object {$_.Item1.Value -eq 'scroll'})
if($scroll.Count -ne 1){throw 'Missing production branch'}
# No user32 imports. Every OS observation/emitter in the branch is replaced.
Add-Type @"
public static class NativeInput {
 public static System.Collections.Generic.List<string> Events=new System.Collections.Generic.List<string>();
 public static int Moves;
 public static bool SetCursorPos(int x,int y) { Moves++; return true; }
 public static void mouse_event(uint flags,uint x,uint y,uint data,System.UIntPtr extra) { Events.Add(flags+":"+data); }
}
"@
$script:guards=0
function Assert-PointInputAllowed {param([int]$PointX,[int]$PointY) $script:guards++;if($script:guards -eq [int]$env:WHEEL_DENY_AT){throw 'denied_input_guard'}}
function Move-OperatorCursor {param([int]$PointX,[int]$PointY) [NativeInput]::SetCursorPos($PointX,$PointY)|Out-Null}
function Start-Sleep {param([int]$Milliseconds)}
$ExpectedRevitProcessId=0;$X=600;$Y=380
$ScrollY=[int]$env:WHEEL_Y;$ScrollX=[int]$env:WHEEL_X
$mouseFlags=@{Wheel=2048;HorizontalWheel=4096};$failure=$null
try { & ([scriptblock]::Create("switch ('scroll') { 'scroll' " + $scroll[0].Item2.Extent.Text + " }")) } catch { $failure=$_.Exception.Message }
$vectors=@(foreach($delta in @([int]::MinValue,-120,0,120,[int]::MaxValue)) { $bits=ConvertTo-OperatorMouseWheelData -Delta $delta;@{delta=$delta;bits=$bits;roundTrip=[BitConverter]::ToInt32([BitConverter]::GetBytes([uint32]$bits),0)} })
@{vectors=$vectors;events=@([NativeInput]::Events);moves=[NativeInput]::Moves;guards=$script:guards;error=$failure;os_input_sent=$false}|ConvertTo-Json -Depth 6 -Compress
`;
for(const {y,x,denyAt,events} of [
 {y:-120,x:0,denyAt:0,events:['2048:4294967176']},
 {y:120,x:0,denyAt:0,events:['2048:120']},
 {y:0,x:-240,denyAt:0,events:['4096:4294967056']},
 {y:-120,x:240,denyAt:0,events:['2048:4294967176','4096:240']},
 {y:0,x:0,denyAt:0,events:[]},
 {y:-120,x:240,denyAt:1,events:[]},
 {y:-120,x:240,denyAt:2,events:[]},
 {y:-120,x:240,denyAt:3,events:['2048:4294967176']}
])test(`actual PowerShell wheel branch y=${y} x=${x} denied=${denyAt}`,{skip:process.platform!=='win32'},()=>{
 const p=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',sandbox],{
  encoding:'utf8',windowsHide:true,timeout:15000,
  env:{...process.env,WHEEL_SOURCE:source,WHEEL_Y:String(y),WHEEL_X:String(x),WHEEL_DENY_AT:String(denyAt)}
 });
 assert.equal(p.status,0,p.stderr);const r=JSON.parse(p.stdout);
 assert.equal(r.os_input_sent,false);assert.deepEqual(r.events,events);
 for(const v of r.vectors){assert.equal(v.roundTrip,v.delta);assert.equal(v.bits,v.delta>>>0);}
 if(denyAt){assert.match(r.error,/denied_input_guard/);assert.equal(r.guards,denyAt);}
 else{assert.equal(r.error,null);assert.equal(r.guards,1+(y!==0?1:0)+(x!==0?1:0));}
});
