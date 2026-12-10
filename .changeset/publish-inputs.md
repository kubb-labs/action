---
'@kubb-labs/action': minor
---

Add the `publish` and `published-url` inputs. With both set, the action passes them to `kubb studio build --publish --published-url`, so the build goes to your own npm registry, S3, or GCS bucket with your own credentials, and Kubb Studio records only where it went. The `published-url` output then replaces `tarball-url` and `tarball-version-url`, and the pull-request comment links to it. The action checks its inputs with zod and fails before it builds when only one of the two is set.
