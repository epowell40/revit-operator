# Offline only: parse the actual existing guard function without loading the
# desktop script, Win32 types, screenshots or any input sender.
$ErrorActionPreference='Stop'
$script:ExpectedRevitProcessId=0
$script:held=[pscustomobject]@{available=$true;handle='0x11';root_handle='0x11';processId=20;processName='chrome';isOperatorDesktopController=$false}
function Assert-OperatorInputRunning {}
function Save-OperatorNativeReadinessObligation {param($Window)}
function Get-ForegroundWindowMetadata {return $script:held}
function Get-PointWindowMetadata {param($PointX,$PointY) return $script:held}
function Throw-ControllerInputBlocked {throw 'controller blocked'}
$source=Join-Path $PSScriptRoot 'fixtures/ordinary_input_guard_before_scope.ps1.txt'
$tokens=$null;$parseErrors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile($source,[ref]$tokens,[ref]$parseErrors)
if($parseErrors.Count){throw 'Parse failure'}
$guard=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Assert-ForegroundInputAllowed'},$true)
if(!$guard){throw 'Missing actual foreground guard'}
Invoke-Expression $guard.Extent.Text
. (Join-Path $PSScriptRoot '../scripts/native_owned_window_focus.ps1')
$keyboard=Assert-ForegroundInputAllowed
$point=Assert-OperatorNativePointInput -PointX 1 -PointY 1
foreach($name in @('Get-SendKeysToken','Send-Keys')) {
 $function=$ast.Find({param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq $name},$true)
 if(!$function){throw 'Missing actual key mapper'}
 # Replace only the OS emitter with a test spy; preserve the actual mapper.
 Invoke-Expression ($function.Extent.Text.Replace('[System.Windows.Forms.SendKeys]::SendWait','Write-Output'))
}
$mapped=Send-Keys -Keys @('CONTROL','TAB')
@{legacy_foreground_allowed=($keyboard.handle -eq '0x11');legacy_point_allowed=($point.handle -eq '0x11');legacy_alias_token=$mapped;input_sent=$false} | ConvertTo-Json -Compress
