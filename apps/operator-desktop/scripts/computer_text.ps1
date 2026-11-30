# Literal text must not become keyboard shortcuts through VkKeyScan.
# In particular LF maps to Ctrl+Enter on Windows and can send an unfinished email.
function Escape-SendKeysText {
  param([string]$Text)
  return [regex]::Replace($Text, '[{}+^%~()]', { param($match) '{' + $match.Value + '}' })
}

function Send-OperatorLiteralText {
  param(
    [AllowEmptyString()][string]$Text,
    [Parameter(Mandatory=$true)][scriptblock]$ValidateForeground,
    [Parameter(Mandatory=$true)][scriptblock]$SendToken
  )
  # Validate the entire value before any input. Other control characters belong
  # in the explicit keypress action, not inside a literal typing request.
  if ($Text -match '[\x00-\x09\x0B\x0C\x0E-\x1F\x7F]') {
    throw 'OPERATOR_LITERAL_TEXT_CONTROL_CHARACTER: use the explicit keypress action for control keys'
  }
  $normalized = $Text.Replace("`r`n", "`n").Replace("`r", "`n")
  $characters = [Globalization.StringInfo]::GetTextElementEnumerator($normalized)
  while ($characters.MoveNext()) {
    & $ValidateForeground | Out-Null
    $element = $characters.GetTextElement()
    $token = if ($element -eq "`n") { '{ENTER}' } else { Escape-SendKeysText -Text $element }
    & $SendToken $token
  }
}
