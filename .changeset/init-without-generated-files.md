---
'@kubb-labs/action': patch
---

The init pull request no longer commits the generated files or `kubb-lock.json`. It adds the Kubb config and its dependencies only, like every later build, which publishes the generated files to Kubb Studio.
