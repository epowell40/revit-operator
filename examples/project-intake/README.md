# Which files match Revit 2025?

Compare three synthetic metadata samples in the Open Core file checker. Use a supported [Node.js version](../../docs/LOCAL_SETUP.md), npm and Chrome or Edge. Installing dependencies requires internet access. The built page works offline without Revit, a server or an API key.

From the repository root in PowerShell, run

```powershell
npm --prefix apps/operator-backend ci
node apps/operator-backend/scripts/project-intake/build.cjs
node apps/operator-backend/scripts/project-intake/build.cjs --check
node examples/project-intake/samples.cjs
Start-Process ./apps/operator-backend/dist/project-intake/Project-intake.html
```

1. Copy the temporary folder path printed by the sample generator.
2. Set **Target Revit format** to **Revit 2025**. Click **Choose files**, paste the folder path into the file dialog and select all three files.
3. Look for **Upgrade review** on 2024, **Target year** on 2025 and **Too new** on 2026. Change the target to 2026 and check which file now matches.

![Offline comparison of three synthetic files in Edge](comparison.png)

These files contain fictional metadata from the [reader tests](../../apps/operator-backend/scripts/project-intake/desk.test.cjs). The shared fictional identity explains the related-candidate warnings. Rename a sample while keeping its extension and reload it to see that the checker uses embedded format hints.

**Use these samples only in the checker.** They carry an RVT extension for the file picker but contain no Revit model. Leave the issue confirmation unchecked, close the page and delete the generated temporary folder when done. For real projects, [review reader limits and manifest contents](../../apps/operator-backend/scripts/project-intake/README.md). A matching year alone cannot establish the correct project revision.
