---
'@kubb-labs/action': minor
---

Download the build Kubb Studio sends after each release. On a `workflow_dispatch` run with a `build-id` input, the action downloads that build instead of making one, checks its integrity, and sets the outputs `tarball`, `build-id`, `package-name`, `package-version`, and `integrity`. Other runs build as before.
