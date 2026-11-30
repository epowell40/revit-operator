# Read-only Windows PDF observer

**Offline source review only.** The proposed custom-observer live interval has been
revoked. Do not run `--read-once`, `--approved-read-only-pdf-survey`, direct Win32/UIA
probes, or an alternative helper for desktop inspection. Any further actual desktop
observation/control must use supported Computer Use APIs under coordinated custody.
The source and offline tests are retained; they are not desktop qualification.

This is an uninstalled capability-survey component, not task input ownership,
save proof, or an application adapter ready for an Operator run. It has no input,
annotation, save, capture, app-launch or pattern Invoke/SetValue API. The existing
scope and canonical persistence implementation is unchanged.

## What is read

A separately approved coordinator setup selects one exact root HWND and pinned
editor executable. `ProcessId` is an optional expected PID, not a global process
search result. The reader resolves that root's owner using read-only Win32 calls,
retains only that process, verifies executable path
and SHA256, process start ticks and root/owner PID before and after the traversal.
It repeats root/owner-thread and process-start checks before starting UI Automation
at `AutomationElement.FromHandle`; never at the desktop. A supplied expected PID
must match before the process is opened. `OwnerResolution` distinguishes
`expected_pid_verified` from `resolved_at_reader_start`. Resolving the PID at startup
does not establish prior process/window lifetime ownership. Same-process, same-thread
HWND reuse between observations cannot be ruled out atomically by these checks.
It enumerates actual supported pattern/property IDs and reads advertised string
properties. Different provider-process IDs refuse before reading their text. This
may conservatively refuse a legitimate WebView child; no process-family widening
is implemented. Root/PID/start-time agreement is not document lifetime authority.

Bounds: 256 nodes, depth12, 128 patterns/properties per node, 4096 characters per
field, 16384 total characters and a 3000ms internal deadline. A synchronous UIA
call can exceed that deadline; the driver imposes a separate 5000ms child deadline.
UIA exceptions, observed structure/property changes, identity mismatch or bounds
return unavailable with no partial nodes. Property-change notifications require
fresh reads; no complete event stream or detectable event-loss guarantee is claimed.
Subscription failure/reader timeout is unavailable. `EventContinuity` explicitly
does not establish lifetime proof, even when a snapshot is observed.

Unavailable snapshots retain sanitized visited/queued node, deepest-observed and
text-character counts plus the specific failed bound. They retain no partial tree,
text or path proof. The previous CUA tree had indices above400; raw UIA counts are
not equivalent. A tree-limit refusal is an observer coverage limit, not evidence
the editor lacks document capabilities. No automatic limit increase/retry is allowed.

Only fixed known control labels are retained verbatim. Other text is SHA256/length
with no raw value. The expected synthetic path can be marked present, but is not
printed and is not interpreted as an active-document fact: recents may contain it.
This first report deliberately does not infer dirty state, save completion or
document epoch. Save enabled on the clean surveyed editor is not dirty evidence.

## Driver and cleanup

`../run_pdf_observation.mjs` checks four sealed payload hashes, the pinned target
executable and synthetic source hash, and requires a new absent evidence directory.
It accepts only a bounded, exact-schema sanitized report matching selected root,
PID and executable hash, with a nonempty consistent tree. It rejects extra raw
fields and inconsistent path flags. It cannot create an input enrollment.

The reader is a console helper launched hidden; it opens no application/window and
never activates the selected editor. It receives one selection over stdin and exits.
Normal zero exit is required for an observed receipt. On timeout/error after spawn,
the driver ends stdin then makes at most one termination request using ONLY its
retained newly spawned observer ChildProcess. It never targets the selected PDF
process, searches processes or kills by an externally supplied PID. It waits another
1000ms for close. Failed termination/unresolved exit produces a failed receipt and
releases driver streams/handles; no retry or clean-custody claim. This exact-helper
fallback must be included in the later coordinated survey interval approval.

## Offline tests

`PdfObserver.exe --offline-tests` executes only fake ISurface/INode objects; the
branch occurs before WindowsSurface construction. It tests actual core traversal,
limits, event invalidation, redaction and failure reporting, with zero OS reads.
`node --test test/pdf_observation_driver.test.mjs` executes the actual JS driver
with fake ChildProcess/stream/filesystem boundaries. It includes actual source
API-audit checks. Neither command launches the live observation entry point.

Compiled WindowsSurface has these OS observation boundaries: IsWindow, GetAncestor,
GetWindowThreadProcessId, retained Process handle/start-time/MainModule, File.OpenRead
for executable hashing; rooted UIA FromHandle/Current/RawViewWalker/property and
pattern enumeration, subtree change subscription/removal. These real boundaries
have been compiled but have not been executed in this checkpoint. Core fake tests
do not qualify UIA provider behavior or Windows cleanup.

## Withdrawn survey proposal (retained history, not authorization)

The following previously proposed sequence is withdrawn and must not be executed:

1. Verify pinned Node22.23.4 and .NET Desktop runtime9.0.8, exact sealed source/four
   payload files, and pinned Open PDF Studio2026.39.0 hash. Use a fresh approved
   synthetic PDF copy only. Normal Computer Use setup must first verify the editor
   contains only that clean synthetic tab; stop for unrelated/dirty/unknown content.
2. Obtain a fresh selected actual root HWND through supported setup, not the old
   survey ID or a model argument. Do not require global executable-process uniqueness
   or query every matching process. Write selection JSON with exact `RootHandle` (hex),
   optional `ProcessId` (omit/null if not independently pinned), `ExecutablePath`, `ExecutableSha256`, `ExpectedPdfPath` and
   `ExpectedPdfSha256`. Selection is coordinator read-only setup, never production
   ownership or input authority. The driver verifies target/source against the seal.
3. From operator-desktop, run exactly once:

   ```powershell
   & $node observers/run_pdf_observation.mjs --approved-read-only-pdf-survey $manifest $selection $newOutputDirectory
   ```

4. Preserve the receipt on any refusal, timeout or uncertain cleanup; no alternate
   stack/retry or schema inference. Coordinator may normally close only the known
   clean synthetic tab under that interval. The observer does not close any app/tab.

No provider, browser/mail, Revit, current candidate/runtime or held resource action
is part of this command. An observed report is only a bounded read-only snapshot.

The initial coordinator preflight used global executable-name/path uniqueness and
refused before any observer invocation. Its actual count was lost; absent vs multiple
matches remains unknown. The corrected startup has no global enumeration. Typed
sanitized identity refusals distinguish invalid root, unavailable owner/metadata,
expected-PID mismatch, path/hash failure, exited/changed process and changed root
association. No UIA callback runs after a failed identity check. Offline fake-OS
tests exercise the same RootIdentity.Start ordering used by WindowsSurface.Open.
