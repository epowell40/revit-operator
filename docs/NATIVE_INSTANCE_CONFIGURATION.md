# Explicit native instance configuration

An opt-in native instance uses its own discovery namespace and workspace authority. This is candidate functionality until the installed, real Revit workflow is qualified. It does not reconcile or release an earlier task's unknown effects.

Set the same exact lowercase UUID in `OPERATOR_NATIVE_INSTANCE_ID` and the same explicit absolute `OPERATOR_WORKSPACE_ROOT` for the native host, backend, MCP child and Sidecar. Use a dedicated workspace and document, not another active instance's resources. Do not copy an existing grant or token into the workspace. The native host creates its normal workspace token; selected clients read only that token. An explicit `OPERATOR_TOKEN_FILE`, if used, must name that workspace's `operator_token.txt`.

Native discovery is published beneath `%LOCALAPPDATA%/RevitOperator/instances/<id>/`. The default discovery files are unchanged. Native instance authority records bind the workspace, transport URL and epoch. Selected clients reject missing or mismatched records without falling back to default discovery. Existing transport authentication, listener ownership, document scope, grant admission and unknown-effect guards remain in effect.

For ribbon launch, configure an absolute `OPERATOR_DESKTOP_LAUNCHER_PATH` pointing to the candidate's `.ps1` launcher, `OPERATOR_DESKTOP_PORT` to a dedicated port other than 3907, and `OPERATOR_BACKEND_URL` to the corresponding backend. The launcher must support native-instance identity checks. Global shortcuts and launcher discovery fallback are disabled in selected-instance mode. The dedicated backend must already be started under its matching configuration; the launcher will not auto-start a default backend for an isolated instance. Normal launch inherits the native host's product configuration.

The Sidecar's loopback-only `/api/native-instance-identity` identifies its selected instance, workspace and backend for launch validation. It does not grant model access. The dynamic supervisor checks the selected receipt and authority before requests; a changed epoch stops further dispatch.

Qualification must cover actual ribbon launch, all component identities and authority roots, a harmless UI-originated edit with readback, and unchanged protected default resources. Never reset or replay an uncertain earlier operation to qualify this lane.
