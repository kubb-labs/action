import * as core from '@actions/core'
import { context } from '@actions/github'
import { delimiter, resolve } from 'node:path'
import Module from 'node:module'
import { fileURLToPath } from 'node:url'
import { initConfig, updateComment, updateFailureComment } from './utils/github.js'
import { type Bump, exchangeIdToken, parseFailureDiagnostics, releaseRunner, runBuild, studioUrl } from './utils/cli.js'
import { downloadBuild } from './utils/download.js'
import { installDependencies } from './utils/install.js'
import { CommandError } from './utils/process.js'

function isBump(value: string): value is Bump {
  return value === 'patch' || value === 'minor' || value === 'major'
}

/** The `bump` input, or undefined when it is empty. Throws for any other value, before the run asks for a key or installs. */
function bumpInput(): Bump | undefined {
  const bump = core.getInput('bump')
  if (!bump) return undefined
  if (!isBump(bump)) throw new Error(`bump must be patch, minor or major, got ${bump}`)

  return bump
}

/**
 * The CI key of the run: the `token` input, or without one, a one-hour key Studio gives in exchange for the run's
 * GitHub Actions ID token. The ID token names Studio as its audience, so no other service accepts it.
 */
async function ciToken(): Promise<string> {
  const input = core.getInput('token')
  const token =
    input ||
    (await exchangeIdToken(
      await core.getIDToken(new URL(studioUrl).origin).catch((error: unknown) => {
        throw new Error(
          `Set the token input, or give the job the permission id-token: write so Kubb Studio can identify this repository. ${error instanceof Error ? error.message : String(error)}`,
        )
      }),
    ))
  core.setSecret(token)

  return token
}

/** The `mode` input: `build` by default. Throws for any other value, before the run asks for a key. */
function modeInput(): 'build' | 'download' {
  const mode = core.getInput('mode') || 'build'
  if (mode !== 'build' && mode !== 'download') throw new Error(`mode must be build or download, got ${mode}`)

  return mode
}

/**
 * Download mode: fetch the build Studio sent to this workflow and check it, so the next steps can publish it to npm,
 * copy it to S3, or open a pull request.
 */
async function download(): Promise<void> {
  const buildId = core.getInput('build-id')
  if (!buildId) throw new Error('Set the build-id input in download mode, such as build-id: ${{ inputs.build-id }}')

  const build = await downloadBuild({ token: await ciToken(), buildId })
  core.info(['Build downloaded', `  Package: ${build.name}@${build.version}`, `  Tarball: ${build.tarball}`].join('\n'))

  core.setOutput('tarball', build.tarball)
  core.setOutput('package-name', build.name)
  core.setOutput('package-version', build.version)
  core.setOutput('integrity', build.integrity)
}

export async function run(): Promise<void> {
  if (modeInput() === 'download') return download()
  if (context.payload.pull_request?.head?.repo?.fork) {
    core.info('Skipping Kubb build: GitHub gives fork pull requests neither repository secrets nor an ID token.')
    return
  }
  if (context.payload.action === 'closed' && context.payload.pull_request) {
    const prNumber = context.payload.pull_request.number
    // Best effort: a failed cleanup must not fail the closed pull request's workflow. The nightly
    // idle cleanup in Studio removes the runner later anyway.
    await ciToken()
      .then((apiKey) => releaseRunner({ token: apiKey, prNumber }))
      .then((deleted) => core.info(deleted ? 'Deleted the Kubb Studio runner of this pull request.' : 'No Kubb Studio runner to delete for this pull request.'))
      .catch((error: unknown) => core.warning(`Could not delete the Kubb Studio runner: ${String(error)}`))
    return
  }
  const bump = bumpInput()
  process.chdir(resolve(process.cwd(), core.getInput('working-directory') || '.'))
  const config = resolve(process.cwd(), core.getInput('config') || 'kubb.config.ts')
  // `kubb` resolves from the target repository's own node_modules first (see resolveKubbBinary),
  // so this also fixes up resolution for that spawned process, the same way it always has for
  // the config Studio loads in-process.
  process.env.NODE_PATH = [process.env.NODE_PATH, resolve(process.cwd(), 'node_modules')].filter(Boolean).join(delimiter)
  ;(Module as typeof Module & { _initPaths(): void })._initPaths()
  const apiKey = await ciToken()
  const githubToken = core.getInput('github-token') || process.env.GITHUB_TOKEN || ''
  if (await initConfig(githubToken, config)) {
    core.info('Kubb configuration needs to merge before build generation can run.')
    return
  }
  const build = await (async () => {
    // After initConfig: it switches branches and commits with `git add -A`, which must not pick up node_modules.
    if (core.getBooleanInput('install')) await installDependencies(process.cwd())
    return core.group('Kubb Studio build', () =>
      runBuild({
        workingDirectory: process.cwd(),
        config,
        token: apiKey,
        packageVersion: core.getInput('package-version') || undefined,
        bump,
      }),
    )
  })().catch(async (error: unknown) => {
    const message = (error instanceof Error ? error.message : String(error)).replaceAll(apiKey, '***')
    // A `--json` run prints its diagnostics on stdout when it fails. The key is redacted from them too.
    const diagnostics = error instanceof CommandError ? parseFailureDiagnostics(error.stdout.replaceAll(apiKey, '***')) : undefined
    // Best effort: a failed comment must not hide the build failure itself.
    await updateFailureComment(message, githubToken, diagnostics).catch((commentError: unknown) =>
      core.warning(`Could not report the failure on the pull request: ${String(commentError)}`),
    )
    throw error
  })

  core.info(
    [
      'Build published',
      `  Package: ${build.name ?? '(unnamed)'}@${build.version ?? '0.0.0'}`,
      `  Tarball: ${build.url}`,
      `  Runner: ${build.runnerUrl}`,
      `  Expires: ${build.expiresAt}`,
    ].join('\n'),
  )

  core.setOutput('build-id', build.id)
  core.setOutput('package-name', build.name)
  core.setOutput('package-version', build.version)
  core.setOutput('tarball-url', build.url)
  core.setOutput('integrity', build.integrity)
  core.setOutput('runner-url', build.runnerUrl)
  core.setOutput('editor-url', build.editorUrl)
  core.setOutput('files-added', String(build.changes?.added.length ?? 0))
  core.setOutput('files-changed', String(build.changes?.modified.length ?? 0))
  core.setOutput('files-removed', String(build.changes?.deleted.length ?? 0))
  await updateComment(build, githubToken)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  run().catch((error: unknown) => core.setFailed(error instanceof Error ? error.message : String(error)))
}
