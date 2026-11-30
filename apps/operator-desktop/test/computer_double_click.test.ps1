$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
# Run the actual action clause/functions with a simulated clock and OS spies.
# No UI, process observation, input or native library calls occur.
Add-Type @'
using System;
using System.Collections.Generic;
public static class NativeInput {
 public struct POINT {public int X,Y;}
 public static long Clock=0;
 public static List<long> Downs=new List<long>();
 public static List<uint> Events=new List<uint>();
 public static uint Accepted=4;
 public static bool Held=false;
 public static bool ReleaseAccepted=true;
 public static int CursorX=10;
 public static bool GetCursorPos(out POINT p){p=new POINT{X=CursorX,Y=20};return true;}
 public static short GetAsyncKeyState(int k){return (short)(Held?-32768:0);}
 public static void mouse_event(uint f,uint x,uint y,uint data,UIntPtr e){Events.Add(f);if(f==2)Downs.Add(Clock);}
 public static uint SendDoubleClick(uint down,uint up){for(int i=0;i<Accepted;i++)mouse_event(i%2==0?down:up,0,0,0,UIntPtr.Zero);return Accepted;}
 public static bool ReleaseMouseButton(uint up){Events.Add(up);return ReleaseAccepted;}
}
'@
$source=Get-Content -LiteralPath "$PSScriptRoot/../scripts/desktop.ps1" -Raw
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseInput($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Production parse failed'}
foreach($name in @('Invoke-MouseClick','Invoke-OperatorDoubleClick')) {
 $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
 if($fn){Invoke-Expression $fn.Extent.Text}
}
$switch=$ast.Find({param($n) $n -is [Management.Automation.Language.SwitchStatementAst] -and $n.Condition.Extent.Text -eq '$Action'},$true)
$clause=@($switch.Clauses|Where-Object {$_.Item1.Value -eq 'double_click'})[0].Item2.Extent.Text
$clause=$clause.Substring(1,$clause.Length-2) -replace '(?m)^\s*break\s*$',''
$run=[scriptblock]::Create($clause)
$X=10;$Y=20;$Button='left';$ExpectedRevitProcessId=0
$script:Denied=$false;$script:LateDenied=$false;$script:Checks=0
function Assert-OperatorInputRunning {if($script:LateDenied){throw 'paused_before_emission'}}
function Assert-PointInputAllowed {param($PointX,$PointY) $script:Checks++;[NativeInput]::Clock+=450;if($script:Denied){throw 'paused_or_revoked'}}
function Move-OperatorCursor {param($PointX,$PointY,[switch]$Direct,$ValidateStep) & $ValidateStep $PointX $PointY}
function Assert-OperatorScopedPointerStep {param($PointX,$PointY) Assert-PointInputAllowed $PointX $PointY}
function Start-Sleep {param([int]$Milliseconds) [NativeInput]::Clock+=$Milliseconds}
function Get-MouseButtonFlagPair {param($MouseButton) @{Down=[uint32]2;Up=[uint32]4}}
function Check($ok,$why){if(!$ok){throw $why}}
& $run
Check ([NativeInput]::Downs.Count -eq 2) 'Missing click events'
Check (([NativeInput]::Downs[1]-[NativeInput]::Downs[0]) -le 500) 'Slow guard split double-click into two singles'
Check ($script:Checks -ge 2) 'Target authorization missing'
[NativeInput]::Events.Clear();[NativeInput]::Downs.Clear();$script:Denied=$true
try{& $run;throw 'expected deny'}catch{Check ($_.Exception.Message -eq 'paused_or_revoked') 'Unexpected denial'}
Check ([NativeInput]::Events.Count -eq 0) 'Input after denial'
$script:Denied=$false;[NativeInput]::Held=$true
try{& $run;throw 'expected held refusal'}catch{Check ($_.Exception.Message -like '*button*held*') 'Missing held-button refusal'}
Check ([NativeInput]::Events.Count -eq 0) 'User-held button touched'
[NativeInput]::Held=$false;[NativeInput]::CursorX=11
try{& $run;throw 'expected moved refusal'}catch{Check ($_.Exception.Message -like '*cursor*changed*') 'Missing changed-cursor refusal'}
Check ([NativeInput]::Events.Count -eq 0) 'Moved pointer accepted'
[NativeInput]::CursorX=10
$script:LateDenied=$true
try{& $run;throw 'expected pause'}catch{Check ($_.Exception.Message -eq 'paused_before_emission') 'Missing last control check'}
Check ([NativeInput]::Events.Count -eq 0) 'Input after late Pause'
$script:LateDenied=$false
foreach($accepted in @(0,1,2,3)){
 [NativeInput]::Accepted=$accepted;[NativeInput]::Events.Clear()
 try{& $run;throw 'expected incomplete'}catch{Check ($_.Exception.Message -like '*double_click*incomplete*') 'Missing incomplete dispatch error'}
 Check ([NativeInput]::Events.Count -eq ($accepted+($accepted%2))) 'Partial gesture retried or unrelated input emitted'
 if($accepted%2){Check ([NativeInput]::Events[-1] -eq 4) 'Own held button not released'}
}
[NativeInput]::Events.Clear();[NativeInput]::Accepted=1;[NativeInput]::ReleaseAccepted=$false
try{& $run;throw 'expected cleanup uncertainty'}catch{Check ($_.Exception.Message -like '*double_click_dispatch_incomplete*release_confirmed=False*') 'Lost failed-cleanup evidence'}
Check ([NativeInput]::Events.Count -eq 2) 'Cleanup retried'
[NativeInput]::Events.Clear();[NativeInput]::Downs.Clear();[NativeInput]::Accepted=4;$ExpectedRevitProcessId=123
& $run
Check ([NativeInput]::Downs.Count -eq 2 -and ([NativeInput]::Downs[1]-[NativeInput]::Downs[0]) -gt 500) 'Native placement path unexpectedly changed'
'PASS actual double-click clause, delayed guard, refusal, held input, moved pointer and partial dispatch; OS spies only'
