param(
  [Parameter(Mandatory = $true)]
  [ValidateSet("screenshot", "review_screenshot", "review_native_read_admission", "move", "click", "double_click", "scroll", "type", "keypress", "verified_revit_close", "cancel_native_placement", "drag", "wait", "guard_check")]
  [string]$Action,

  [int]$X = 0,
  [int]$Y = 0,
  [int]$EndX = 0,
  [int]$EndY = 0,
  [ValidateSet("left", "right", "middle", "wheel")]
  [string]$Button = "left",
  [int]$ScrollY = 0,
  [int]$ScrollX = 0,
  [int]$DelayMs = 500,
  [string]$TextBase64 = "",
  [string]$KeysJsonBase64 = "",
  [string]$MouseModifiersBase64 = "",
  [string]$DragPathJsonBase64 = "",
  [int]$ExpectedRevitProcessId = 0,
  [string]$ReviewSceneBase64 = ""
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"
. "$PSScriptRoot\operator_desktop_guard.ps1"
. "$PSScriptRoot\computer_drag.ps1"
. "$PSScriptRoot\computer_pointer.ps1"
. "$PSScriptRoot\computer_text.ps1"
. "$PSScriptRoot\native_readiness_obligation.ps1"
. "$PSScriptRoot\native_owned_window_focus.ps1"
. "$PSScriptRoot\task_input_scope_guard.ps1"

# mouse_event carries a signed wheel delta in a DWORD. Numeric conversion of
# a negative Int32 throws in Windows PowerShell; preserve its actual bit pattern.
function ConvertTo-OperatorMouseWheelData {
  param([int]$Delta)
  return [BitConverter]::ToUInt32([BitConverter]::GetBytes($Delta), 0)
}

# Key releases are cleanup, not a fresh action: always release only keys this
# invocation pressed, even when Pause or a target change rejects the body.
function Invoke-OperatorMouseModifiers {
  param([string]$Encoded, [string]$InputAction, [scriptblock]$Validate,
    [scriptblock]$IsDown, [scriptblock]$EmitKey, [scriptblock]$Body)
  if (-not $Encoded) { & $Body; return }
  if ($InputAction -notin @('click','double_click','move','scroll','drag')) { throw 'Invalid mouse modifier action' }
  $json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($Encoded))
  if (-not $json.TrimStart().StartsWith('[')) { throw 'Invalid mouse modifiers' }
  $decoded = ConvertFrom-Json -InputObject $json
  $decoded = @($decoded)
  if ($decoded.Count -gt 3) { throw 'Invalid mouse modifiers' }
  $codes = @{ CTRL=17; ALT=18; SHIFT=16 }
  $seen = @{}; $keys = @()
  foreach ($key in $decoded) {
    if ($key -isnot [string] -or $key -cnotin @('CTRL','ALT','SHIFT') -or $seen.ContainsKey($key)) { throw 'Invalid mouse modifiers' }
    $seen[$key]=$true; $keys += [int]$codes[$key]
  }
  # Never take ownership of a key already held by a person or another input.
  foreach ($key in $keys) { if (& $IsDown $key) { throw 'Mouse modifier already held' } }
  $pressed = New-Object System.Collections.Generic.List[int]
  try {
    foreach ($key in $keys) {
      & $Validate | Out-Null
      $pressed.Add($key) # an emitter exception may follow a possible key-down
      & $EmitKey $key $false
    }
    & $Validate | Out-Null
    & $Body
  } finally {
    $releaseError=$null
    for ($i=$pressed.Count-1; $i -ge 0; $i--) {
      try { & $EmitKey $pressed[$i] $true } catch { $releaseError=$_ }
    }
    if ($null -ne $releaseError) { throw $releaseError }
  }
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$signature = @"
using System;
using System.Runtime.InteropServices;

public static class NativeInput {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int X;
    public int Y;
  }

  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int X, int Y);

  [DllImport("user32.dll")]
  public static extern short GetAsyncKeyState(int key);

  [DllImport("user32.dll")]
  public static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);

  [DllImport("user32.dll")]
  public static extern bool GetCursorPos(out POINT lpPoint);

  [DllImport("user32.dll")]
  public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx, dy;
    public uint mouseData, dwFlags, time;
    public UIntPtr dwExtraInfo;
  }

  // MOUSEINPUT is the largest INPUT union member on both Windows architectures.
  [StructLayout(LayoutKind.Sequential)]
  public struct POINTERINPUT {
    public uint type;
    public MOUSEINPUT mouse;
  }

  [DllImport("user32.dll", SetLastError = true)]
  private static extern uint SendInput(uint count, POINTERINPUT[] inputs, int size);

  [DllImport("user32.dll")]
  private static extern int GetSystemMetrics(int index);

  public static POINTERINPUT CreatePointerMotion(int x, int y, int left, int top, int width, int height) {
    long px = (long)x - left, py = (long)y - top;
    if (width <= 0 || height <= 0 || px < 0 || py < 0 || px >= width || py >= height)
      throw new ArgumentOutOfRangeException("Pointer outside virtual desktop");
    // Map to the pixel center in the absolute 0..65535 virtual-desktop range.
    return new POINTERINPUT { type = 0, mouse = new MOUSEINPUT {
      dx = (int)((px * 65536L + 32768L) / width),
      dy = (int)((py * 65536L + 32768L) / height),
      dwFlags = 0x0001 | 0x8000 | 0x4000
    }};
  }

  public static bool SendPointerMotion(int x, int y) {
    var input = CreatePointerMotion(x, y, GetSystemMetrics(76), GetSystemMetrics(77), GetSystemMetrics(78), GetSystemMetrics(79));
    return SendInput(1, new[] { input }, Marshal.SizeOf(typeof(POINTERINPUT))) == 1;
  }

  public static uint SendDoubleClick(uint down, uint up) {
    if (!((down == 2 && up == 4) || (down == 8 && up == 16) || (down == 32 && up == 64)))
      throw new ArgumentOutOfRangeException("Mouse button flags");
    var press = new POINTERINPUT { type = 0, mouse = new MOUSEINPUT { dwFlags = down } };
    var release = new POINTERINPUT { type = 0, mouse = new MOUSEINPUT { dwFlags = up } };
    // One admitted gesture: no slow host roundtrip between its two clicks.
    // SendInput queues the events serially; this is not atomic UI observation.
    return SendInput(4, new[] { press, release, press, release }, Marshal.SizeOf(typeof(POINTERINPUT)));
  }
  public static bool ReleaseMouseButton(uint up) {
    if (up != 4 && up != 16 && up != 64) throw new ArgumentOutOfRangeException("Mouse release flag");
    var release = new POINTERINPUT { type = 0, mouse = new MOUSEINPUT { dwFlags = up } };
    return SendInput(1, new[] { release }, Marshal.SizeOf(typeof(POINTERINPUT))) == 1;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk, wScan;
    public uint dwFlags, time;
    public UIntPtr dwExtraInfo;
  }
  [StructLayout(LayoutKind.Explicit)]
  public struct INPUTUNION {
    [FieldOffset(0)] public MOUSEINPUT mouse;
    [FieldOffset(0)] public KEYBDINPUT keyboard;
  }
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYINPUT {
    public uint type;
    public INPUTUNION data;
  }
  [DllImport("user32.dll", EntryPoint = "SendInput", SetLastError = true)]
  private static extern uint SendKeyboardInput(uint count, KEYINPUT[] inputs, int size);

  public static KEYINPUT CreateKeyEvent(ushort key, bool release) {
    if (key == 0 || key > 255) throw new ArgumentOutOfRangeException("key");
    uint extended = (key == 0x5B || key == 0x5C || (key >= 0x21 && key <= 0x2E)) ? 1u : 0u;
    return new KEYINPUT { type = 1, data = new INPUTUNION {
      keyboard = new KEYBDINPUT { wVk = key, dwFlags = extended | (release ? 2u : 0u) }
    }};
  }
  public static bool SendKeyEvent(ushort key, bool release) {
    return SendKeyboardInput(1, new[] { CreateKeyEvent(key, release) }, Marshal.SizeOf(typeof(KEYINPUT))) == 1;
  }

  [DllImport("user32.dll")]
  public static extern IntPtr WindowFromPoint(POINT Point);

  [DllImport("user32.dll")]
  public static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);

  [DllImport("user32.dll")]
  public static extern IntPtr GetWindow(IntPtr hWnd, uint uCmd);

  [DllImport("user32.dll")]
  public static extern IntPtr GetForegroundWindow();

  [DllImport("user32.dll")]
  public static extern bool SetForegroundWindow(IntPtr hWnd);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam, uint flags, uint timeoutMs, out UIntPtr result);

  [DllImport("user32.dll")]
  public static extern int GetWindowTextLength(IntPtr hWnd);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll", SetLastError = true)]
  public static extern bool PostMessage(IntPtr hWnd, uint message, IntPtr wParam, IntPtr lParam);
}
"@

