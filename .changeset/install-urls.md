---
'@kubb-labs/action': minor
---

Show both install commands for a build. The pull request comment and the job log give one command for the build's version, such as `npm i https://kubb.studio/packages/@acme/api/-/api-1.2.0.tgz`, and one for the latest release of the package. A pull request preview, whose `tarball-url` is already its version URL, gets one command. The new `tarball-version-url` output holds the version URL, and `tarball-url` stays the latest one on a release. This needs a Kubb CLI that prints `versionUrl`. An older CLI shows the one command it did before.
