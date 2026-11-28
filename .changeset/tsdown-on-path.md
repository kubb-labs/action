---
'@kubb-labs/action': patch
---

Put a locked tsdown on `PATH` for `kubb studio snapshot` when the repository has none, so it needs no `tsdown` dev dependency.

- Install it from `tools/tsdown/package-lock.json` into the runner's tool cache, without install scripts.
- Run the `npx` fallback with `@kubb/cli` and `@kubb/studio` 5.28.6 or later, which find tsdown on `PATH`.
