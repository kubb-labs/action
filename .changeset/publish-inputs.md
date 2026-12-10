---
'@kubb-labs/action': minor
---

Add the `publish` and `published-url` inputs. The action passes them to `kubb studio build --publish --published-url`, so the build goes to your own npm registry, S3, or GCS bucket with your own credentials, and Kubb Studio records only where it went. The new `published-url` output holds that link, and the pull-request comment links to it.
