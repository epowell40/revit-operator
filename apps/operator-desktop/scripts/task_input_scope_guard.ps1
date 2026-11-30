# Mandatory for ordinary actor input. Native placement/cancellation retain their
# separately admitted exact-process guard. No title/PID fallback grants scope.
function Assert-OperatorNativeInputAuthority {
 if($ExpectedRevitProcessId -le 0 -or $env:OPERATOR_INPUT_SCOPE_NATIVE_OWNED -ne '1'){throw 'OPERATOR_INPUT_SCOPE_NATIVE_AUTHORITY_REQUIRED'}
 Assert-OperatorInputRunning
}
function Assert-OperatorInputScopeInvocation {
 # Screenshot requires the same authenticated task lease. Native placement
 # authority alone never grants capture of the interactive desktop.
 if($Action -eq 'screenshot' -and $ExpectedRevitProcessId -gt 0){throw 'OPERATOR_INPUT_SCOPE_CAPTURE_ADAPTER_REQUIRED'}
 if($ExpectedRevitProcessId -gt 0){
  if($env:OPERATOR_INPUT_SCOPE_NATIVE_OWNED -ne '1'){throw 'OPERATOR_INPUT_SCOPE_NATIVE_AUTHORITY_REQUIRED'}
  # Cancellation is a host-only fixed Escape path; it must remain usable after
  # Stop. It retains its original process/operation checks and actual outcome.
  if($Action -ne 'cancel_native_placement'){Assert-OperatorNativeInputAuthority}
  return
 }
 if($Action -in @('screenshot','move','click','double_click','scroll','type','keypress','drag','wait')){
  if(!$env:OPERATOR_INPUT_SCOPE_PIPE -or !$env:OPERATOR_INPUT_SCOPE_LEASE -or !$env:OPERATOR_INPUT_SCOPE_SECRET -or !$env:OPERATOR_INPUT_SCOPE_BINDING -or !$env:OPERATOR_INPUT_SCOPE_REVISION){
   throw 'OPERATOR_INPUT_SCOPE_ENROLLMENT_REQUIRED'
  }
 }
}
function Assert-OperatorTaskInputScope {
 param([string]$Target,[object]$Window,[Nullable[int]]$PointX,[Nullable[int]]$PointY)
 if($ExpectedRevitProcessId -gt 0){
  Assert-OperatorNativeInputAuthority
  return
 }
 if(!$env:OPERATOR_INPUT_SCOPE_PIPE -or !$env:OPERATOR_INPUT_SCOPE_LEASE -or !$env:OPERATOR_INPUT_SCOPE_SECRET -or !$env:OPERATOR_INPUT_SCOPE_BINDING -or !$env:OPERATOR_INPUT_SCOPE_REVISION){
  throw 'OPERATOR_INPUT_SCOPE_ENROLLMENT_REQUIRED'
 }
 if(!$script:OperatorScopePipe){
  $script:OperatorScopePipe=[IO.Pipes.NamedPipeClientStream]::new('.', $env:OPERATOR_INPUT_SCOPE_PIPE,[IO.Pipes.PipeDirection]::InOut,[IO.Pipes.PipeOptions]::Asynchronous)
  $script:OperatorScopePipe.Connect(2000)
  $script:OperatorScopeReader=[IO.StreamReader]::new($script:OperatorScopePipe,[Text.UTF8Encoding]::new($false),$false,4096,$true)
  $script:OperatorScopeWriter=[IO.StreamWriter]::new($script:OperatorScopePipe,[Text.UTF8Encoding]::new($false),4096,$true)
  $script:OperatorScopeWriter.AutoFlush=$true
  $script:OperatorScopeSequence=0
 }
 $script:OperatorScopeSequence++
 $request=@{lease_id=$env:OPERATOR_INPUT_SCOPE_LEASE;secret=$env:OPERATOR_INPUT_SCOPE_SECRET;sequence=$script:OperatorScopeSequence;action=$Action;
  binding=([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:OPERATOR_INPUT_SCOPE_BINDING))|ConvertFrom-Json);
  scope_revision=[int]$env:OPERATOR_INPUT_SCOPE_REVISION;
  observation=@{target=$Target;window=$Window;x=$PointX;y=$PointY}}
 $script:OperatorScopeWriter.WriteLine(($request|ConvertTo-Json -Compress -Depth 8))
 $read=$script:OperatorScopeReader.ReadLineAsync()
 # A decision includes fresh canonical control reads before AND after target
 # authorization. Slow local I/O must not turn a valid decision into a two-
 # second pipe failure. Await that SAME request (never retry input), bounded
 # to ten seconds, while checking the existing Pause/Stop signal every 50ms.
 # Point/foreground identity is independently rechecked after this returns.
 $scopeWait=[Diagnostics.Stopwatch]::StartNew()
 while(!$read.IsCompleted){
  Assert-OperatorInputRunning
  if($scopeWait.ElapsedMilliseconds -ge 10000){throw 'OPERATOR_INPUT_SCOPE_TIMEOUT'}
  $read.Wait(50) | Out-Null
 }
 Assert-OperatorInputRunning
 $line=$read.Result
 if(!$line -or $line.Length -gt 4096){throw 'OPERATOR_INPUT_SCOPE_UNAVAILABLE'}
 $reply=$line|ConvertFrom-Json
 if($reply.lease_id -ne $env:OPERATOR_INPUT_SCOPE_LEASE -or $reply.sequence -ne $script:OperatorScopeSequence -or $reply.scope_revision -ne [int]$env:OPERATOR_INPUT_SCOPE_REVISION -or $reply.allowed -ne $true){
  throw 'OPERATOR_INPUT_SCOPE_DENIED'
 }
}
$script:OperatorScopePipe=$null