Add-Type -TypeDefinition $signature | Out-Null

$mouseFlags = @{
  LeftDown = 0x0002
  LeftUp = 0x0004
  RightDown = 0x0008
  RightUp = 0x0010
  MiddleDown = 0x0020
  MiddleUp = 0x0040
  Wheel = 0x0800
  HorizontalWheel = 0x1000
}

function Get-MouseButtonFlagPair {
  param([string]$MouseButton)

  switch ($MouseButton.ToLowerInvariant()) {
    "right" {
      return @{
        Down = $mouseFlags.RightDown
        Up = $mouseFlags.RightUp
      }
    }
    "middle" {
      return @{
        Down = $mouseFlags.MiddleDown
        Up = $mouseFlags.MiddleUp
      }
    }
    "wheel" {
      # Provider computer actions call a middle-button press a wheel click.
      return @{
        Down = $mouseFlags.MiddleDown
        Up = $mouseFlags.MiddleUp
      }
    }
    "left" {
      return @{
        Down = $mouseFlags.LeftDown
        Up = $mouseFlags.LeftUp
      }
    }
    default { throw 'Unsupported mouse button.' }
  }
}

function Invoke-MouseClick {
  param(
    [string]$MouseButton,
    [int]$PointX,
    [int]$PointY
  )

  $flags = Get-MouseButtonFlagPair -MouseButton $MouseButton
  Assert-PointInputAllowed -PointX $PointX -PointY $PointY
  [NativeInput]::mouse_event($flags.Down, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 50
  [NativeInput]::mouse_event($flags.Up, 0, 0, 0, [UIntPtr]::Zero)
}

function Invoke-OperatorDoubleClick {
  param([string]$MouseButton,[int]$PointX,[int]$PointY)
  # Preserve the separately admitted native-placement path.
  if ($ExpectedRevitProcessId -gt 0) {
    Invoke-MouseClick -MouseButton $MouseButton -PointX $PointX -PointY $PointY
    Start-Sleep -Milliseconds 100
    Invoke-MouseClick -MouseButton $MouseButton -PointX $PointX -PointY $PointY
    return
  }
  $flags = Get-MouseButtonFlagPair -MouseButton $MouseButton
  Assert-PointInputAllowed -PointX $PointX -PointY $PointY | Out-Null
  $vk = switch ($MouseButton) { 'left' {1} 'right' {2} 'middle' {4} default {throw 'Invalid mouse button'} }
  if (([NativeInput]::GetAsyncKeyState($vk) -band 0x8000) -ne 0) { throw 'double_click_button_already_held' }
  $point = New-Object NativeInput+POINT
  if (![NativeInput]::GetCursorPos([ref]$point) -or $point.X -ne $PointX -or $point.Y -ne $PointY) { throw 'double_click_cursor_changed' }
  Assert-OperatorInputRunning
  $accepted = [NativeInput]::SendDoubleClick($flags.Down,$flags.Up)
  if ($accepted -ne 4) {
    # Do not replay a possibly effective gesture. Release only our own unmatched
    # press; a failed release remains explicit uncertainty, never a success.
    $released = $true
    if ($accepted -eq 1 -or $accepted -eq 3) { $released = [NativeInput]::ReleaseMouseButton($flags.Up) }
    throw "double_click_dispatch_incomplete accepted=$accepted release_confirmed=$released"
  }
}

function ConvertTo-SafeWindowText {
  param([AllowNull()][string]$Value)

  $safe = ([string]$Value) -replace '[\x00-\x1F\x7F]', ' '
  $safe = $safe.Trim()
  if ($safe.Length -gt 160) {
    return $safe.Substring(0, 160)
  }
  return $safe
}

function Get-RootWindowHandle {
  param([System.IntPtr]$Handle)

  if ($Handle -eq [System.IntPtr]::Zero) {
    return [System.IntPtr]::Zero
  }

  return [NativeInput]::GetAncestor($Handle, 2)
}

function Get-WindowMetadata {
  param([System.IntPtr]$Handle)

  $rootHandle = Get-RootWindowHandle -Handle $Handle
  if ($rootHandle -eq [System.IntPtr]::Zero) {
    return [PSCustomObject]@{
      available = $false
      handle = ""
      title = ""
      processId = 0
      processName = ""
      isOperatorDesktopController = $false
    }
  }

  # A title may change between GetWindowTextLength and GetWindowText. Use a
  # fixed bounded buffer so a short stale length cannot hide a controller title.
  $titleBuilder = New-Object System.Text.StringBuilder 8193
  [NativeInput]::GetWindowText($rootHandle, $titleBuilder, $titleBuilder.Capacity) | Out-Null
  $title = ConvertTo-SafeWindowText -Value $titleBuilder.ToString()
  [uint32]$processId = 0
  [NativeInput]::GetWindowThreadProcessId($rootHandle, [ref]$processId) | Out-Null
  $processName = ""
  if ($processId -gt 0) {
    try {
      $processName = ConvertTo-SafeWindowText -Value ([System.Diagnostics.Process]::GetProcessById([int]$processId).ProcessName)
    }
    catch {
      $processName = ""
    }
  }

  return [PSCustomObject]@{
    available = $true
    handle = ('0x{0:X}' -f $rootHandle.ToInt64())
    title = $title
    processId = [int]$processId
    processName = $processName
    isOperatorDesktopController = [bool](Test-OperatorDesktopControllerTitle -Title $title)
    ownerChain = Get-WindowOwnerChain -RootHandle $rootHandle -ExpectedProcessId $processId
  }
}

function Get-WindowOwnerChain {
  param([IntPtr]$RootHandle,[uint32]$ExpectedProcessId)
  # Bound this actual target's GW_OWNER chain, not desktop/process enumeration.
  # No window lifetime/document identity or atomic observation claim is made.
  $roots=[Collections.Generic.List[object]]::new()
  $seen=[Collections.Generic.HashSet[long]]::new()
  $current=$RootHandle
  try {
    while($true) {
      if($current -eq [IntPtr]::Zero){throw 'owner_unavailable'}
      if(!$seen.Add($current.ToInt64())){throw 'owner_cycle'}
      [uint32]$beforePid=0
      [NativeInput]::GetWindowThreadProcessId($current,[ref]$beforePid) | Out-Null
      if($beforePid -eq 0){throw 'owner_unavailable'}
      $recordedPid=if($roots.Count){$roots[$roots.Count-1].processId}else{$ExpectedProcessId}
      if($beforePid -ne $recordedPid){throw 'owner_changed'}
      $owner=[NativeInput]::GetWindow($current,4)
      [uint32]$afterPid=0
      [NativeInput]::GetWindowThreadProcessId($current,[ref]$afterPid) | Out-Null
      if($afterPid -ne $beforePid){throw 'owner_changed'}
      if($owner -eq [IntPtr]::Zero){return [pscustomobject]@{available=$true;roots=@($roots.ToArray());reason=$null}}
      if($roots.Count -ge 8){throw 'owner_bound'}
      $ownerRoot=Get-RootWindowHandle -Handle $owner
      if($ownerRoot -eq [IntPtr]::Zero){throw 'owner_unavailable'}
      [uint32]$ownerPid=0
      [NativeInput]::GetWindowThreadProcessId($ownerRoot,[ref]$ownerPid) | Out-Null
      if($ownerPid -eq 0){throw 'owner_unavailable'}
      $titleBuilder=[Text.StringBuilder]::new(8193)
      [NativeInput]::GetWindowText($ownerRoot,$titleBuilder,$titleBuilder.Capacity) | Out-Null
      $roots.Add([pscustomobject]@{handle=('0x{0:X}' -f $ownerRoot.ToInt64());processId=[int]$ownerPid;
        isOperatorDesktopController=[bool](Test-OperatorDesktopControllerTitle -Title $titleBuilder.ToString())})
      $current=$ownerRoot
    }
  } catch {
    $reason=$_.Exception.Message
    if($reason -notin @('owner_unavailable','owner_cycle','owner_changed','owner_bound')){$reason='owner_unavailable'}
    return [pscustomobject]@{available=$false;roots=@();reason=$reason}
  }
}

function Get-PointWindowMetadata {
  param(
    [int]$PointX,
    [int]$PointY
  )

  $point = New-Object NativeInput+POINT
  $point.X = $PointX
  $point.Y = $PointY
  return Get-WindowMetadata -Handle ([NativeInput]::WindowFromPoint($point))
}

function Get-ForegroundWindowMetadata {
  return Get-WindowMetadata -Handle ([NativeInput]::GetForegroundWindow())
}

function Throw-ControllerInputBlocked {
  param(
    [ValidateSet("point", "foreground")]
    [string]$Target,
    [object]$Window
  )

  $payload = [PSCustomObject]@{
    code = "OPERATOR_CONTROLLER_INPUT_BLOCKED"
    target = $Target
    window = $Window
  }
  throw ("OPERATOR_CONTROLLER_INPUT_BLOCKED " + ($payload | ConvertTo-Json -Compress -Depth 4))
}

function Set-OperatorNativeWindowForeground {
  param([IntPtr]$Handle)
  Assert-OperatorNativeInputAuthority
  return [NativeInput]::SetForegroundWindow($Handle)
}

function Get-OperatorNativeWindowHitTest {
  param([IntPtr]$Handle,[int]$PointX,[int]$PointY)
  if($PointX -lt -32768 -or $PointX -gt 32767 -or $PointY -lt -32768 -or $PointY -gt 32767){return $null}
  $packed=(([int64]($PointY -band 0xffff)) -shl 16) -bor ($PointX -band 0xffff)
  $result=[UIntPtr]::Zero
  $ok=[NativeInput]::SendMessageTimeout($Handle, 0x0084, [IntPtr]::Zero, [IntPtr]$packed, 0x0002, 100, [ref]$result)
  if($ok -eq [IntPtr]::Zero){return $null}
  return $result.ToUInt64()
}

function Set-OperatorNativeCursorPosition {
  param([int]$PointX,[int]$PointY)
  Assert-OperatorNativeInputAuthority
  Move-OperatorCursor -PointX $PointX -PointY $PointY -ValidateStep { Assert-OperatorNativeInputAuthority }
  return $true
}

function Send-OperatorNativeLeftClick {
  # Called only after the shared exact-owned HTCAPTION check. A normal click,
  # not a foreground-lock bypass or a second click in the model canvas.
  Assert-OperatorNativeInputAuthority
  Save-OperatorNativeReadinessObligation -Window (Get-ForegroundWindowMetadata)
  [NativeInput]::mouse_event($mouseFlags.LeftDown, 0, 0, 0, [UIntPtr]::Zero)
  try { Start-Sleep -Milliseconds 50 }
  finally { [NativeInput]::mouse_event($mouseFlags.LeftUp, 0, 0, 0, [UIntPtr]::Zero) }
}

function Assert-PointInputAllowed {
  param([int]$PointX,[int]$PointY)
  Assert-OperatorInputRunning
  $metadata=Assert-OperatorNativePointInput -PointX $PointX -PointY $PointY
  Assert-OperatorTaskInputScope -Target 'point' -Window $metadata -PointX $PointX -PointY $PointY
  Assert-OperatorInputTargetUnchanged -Before $metadata -After (Get-PointWindowMetadata -PointX $PointX -PointY $PointY)
  Save-OperatorNativeReadinessObligation -Window $metadata
  return $metadata
}

function Assert-OperatorScopedPointerStep {
  param([int]$PointX,[int]$PointY)
  if($ExpectedRevitProcessId -le 0){Assert-PointInputAllowed -PointX $PointX -PointY $PointY | Out-Null}
}

function Test-OperatorControllerTaskSwitch {
  # Same bounded chord is independently checked by the authenticated host.
  # No caller-provided bypass flag, controller typing, clicks or native escape.
  if($Action -cne 'keypress' -or $ExpectedRevitProcessId -gt 0){return $false}
  try {
    $names=@([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($KeysJsonBase64)) | ConvertFrom-Json)
    if($names.Count -notin @(2,3) -or @($names | Where-Object {$_ -isnot [string]}).Count){return $false}
    $signature=(@($names | Sort-Object) -join '|')
    return $signature -cin @('ALT|TAB','ALT|SHIFT|TAB')
  } catch{return $false}
}

function Assert-ForegroundInputAllowed {
  Assert-OperatorInputRunning
  $metadata = Get-ForegroundWindowMetadata
  if ($metadata.isOperatorDesktopController -and !(Test-OperatorControllerTaskSwitch)) {
    Throw-ControllerInputBlocked -Target "foreground" -Window $metadata
  }
  Assert-OperatorTaskInputScope -Target 'foreground' -Window $metadata
  Assert-OperatorInputTargetUnchanged -Before $metadata -After (Get-ForegroundWindowMetadata)
  if ($ExpectedRevitProcessId -gt 0 -and (!$metadata.available -or $metadata.processId -ne $ExpectedRevitProcessId -or $metadata.processName -ne 'Revit')) {
    throw 'NATIVE_INTERACTIVE_REQUIRES_EXACT_REVIT_WINDOW'
  }
  Save-OperatorNativeReadinessObligation -Window $metadata
  return $metadata
}

function Assert-OperatorInputTargetUnchanged {
  param([object]$Before,[object]$After)
  Assert-OperatorInputRunning
  if(!$Before.available -or !$After.available -or $Before.handle -ne $After.handle -or $Before.processId -ne $After.processId -or
     $Before.isOperatorDesktopController -ne $After.isOperatorDesktopController -or
     ($After.isOperatorDesktopController -and !(Test-OperatorControllerTaskSwitch))){
    throw 'OPERATOR_INPUT_TARGET_CHANGED'
  }
  # The host's decision may depend on a dialog's owner, not just this root.
  # Recheck that same bounded chain after the async host/control roundtrip.
  $beforeOwner=$Before.PSObject.Properties['ownerChain']
  $afterOwner=$After.PSObject.Properties['ownerChain']
  if(($null -eq $beforeOwner) -ne ($null -eq $afterOwner) -or
     ($null -ne $beforeOwner -and ($beforeOwner.Value | ConvertTo-Json -Compress -Depth 5) -cne ($afterOwner.Value | ConvertTo-Json -Compress -Depth 5))){
    throw 'OPERATOR_INPUT_TARGET_CHANGED'
  }
  # A second root/PID observation bounds the async control-check race. It does
  # not prove window lifetime, active browser tab, document or atomic emission.
}

function Get-GuardCheckPayload {
  param(
    [int]$PointX,
    [int]$PointY
  )

  $pointWindow = Get-PointWindowMetadata -PointX $PointX -PointY $PointY
  $foregroundWindow = Get-ForegroundWindowMetadata
  return [PSCustomObject]@{
    ok = $true
    action = "guard_check"
    point = [PSCustomObject]@{ x = $PointX; y = $PointY; window = $pointWindow }
    foreground = $foregroundWindow
    pointBlocked = [bool]$pointWindow.isOperatorDesktopController
    foregroundBlocked = [bool]$foregroundWindow.isOperatorDesktopController
    blocked = [bool]($pointWindow.isOperatorDesktopController -or $foregroundWindow.isOperatorDesktopController)
  }
}

function Draw-CursorMarker {
  param(
    [System.Drawing.Graphics]$Graphics,
    [int]$ScreenX,
    [int]$ScreenY,
    [int]$OriginX,
    [int]$OriginY,
    [int]$Width,
    [int]$Height
  )

  $localX = $ScreenX - $OriginX
  $localY = $ScreenY - $OriginY
  if ($localX -lt 0 -or $localY -lt 0 -or $localX -ge $Width -or $localY -ge $Height) {
    return
  }

  $outer = New-Object System.Drawing.Pen([System.Drawing.Color]::White, 5)
  $inner = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(230, 220, 38, 38), 2)
  try {
    $r = 10
    $Graphics.DrawEllipse($outer, $localX - $r, $localY - $r, $r * 2, $r * 2)
    $Graphics.DrawLine($outer, $localX - 16, $localY, $localX + 16, $localY)
    $Graphics.DrawLine($outer, $localX, $localY - 16, $localX, $localY + 16)
    $Graphics.DrawEllipse($inner, $localX - $r, $localY - $r, $r * 2, $r * 2)
    $Graphics.DrawLine($inner, $localX - 16, $localY, $localX + 16, $localY)
    $Graphics.DrawLine($inner, $localX, $localY - 16, $localX, $localY + 16)
  }
  finally {
    $outer.Dispose()
    $inner.Dispose()
  }
}

