$ErrorActionPreference='Stop'
# No user32 imports: all pointer observations/emissions are fake in this test.
Add-Type @"
using System; using System.Collections.Generic;
public static class NativeInput {
 public struct POINT {public int X,Y;}
 public static List<POINT> Moves=new List<POINT>();
 public static bool Held=false;
 public static bool GetCursorPos(out POINT p){p=new POINT{X=0,Y=0};return true;}
 public static short GetAsyncKeyState(int key){return Held?(short)-32768:(short)0;}
 public static bool SetCursorPos(int x,int y){Moves.Add(new POINT{X=x,Y=y});return true;}
}
"@
. "$PSScriptRoot/../scripts/computer_pointer.ps1"
function Start-Sleep {param($Milliseconds)}
function Check($v,$s){if(!$v){throw $s}}
$script:stopped=$false
function Assert-OperatorInputRunning {if($script:stopped){throw 'paused'}}
$script:guards=0
# The destination is allowed, but the intermediate strip is a held window.
Move-OperatorCursor -PointX 1000 -PointY 200 -Direct -ValidateStep {param($x,$y) $script:guards++;if($x -ne 1000 -or $y -ne 200){throw 'protected intermediate target'}}
Check ([NativeInput]::Moves.Count -eq 1 -and $script:guards -ge 1) 'Expected one guarded destination movement'
foreach($kind in @('denied','paused','held','held_after_check','missing_guard')) {
 [NativeInput]::Moves.Clear();[NativeInput]::Held=$false;$script:stopped=$false;$caught=$false
 try {
  if($kind -eq 'held'){[NativeInput]::Held=$true}
  if($kind -eq 'missing_guard'){Move-OperatorCursor -PointX 1000 -PointY 200 -Direct}
  else {Move-OperatorCursor -PointX 1000 -PointY 200 -Direct -ValidateStep {param($x,$y)
   if($kind -eq 'denied'){throw 'denied'}
   if($kind -eq 'paused'){$script:stopped=$true}
   if($kind -eq 'held_after_check'){[NativeInput]::Held=$true}
  }}
 }catch{$caught=$true}
 Check ($caught -and [NativeInput]::Moves.Count -eq 0) "Unsafe direct movement for $kind"
}
[NativeInput]::Held=$false;$script:stopped=$false;[NativeInput]::Moves.Clear();$caught=$false
try {Move-OperatorCursor -PointX 1000 -PointY 200 -ValidateStep {param($x,$y) if($x -gt 100){throw 'protected drag segment'}}}catch{$caught=$true}
Check ($caught -and @([NativeInput]::Moves|Where-Object X -gt 100).Count -eq 0) 'Interpolated drag/native path lost segment guards'
Write-Output 'PASS direct destination, held-button, Pause, missing-authority and unchanged segmented-motion guards; OS input=false'
# Replay the actual ordinary move branch, with only OS/control observations mocked.
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile("$PSScriptRoot/../scripts/desktop.ps1",[ref]$tokens,[ref]$errors)
Check (!$errors.Count) 'Production desktop parse failed'
$sw=$ast.Find({param($n) $n -is [Management.Automation.Language.SwitchStatementAst] -and $n.Condition.Extent.Text -eq '$Action'},$true)
$body=($sw.Clauses|Where-Object {$_.Item1.Value -eq 'move'}).Item2.Extent.Text
$X=1000;$Y=200;$ExpectedRevitProcessId=0
function Assert-PointInputAllowed {param($PointX,$PointY) if($PointX -ne 1000){throw 'protected target'}}
function Assert-OperatorScopedPointerStep {param($PointX,$PointY) Assert-PointInputAllowed $PointX $PointY}
[NativeInput]::Moves.Clear()
& ([scriptblock]::Create("switch ('move') { 'move' $body }"))
Check ([NativeInput]::Moves.Count -eq 1) 'Actual ordinary dispatcher did not select direct guarded relocation'
$X=50;$caught=$false;[NativeInput]::Moves.Clear()
try {& ([scriptblock]::Create("switch ('move') { 'move' $body }"))}catch{$caught=$true}
Check ($caught -and [NativeInput]::Moves.Count -eq 0) 'Actual dispatcher permitted protected destination'
Write-Output 'PASS actual production move branch with mocked OS: allowed destination once; protected destination zero'
