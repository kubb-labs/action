---
'@kubb-labs/action': minor
---

Rename snapshot to build, to match Kubb Studio and the `kubb studio build` command. This is a breaking change with no alias for the old names.

- Runs `kubb studio build --json` instead of `kubb studio snapshot --json`, and reads `buildIdUrl` from its output.
- Renames the action to `Kubb build`.
- Marks the pull request comment with `<!-- kubb-studio-build -->`. A pull request that already has a snapshot comment gets a new comment on its next run.

```diff
- steps.kubb.outputs.snapshot-id
+ steps.kubb.outputs.build-id
```

- To upgrade, read `build-id` instead of `snapshot-id` in your workflow, and use a Kubb CLI that has `kubb studio build`.