function Get-SendKeysToken {
  param([string]$Key)

  $normalized = $Key.ToUpperInvariant()
  $map = @{
    "ENTER" = "{ENTER}"
    "RETURN" = "{ENTER}"
    "TAB" = "{TAB}"
    "ESC" = "{ESC}"
    "ESCAPE" = "{ESC}"
    "BACKSPACE" = "{BACKSPACE}"
    "DELETE" = "{DELETE}"
    "DEL" = "{DELETE}"
    "INSERT" = "{INSERT}"
    "HOME" = "{HOME}"
    "END" = "{END}"
    "PGUP" = "{PGUP}"
    "PAGEUP" = "{PGUP}"
    "PGDN" = "{PGDN}"
    "PAGEDOWN" = "{PGDN}"
    "UP" = "{UP}"
    "DOWN" = "{DOWN}"
    "LEFT" = "{LEFT}"
    "RIGHT" = "{RIGHT}"
    "SPACE" = " "
    "F1" = "{F1}"
    "F2" = "{F2}"
    "F3" = "{F3}"
    "F4" = "{F4}"
    "F5" = "{F5}"
    "F6" = "{F6}"
    "F7" = "{F7}"
    "F8" = "{F8}"
    "F9" = "{F9}"
    "F10" = "{F10}"
    "F11" = "{F11}"
    "F12" = "{F12}"
  }

  if ($map.ContainsKey($normalized)) {
    return $map[$normalized]
  }

  if ($normalized.Length -eq 1) {
    # Key names are case-insensitive identities. SendKeys treats an uppercase
    # character as text requiring Shift, which silently changes Ctrl+T/V/S into
    # Ctrl+Shift+T/V/S. Only the explicit SHIFT modifier may add Shift for ASCII
    # letter keypresses. Literal text uses the separate, case-preserving sender.
    if ($normalized -cmatch '^[A-Z]$') {
      return $normalized.ToLowerInvariant()
    }
    return Escape-SendKeysText -Text $normalized
  }

  throw "Unsupported key: $Key"
}

