# General desktop input and optional application verification

Ordinary computer tasks use the existing desktop screenshot and input path.
They do not require a PDF, spreadsheet or word-processor API/observer. A fresh
canonical task binding and permitted runtime capability are required before
host enrollment, and canonical control is checked during input dispatch.

The default `general_desktop` policy authorizes the interactive desktop with
full-desktop screenshots. Normal supported shortcuts (including Save As, Open,
function keys and Alt+Tab) use the existing Windows key mapper. Literal text
continues to escape SendKeys syntax and convert line breaks to plain Enter.
The Operator controller remains excluded from input.

The host may set `OPERATOR_DESKTOP_INPUT_POLICY` before Sidecar startup:

```json
{"mode":"general_desktop"}
```

Optional root restrictions use real root handles and owning process IDs
obtained during trusted setup, never values submitted by a model action:

```json
{"mode":"general_desktop","allowed_roots":[{"root_handle":"0x1234","process_id":123}],"protected_roots":["0x5678"],"whole_desktop_capture":true}
```

These are input target checks, not private-window isolation. Full-desktop
capture must be explicitly enabled with restrictions; otherwise the general
capture capability is unavailable before a provider request. Alt-based
transitions and Ctrl+Tab are unavailable with restrictions because their next
target is not established. Pointer/foreground observations are rechecked after
the asynchronous control guard. Root/PID equality cannot establish an internal
document identity, active browser tab, window lifetime or atomic input. A
root exclusion alone also cannot identify every indirect focus transition.
Do not use this policy as a sandbox for unrelated protected work.

Normal owned windows (including many Open/Save dialogs) may receive input
through an allowed root when the emitter observes the same-process Windows
owner chain. This does not admit every window of that process. The chain is
bounded to eight owners, excludes controller/protected ancestors, and is
rechecked after the asynchronous task-control check before input. Missing,
cyclic, cross-process or changed ownership fails restricted targeting; an
unrestricted desktop does not require that metadata. Applications using
unowned or broker-process dialogs need separate trusted setup or a wider
authorized desktop, not a title-based fallback. Ownership does not establish
the current file, browser tab/draft, dirty state or a successful save.

```json
{"mode":"scoped"}
```

This explicitly requests a stronger enrolled adapter. Missing/expired/foreign
enrollment fails; it does not fall back to general desktop access. Optional
application persistence adapters remain separate capabilities. For example,
normal Ctrl+Shift+S can operate an application without granting a verified PDF
save receipt. A click, keyboard command, filename or enabled Save button is
not proof of persisted content or email delivery.

Neither policy changes canonical Pause, budget, unknown-effect or native Revit
admission/verification. Stop/reset and turn settlement revoke authority.
App API integrations can supplement this general path without replacing the
user-visible computer interaction when that is part of the requested task.

Current tests exercise actual server/PowerShell functions with OS spies. They
do not establish live application reliability. Qualification requires a
reviewed disposable composition and real application tests across more than
one document type; the custom observer/fixture branches remain parked.
