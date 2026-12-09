---
'@kubb-labs/action': patch
---

When the action cannot install `@kubb/build`, the error now says to add it as a devDependency. A registry guard with a minimum package age, such as Safe Chain, can hide the recent versions a fresh install resolves.