# Only the keys SendKeys cannot represent use this path. Literal text and all
# existing ordinary shortcuts retain their established implementation.
function Send-OperatorSpecialKeys {
  param([string[]]$Keys)
  if ($Keys -cnotcontains 'WIN' -and $Keys -cnotcontains 'PRINTSCREEN') { return $false }
  # Provider array order is not an instruction to type the base before its
  # modifiers. Match the ordinary SendKeys chord behavior for any valid order.
  $Keys=@($Keys | Where-Object {$_ -cin @('WIN','CTRL','ALT','SHIFT')}) + @($Keys | Where-Object {$_ -cnotin @('WIN','CTRL','ALT','SHIFT')})
  $map=@{ WIN=91; CTRL=17; ALT=18; SHIFT=16; PRINTSCREEN=44; ENTER=13; TAB=9; ESC=27;
    BACKSPACE=8; DELETE=46; INSERT=45; HOME=36; END=35; PAGEUP=33; PAGEDOWN=34;
    UP=38; DOWN=40; LEFT=37; RIGHT=39; SPACE=32 }
  $codes=@(); $seen=@{}; $baseCount=0
  foreach ($key in $Keys) {
    if ($seen.ContainsKey($key)) { throw 'Invalid special keys' }
    $seen[$key]=$true
    if ($key -cnotin @('WIN','CTRL','ALT','SHIFT')) { $baseCount++ }
    if ($map.ContainsKey($key)) { $codes += [int]$map[$key] }
    elseif ($key -cmatch '^[A-Z0-9]$') { $codes += [int][char]$key }
    elseif ($key -cmatch '^F([1-9]|1[0-2])$') { $codes += 111+[int]$Matches[1] }
    else { throw 'Invalid special keys' }
  }
  if ($baseCount -ne 1 -and -not ($Keys.Count -eq 1 -and $Keys[0] -ceq 'WIN')) { throw 'Invalid special keys' }
  # Never release a key held by a person, nor silently combine with it.
  foreach ($key in @($codes + @(16,17,18,91,92) | Select-Object -Unique)) {
    if (([NativeInput]::GetAsyncKeyState($key) -band 0x8000) -ne 0) { throw 'Special shortcut key already held' }
  }
  $pressed=New-Object System.Collections.Generic.List[int]
  try {
    foreach ($key in $codes) {
      Assert-ForegroundInputAllowed | Out-Null
      $pressed.Add($key) # a failed acknowledgment may follow possible key-down
      if (-not [NativeInput]::SendKeyEvent([uint16]$key,$false)) { throw 'Special shortcut injection failed' }
    }
  } finally {
    $releaseError=$null
    for ($i=$pressed.Count-1; $i -ge 0; $i--) {
      try {
        if (-not [NativeInput]::SendKeyEvent([uint16]$pressed[$i],$true)) { throw 'Special shortcut release failed' }
      } catch { $releaseError=$_ }
    }
    if ($null -ne $releaseError) { throw $releaseError }
  }
  return $true
}

