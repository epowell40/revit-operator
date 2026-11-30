$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. "$PSScriptRoot/../scripts/computer_text.ps1"
Add-Type -AssemblyName System.Windows.Forms
# Parse only: no Send, SendWait, Flush, hooks or input dispatch.
$type=[System.Windows.Forms.SendKeys]
$flags=[Reflection.BindingFlags]'NonPublic,Static'
$parse=$type.GetMethod('ParseKeys',$flags)
$queueField=$type.GetFields($flags)|Where-Object {$_.Name -in @('events','s_events')}|Select-Object -First 1
if(!$parse -or !$queueField){throw 'SendKeys parser contract changed'}
$queue=$queueField.GetValue($null)
$handle=[Activator]::CreateInstance($parse.GetParameters()[1].ParameterType)
function Get-KeyEvents([string]$keys) {
 $queue.Clear()
 try {
  $parse.Invoke($null,@($keys,$handle))|Out-Null
  foreach($event in $queue) {
   $fields=[Reflection.BindingFlags]'Public,NonPublic,Instance'
   $eventType=$event.GetType()
   [pscustomobject]@{message=[uint32]$eventType.GetField('WM',$fields).GetValue($event);key=[uint32]$eventType.GetField('ParamL',$fields).GetValue($event)}
  }
 } finally { $queue.Clear() }
}
$legacy=@(Get-KeyEvents "`n")
$legacyCtrlEnter=($legacy.Where({$_.message -eq 256 -and $_.key -eq 17}).Count -gt 0 -and $legacy.Where({$_.message -eq 256 -and $_.key -eq 13}).Count -gt 0)
$script:events=New-Object 'System.Collections.Generic.List[object]'
foreach($text in @("Hi Eli,`n`nBody", "Hi Eli,`r`n`r`nBody", "Hi Eli,`r`rBody")) {
 $script:events.Clear()
 Send-OperatorLiteralText -Text $text -ValidateForeground {} -SendToken {param($token) foreach($e in @(Get-KeyEvents $token)){$script:events.Add($e)}}
 if($script:events.Where({$_.message -eq 256 -and $_.key -in @(17,18)}).Count){throw 'Literal email text generated Ctrl or Alt'}
 if($script:events.Where({$_.message -eq 256 -and $_.key -eq 13}).Count -ne 2){throw 'Paragraphs did not produce two plain Enter presses'}
}
Write-Output ('PASS actual SendKeys key stream: newlines are plain Enter; legacy raw LF Ctrl+Enter='+$legacyCtrlEnter+'; no dispatch')
