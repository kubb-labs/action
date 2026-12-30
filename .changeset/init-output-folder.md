---
'@kubb-labs/action': patch
---

The init pull request no longer needs `kubb-lock.json` to leave out the generated files, so it works with Kubb 6, which does not write that file. The action now runs `kubb init --yes --output ./src/gen` and leaves out `src/gen`.
