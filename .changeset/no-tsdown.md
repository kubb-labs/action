---
'@kubb-labs/action': minor
---

The action no longer installs tsdown. From Kubb 5.38.0, `kubb studio build` packs the build with `@kubb/build`, which brings its own tsdown, so the repository needs none.

- Without a local Kubb install, the `npx` fallback now runs `@kubb/cli@^5.38.0` with `@kubb/studio@^5.38.0` and `@kubb/build@^5.38.0`.
- A repository that runs Kubb 5.37.0 or earlier needs `tsdown` in its devDependencies, or an upgrade to Kubb 5.38.0.
