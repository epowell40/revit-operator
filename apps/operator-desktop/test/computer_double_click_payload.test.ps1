$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
# Actual compiled payload. The only invoked OS boundary is replaced by a spy.
$source=Get-Content -LiteralPath "$PSScriptRoot/../scripts/desktop.ps1" -Raw
$m=[regex]::Match($source,'(?s)\$signature = @"\r?\n(.*?)\r?\n"@')
if(!$m.Success){throw 'Production signature missing'}
$cs=$m.Groups[1].Value.Replace("`r`n","`n")
$boundary='[DllImport("user32.dll", SetLastError = true)]'+"`n"+'  private static extern uint SendInput(uint count, POINTERINPUT[] inputs, int size);'
if(!$cs.Contains($boundary)){throw 'Mouse spy boundary missing'}
$cs=$cs.Replace($boundary,@'
public static int Calls=0;
  public static uint Accepted=4;
  public static POINTERINPUT[] Last;
  public static int LastSize;
  private static uint SendInput(uint count, POINTERINPUT[] inputs, int size) {
    if(count!=inputs.Length) throw new Exception("Incorrect count");
    Calls++;Last=inputs;LastSize=size;return Accepted;
  }
'@)
Add-Type -TypeDefinition $cs
function Check($ok,$why){if(!$ok){throw $why}}
$size=[Runtime.InteropServices.Marshal]::SizeOf([type][NativeInput+POINTERINPUT])
Check ($size -eq $(if([IntPtr]::Size -eq 8){40}else{28})) 'Wrong mouse INPUT ABI'
foreach($pair in @(@(2,4),@(8,16),@(32,64))){
 [NativeInput]::Calls=0;[NativeInput]::Accepted=4
 Check ([NativeInput]::SendDoubleClick($pair[0],$pair[1]) -eq 4) 'Accepted gesture rejected'
 Check ([NativeInput]::Calls -eq 1 -and [NativeInput]::Last.Length -eq 4 -and [NativeInput]::LastSize -eq $size) 'Gesture not one correctly sized input batch'
 for($i=0;$i -lt 4;$i++){
  $p=[NativeInput]::Last[$i]
  Check ($p.type -eq 0 -and $p.mouse.dwFlags -eq $pair[$i%2]) 'Wrong button order'
  Check ($p.mouse.dx -eq 0 -and $p.mouse.dy -eq 0 -and $p.mouse.mouseData -eq 0 -and $p.mouse.time -eq 0 -and $p.mouse.dwExtraInfo -eq [UIntPtr]::Zero) 'Unexpected mouse event data'
 }
 foreach($accepted in @(0,1,2,3)){
  [NativeInput]::Accepted=$accepted;$calls=[NativeInput]::Calls
  Check ([NativeInput]::SendDoubleClick($pair[0],$pair[1]) -eq $accepted) 'Partial input count lost'
  Check ([NativeInput]::Calls -eq ($calls+1)) 'Partial dispatch retried'
 }
 [NativeInput]::Accepted=1
 Check ([NativeInput]::ReleaseMouseButton($pair[1])) 'Own button release not checked'
 Check ([NativeInput]::Last.Length -eq 1 -and [NativeInput]::Last[0].mouse.dwFlags -eq $pair[1]) 'Cleanup emitted more than own release'
 [NativeInput]::Accepted=0
 Check (![NativeInput]::ReleaseMouseButton($pair[1])) 'Failed cleanup reported successful'
}
$calls=[NativeInput]::Calls
foreach($pair in @(@(2,16),@(0,4),@(1,2))){
 $failed=$false;try{[NativeInput]::SendDoubleClick($pair[0],$pair[1])|Out-Null}catch{$failed=$true}
 Check ($failed -and [NativeInput]::Calls -eq $calls) 'Invalid gesture emitted'
}
'PASS actual double-click payload ABI, ordering, partial counts, cleanup and no retry; OS spy only'
