---
'@kubb-labs/action': patch
---

The action now opens the `chore: initialize Kubb` pull request when the repository has no OpenAPI file yet. Before, `kubb init` failed its first generation and the run stopped with `npx exited with 1`. The pull request now says what to fix before you merge, and its commit leaves out `node_modules`.
