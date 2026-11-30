param([string]$Action,[string]$TextBase64='', [string]$KeysJsonBase64='', [int]$X=10,[int]$Y=10,[string]$Button='left',[int]$ScrollY=1,[int]$ScrollX=0,[int]$ExpectedRevitProcessId=0,[string]$NativeProbe='',[switch]$BeforeScope,[string]$MouseModifiersBase64='',[int]$EndX=20,[int]$EndY=20,[string]$DragPathJsonBase64='')
# NO desktop capture, Win32 loads, OS observations or input. Parse the actual
# production guard/action bodies; substitute only observations and emitters.
$ErrorActionPreference='Stop'
$script:emissions=[Collections.Generic.List[string]]::new()
function Emit-Spy {param($token) $script:emissions.Add([string]$token)}
function Get-KeyStateSpy {param($Key) if($env:OPERATOR_TEST_HELD_KEY -eq [string]$Key){return -32768};return 0}
function Emit-KeySpy {
 param($Key,$Release)
 $script:emissions.Add(('key_'+$(if($Release){'up'}else{'down'})+':'+$Key))
 if(!$Release -and $env:OPERATOR_TEST_PAUSE_AFTER_KEY -eq [string]$Key){$env:OPERATOR_TEST_PAUSED='1'}
 if(!$Release -and $env:OPERATOR_TEST_FAIL_KEY -eq [string]$Key){return $false}
 return $true
}
function Assert-OperatorInputRunning {
 if($env:OPERATOR_TEST_PAUSED -eq '1' -or ($env:OPERATOR_TEST_PAUSE_AFTER_SCOPE_MS -and $script:OperatorScopeReader -and
    $script:ScopeWaitWatch.ElapsedMilliseconds -ge [int]$env:OPERATOR_TEST_PAUSE_AFTER_SCOPE_MS)){throw 'paused'}
 if($script:OperatorScopeReader -and !$script:ScopeWaitWatch){$script:ScopeWaitWatch=[Diagnostics.Stopwatch]::StartNew()}
}
function Save-OperatorNativeReadinessObligation {param($Window)}
$script:point=[pscustomobject]@{available=$true;handle='0x10';processId=12;processName='scratch';isOperatorDesktopController=$false;ownerChain=[pscustomobject]@{available=$true;roots=@();reason=$null}}
if($env:OPERATOR_TEST_OWNER_CHAIN){$script:point.ownerChain=$env:OPERATOR_TEST_OWNER_CHAIN | ConvertFrom-Json}
if($env:OPERATOR_TEST_TARGET_ROOT){$script:point.handle=$env:OPERATOR_TEST_TARGET_ROOT}
if($env:OPERATOR_TEST_CONTROLLER_POINT -eq '1'){$script:point.isOperatorDesktopController=$true}
$script:front=$script:point
if($env:OPERATOR_TEST_FOREGROUND_ROOT){$script:front=$script:point | Select-Object *;$script:front.handle=$env:OPERATOR_TEST_FOREGROUND_ROOT}
if($env:OPERATOR_TEST_CONTROLLER_FOREGROUND -eq '1'){$script:front=$script:front | Select-Object *;$script:front.isOperatorDesktopController=$true}
if($NativeProbe){$script:point.processName='Revit';$script:front=[pscustomobject]@{available=$true;handle='0x11';processId=99;processName='scratch';isOperatorDesktopController=$false}}
$script:observationCount=0
function Observe-SpyTarget($Window) {
 $script:observationCount++
 if($env:OPERATOR_TEST_TARGET_CHANGE_AFTER -and $script:observationCount -gt [int]$env:OPERATOR_TEST_TARGET_CHANGE_AFTER){return [pscustomobject]@{available=$true;handle='0x99';processId=99;processName='foreign';isOperatorDesktopController=$false}}
 if($env:OPERATOR_TEST_OWNER_CHANGE_AFTER -and $script:observationCount -gt [int]$env:OPERATOR_TEST_OWNER_CHANGE_AFTER){
  $changed=$Window | Select-Object *
  $changed.ownerChain=[pscustomobject]@{available=$true;roots=@([pscustomobject]@{handle='0x99';processId=12;isOperatorDesktopController=$false});reason=$null}
  return $changed
 }
 return $Window
}
function Get-ForegroundWindowMetadata {return Observe-SpyTarget $script:front}
function Get-PointWindowMetadata {param($PointX,$PointY) return Observe-SpyTarget $script:point}
function Get-OperatorNativeWindowHitTest {return 2}
function Set-OperatorNativeCursorPosition {$script:emissions.Add('cursor');if($env:OPERATOR_TEST_PAUSE_AFTER_CURSOR -eq '1'){$env:OPERATOR_TEST_PAUSED='1'};return $true}
function Send-OperatorNativeLeftClick {$script:emissions.Add('caption_click');$script:front=$script:point}
function Set-OperatorNativeWindowForeground {$script:emissions.Add('foreground');$script:front=$script:point;return $true}
function Throw-ControllerInputBlocked {throw 'controller denied'}
function Move-OperatorCursor {param($PointX,$PointY,$MinDuration,$MaxDuration,$ValidateStep) if($ValidateStep){& $ValidateStep $PointX $PointY | Out-Null}}
function Get-MouseButtonFlagPair {param($MouseButton) return @{Down=1;Up=2}}
function ConvertTo-OperatorMouseWheelData {param($Delta) return $Delta}
$mouseFlags=@{Wheel=2048;HorizontalWheel=4096}
$source=Join-Path $PSScriptRoot '../scripts/desktop.ps1'
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Production parser errors'}
. (Join-Path $PSScriptRoot '../scripts/task_input_scope_guard.ps1')
. (Join-Path $PSScriptRoot '../scripts/native_owned_window_focus.ps1')
if($BeforeScope){Invoke-Expression ([IO.File]::ReadAllText((Join-Path $PSScriptRoot 'fixtures/native_focus_before_scope.ps1.txt')))}
. (Join-Path $PSScriptRoot '../scripts/computer_text.ps1')
function Assert-NoUnmockedOsCode([string]$Code) {
 if($Code -match '(?i)\[NativeInput\]|\[System.Windows.Forms.SendKeys\]|DllImport|\b(Add-Type|Get-Process|Start-Process|Invoke-WebRequest|Invoke-RestMethod)\b'){
  throw 'Unmocked OS boundary in extracted test code'
 }
}
# Actual ordinary guard, literal sender, mapper and click emitter boundary.
foreach($name in @('Assert-PointInputAllowed','Assert-OperatorScopedPointerStep','Test-OperatorControllerTaskSwitch','Assert-ForegroundInputAllowed','Assert-OperatorInputTargetUnchanged','Get-SendKeysToken','Send-OperatorSpecialKeys','Send-Keys','Invoke-MouseClick')) {
 $fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq $name},$true)
 if(!$fn){throw ('Missing production function '+$name)}
 $code=$fn.Extent.Text.Replace('[System.Windows.Forms.SendKeys]::SendWait','Emit-Spy').Replace('[NativeInput]::mouse_event','Emit-Spy')
 $code=$code.Replace('[NativeInput]::GetAsyncKeyState($key)','(Get-KeyStateSpy $key)').Replace('[NativeInput]::SendKeyEvent([uint16]$key,$false)','(Emit-KeySpy $key $false)').Replace('[NativeInput]::SendKeyEvent([uint16]$pressed[$i],$true)','(Emit-KeySpy $pressed[$i] $true)')
 Assert-NoUnmockedOsCode $code
 Invoke-Expression $code
}
$sourceText=[IO.File]::ReadAllText($source)
$errorCode=$null
try {
 if($NativeProbe -eq 'caption'){Invoke-OperatorNativeCaptionActivation -PointX $X -PointY $Y -MouseButton left | Out-Null}
 elseif($NativeProbe -eq 'point'){Assert-OperatorNativePointInput -PointX $X -PointY $Y | Out-Null}
 else {
 if($sourceText -notmatch '(?m)^Assert-OperatorInputScopeInvocation\r?$'){throw 'Mandatory production invocation guard missing'}
 Assert-OperatorInputScopeInvocation
 function Invoke-TestAction {
 if($Action -eq 'drag') {
  $drag=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../scripts/computer_drag.ps1')).Replace('[NativeInput]::mouse_event','Emit-Spy')
  Assert-NoUnmockedOsCode $drag
  Invoke-Expression $drag
  Invoke-OperatorDrag -Points @([pscustomobject]@{x=10;y=10},[pscustomobject]@{x=20;y=20}) -Button 'left'
 } else {
  $switch=$ast.Find({param($n) $n -is [Management.Automation.Language.SwitchStatementAst] -and $n.Condition.Extent.Text.Trim('(',')') -eq '$Action'},$true)
  if(!$switch){throw 'Production action switch missing'}
  $clause=$switch.Clauses | Where-Object {$_.Item1.Value -eq $Action} | Select-Object -First 1
  if(!$clause){throw 'Unsupported test action'}
  $body=$clause.Item2.Extent.Text
  $body=$body.Substring(1,$body.Length-2).Replace('[System.Windows.Forms.SendKeys]::SendWait','Emit-Spy').Replace('[NativeInput]::mouse_event','Emit-Spy')
  if($Action -eq 'screenshot') {
   # Exercise the production capture admission prefix; replace the entire
   # physical bitmap/cursor/PNG boundary. No desktop pixels are read here.
   $captureStart=$body.IndexOf('$bounds = Get-VirtualScreenBounds')
   if($captureStart -lt 0){throw 'Production capture boundary missing'}
   $body=$body.Substring(0,$captureStart)+"Emit-Spy 'capture'"
  }
  Assert-NoUnmockedOsCode $body
  # The production branch's final break belongs to its switch. Run it inside a
  # one-iteration loop so the test driver can retain the resulting evidence.
  Invoke-Expression ('do {'+$body+'} while ($false)')
 }
 }
 if($MouseModifiersBase64) {
  $helper=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Invoke-OperatorMouseModifiers'},$true)
  Assert-NoUnmockedOsCode $helper.Extent.Text
  Invoke-Expression $helper.Extent.Text
  $drag=[IO.File]::ReadAllText((Join-Path $PSScriptRoot '../scripts/computer_drag.ps1')).Replace('[NativeInput]::mouse_event','Emit-Spy')
  Assert-NoUnmockedOsCode $drag
  Invoke-Expression $drag
  $desktopArguments=@{X=$X;Y=$Y;EndX=$EndX;EndY=$EndY}
  $call=$ast.Find({param($n) $n -is [Management.Automation.Language.CommandAst] -and $n.GetCommandName() -eq 'Invoke-OperatorMouseModifiers'},$true)
  if(!$call){throw 'Production modifier wrapper missing'}
  $bodyElement=$call.CommandElements[-1]
  $code=$call.Extent.Text.Replace($bodyElement.Extent.Text,'{ Invoke-TestAction }')
  $code=$code.Replace('[NativeInput]::GetAsyncKeyState($key)','(Get-KeyStateSpy $key)').Replace('[NativeInput]::keybd_event([byte]$key,0,([uint32]$(if ($release) {2} else {0})),[UIntPtr]::Zero)','(Emit-KeySpy $key $release) | Out-Null')
  Assert-NoUnmockedOsCode $code
  Invoke-Expression $code
 } else { Invoke-TestAction | Out-Null }
 }
}catch{$errorCode=$_.Exception.Message}
finally{if($script:OperatorScopePipe){$script:OperatorScopePipe.Dispose()}}
@{schema='operator.offline-input-driver.v1';error=$errorCode;emissions=@($script:emissions);os_input_sent=$false;emitter_audit_passed=$true} | ConvertTo-Json -Compress
