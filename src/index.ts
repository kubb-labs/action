import * as core from '@actions/core'
import { context } from '@actions/github'
import { delimiter, resolve } from 'node:path'
import Module from 'node:module'
import { fileURLToPath } from 'node:url'
import { initConfig, updateComment, updateFailureComment } from './utils/github.js'
import { type Bump, type Publish, exchangeIdToken, parseFailureDiagnostics, releaseRunner, runBuild, studioUrl } from './utils/cli.js'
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

/** The `publish` and `published-url` inputs, or undefined when both are empty. Throws when only one is set. */
function publishInput(): Publish | undefined {
  const command = core.getInput('publish')
  const url = core.getInput('published-url')
  if (!command && !url) return undefined
  if (!command || !url) throw new Error('Set publish and published-url together: Kubb Studio records where the publish command put the build')

  return { command, url }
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

/**
 * The build Kubb Studio sent this run: the `build-id` input of a `workflow_dispatch` run, which Studio starts after
 * each release. Undefined for any other run, which builds.
 */
function sentBuildId(): string | undefined {
  if (context.eventName !== 'workflow_dispatch') return undefined
  const buildId: unknown = context.payload.inputs?.['build-id']

  return typeof buildId === 'string' && buildId ? buildId : undefined
}

/**
 * Fetches the build Studio sent and checks it, so the next steps can publish it to npm, copy it to S3, or open a pull
 * request.
 */
async function download(buildId: string): Promise<void> {
  const build = await downloadBuild({ token: await ciToken(), buildId })
  core.info(['Build downloaded', `  Package: ${build.name}@${build.version}`, `  Tarball: ${build.tarball}`].join('\n'))

  core.setOutput('build-id', buildId)
  core.setOutput('tarball', build.tarball)
  core.setOutput('package-name', build.name)
  core.setOutput('package-version', build.version)
  core.setOutput('integrity', build.integrity)
}

export async function run(): Promise<void> {
  const buildId = sentBuildId()
  if (buildId) return download(buildId)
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
  const publish = publishInput()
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
        publish,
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
      ...(build.publishedUrl
        ? [`  Published: ${build.publishedUrl}`]
        : [`  Version: ${build.versionUrl ?? build.url}`, ...(build.versionUrl && build.versionUrl !== build.url ? [`  Latest: ${build.url}`] : [])]),
      `  Runner: ${build.runnerUrl}`,
      `  Expires: ${build.expiresAt}`,
    ].join('\n'),
  )

  core.setOutput('build-id', build.id)
  core.setOutput('package-name', build.name)
  core.setOutput('package-version', build.version)
  core.setOutput('tarball-url', build.url)
  if (build.versionUrl) core.setOutput('tarball-version-url', build.versionUrl)
  if (build.publishedUrl) core.setOutput('published-url', build.publishedUrl)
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
