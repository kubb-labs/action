<div align="center">
  <a href="https://kubb.dev" target="_blank" rel="noopener noreferrer">
    <img src="https://kubb.dev/og.png" alt="Kubb banner">
  </a>
</div>

> [!IMPORTANT]
> **We are looking for maintainers.** Want to help shape Kubb? Email [kubb@kubb.dev](mailto:kubb@kubb.dev) or chat with us on [Discord](https://discord.gg/shfBFeczrm).

# Kubb GitHub Action

The Kubb GitHub Action generates a package snapshot from CI and publishes it to Kubb Studio. It
reuses one CI agent per pull request, updates one pull-request comment, and skips fork pull
requests because their secrets are unavailable.

It runs `kubb studio snapshot`, the same command any CI can run directly (GitLab, Bitbucket,
Jenkins, and others). This action handles the GitHub-specific parts: opening an init pull request
when a repository has no `kubb.config.ts` yet, posting the snapshot as a pull-request comment, and
providing tsdown. When the repository has no `tsdown` of its own, the action installs the version
`tools/tsdown/package-lock.json` locks into the runner's tool cache, without install scripts, and
puts it on `PATH` for the snapshot build.

```yaml
name: Kubb snapshot

on:
  pull_request:
    # `closed` deletes the pull request's Studio agent. GitHub leaves it out by default.
    types: [opened, synchronize, reopened, closed]
  # Snapshots of main are what pull requests compare with.
  push:
    branches: [main]

permissions:
  contents: write
  pull-requests: write

jobs:
  snapshot:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: kubb-labs/action@v0
        with:
          token: ${{ secrets.KUBB_TOKEN }}
```

The repository needs `KUBB_TOKEN` in Actions secrets: an organization CI API key, sent as
`x-api-key`. Set `KUBB_STUDIO_URL` only for a self-hosted Studio deployment; the default is
`https://kubb.studio`.

When a pull request closes, the action deletes its CI agent through Studio's public API: `DELETE /v1/agents` on
the `KUBB_STUDIO_URL` host with `api.` in front, such as `https://api.kubb.studio` for `https://kubb.studio` and
`https://api.dev.kubb.studio` for `https://dev.kubb.studio`.

The snapshot takes its package name and version from `package.json`. Set `package-name` or
`package-version` to override them, for example to tag each pull request's snapshot:

```yaml
- uses: kubb-labs/action@v0
  with:
    token: ${{ secrets.KUBB_TOKEN }}
    package-version: 0.0.0-pr.${{ github.event.pull_request.number }}
```

To let the action open the init pull request, turn on Allow GitHub Actions to create and approve
pull requests under Settings > Actions > General.

The pull-request comment links to the generated package and its read-only Studio editor, so reviewers
can inspect files, comment on lines, and preview `docs.html` after the runner exits. The `editor-url`
output exposes the same link. Below the install line it
shows what changed in the generated files, each with a collapsed file list:

| Section                                 | Compared with                                         | Needs                                            |
| --------------------------------------- | ----------------------------------------------------- | ------------------------------------------------ |
| **Changes against `main`**              | The latest snapshot of the pull request's base branch | The workflow running on pushes to that branch    |
| **Changes since the previous snapshot** | The previous snapshot on the same pull request        | Nothing: the first push reports a first snapshot |

When a pull request closes, the action deletes its Studio agent. If that fails, it logs a warning
and Studio's idle cleanup removes the agent later.

Snapshots expire after a week, so add a `schedule` trigger if the base branch can go a week
without a push. When a snapshot fails, the comment shows the error and links the run. See the
[Kubb Studio guide](https://kubb.dev/docs/5.x/integrations/studio) and the
[GitHub Actions guide](https://kubb.dev/docs/5.x/integrations/github-actions).
