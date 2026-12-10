<div align="center">
  <a href="https://kubb.dev" target="_blank" rel="noopener noreferrer">
    <img src="https://kubb.dev/og.png" alt="Kubb banner">
  </a>
</div>

> [!IMPORTANT]
> **We are looking for maintainers.** Want to help shape Kubb? Email [kubb@kubb.dev](mailto:kubb@kubb.dev) or chat with us on [Discord](https://discord.gg/shfBFeczrm).

# Kubb GitHub Action

The Kubb GitHub Action generates a package build from CI and publishes it to Kubb Studio. It
reuses one CI runner per pull request, updates one pull-request comment, and skips fork pull
requests because their secrets are unavailable.

It runs `kubb studio build`, the same command any CI can run directly (GitLab, Bitbucket,
Jenkins, and others). This action handles the GitHub-specific parts: opening an init pull request
when a repository has no `kubb.config.ts` yet, installing the repository's dependencies, and posting
the build as a pull-request comment. The repository needs no tsdown: with Kubb 5.38.0 or later,
`kubb studio build` packs the build with `@kubb/build`, which brings its own. When the repository has no `@kubb/build`, the action installs the one that matches
its Kubb version, so the repository needs Kubb 5.40.0 or later or its own `@kubb/build`. If that
install fails, for example behind a registry guard with a minimum package age, add `@kubb/build` as a devDependency.

```yaml
name: Kubb build

on:
  pull_request:
    # `closed` deletes the pull request's Studio runner. GitHub leaves it out by default.
    types: [opened, synchronize, reopened, closed]
  # Builds of main are what pull requests compare with.
  push:
    branches: [main]

permissions:
  contents: write
  pull-requests: write
  # Lets the run prove to Kubb Studio which repository it is, in place of a KUBB_TOKEN secret.
  id-token: write

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: kubb-labs/action@v0
```

The workflow needs no secret once the repository is added in Kubb Studio, under Settings, Integrations, GitHub.
Each run asks GitHub for an ID token and swaps it at Studio for a CI key that lives one hour and publishes
builds for this repository only.

Studio trusts one workflow file per repository, `.github/workflows/kubb.yml` when Studio opened the setup pull
request. After you rename the file or move the action to another workflow, change the trusted workflow on the same
page, or the run is refused.

To use a CI API key instead, add `KUBB_TOKEN` to the Actions secrets and pass it as `token`. The job then needs no
`id-token: write`:

```yaml
- uses: kubb-labs/action@v0
  with:
    token: ${{ secrets.KUBB_TOKEN }}
```

Set `KUBB_STUDIO_URL` only for a self-hosted Studio deployment; the default is `https://kubb.studio`.

When a pull request closes, the action deletes its CI runner through Studio's public API: `DELETE /v1/runners` on
the `KUBB_STUDIO_URL` host with `api.` in front, such as `https://api.kubb.studio` for `https://kubb.studio` and
`https://api.dev.kubb.studio` for `https://dev.kubb.studio`.

Kubb Studio names the build's package after the repository's Kubb Studio project. The version comes from
`package-version`, then `bump`, then `version` in `package.json`, then a patch bump of the last release, or `1.0.0`
for the first one. A version that already exists, or is not higher than the last release, fails the build. A project
with date versions ignores `package.json`, takes the next `YYYY.MMDD.N` instead, and refuses `bump`.

A pull request build ignores `package-version` and `bump`, and gets a prerelease of the next release, such as
`1.0.29-pr.42.186` for build 186 of pull request 42.

```yaml
- uses: kubb-labs/action@v0
  with:
    bump: minor
```

To let the action open the init pull request, turn on Allow GitHub Actions to create and approve
pull requests under Settings > Actions > General.

The init pull request sets `input` to the first `openapi*` or `swagger*` file in the repository, or to
`./openapi.yaml` when it finds none. Without that file the pull request still opens, with a warning to
add the file or change `input` before you merge.

The init pull request adds the Kubb config, `package.json` and the package manager's lockfile. It leaves out
`kubb-lock.json` and the generated files. Builds never commit generated files: each build publishes them to Kubb Studio.

The pull-request comment links to the generated package and its read-only Studio editor, so reviewers
can inspect files, comment on lines, and preview `docs.html` after the runner exits. The `editor-url`
output exposes the same link. Below the install line it
shows what changed in the generated files, each with a collapsed file list:

| Section                              | Compared with                                      | Needs                                         |
| ------------------------------------ | -------------------------------------------------- | --------------------------------------------- |
| **Changes against `main`**           | The latest build of the pull request's base branch | The workflow running on pushes to that branch |
| **Changes since the previous build** | The previous build on the same pull request        | Nothing: the first push reports a first build |

When a pull request closes, the action deletes its Studio runner. If that fails, it logs a warning
and Studio's idle cleanup removes the runner later.

Builds expire after a week, so add a `schedule` trigger if the base branch can go a week
without a push. When a build fails, the comment shows the error and links the run. See the
[Kubb Studio guide](https://kubb.dev/docs/5.x/integrations/studio) and the
[GitHub Actions guide](https://kubb.dev/docs/5.x/integrations/github-actions).

## Where builds go

A build goes to one of two places:

- **Kubb Studio**, the default. Studio stores the package, and you install it from Studio. Studio can also send each
  release to your workflow, so you [publish it yourself](#send-release-builds-to-a-workflow).
- **Your own registry or bucket**, with the `publish` and `published-url` inputs. Your command pushes the package to
  npm, S3, or Google Cloud Storage with your own credentials, and Studio records only
  [where it went](#publish-to-your-own-registry).

## Publish to your own registry

Set `publish` to the command that pushes the build, and `published-url` to where it lands. Kubb Studio reserves the
version and records only the version, integrity, and URL. It never receives the package or your credentials. This
needs Kubb CLI 5.41.0 or later.

```yaml
- uses: kubb-labs/action@v0
  id: kubb
  with:
    publish: npm publish "$KUBB_TARBALL" --provenance
    published-url: https://www.npmjs.com/package/{name}/v/{version}
  env:
    NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

The command runs in a shell with `KUBB_TARBALL`, `KUBB_PACKAGE_NAME`, `KUBB_PACKAGE_VERSION`, and `KUBB_INTEGRITY` in
its environment. Read values from those variables, not from `${{ }}` expressions, so they are never pasted into the
command. `{name}` and `{version}` in `published-url` are filled in, and the `published-url` output holds the result,
in place of `tarball-url` and `tarball-version-url`. The pull-request comment links to that URL instead of printing an
install command.

## Send release builds to a workflow

Kubb Studio can start this workflow after each release build, when the project has **Send releases to GitHub** on.
Add the optional inputs below to `workflow_dispatch`. On a run with a `build-id`, the action downloads that build
instead of making one, and the next steps publish it. A run by hand without one still publishes a release.

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, closed]
  workflow_dispatch:
    inputs:
      build-id:
        required: false
      version:
        required: false
      package-name:
        required: false

permissions:
  contents: write
  pull-requests: write
  # The action and npm provenance both prove the run with its ID token.
  id-token: write

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
      - uses: kubb-labs/action@v0
        id: kubb
      - if: inputs.build-id != ''
        uses: actions/setup-node@v5
        with:
          node-version: 24
          registry-url: https://registry.npmjs.org
      - if: inputs.build-id != ''
        run: npm publish "$TARBALL" --provenance
        env:
          TARBALL: ${{ steps.kubb.outputs.tarball }}
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}
```

The action fails if the tarball's SHA-512 does not match. It writes the file to `RUNNER_TEMP` and sets the outputs
`tarball`, `build-id`, `package-name`, `package-version`, and `integrity`.
[Download release builds](https://kubb.dev/docs/5.x/integrations/github-actions#download-release-builds) has templates for npm,
S3, and pull requests.

## Dependencies

`kubb.config.ts` imports its plugins, such as `@kubb/plugin-ts`, so they must be installed. The
action installs them from the closest lockfile, up to the repository root, when both are true:

- `dependencies` or `devDependencies` lists `kubb` or an `@kubb/*` package, in the `package.json` of
  `working-directory` or the one next to the lockfile.
- `node_modules` is missing.

| Lockfile                                   | Command                                       |
| ------------------------------------------ | --------------------------------------------- |
| `package-lock.json`, `npm-shrinkwrap.json` | `npm ci --no-audit --no-fund`                 |
| `pnpm-lock.yaml`                           | `pnpm install --frozen-lockfile`              |
| `yarn.lock` with a `__metadata` entry      | `yarn install --immutable` (Yarn 2 and later) |
| `yarn.lock` without one                    | `yarn install --frozen-lockfile` (Yarn 1)     |
| `bun.lock`, `bun.lockb`                    | `bun install --frozen-lockfile`               |

When a folder holds several lockfiles, the action picks the one for the manager that
`packageManager` in `package.json` names. After the install, the action runs the `kubb` the
lockfile pins, including one a workspace hoists to its root.

- The action takes pnpm, Yarn, and Bun from `PATH`, where a setup step such as `pnpm/action-setup`
  puts them. When `packageManager` names pnpm or Yarn and it isn't on `PATH`, the action runs
  `corepack enable` for that manager. The shim stays for later steps.
- Yarn 2 and later need `nodeLinker: node-modules` in `.yarnrc.yml`, because Kubb does not load
  plugins through Plug'n'Play.

> [!WARNING]
> Install scripts run as the same user as the action. The action removes `INPUT_*` variables, such
> as `token` and `github-token`, and the `ACTIONS_*` token and URL variables from their
> environment, but they get the rest, such as a `GITHUB_TOKEN` set in `env:`. Keep secrets out of
> the job's `env:`.
>
> An earlier install step does not protect the ID token. With `id-token: write` on the job, every
> `run` step can ask GitHub for an ID token and swap it for the repository's key. If you don't
> trust your dependencies' install scripts, let the action install, or install in a separate job
> without `id-token: write`.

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
packages they install. The pnpm or Yarn release that corepack downloads is not checked. To check
it too, install pnpm or Yarn with a setup step instead. Install Safe Chain in a step before the
action, then verify the shim of each package manager the action runs: npm, which installs `@kubb/build`
when the repository has none, npx for the fallback when there is no local `kubb`, and the one your lockfile uses. Safe Chain shims each manager separately, so a working npm shim does not mean the
pnpm one works. With pnpm or Yarn, install it with a setup step before this check.

```yaml
- uses: actions/checkout@v5
- uses: pnpm/action-setup@v4
- name: Install Safe Chain
  run: |
    curl -fsSL https://github.com/AikidoSec/safe-chain/releases/download/1.5.20/install-safe-chain.sh -o /tmp/install-safe-chain.sh
    echo "0ad25efe15d1fa56105157a454d647223e78eb0c53d1f85e3d10afcd722e7bfd  /tmp/install-safe-chain.sh" | sha256sum -c -
    sh /tmp/install-safe-chain.sh --ci
- name: Verify Safe Chain
  # Each line fails unless that manager's shim reports success. Keep npm, and add the manager your
  # lockfile uses, such as pnpm.
  run: |
    npm safe-chain-verify | grep -F 'OK: Safe-chain works!'
    # Check that npx is the shim before running it, or npx would fetch a registry package.
    test "$(command -v npx)" = "$(dirname "$(command -v npm)")/npx"
    npx safe-chain-verify | grep -F 'OK: Safe-chain works!'
    pnpm safe-chain-verify | grep -F 'OK: Safe-chain works!'
- uses: kubb-labs/action@v0
  with:
    token: ${{ secrets.KUBB_TOKEN }}
```
