# @kubb-labs/action

## 0.14.2

### Patch Changes

- f39dffb: Update the dependencies bundled into the action: undici 6.29.2, `@octokit/request` 10.0.19, `@octokit/endpoint` 11.0.6, `@octokit/graphql` 9.0.6, and json-with-bigint 3.5.14.

## 0.14.1

### Patch Changes

- d813bcd: The init pull request no longer needs `kubb-lock.json` to leave out the generated files, so it works with Kubb 6, which does not write that file. The action now runs `kubb init --yes --output ./src/gen` and leaves out `src/gen`.

## 0.14.0

### Minor Changes

- 63d6ae1: Show both install commands for a build. The pull request comment and the job log give one command for the build's version, such as `npm i https://kubb.studio/packages/@acme/api/-/api-1.2.0.tgz`, and one for the latest release of the package. A pull request preview, whose `tarball-url` is already its version URL, gets one command. The new `tarball-version-url` output holds the version URL, and `tarball-url` stays the latest one on a release. This needs a Kubb CLI that prints `versionUrl`. An older CLI shows the one command it did before.

## 0.13.0

### Minor Changes

- 17af04f: Download the build Kubb Studio sends after each release. On a `workflow_dispatch` run with a `build-id` input, the action downloads that build instead of making one, checks its integrity, and sets the outputs `tarball`, `build-id`, `package-name`, `package-version`, and `integrity`. Other runs build as before.

## 0.12.3

### Patch Changes

- 796a21e: The init pull request no longer commits the generated files or `kubb-lock.json`. It adds only the Kubb config and its dependencies. Builds publish the generated files to Kubb Studio and never commit them.

## 0.12.2

### Patch Changes

- 401b610: The action now opens the `chore: initialize Kubb` pull request when the repository has no OpenAPI file yet. Before, `kubb init` failed its first generation and the run stopped with `npx exited with 1`. The pull request now says what to fix before you merge, and its commit leaves out `node_modules`.

## 0.12.1

### Patch Changes

- dbd9494: When the action cannot install `@kubb/build`, the error now says to add it as a devDependency. A registry guard with a minimum package age, such as Safe Chain, can hide the recent versions a fresh install resolves.

## 0.12.0

### Minor Changes

- 9882238: Install `@kubb/build` when the project has none. The action installs the version that matches the project's Kubb CLI into a temporary folder and passes it to the CLI as `KUBB_BUILD_PATH`. A project no longer needs `@kubb/build` as a devDependency, given a Kubb CLI that reads `KUBB_BUILD_PATH`.

## 0.11.0

### Minor Changes

- 48dcbaa: Remove the `package-name` input: Kubb Studio names the build's package after the repository's Kubb Studio project, and the CLI no longer takes `--name`. Delete `package-name` from your workflow; the package now takes the project's name.

  Add a `bump` input (`patch`, `minor` or `major`) that the action passes as `--bump`. When both are set, `package-version` takes precedence and the action sends only `--package-version`. Any other `bump` value fails the run before it starts.

  A `package-version` must now be new and higher than the last release, so a fixed value such as `0.0.0-pr.N` fails a build outside a pull request. A pull request build ignores `package-version` and `bump` and gets a prerelease such as `1.0.29-pr.42.186`.

- eba5d89: The action no longer installs tsdown. From Kubb 5.38.0, `kubb studio build` packs the build with `@kubb/build`, which brings its own tsdown, so the repository needs none.

  - Without a local Kubb install, the `npx` fallback now runs `@kubb/cli@^5.38.0` with `@kubb/studio@^5.38.0` and `@kubb/build@^5.38.0`.
  - A repository that runs Kubb 5.37.0 or earlier needs `tsdown` in its devDependencies, or an upgrade to Kubb 5.38.0.

- 0fef107: Rename snapshot to build, to match Kubb Studio and the `kubb studio build` command. This is a breaking change with no alias for the old names.

  - Runs `kubb studio build --json` instead of `kubb studio snapshot --json`, and reads `buildIdUrl` from its output.
  - Renames the action to `Kubb build`.
  - Marks the pull request comment with `<!-- kubb-studio-build -->`. A pull request that already has a snapshot comment gets a new comment on its next run.

  ```diff
  - steps.kubb.outputs.snapshot-id
  + steps.kubb.outputs.build-id
  ```

  - To upgrade, read `build-id` instead of `snapshot-id` in your workflow, and use a Kubb CLI that has `kubb studio build`.