function Send-Keys {
  param([string[]]$Keys)

  if (Send-OperatorSpecialKeys -Keys $Keys) { return }

  $modifiers = ""
  $remaining = New-Object System.Collections.Generic.List[string]

  foreach ($key in $Keys) {
    switch ($key.ToUpperInvariant()) {
      "CTRL" { $modifiers += "^" }
      "CONTROL" { $modifiers += "^" }
      "ALT" { $modifiers += "%" }
      "SHIFT" { $modifiers += "+" }
      default { $remaining.Add($key) | Out-Null }
    }
  }

  if ($remaining.Count -eq 0) {
    return
  }

  if ($modifiers -ne "" -and $remaining.Count -eq 1) {
    $token = Get-SendKeysToken -Key $remaining[0]
    Assert-ForegroundInputAllowed | Out-Null
    [System.Windows.Forms.SendKeys]::SendWait($modifiers + $token)
    return
  }

  foreach ($key in $remaining) {
    Assert-ForegroundInputAllowed | Out-Null
    [System.Windows.Forms.SendKeys]::SendWait((Get-SendKeysToken -Key $key))
    Start-Sleep -Milliseconds 50
  }
}

function Get-VirtualScreenBounds {
  return [System.Windows.Forms.SystemInformation]::VirtualScreen
}

