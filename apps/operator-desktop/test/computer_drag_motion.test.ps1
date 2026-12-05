$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
# Actual production drag and pointer functions; every OS read/emitter is replaced.
Add-Type @'
using System;
using System.Collections.Generic;
public static class NativeInput {
 public struct POINT {public int X,Y;}
 public static List<string> Calls=new List<string>();
 public static int X=0,Y=0;
 public static bool FailMotion=false;
 public static short GetAsyncKeyState(int k){return 0;}
 public static bool GetCursorPos(out POINT p){p=new POINT{X=X,Y=Y};return true;}
 public static bool SetCursorPos(int x,int y){X=x;Y=y;Calls.Add("cursor");return true;}
 public static bool SendPointerMotion(int x,int y){Calls.Add("motion");X=x;Y=y;return !FailMotion;}
 public static void mouse_event(uint f,uint x,uint y,uint data,UIntPtr extra){Calls.Add("button:"+f);}
}
'@
. "$PSScriptRoot/../scripts/computer_pointer.ps1"
. "$PSScriptRoot/../scripts/computer_drag.ps1"
function Start-Sleep {param([int]$Milliseconds)}
function Get-MouseButtonFlagPair {param([string]$MouseButton) @{Down=2;Up=4}}
$ExpectedRevitProcessId=0
$env:OPERATOR_INPUT_STOP_EVENT=''
$script:denyAfterDown=$false
function Assert-PointInputAllowed {param([int]$PointX,[int]$PointY)
 if($script:denyAfterDown -and [NativeInput]::Calls.Contains('button:2')){throw 'paused_target'}
}
function Check($v,$m){if(!$v){throw $m}}
$points=@([pscustomobject]@{x=5;y=10},[pscustomobject]@{x=100;y=60})
Invoke-OperatorDrag -Points $points -Button left
Check ([NativeInput]::Calls.Contains('motion')) 'Ordinary drag must emit mouse motion, not only reposition the cursor'
Check ((@([NativeInput]::Calls|Where-Object {$_ -eq 'cursor'})).Count -eq 1) 'Only initial button-up positioning may use SetCursorPos'
Check ([NativeInput]::Calls[-1] -eq 'button:4') 'Missing release'
[NativeInput]::Calls.Clear();$script:denyAfterDown=$true
try {Invoke-OperatorDrag -Points $points -Button left;throw 'expected refusal'} catch {Check ($_.Exception.Message -eq 'paused_target') 'Unexpected denial'}
Check (![NativeInput]::Calls.Contains('motion')) 'Motion occurred after revocation'
Check ([NativeInput]::Calls[-1] -eq 'button:4') 'Refusal must release'
[NativeInput]::Calls.Clear();$script:denyAfterDown=$false;[NativeInput]::FailMotion=$true
try {Invoke-OperatorDrag -Points $points -Button left;throw 'expected failed motion'} catch {Check ($_.Exception.Message -like '*motion*failed*') 'Missing failed-emission error'}
Check ((@([NativeInput]::Calls|Where-Object {$_ -eq 'motion'})).Count -eq 1) 'Failed emission retried or fell back'
Check ([NativeInput]::Calls[-1] -eq 'button:4') 'Failed emission must release'
[NativeInput]::Calls.Clear();[NativeInput]::FailMotion=$false;$ExpectedRevitProcessId=123
Invoke-OperatorDrag -Points $points -Button left
Check (![NativeInput]::Calls.Contains('motion')) 'Native admitted placement behavior changed'
Write-Output 'PASS actual generic drag motion, revocation, failed emission release and native preservation; OS spies only'
