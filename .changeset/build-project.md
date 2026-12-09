---
'@kubb-labs/action': minor
---

Remove the `package-name` input: Kubb Studio names the build's package after the project of the repository, and the CLI no longer takes `--name`. Add a `bump` input (`patch`, `minor` or `major`) that the action passes as `--bump`. `package-version` still wins over it.
