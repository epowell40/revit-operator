# Choosing a source version

The [main ZIP](https://github.com/epowell40/revit-operator/archive/refs/heads/main.zip) follows development. To reproduce a specific version, open its commit on GitHub, choose **Browse files**, then **Code → Download ZIP**.

## Recorded installation

The [installation walkthrough](https://bimtools.com/revit-operator-open-core-install) used [e3384567](https://github.com/epowell40/revit-operator/commit/e3384567fbc4039bbeff8ff59dbbd75606fc9343), Revit 2024.3, Node.js 22.23.4 and .NET SDK 9.0.304. The returned document and view matched the unsaved sample project. The video skips the build wait and keeps key entry off camera. Follow the [setup guide](LOCAL_SETUP.md) for current prerequisites.

## Source preview checklist

A source preview is a named snapshot people can build themselves. Before tagging one, the maintainer should

1. Record the exact commit and [PR checks](https://github.com/epowell40/revit-operator/actions/workflows/ci.yml). Review failures and skipped jobs.
2. Extract the public source into a clean folder and follow the instructions without a private checkout. Record Windows, Revit, Node.js and SDK versions.
3. Verify startup and a read-only document and view query in a disposable project. Close without saving and verify the stop and restore steps.
4. Include the commit, checks, changes, known issues, tested combinations, installation and rollback instructions in the [release notes](https://github.com/epowell40/revit-operator/releases). Identify untested versions.

Installed-Revit package checks run separately on demand. A passing PR alone cannot establish live UI compatibility across Revit versions. Hosted deployment has its own release process.
