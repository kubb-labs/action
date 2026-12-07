---
'@kubb-labs/action': minor
---

Install the repository's dependencies from its lockfile when `package.json` lists Kubb and `node_modules` is missing, so `kubb.config.ts` can import its plugins without a separate install step. Set the new `install` input to `false` to turn the install off.