## 0.10.2

### Patch Changes

- 41c16b4: Read the `modified` and `deleted` file lists that Kubb Studio now sends with a snapshot. The comment text and the `files-changed` and `files-removed` outputs stay the same.

## 0.10.1

### Patch Changes

- 9ad07c6: Run Kubb 5.36.0 or later when the project has no local Kubb. This release reads the renamed runner permissions that Kubb Studio now expects.

## 0.10.0

### Minor Changes

- a003544: Make the `token` input optional. Without it, the action swaps the run's GitHub Actions ID token for a one-hour CI key at Kubb Studio, so a repository added in Studio needs no `KUBB_TOKEN` secret. The job needs the permission `id-token: write`.

## 0.9.0

### Minor Changes

- 028beae: Install the repository's dependencies from its lockfile when `package.json` lists Kubb and `node_modules` is missing, so `kubb.config.ts` can import its plugins without a separate install step. Set the new `install` input to `false` to turn the install off.

## 0.8.0

### Minor Changes

- 797d1d0: Call the Kubb Studio agent a runner, to match Kubb Studio and `kubb` 5.34.0.

  - Deletes the pull request's CI runner with `DELETE /v1/runners` when the pull request closes.
  - Runs the `npx` fallback on `@kubb/cli` and `@kubb/studio` 5.34.0.

  ```diff
  - steps.kubb.outputs.agent-url
  + steps.kubb.outputs.runner-url
  ```

  - To upgrade, read `runner-url` instead of `agent-url` in your workflow.

## 0.7.2

### Patch Changes

- 7df0393: When the project has no Kubb installed, run Kubb 5.32.0 through `npx` instead of 5.30.1.

## 0.7.1

### Patch Changes

- c164761: When the project has no Kubb installed, run Kubb 5.30.1 through `npx` instead of 5.29.0. Kubb Studio accepts Kubb 5.30.1 or later.

## 0.7.0

### Minor Changes

- 4fb0089: The snapshot comment matches `kubb generate`: a table of added, modified, and deleted files, a collapsed file list, and one GitHub alert per diagnostic when a snapshot fails.

## 0.6.6

### Patch Changes

- 66b4770: When the project has no Kubb installed, run Kubb 5.29.0 through `npx` instead of 5.28.6.

## 0.6.5

### Patch Changes

- 22a7464: Put a locked tsdown on `PATH` for `kubb studio snapshot` when the repository has none, so it needs no `tsdown` dev dependency.

  - Install it from `tools/tsdown/package-lock.json` into the runner's tool cache, without install scripts.
  - Run the `npx` fallback with `@kubb/cli` and `@kubb/studio` 5.28.6 or later, which find tsdown on `PATH`.

## 0.6.4

### Patch Changes

- 19a5306: When a pull request closes, the action deletes its CI agent through Studio's public API without asking Studio for the address: `DELETE /v1/agents` on the `KUBB_STUDIO_URL` host with `api.` in front, so `https://kubb.studio` uses `https://api.kubb.studio` and `https://dev.kubb.studio` uses `https://api.dev.kubb.studio`. A Studio on `localhost` takes it on its own origin.

## 0.6.3

### Patch Changes

- 6b5a51d: Use Kubb 5.21.2 when the action falls back to `npx`.

## 0.6.2

### Patch Changes

- 69d2749: Use Kubb 5.16.0 when the action falls back to `npx`.

## 0.6.1

### Patch Changes

- a9960c6: Use Kubb 5.15.4 when the action falls back to `npx`.

## 0.6.0

### Minor Changes

- 39da4b7: Add `package-name` and `package-version` inputs to override the snapshot's package name and version from `package.json`.

## 0.5.6

### Patch Changes

- 6963f8b: Use Kubb 5.14.0 when the action falls back to `npx`.

## 0.5.5

