---
'@kubb-labs/action': minor
---

Download the build Kubb Studio sends after each release. On a `workflow_dispatch` run with a `build-id` input, the action fetches that build instead of making one, checks its integrity, writes it to `RUNNER_TEMP`, and sets the outputs `build-id`, `tarball`, `package-name`, `package-version`, and `integrity`. Pull requests and runs by hand still build as before.
