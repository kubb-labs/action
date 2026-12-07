---
'@kubb-labs/action': major
---

Call the Kubb Studio agent a runner, to match Kubb Studio and `kubb` 5.34.0.

- Deletes the pull request's CI runner with `DELETE /v1/runners` when the pull request closes.
- Runs the `npx` fallback on `@kubb/cli` and `@kubb/studio` 5.34.0.

```diff
- steps.kubb.outputs.agent-url
+ steps.kubb.outputs.runner-url
```

- To upgrade, read `runner-url` instead of `agent-url` in your workflow.
