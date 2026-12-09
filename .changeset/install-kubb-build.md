---
'@kubb-labs/action': minor
---

Install `@kubb/build` when the project has none. The action installs the version that matches the project's Kubb CLI into a temporary folder and passes it to the CLI as `KUBB_BUILD_PATH`. A project no longer needs `@kubb/build` as a devDependency, given a Kubb CLI that reads `KUBB_BUILD_PATH`.
