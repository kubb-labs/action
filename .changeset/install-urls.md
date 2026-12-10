---
'@kubb-labs/action': minor
---

Show both install commands for a build. The pull request comment and the job log give one command for the build's version, such as `npm i https://kubb.studio/packages/@acme/api/-/api-1.2.0.tgz`, and one for the latest build of the package. The new `tarball-version-url` output holds the version URL, and `tarball-url` stays the latest one. This needs a Kubb CLI that prints `versionUrl`. An older CLI shows the one command it did before.
