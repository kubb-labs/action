---
'@kubb-labs/action': patch
---

The init pull request no longer commits the generated files or `kubb-lock.json`. It adds only the Kubb config and its dependencies. Builds publish the generated files to Kubb Studio and never commit them.