### Patch Changes

- 97a6e3f: Use Kubb 5.13.0 when the action falls back to `npx`.

## 0.5.4

### Patch Changes

- fe035ef: Install `tsdown` with `@kubb/cli` and `@kubb/studio` when the action falls back to `npx`. Newer `@kubb/studio` versions no longer install `tsdown`, which `kubb studio snapshot` needs.

## 0.5.3

### Patch Changes

- 3a77750: Link pull-request snapshots directly to the read-only Studio editor and expose the URL through `editor-url`.

## 0.5.2

### Patch Changes

- 7ec5cb1: Make the pull-request comment easier to read: the changes since the previous snapshot say so instead of only naming a commit, zero counts are left out, the file list summary reads "Show N files", the package link says it downloads, and dates show without the time.

## 0.5.1

### Patch Changes

- aeba8e8: Run the `npx` fallback on Kubb 5.6.1, which publishes the snapshot in one request instead of connecting an agent and polling a job. Overlapping runs of one pull request no longer end each other's session, so workflows need no `concurrency` group for the action.

## 0.5.0

### Minor Changes

- f8b077d: Delete the pull request's Kubb Studio agent when the pull request closes. Add `closed` to the
  workflow's `pull_request` types, since GitHub leaves it out by default. A failed delete only logs a
  warning. This needs a Studio release that supports `DELETE /api/agents` with a CI API key.

## 0.4.1

### Patch Changes

- 02392c8: Fix the snapshot comment telling a pull request to "Run this workflow on pushes to `main`" even when that workflow already runs there and a CI agent for `main` exists — it just has no snapshot of this package yet, such as a package newly added in the pull request. The comment now says "No snapshot of `main` for this package yet" in that case, and keeps the original wording only when no agent for the base branch has run at all.

## 0.4.0

### Minor Changes

- 122a5f5: Show what a pull request changes against its base branch, and report failed snapshots on the pull request.

  - The comment leads with **Changes against `main`**, the pull request's snapshot compared with the base branch's latest one. Run the workflow on pushes to the base branch to get one.
  - The comment links the pull request's head commit instead of the merge commit.
  - A failed snapshot replaces the comment with the error and a link to the run.

## 0.3.1

### Patch Changes

- 32baacf: Stop computing the CI agent id ourselves and let `kubb studio snapshot` detect it, and show the pull-request comment's changes since the previous snapshot when the CLI reports them (kubb-labs/kubb#4098): a summary line plus a collapsed file list (capped at 50 rows), and the new `files-added`, `files-changed`, `files-removed` outputs. With an older CLI or Studio, the comment is unchanged.

## 0.3.0

### Minor Changes

- e251edf: Run the shared `kubb studio snapshot` command instead of talking to Studio directly.

  - Delegates the agent, job, and polling logic to `kubb studio snapshot` (from `kubb-labs/kubb`), the same command any CI can run directly. This action now only owns the GitHub-specific parts: the init pull request and the snapshot comment.
  - Resolves `kubb` from the repository's own `node_modules/.bin/kubb` first, falling back to `npx --package @kubb/cli --package @kubb/studio kubb` when the repository has no local install.
  - No change to the action's inputs or outputs.

## 0.2.1

### Patch Changes

- c469466: Create snapshots through Studio's async `/api/jobs` API instead of `POST /api/snapshots`.

## 0.2.0

### Minor Changes

- bc071ce: Connect to Kubb Studio directly with `@kubb/studio`'s client instead of spawning `npx kubb studio` as a subprocess, and wait for its `studio:ready` acknowledgement before requesting a snapshot.

  The action previously spawned the CLI and waited a fixed 3 seconds before asking Studio for a snapshot, guessing at when the agent would be registered. It now connects in-process and awaits the real readiness signal (with a 15-second timeout), so the snapshot request only fires once Studio has actually registered the connection.

### Patch Changes

- 81b1f6a: Bundle `@kubb/studio` and `jiti` into the GitHub Action output so the action can run without installing runtime dependencies.

## 0.1.0

### Minor Changes

- 7976118: Implement Kubb Studio snapshot publishing from GitHub Actions.
