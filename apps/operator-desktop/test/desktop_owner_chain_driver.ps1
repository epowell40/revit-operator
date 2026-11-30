# Offline actual-function replay. Every NativeInput read is replaced below;
# unknown/new OS calls fail the audit. No Win32/UIA, capture, input or process
# observation occurs. The application names are deliberately not relevant.
$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
$tokens=$null;$errors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot '../scripts/desktop.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw 'Production parser errors'}
$fn=$ast.Find({param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Get-WindowOwnerChain'},$true)
if(!$fn){throw 'Production owner function missing'}
$code=$fn.Extent.Text.Replace('[NativeInput]::GetWindowThreadProcessId($current,[ref]$beforePid)','Read-OwnerPid $current ([ref]$beforePid)').
 Replace('[NativeInput]::GetWindowThreadProcessId($current,[ref]$afterPid)','Read-OwnerPid $current ([ref]$afterPid)').
 Replace('[NativeInput]::GetWindowThreadProcessId($ownerRoot,[ref]$ownerPid)','Read-OwnerPid $ownerRoot ([ref]$ownerPid)').
 Replace('[NativeInput]::GetWindow($current,4)','(Read-OwnerHandle $current)').
 Replace('[NativeInput]::GetWindowText($ownerRoot,$titleBuilder,$titleBuilder.Capacity)','Read-OwnerTitle $ownerRoot $titleBuilder $titleBuilder.Capacity')
if($code -match '(?i)NativeInput|DllImport|Get-Process|Start-Process|System.Diagnostics.Process|System.Windows.Forms'){throw 'Unmocked OS boundary'}
Invoke-Expression $code
function Read-OwnerPid([IntPtr]$Handle,[ref]$ProcessId) {
 $key=$Handle.ToInt64();$script:reads++
 if(!$script:pidReads.ContainsKey($key)){$script:pidReads[$key]=0};$script:pidReads[$key]++
 if($script:throwRead){throw 'synthetic OS read failure'}
 $ProcessId.Value=if($script:nodes.ContainsKey($key)){$script:nodes[$key].pid}else{0}
 if($script:changeAt -and $script:pidReads[$key] -ge $script:changeAt){$ProcessId.Value=99}
 return 1
}
function Read-OwnerHandle([IntPtr]$Handle){return [IntPtr]$script:nodes[$Handle.ToInt64()].owner}
function Get-RootWindowHandle([IntPtr]$Handle){return $Handle}
function Read-OwnerTitle([IntPtr]$Handle,[Text.StringBuilder]$Builder,[int]$Capacity){[void]$Builder.Append('synthetic');return 9}
function Test-OperatorDesktopControllerTitle([string]$Title){return $false}
function Invoke-Case([string]$Name,[hashtable]$Nodes,[int]$ChangeAt=0,[bool]$ThrowRead=$false,[int]$ExpectedPid=12){
 $script:nodes=$Nodes;$script:pidReads=@{};$script:reads=0;$script:changeAt=$ChangeAt;$script:throwRead=$ThrowRead
 $result=Get-WindowOwnerChain -RootHandle ([IntPtr]16) -ExpectedProcessId $ExpectedPid
 return @{name=$Name;result=$result;reads=$script:reads;os_reads=$false;os_input_sent=$false;audit_passed=$true}
}
$cases=[Collections.Generic.List[object]]::new()
$cases.Add((Invoke-Case 'unowned' @{([long]16)=@{pid=12;owner=0}}))
$cases.Add((Invoke-Case 'dialog' @{([long]16)=@{pid=12;owner=32};([long]32)=@{pid=12;owner=48};([long]48)=@{pid=12;owner=0}}))
$cases.Add((Invoke-Case 'foreign' @{([long]16)=@{pid=12;owner=32};([long]32)=@{pid=99;owner=0}}))
$cases.Add((Invoke-Case 'disappeared' @{([long]16)=@{pid=12;owner=32}}))
$cases.Add((Invoke-Case 'cycle' @{([long]16)=@{pid=12;owner=32};([long]32)=@{pid=12;owner=16}}))
$cases.Add((Invoke-Case 'changed' @{([long]16)=@{pid=12;owner=0}} -ChangeAt 2))
$cases.Add((Invoke-Case 'wrong-initial-pid' @{([long]16)=@{pid=99;owner=0}}))
$cases.Add((Invoke-Case 'error' @{([long]16)=@{pid=12;owner=0}} -ThrowRead $true))
$many=@{};foreach($i in 16..25){$many[[long]$i]=@{pid=12;owner=$i+1}}
$cases.Add((Invoke-Case 'bound' $many))
@($cases.ToArray()) | ConvertTo-Json -Compress -Depth 8
