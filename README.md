# Revit Operator

This repository contains the open-source core of Revit Operator. BIMTools also maintains a hosted/commercial deployment with managed infrastructure, authentication, updates, and proprietary skills. The open-source core is designed to run locally or in a self-hosted environment.

## Local Mode

For Windows/Revit 2023–2027, download and extract this repository, then double-click
**Setup-OpenCore.cmd**. It builds and registers the public add-in, opens
**OpenCore.settings.txt** for your OpenAI API key, and provides **Start-OpenCore.cmd**
for everyday use. Node.js 22.23.4+ (or supported newer LTS) and the .NET SDK are
prerequisites. See [the step-by-step installation guide](docs/LOCAL_SETUP.md).

The public source distribution uses the in-Revit pane. The newer Desktop client
is part of the separately distributed BIMTools workstation package. No BIMTools
account is required for Open Core.

A new agent uses GPT-6.3 Astra at Balanced effort by default. See
[model selection, task checks and API costs](docs/ASTRA_AND_BENCHMARK_EFFICIENCY.md)
for configuration and comparison guidance.

Use local mode for development and self-host testing:

```text
REVIT_OPERATOR_MODE=local
OPERATOR_API_BASE_URL=http://127.0.0.1:7007
OPERATOR_HOSTED_ENABLED=false
```

Setup configures local mode automatically. Developers can instead use
`apps/operator-backend/.env.local`; a root `.env` is not loaded by the backend.
Do not commit real `.env` files or `OpenCore.settings.txt`.

See [docs/LOCAL_SETUP.md](docs/LOCAL_SETUP.md) for the current local setup notes and [docs/SELF_HOSTING.md](docs/SELF_HOSTING.md) for self-hosting guidance.

Development is local-first: use local checkpoint commits and local Revit/runtime
validation, then make one consolidated push for one PR/CI release checkpoint.
See [docs/LOCAL_DEVELOPMENT_WORKFLOW.md](docs/LOCAL_DEVELOPMENT_WORKFLOW.md).

To use the Revit bridge from Codex, Claude Code, or another MCP-compatible agent without the Operator pane, see [docs/EXTERNAL_AGENT_HARNESS.md](docs/EXTERNAL_AGENT_HARNESS.md). The public helper generates host configuration, diagnoses the live bridge, and can issue deliberately bounded pane-free write grants.

The backend harness also persists bounded failed-then-successful schema repairs and supports evidence-based tool quarantine without deleting registry history; see [docs/TOOL_CONTRACT_MEMORY_AND_QUARANTINE.md](docs/TOOL_CONTRACT_MEMORY_AND_QUARANTINE.md).

For a complete non-destructive validation-lane matrix across the live tool registry, see [docs/WRITE_PROBE_PLANNING.md](docs/WRITE_PROBE_PLANNING.md).

## Validation

From the repository root, run the backend build and test suite with:

```powershell
npm --prefix apps/operator-backend run build
npm --prefix apps/operator-backend test
./scripts/run_release_frontier_gate.ps1
./scripts/check_backend_module_size.ps1
```

The release-frontier gate selects cross-process regressions by historical
first-bad-transition family and enforces shared contract ownership. It is the
pre-live diagnostic gate; it does not replace the complete private integration
release gate or a real Revit UI test.

On a Windows development machine with Revit installed, compile against all installed supported API versions with:

```powershell
./scripts/deploy/check_revit_version_compatibility.ps1
```

Use `-SkipMissing` when intentionally validating a workstation that does not have every supported Revit version installed.

The module-size check applies a 1,200-line default to new TypeScript modules and fixed, documented non-growth ceilings to legacy exceptions.

## Repository Status

This repository now carries the first source migration from the private development repo: the local backend, Revit add-in bridge, MCP bridge, prompts, sample skills, and native redline/spatial placement tooling. Private hosted deployment, admin, customer, billing, and production auth pieces remain in `revit-operator-private`.

See [docs/PUBLIC_PRIVATE_BOUNDARY.md](docs/PUBLIC_PRIVATE_BOUNDARY.md) for the working split.

## License

The public core is licensed under the GNU Affero General Public License v3.0 or later.

BIMTools may offer separate commercial licenses for proprietary embedding, redistribution, hosted/commercial services, or closed-source integrations that do not want AGPL obligations.

## Custom Skills

Public sample skills belong under `skills/`. Machine-local private skills should live outside the repo, for example under `%LOCALAPPDATA%\RevitOperator\Skills\`.

## Hosted BIMTools Mode

Hosted/commercial deployment code, production config, billing/license gates, customer data, private skills, and deployment automation belong in `revit-operator-private`, not this repo.

## Contributions

During the migration phase, BIMTools welcomes bug reports, documentation suggestions, and issue discussion. Substantial external code contributions are paused until the contributor licensing process is finalized. See [CONTRIBUTING.md](CONTRIBUTING.md).
