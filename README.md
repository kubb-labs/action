<div align="center">
  <a href="https://kubb.dev" target="_blank" rel="noopener noreferrer">
    <img src="https://kubb.dev/og.png" alt="Kubb banner">
  </a>
</div>

> [!IMPORTANT]
> **We are looking for maintainers.** Want to help shape Kubb? Email [kubb@kubb.dev](mailto:kubb@kubb.dev) or chat with us on [Discord](https://discord.gg/shfBFeczrm).

# Kubb GitHub Action

The Kubb GitHub Action generates a package snapshot from CI and publishes it to Kubb Studio. It
reuses one CI runner per pull request, updates one pull-request comment, and skips fork pull
requests because their secrets are unavailable.

It runs `kubb studio snapshot`, the same command any CI can run directly (GitLab, Bitbucket,
Jenkins, and others). This action handles the GitHub-specific parts: opening an init pull request
when a repository has no `kubb.config.ts` yet, installing the repository's dependencies, posting
the snapshot as a pull-request comment, and providing tsdown when the repository has none.

```yaml
name: Kubb snapshot

on:
  pull_request:
    # `closed` deletes the pull request's Studio runner. GitHub leaves it out by default.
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

When a pull request closes, the action deletes its CI runner through Studio's public API: `DELETE /v1/runners` on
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

When a pull request closes, the action deletes its Studio runner. If that fails, it logs a warning
and Studio's idle cleanup removes the runner later.

Snapshots expire after a week, so add a `schedule` trigger if the base branch can go a week
without a push. When a snapshot fails, the comment shows the error and links the run. See the
[Kubb Studio guide](https://kubb.dev/docs/5.x/integrations/studio) and the
[GitHub Actions guide](https://kubb.dev/docs/5.x/integrations/github-actions).

## Dependencies

`kubb.config.ts` imports its plugins, such as `@kubb/plugin-ts`, so they must be installed. When
`dependencies` or `devDependencies` in `package.json` in `working-directory`, or in the one next to
the lockfile, lists `kubb` or an `@kubb/*` package and `node_modules` is missing, the action installs from the closest lockfile, up to the
repository root:

| Lockfile                                   | Command                                                                                                                             |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| `package-lock.json`, `npm-shrinkwrap.json` | `npm ci --no-audit --no-fund`                                                                                                       |
| `pnpm-lock.yaml`                           | `pnpm install --frozen-lockfile`                                                                                                    |
| `yarn.lock`                                | `yarn install --immutable` when `yarn.lock` has a `__metadata` entry (Yarn 2 and later), otherwise `yarn install --frozen-lockfile` |
| `bun.lock`, `bun.lockb`                    | `bun install --frozen-lockfile`                                                                                                     |

When one folder holds several lockfiles, the action uses the one `packageManager` in `package.json`
names. The install uses the versions the lockfile pins, and the action then runs that `kubb`, also
when a workspace hoists it to the root.

- The action takes pnpm, Yarn, and Bun from `PATH`, where a setup step such as `pnpm/action-setup`
  puts them. When `packageManager` names pnpm or Yarn and it isn't on `PATH`, the action runs
  `corepack enable` for that manager, and its shim stays for later steps.
- Yarn 2 and later need `nodeLinker: node-modules` in `.yarnrc.yml`, because Kubb does not load
  plugins through Plug'n'Play.
- Install scripts don't get `INPUT_*` variables, such as `token` and `github-token`, or `ACTIONS_*`
  token and URL variables. They do get the rest of the step's environment, such as a `GITHUB_TOKEN`
  set in `env:`, and they run as the same user as the action. Install in an earlier step if you
  don't trust them, and keep secrets out of the job's `env:`.

If an earlier step already installed dependencies, the action skips the install. For faster runs,
install them yourself with a cache. This example is for npm. With pnpm, Yarn, or Bun, use that
manager's setup step and install command instead:

```yaml
- uses: actions/checkout@v5
- uses: actions/setup-node@v5
  with:
    node-version: 24
    cache: npm
- run: npm ci
- uses: kubb-labs/action@v0
  with:
    token: ${{ secrets.KUBB_TOKEN }}
```

Set `install: false` to turn the install off. Without a lockfile, the action stops and asks you to
commit one or to install dependencies in an earlier step.

### Supply-chain protection

The action runs `npm`, `npx`, `pnpm`, `yarn`, and `bun` by name from `PATH`, so a malware scanner
that shims them, such as [Aikido Safe Chain](https://github.com/AikidoSec/safe-chain), checks the
packages they install. The pnpm or Yarn release that corepack downloads is not checked, so install
it with a pinned setup step if you need that covered. Install Safe Chain in a step before the action, then verify it:

```yaml
- uses: actions/checkout@v5
- name: Install Safe Chain
  run: |
    curl -fsSL https://github.com/AikidoSec/safe-chain/releases/download/1.5.20/install-safe-chain.sh -o /tmp/install-safe-chain.sh
    echo "0ad25efe15d1fa56105157a454d647223e78eb0c53d1f85e3d10afcd722e7bfd  /tmp/install-safe-chain.sh" | sha256sum -c -
    sh /tmp/install-safe-chain.sh --ci
- name: Verify Safe Chain
  # Fails when the shims are not active, so the action never installs unchecked.
  run: npm safe-chain-verify
- uses: kubb-labs/action@v0
  with:
    token: ${{ secrets.KUBB_TOKEN }}
```
