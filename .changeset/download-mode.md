---
'@kubb-labs/action': minor
---

Add `mode: download` to fetch a build from Kubb Studio in the workflow Studio starts after each release. The action checks the tarball's integrity, writes it to `RUNNER_TEMP`, and sets the outputs `tarball`, `package-name`, `package-version`, and `integrity`.
