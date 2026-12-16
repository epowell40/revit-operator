# Local project intake

Use this optional page to compare architectural project files and a project template before setup. It prepares a request for the `project_intake` design study. It cannot create, open in Revit, upgrade, save, link or modify a model.

## Build the local page

From `apps/operator-backend` in a trusted checkout with its locked development dependencies installed, run

```powershell
node scripts/project-intake/build.cjs
node scripts/project-intake/build.cjs --check
```

Open `dist/project-intake/Project-intake.html` directly in a current desktop Chrome or Edge browser. The page needs no server or network access. The build uses the backend's TypeScript dependency and writes a sibling `build.json` with the compiler version, normalized input hashes and output hash. The check compares both generated files with a fresh in-memory build. It establishes reproducibility against the checkout. It cannot authenticate a downloaded page.

## Review the source

1. Choose the intended Revit **file format**. The comparison menu spans 2018–2027. Open Core setup separately supports 2023–2027. Check the add-in, installation and actual files for your target.
2. Choose stable local copies of up to 16 individual `.rvt` and `.rte` files, each at most 400 MiB. Remove unsupported or unreadable entries. When several backgrounds are related, compare them against the coordinator's issue record. Matching names, dates or model identities do not prove which revision is intended. Remove indistinguishable copies and add only the intended file.
3. Choose one architectural reference. If templates are present, choose one or explicitly skip it. Verify its approved issue even if the format year matches. An older file requires separate upgrade review on a copy. Newer files cannot be selected. Skipping a template leaves setup unresolved.
4. Enter a non-sensitive architecture revision code, confirm the issue and prepare the manifest. Only the selected files are hashed in full. Reselect files if they changed on disk. The page cannot observe later changes or verify that the issue is current.
5. Inspect the JSON. If authorized, paste **only the manifest** into Operator and request `operator_design_study` with `project_intake` for preliminary review. The study sees only the chosen files. It cannot resolve competing revisions, verify the original bytes, approve a change or establish host readiness.

The manifest shares aliases, the revision code, format hints, byte counts, central-path presence and SHA-256 fingerprints. Fingerprints can identify content. Keep the optional private file key local. It contains original file names and modification dates. Clearing the page leaves saved files and clipboard history under your control.

## Limits and regression checks

The reader extracts a preliminary `BasicFileInfo` hint from a restricted subset of compound documents. Each probe reads at most 1 MiB in 512 requests, with a 32 KiB stream limit. Extended DIFAT, unsupported layouts and missing or conflicting format fields stay unknown. Even a file under the size limit may need a separate native check. Filenames and build strings cannot supply a missing format year. A recorded central path is a reason to check worksharing separately.

After the normal backend build, run the isolated synthetic regression suite from `apps/operator-backend` with

```powershell
node scripts/run-tests.mjs dist/test/project_intake_desk.test.js
```

The suite uses in-memory synthetic compound documents and a minimal DOM substitute. It verifies intake behavior, the actual study schema, hashing and inline content policies. These checks do not certify Revit compatibility or browser behavior for any year.
