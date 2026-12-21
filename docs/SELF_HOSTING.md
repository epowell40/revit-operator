# Self Hosting

This page describes the runtime mode only. For a complete single-workstation installation, follow [Windows setup](LOCAL_SETUP.md). A remote deployment also needs a host-specific plan for authentication, encrypted transport, network access, updates and recovery. These flags alone do not configure those protections. Keep the workstation listeners on loopback.

Recommended mode:

```text
REVIT_OPERATOR_MODE=self_hosted
OPERATOR_HOSTED_ENABLED=false
```

Production secrets should be injected by your host environment and should never be committed.

## Hosted Features

The BIMTools hosted deployment adds managed infrastructure, authentication, updates, proprietary skills, and commercial support. Those pieces are intentionally separate from the public core.

The public core should stay usable in local or self-hosted mode without depending on `operator.bimtools.com`, AWS-specific deployment scripts, customer data, or private billing/licensing code.
