---
'@kubb-labs/action': minor
---

Remove the `package-name` input: Kubb Studio names the build's package after the repository's Kubb Studio project, and the CLI no longer takes `--name`. Delete `package-name` from your workflow; the package now takes the project's name.

Add a `bump` input (`patch`, `minor` or `major`) that the action passes as `--bump`. When both are set, `package-version` takes precedence and the action sends only `--package-version`. Any other `bump` value fails the run before it starts.

A `package-version` must now be new and higher than the last release, so a fixed value such as `0.0.0-pr.N` fails a build outside a pull request. A pull request build ignores `package-version` and `bump` and gets a prerelease such as `1.0.29-pr.42.186`.