function Get-ScreenDescriptors {
  $screens = [System.Windows.Forms.Screen]::AllScreens
  $descriptors = New-Object System.Collections.Generic.List[object]
  $index = 0
  foreach ($screen in $screens) {
    $bounds = $screen.Bounds
    $workingArea = $screen.WorkingArea
    $descriptors.Add([PSCustomObject]@{
      index = $index
      deviceName = $screen.DeviceName
      primary = $screen.Primary
      x = $bounds.X
      y = $bounds.Y
      width = $bounds.Width
      height = $bounds.Height
      workingX = $workingArea.X
      workingY = $workingArea.Y
      workingWidth = $workingArea.Width
      workingHeight = $workingArea.Height
    }) | Out-Null
    $index += 1
  }
  return $descriptors
}

Assert-OperatorInputScopeInvocation
$desktopArguments = $PSBoundParameters
Invoke-OperatorMouseModifiers -Encoded $MouseModifiersBase64 -InputAction $Action -IsDown {
  param($key) ([NativeInput]::GetAsyncKeyState($key) -band 0x8000) -ne 0
} -EmitKey {
  param($key,$release) [NativeInput]::keybd_event([byte]$key,0,([uint32]$(if ($release) {2} else {0})),[UIntPtr]::Zero)
} -Validate {
  Assert-ForegroundInputAllowed | Out-Null
  if ($Action -eq 'drag') {
    $points=@(Resolve-OperatorDragPath -PathJsonBase64 $DragPathJsonBase64 -LegacyCoordinates $desktopArguments)
    Assert-PointInputAllowed -PointX $points[0].x -PointY $points[0].y | Out-Null
  } else { Assert-PointInputAllowed -PointX $X -PointY $Y | Out-Null }
} -Body {
switch ($Action) {
  "review_native_read_admission" {
    if (-not $ReviewSceneBase64 -or $ReviewSceneBase64.Length -gt 16384) { throw 'visual_review_scene_invalid' }
    $scene = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ReviewSceneBase64)) | ConvertFrom-Json
    . "$PSScriptRoot\visual_review_capture.ps1"
    Get-OperatorReviewNativeReadAdmission $scene | ConvertTo-Json -Compress -Depth 6
    break
  }
  "review_screenshot" {
    if (-not $ReviewSceneBase64 -or $ReviewSceneBase64.Length -gt 16384) { throw 'visual_review_scene_invalid' }
    $scene = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ReviewSceneBase64)) | ConvertFrom-Json
    . "$PSScriptRoot\visual_review_capture.ps1"
    Get-OperatorVisualReviewCapture $scene | ConvertTo-Json -Compress -Depth 6
    break
  }
  "screenshot" {
    Assert-OperatorInputRunning
    Assert-OperatorTaskInputScope -Target 'capture' -Window $null -PointX $null -PointY $null
    Assert-OperatorInputRunning
    $bounds = Get-VirtualScreenBounds
    $bitmap = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
    $graphics = [System.Drawing.Graphics]::FromImage($bitmap)
    $graphics.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $cursorPoint = New-Object NativeInput+POINT
    $hasCursor = [NativeInput]::GetCursorPos([ref]$cursorPoint)
    if ($hasCursor) {
      Draw-CursorMarker -Graphics $graphics -ScreenX $cursorPoint.X -ScreenY $cursorPoint.Y -OriginX $bounds.X -OriginY $bounds.Y -Width $bounds.Width -Height $bounds.Height
    }
    $cursorPayload = $null
    if ($hasCursor) {
      $cursorPayload = @{
        x = $cursorPoint.X
        y = $cursorPoint.Y
        relativeX = $cursorPoint.X - $bounds.X
        relativeY = $cursorPoint.Y - $bounds.Y
        visible = ($cursorPoint.X -ge $bounds.X -and $cursorPoint.Y -ge $bounds.Y -and $cursorPoint.X -lt ($bounds.X + $bounds.Width) -and $cursorPoint.Y -lt ($bounds.Y + $bounds.Height))
      }
    }

    $stream = New-Object System.IO.MemoryStream
    $bitmap.Save($stream, [System.Drawing.Imaging.ImageFormat]::Png)

    $result = @{
      x = $bounds.X
      y = $bounds.Y
      width = $bounds.Width
      height = $bounds.Height
      monitorCount = [System.Windows.Forms.Screen]::AllScreens.Count
      monitors = Get-ScreenDescriptors
      cursor = $cursorPayload
      imageBase64 = [Convert]::ToBase64String($stream.ToArray())
    }

    $graphics.Dispose()
    $bitmap.Dispose()
    $stream.Dispose()

    $result | ConvertTo-Json -Compress
    break
  }
  "move" {
    Assert-PointInputAllowed -PointX $X -PointY $Y | Out-Null
    Move-OperatorCursor -PointX $X -PointY $Y -Direct:($ExpectedRevitProcessId -le 0) -ValidateStep {param($x,$y) Assert-OperatorScopedPointerStep -PointX $x -PointY $y}
    break
  }
  "click" {
    if (Invoke-OperatorNativeCaptionActivation -PointX $X -PointY $Y -MouseButton $Button) { break }
    Assert-PointInputAllowed -PointX $X -PointY $Y | Out-Null
    Move-OperatorCursor -PointX $X -PointY $Y -Direct:($ExpectedRevitProcessId -le 0) -ValidateStep {param($x,$y) Assert-OperatorScopedPointerStep -PointX $x -PointY $y}
    Start-Sleep -Milliseconds 50
    Invoke-MouseClick -MouseButton $Button -PointX $X -PointY $Y
    break
  }
  "double_click" {
    Assert-PointInputAllowed -PointX $X -PointY $Y | Out-Null
    Move-OperatorCursor -PointX $X -PointY $Y -Direct:($ExpectedRevitProcessId -le 0) -ValidateStep {param($x,$y) Assert-OperatorScopedPointerStep -PointX $x -PointY $y}
    Start-Sleep -Milliseconds 50
    Invoke-OperatorDoubleClick -MouseButton $Button -PointX $X -PointY $Y
    break
  }
  "scroll" {
    Assert-PointInputAllowed -PointX $X -PointY $Y | Out-Null
    Move-OperatorCursor -PointX $X -PointY $Y -Direct:($ExpectedRevitProcessId -le 0) -ValidateStep {param($x,$y) Assert-OperatorScopedPointerStep -PointX $x -PointY $y}
    Start-Sleep -Milliseconds 50
    if ($ScrollY -ne 0) {
      Assert-PointInputAllowed -PointX $X -PointY $Y | Out-Null
      [NativeInput]::mouse_event($mouseFlags.Wheel, 0, 0, (ConvertTo-OperatorMouseWheelData -Delta $ScrollY), [UIntPtr]::Zero)
    }
    if ($ScrollX -ne 0) {
      Assert-PointInputAllowed -PointX $X -PointY $Y | Out-Null
      [NativeInput]::mouse_event($mouseFlags.HorizontalWheel, 0, 0, (ConvertTo-OperatorMouseWheelData -Delta $ScrollX), [UIntPtr]::Zero)
    }
    break
  }
  "type" {
    Assert-ForegroundInputAllowed | Out-Null
    $text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($TextBase64))
    Assert-ForegroundInputAllowed | Out-Null
    Send-OperatorLiteralText -Text $text -ValidateForeground { Assert-ForegroundInputAllowed } -SendToken {
      param($token)
      [System.Windows.Forms.SendKeys]::SendWait($token)
    }
    break
  }
  "keypress" {
    Assert-ForegroundInputAllowed | Out-Null
    $json = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($KeysJsonBase64))
    $keys = $json | ConvertFrom-Json
    $keyList = New-Object System.Collections.Generic.List[string]

    foreach ($key in $keys) {
      $keyList.Add([string]$key) | Out-Null
    }

    Send-Keys -Keys $keyList.ToArray()
    break
  }
  "cancel_native_placement" {
    if ($ExpectedRevitProcessId -le 0) { throw 'NATIVE_INTERACTIVE_EXACT_PROCESS_REQUIRED' }
    $owned = Get-Process -Id $ExpectedRevitProcessId -ErrorAction Stop
    if ($owned.ProcessName -ne 'Revit') { throw 'NATIVE_INTERACTIVE_EXACT_PROCESS_REQUIRED' }
    $ownedWindow = $owned.MainWindowHandle
    if ($ownedWindow -eq [IntPtr]::Zero) { throw 'NATIVE_INTERACTIVE_WINDOW_UNAVAILABLE' }
    $ownedWindowProcess = [uint32]0
    [NativeInput]::GetWindowThreadProcessId($ownedWindow, [ref]$ownedWindowProcess) | Out-Null
    if ($ownedWindowProcess -ne [uint32]$ExpectedRevitProcessId) { throw 'NATIVE_INTERACTIVE_WINDOW_CHANGED' }
    # Host cancellation only: no activation and no keyboard input to whichever
    # app the user focused to press Pause. Fixed Escape targets the owned Revit
    # window, while the original native result retains every committed effect.
    $down = [NativeInput]::PostMessage($ownedWindow, 0x0100, [IntPtr]0x1B, [IntPtr]::Zero)
    $up = [NativeInput]::PostMessage($ownedWindow, 0x0101, [IntPtr]0x1B, [IntPtr]::Zero)
    if (!$down -or !$up) { throw 'NATIVE_INTERACTIVE_CANCEL_POST_FAILED' }
    [pscustomobject]@{ process_id=$ExpectedRevitProcessId; escape_posted=$true; native_result_required=$true } | ConvertTo-Json -Compress
    break
  }
  "verified_revit_close" {
    if ($ExpectedRevitProcessId -le 0) {
      throw "An exact native Revit process ID is required before fixture close."
    }
    $revitProcess = Get-Process -Id $ExpectedRevitProcessId -ErrorAction Stop
    if ($revitProcess.ProcessName -ne "Revit") {
      throw "The expected fixture process is not Revit."
    }
    $foreground = [NativeInput]::GetForegroundWindow()
    if ($foreground -eq [IntPtr]::Zero) {
      throw "No foreground window is available for verified Revit close."
    }
    $foregroundProcessId = [uint32]0
    [NativeInput]::GetWindowThreadProcessId($foreground, [ref]$foregroundProcessId) | Out-Null
    if ($foregroundProcessId -ne [uint32]$ExpectedRevitProcessId) {
      throw "The foreground window does not belong to the exact native Revit process."
    }
    $titleLength = [NativeInput]::GetWindowTextLength($foreground)
    $windowTitle = New-Object System.Text.StringBuilder ($titleLength + 1)
    [NativeInput]::GetWindowText($foreground, $windowTitle, $windowTitle.Capacity) | Out-Null
    if ($windowTitle.ToString() -notmatch 'Autodesk Revit') {
      throw "The foreground Revit window title could not be verified."
    }
    Assert-ForegroundInputAllowed | Out-Null
    [System.Windows.Forms.SendKeys]::SendWait("^w")
    [PSCustomObject]@{
      status = "Close Requested Via Verified Revit UI"
      process_id = $ExpectedRevitProcessId
      window_title = $windowTitle.ToString()
      command = "Ctrl+W"
    } | ConvertTo-Json -Compress
    break
  }
  "drag" {
    $dragPoints = @(Resolve-OperatorDragPath -PathJsonBase64 $DragPathJsonBase64 -LegacyCoordinates $desktopArguments)
    Invoke-OperatorDrag -Points $dragPoints -Button $Button
    break
  }
  "wait" {
    Start-Sleep -Milliseconds $DelayMs
    break
  }
  "guard_check" {
    Get-GuardCheckPayload -PointX $X -PointY $Y | ConvertTo-Json -Compress -Depth 5
    break
  }
}
}
