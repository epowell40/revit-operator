$ErrorActionPreference='Stop'
Set-StrictMode -Version Latest
# Compile the actual production C# payload, replacing its ONLY invoked OS entry
# points with spies. Other P/Invokes remain declarations and are never called.
$source=Get-Content -LiteralPath "$PSScriptRoot/../scripts/desktop.ps1" -Raw
$m=[regex]::Match($source,'(?s)\$signature = @"\r?\n(.*?)\r?\n"@')
if(!$m.Success){throw 'Production signature missing'}
$cs=$m.Groups[1].Value
$send='[DllImport("user32.dll", SetLastError = true)]'+"`n"+'  private static extern uint SendInput(uint count, POINTERINPUT[] inputs, int size);'
$metrics='[DllImport("user32.dll")]'+"`n"+'  private static extern int GetSystemMetrics(int index);'
$cs=$cs.Replace("`r`n","`n")
if(!$cs.Contains($send) -or !$cs.Contains($metrics)){throw 'OS spy insertion contract changed'}
$cs=$cs.Replace($send,@'
public static int Emissions=0;
  public static uint Result=1;
  public static POINTERINPUT Last;
  public static int LastSize;
  private static uint SendInput(uint count, POINTERINPUT[] inputs, int size) {
    if(count!=1 || inputs.Length!=1) throw new Exception("Unexpected batch");
    Emissions++; Last=inputs[0]; LastSize=size; return Result;
  }
'@).Replace($metrics,@'
private static int GetSystemMetrics(int index) {
    switch(index){case 76:return -1920;case 77:return -200;case 78:return 5440;case 79:return 1640;default:throw new Exception("Unexpected OS query");}
  }
'@)
Add-Type -TypeDefinition $cs
function Check($v,$m){if(!$v){throw $m}}
$size=[Runtime.InteropServices.Marshal]::SizeOf([type][NativeInput+POINTERINPUT])
Check ($size -eq $(if([IntPtr]::Size -eq 8){40}else{28})) 'Incorrect Windows INPUT ABI size'
foreach($point in @(@(-1920,-200),@(0,0),@(3519,1439),@(-1,100))) {
 $p=[NativeInput]::CreatePointerMotion($point[0],$point[1],-1920,-200,5440,1640)
 Check ($p.type -eq 0 -and $p.mouse.dwFlags -eq 0xc001) 'Missing absolute virtual-desktop MOVE flags'
 Check ($p.mouse.dx -ge 0 -and $p.mouse.dx -le 65535 -and $p.mouse.dy -ge 0 -and $p.mouse.dy -le 65535) 'Out of range normalized coordinates'
 Check ([Math]::Floor($p.mouse.dx*5440.0/65536)-1920 -eq $point[0]) 'Wrong horizontal target pixel'
 Check ([Math]::Floor($p.mouse.dy*1640.0/65536)-200 -eq $point[1]) 'Wrong vertical target pixel'
 Check ($p.mouse.mouseData -eq 0 -and $p.mouse.time -eq 0 -and $p.mouse.dwExtraInfo -eq [UIntPtr]::Zero) 'Unexpected payload fields'
}
foreach($bad in @(@(-1921,0,-1920,-200,5440,1640),@(3520,0,-1920,-200,5440,1640),@(0,1440,-1920,-200,5440,1640),@(0,0,0,0,0,1))) {
 $failed=$false
 try{[NativeInput]::CreatePointerMotion($bad[0],$bad[1],$bad[2],$bad[3],$bad[4],$bad[5])|Out-Null}catch{$failed=$true}
 Check $failed 'Invalid destination accepted'
}
Check ([NativeInput]::SendPointerMotion(100,50)) 'Successful exact input count rejected'
Check ([NativeInput]::Emissions -eq 1 -and [NativeInput]::LastSize -eq $size) 'Wrong actual wrapper dispatch'
[NativeInput]::Result=0
Check (![NativeInput]::SendPointerMotion(100,50)) 'Rejected input reported successful'
Check ([NativeInput]::Emissions -eq 2) 'Unexpected retry'
$failed=$false;try{[NativeInput]::SendPointerMotion(-2000,0)|Out-Null}catch{$failed=$true}
Check ($failed -and [NativeInput]::Emissions -eq 2) 'Out of bounds input emitted'
Write-Output 'PASS actual C# motion payload, virtual desktop pixels, ABI, failed count and no retry; OS spies only'
