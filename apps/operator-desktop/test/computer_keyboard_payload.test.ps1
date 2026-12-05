$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
# Compile actual production payload; only invoked P/Invoke is replaced. No UI,
# desktop observation, clipboard access, process launch or OS input occurs.
$source=Get-Content -LiteralPath "$PSScriptRoot/../scripts/desktop.ps1" -Raw
$m=[regex]::Match($source,'(?s)\$signature = @"\r?\n(.*?)\r?\n"@')
if(!$m.Success){throw 'Production signature missing'}
$cs=$m.Groups[1].Value.Replace("`r`n","`n")
$boundary='[DllImport("user32.dll", EntryPoint = "SendInput", SetLastError = true)]'+"`n"+'  private static extern uint SendKeyboardInput(uint count, KEYINPUT[] inputs, int size);'
if(!$cs.Contains($boundary)){throw 'Keyboard spy boundary missing'}
$cs=$cs.Replace($boundary,@'
public static int Calls=0;
  public static uint Accepted=1;
  public static KEYINPUT LastKey;
  public static int LastSize;
  private static uint SendKeyboardInput(uint count, KEYINPUT[] inputs, int size) {
    if(count!=1 || inputs.Length!=1) throw new Exception("Unexpected batch");
    Calls++;LastKey=inputs[0];LastSize=size;return Accepted;
  }
'@)
Add-Type -TypeDefinition $cs
function Check($v,$m){if(!$v){throw $m}}
$size=[Runtime.InteropServices.Marshal]::SizeOf([type][NativeInput+KEYINPUT])
Check ($size -eq $(if([IntPtr]::Size -eq 8){40}else{28})) 'Wrong keyboard INPUT ABI size'
$offset=[Runtime.InteropServices.Marshal]::OffsetOf([type][NativeInput+KEYINPUT],'data').ToInt32()
Check ($offset -eq [IntPtr]::Size) 'Wrong keyboard INPUT union offset'
foreach($key in @(91,92,44,16,83,9,33,37,46)) {
 foreach($up in @($false,$true)) {
  $p=[NativeInput]::CreateKeyEvent($key,$up)
  $flags=$(if($key -in @(91,92) -or ($key -ge 33 -and $key -le 46)){1}else{0})+$(if($up){2}else{0})
  Check ($p.type -eq 1 -and $p.data.keyboard.wVk -eq $key -and $p.data.keyboard.dwFlags -eq $flags) 'Wrong virtual key or flags'
  Check ($p.data.keyboard.wScan -eq 0 -and $p.data.keyboard.time -eq 0 -and $p.data.keyboard.dwExtraInfo -eq [UIntPtr]::Zero) 'Unexpected keyboard data'
 }
}
Check ([NativeInput]::SendKeyEvent(44,$false)) 'Accepted key rejected'
Check ([NativeInput]::Calls -eq 1 -and [NativeInput]::LastSize -eq $size) 'Wrong actual emitter'
[NativeInput]::Accepted=0
Check (![NativeInput]::SendKeyEvent(44,$true)) 'Rejected key reported successful'
Check ([NativeInput]::Calls -eq 2) 'Unexpected retry'
foreach($key in @(0,256)) {
 $failed=$false;try{[NativeInput]::SendKeyEvent($key,$false)|Out-Null}catch{$failed=$true}
 Check ($failed -and [NativeInput]::Calls -eq 2) 'Invalid key emitted'
}
'PASS actual keyboard payload ABI, flags, accepted count and no retry; OS spy only'
