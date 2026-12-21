# Revit Operator

Revit Operator connects AI agents to Autodesk Revit. Architects, engineers and BIM developers can inspect a model, automate edits and check the results through the Revit interface. Developers can also [connect Codex, Claude Code or another MCP client](docs/EXTERNAL_AGENT_HARNESS.md) to the same bridge.

**[Watch a source install and live model check (1:26)](https://bimtools.com/revit-operator-open-core-install)** · [Windows setup](docs/LOCAL_SETUP.md) · [Try the file checker without Revit](examples/project-intake/) · [Examples](examples/)

[![Watch Open Core setup from GitHub download to a read-only question in Revit](https://bimtools.com/media/product/open-core-install-poster.jpg)](https://bimtools.com/revit-operator-open-core-install)

## Run Open Core on Windows

Open Core builds from source on Windows. You need Revit 2023–2027, Node.js LTS
22.23.4+ or 24.22.1+, and the .NET SDK (8+ for Revit 2023–2026, 10+ for
Revit 2027). The first build requires internet access. OpenAI bills your API
key separately from a ChatGPT subscription. No BIMTools account is required.

1. [Download the source ZIP](https://github.com/epowell40/revit-operator/archive/refs/heads/main.zip), extract it into a permanent, short folder and close Revit.
2. Run **Setup-OpenCore.cmd**, enter your OpenAI API key in the private
   **OpenCore.settings.txt** file, then save and close it.
3. Use **Start-OpenCore.cmd** each time. Open a disposable model and choose
   **RevitOperator → Operator**. Revit 2023–2025 open a separate window.
   Revit 2026–2027 use a docked pane by default.

4. Ask **“What model and view are open? Do not change or save anything.”** Compare the answer with the Revit title bar and Project Browser.

Use a non-sensitive project. Model requests can send prompts and project context to the provider. Review [storage settings](docs/PROVIDER_DATA_POLICY.md) before using project data.

Keep the extracted folder in place. For installation details and how to
restore a previous registration, see [the Windows setup guide](docs/LOCAL_SETUP.md).

A new agent uses GPT-6.3 Astra at Balanced effort by default. See
[model selection, task checks and API costs](docs/ASTRA_AND_BENCHMARK_EFFICIENCY.md)
for configuration and comparison guidance.

Try a [one-room design exercise](docs/ONE_ROOM_PILOT.md) to check incoming
files, sketch a coordinated office, compare drawing sheets or study a cold-water
branch. The [file checker](apps/operator-backend/scripts/project-intake/README.md)
runs locally in a browser without opening Revit.

## What ships in this repository?

| Component | Open Core | BIMTools hosted service |
| --- | --- | --- |
| Revit interface, bridge and API tools | Build from source | Uses the core |
| Backend | Local or self-managed | Managed infrastructure and authentication |
| Extensions | MCP server, prompts and sample skills | Additional proprietary skills |
| Distribution | Source setup and manual updates | Managed updates and account services |

See the [public and hosted feature split](docs/PUBLIC_PRIVATE_BOUNDARY.md) and [source versions and validation](docs/RELEASING.md).

## Local development

Setup uses these settings for local operation.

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

## Development and testing without Revit

From a fresh checkout with the Node.js LTS version above, start with the MCP server. Its test command builds it first.

```powershell
npm --prefix apps/mcp-server ci
npm --prefix apps/mcp-server test
```

For the backend suite, prepare both sibling projects as [public CI](.github/workflows/ci.yml) does. This sequence also works independently of the MCP steps above.

```powershell
npm --prefix apps/mcp-server ci
npm --prefix apps/mcp-server run build
npm --prefix apps/operator-desktop ci
npm --prefix apps/operator-backend ci
npm --prefix apps/operator-backend run build
npm --prefix apps/operator-backend test
npm --prefix apps/operator-backend run check:repo
```

### Additional maintainer checks

From the repository root in PowerShell 7, after the builds above, run

```powershell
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

## License

The public core is licensed under the GNU Affero General Public License v3.0 or later.

BIMTools may offer separate commercial licenses for proprietary embedding, redistribution, hosted/commercial services, or closed-source integrations that do not want AGPL obligations.

## Custom Skills

Public sample skills belong under `skills/`. Machine-local private skills should live outside the repo, for example under `%LOCALAPPDATA%\RevitOperator\Skills\`.

## Maintenance and contributions

[Eli (@epowell40)](https://github.com/epowell40) maintains the public core with assistance from Codex. [Report a bug or suggest an improvement](https://github.com/epowell40/revit-operator/issues/new/choose) or [report a security issue privately](SECURITY.md).

During the migration phase, BIMTools welcomes bug reports, documentation suggestions, and issue discussion. Substantial external code contributions are paused until the contributor licensing process is finalized. See [CONTRIBUTING.md](CONTRIBUTING.md).
