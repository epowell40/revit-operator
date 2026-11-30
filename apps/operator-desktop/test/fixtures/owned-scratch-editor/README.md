# Owned scratch observer fixture

This is a minimal test application, not a replacement PDF editor or a production
adapter. Build does not launch it. Automated `node --test` suites use fake child
streams and do not call the Windows observation APIs.

The application exposes only inherited-stdio `observe` and `capture` commands.
It has no network listener, attach-by-PID/window route, input, save, send, file
open, or document mutation RPC. Its two visible buttons replace the scratch
document or recreate its own window for a separately coordinated lifecycle test.
Document and handle events are evidence from this cooperative fixture only.

The native source reads its process creation time, its own window/editor
identities, foreground/focus and point ownership. A foreign handle is compared
only; its title/process/UI tree/pixels are not inspected. Capture uses
`PrintWindow(PW_CLIENTONLY)` on the owned root and is labeled rendered preview,
never physical visibility proof. Handle/document replacement or channel loss
invalidates the original enrollment; it never automatically enrolls a replacement.

The host checks all four sealed app payload hashes before launching that exact
child. It removes .NET startup/profiler injection environment variables, binds
the inherited channel to the launched PID and launch ID, and verifies subsequent
OS/lifecycle identities. This is not protection against hostile same-user code
modifying memory or a binary between verification and execution. Such a threat
requires a stronger OS trust boundary; do not represent these checks as one.

The fixture adapter allows only the owned editor region. It refuses clipboard
shortcuts, context-menu clicks, other applications, save/send and implicit new
window enrollment. Each new input action requires a fresh capture. Within an
action, foreground/point/lifetime/layout checks repeat for tokens and segments.
Unexpected edits before the action invalidate the capture. Edits during the
action are not attributed atomically to the actor; exclusive scratch UI custody
and independent readback are required. Observation-to-input races remain possible.

## Offline build and tests

Use an installed .NET 9 SDK. Runtime framework is pinned to 9.0.8 with roll-forward
disabled. `NuGet.Config` has no sources and this project has no package references.
Pass an isolated intermediate/output directory, not an installed product directory:

```text
dotnet build OwnedScratchEditor.csproj -c Release --configfile NuGet.Config -p:UseSharedCompilation=false -p:BaseIntermediateOutputPath=<scratch-obj>/ --output <scratch-build>/
node --test --test-concurrency=2 apps/operator-desktop/test/owned_scratch_observer.test.mjs
```

## Separate unpaid live gate (not run by build/tests)

After explicit exclusive scratch UI coordination, the host driver is:

```text
node apps/operator-desktop/test/run_owned_scratch_ui.mjs --approved-owned-scratch-ui <sealed-build-manifest.json> <new-evidence-directory>
```

The driver launches only this new scratch app, captures an owned rendered preview,
types fixed synthetic multiline text through the actual server/PowerShell input
path, checks the actual editor text digest, tests refusal of a point inside its
toolbar but outside its editor, revokes its host-fixture scope and checks that no
further input child is started. It closes only its own app by EOF on its inherited
host channel. A failed check stops the sequence; there is no retry, alternate input
path, external-window activation or forced process kill. Success requires a confirmed
zero exit without signal and host-resource release. After at most three seconds,
the driver destroys only the retained child's three stdio streams and unreferences
its child handle. An unexited child is explicitly failed/unresolved and requires
separately coordinated exact-child cleanup; there is no PID-kill fallback. Startup
failure uses the same cleanup. This bounds host waiting, not Windows termination.

The output directory must not exist and its parent must already exist. Atomic
nonrecursive directory creation happens before launch; preview and receipt files
use exclusive creation. Reuse is rejected without overwriting prior evidence.

This driver does not test a canonical Assignment, real Operator Pause, external
applications, mail delivery or an end-to-end task. Its JSON is test evidence, not an
authoritative task journal. Independent physical UI inspection and actual
New-document/window-recreation/closed-child observations remain separate gates.
Do not launch while another actor owns the desktop. Stop on any platform refusal
or unexpected security/authentication prompt; no workaround is part of the test.
