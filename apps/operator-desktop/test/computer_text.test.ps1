$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
. "$PSScriptRoot/../scripts/computer_text.ps1"
function Check($condition,$message) { if (!$condition) { throw $message } }
$script:tokens=New-Object 'System.Collections.Generic.List[string]'
$script:checks=0
$validate={ $script:checks++ }
$send={ param($token) $script:tokens.Add($token) }
foreach ($newline in @("`n","`r","`r`n")) {
 $script:tokens.Clear();$script:checks=0
 Send-OperatorLiteralText -Text ("Hi Eli,"+$newline+$newline+'Body') -ValidateForeground $validate -SendToken $send
 Check (($script:tokens -join '') -ceq 'Hi Eli,{ENTER}{ENTER}Body') 'Multiline typing did not preserve paragraphs'
 Check ($script:checks -eq $script:tokens.Count) 'An input token bypassed its foreground/pause guard'
 Check (!(($script:tokens -join '') -match '[\r\n]')) 'Raw newline reached SendKeys'
}
$script:tokens.Clear()
Send-OperatorLiteralText -Text '{}+^%~()' -ValidateForeground $validate -SendToken $send
Check (($script:tokens -join '') -ceq '{{}{}}{+}{^}{%}{~}{(}{)}') 'Literal punctuation became key syntax'
$unicode='Café — 42 × 30 '+[char]0x03A9
$script:tokens.Clear()
Send-OperatorLiteralText -Text $unicode -ValidateForeground $validate -SendToken $send
Check (($script:tokens -join '') -ceq $unicode) 'Unicode text changed'
foreach ($control in @(0,9,11,12,27,127)) {
 $script:tokens.Clear();$caught=$false
 try { Send-OperatorLiteralText -Text ('prefix'+[char]$control+'suffix') -ValidateForeground $validate -SendToken $send } catch { $caught=$_.Exception.Message -like 'OPERATOR_LITERAL_TEXT_CONTROL_CHARACTER*' }
 Check ($caught -and $script:tokens.Count -eq 0) 'Unsupported control caused partial input'
}
$script:tokens.Clear();$script:checks=0;$caught=$false
try { Send-OperatorLiteralText -Text "Hi`nBody" -ValidateForeground { $script:checks++;if($script:checks -eq 3){throw 'paused'} } -SendToken $send } catch { $caught=$_.Exception.Message -eq 'paused' }
Check ($caught -and ($script:tokens -join '') -ceq 'Hi') 'Typing continued across Pause at newline'
$script:tokens.Clear();$caught=$false
try { Send-OperatorLiteralText -Text 'Hello' -ValidateForeground {throw 'foreground denied'} -SendToken $send } catch { $caught=$_.Exception.Message -eq 'foreground denied' }
Check ($caught -and $script:tokens.Count -eq 0) 'Denied foreground received input'
Write-Output 'PASS literal newline, punctuation, Unicode, prevalidation and per-token Pause/foreground gates; fake input only'
