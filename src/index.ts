import * as core from '@actions/core'
import { context } from '@actions/github'
import { delimiter, resolve } from 'node:path'
import Module from 'node:module'
import { fileURLToPath } from 'node:url'
import { initConfig, updateComment, updateFailureComment } from './utils/github.js'
import { exchangeIdToken, parseFailureDiagnostics, releaseRunner, runSnapshot, studioUrl } from './utils/cli.js'
import { installDependencies } from './utils/install.js'
import { CommandError } from './utils/process.js'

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

export async function run(): Promise<void> {
  if (context.payload.pull_request?.head?.repo?.fork) {
    core.info('Skipping Kubb snapshot: GitHub gives fork pull requests neither repository secrets nor an ID token.')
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
    core.info('Kubb configuration needs to merge before snapshot generation can run.')
    return
  }
  const snapshot = await (async () => {
    // After initConfig: it switches branches and commits with `git add -A`, which must not pick up node_modules.
    if (core.getBooleanInput('install')) await installDependencies(process.cwd())
    return core.group('Kubb Studio snapshot', () =>
      runSnapshot({
        workingDirectory: process.cwd(),
        config,
        token: apiKey,
        packageName: core.getInput('package-name') || undefined,
        packageVersion: core.getInput('package-version') || undefined,
      }),
    )
  })().catch(async (error: unknown) => {
    const message = (error instanceof Error ? error.message : String(error)).replaceAll(apiKey, '***')
    // A `--json` run prints its diagnostics on stdout when it fails. The key is redacted from them too.
    const diagnostics = error instanceof CommandError ? parseFailureDiagnostics(error.stdout.replaceAll(apiKey, '***')) : undefined
    // Best effort: a failed comment must not hide the snapshot failure itself.
    await updateFailureComment(message, githubToken, diagnostics).catch((commentError: unknown) =>
      core.warning(`Could not report the failure on the pull request: ${String(commentError)}`),
    )
    throw error
  })

  core.info(
    [
      'Snapshot published',
      `  Package: ${snapshot.name ?? '(unnamed)'}@${snapshot.version ?? '0.0.0'}`,
      `  Tarball: ${snapshot.url}`,
      `  Runner: ${snapshot.runnerUrl}`,
      `  Expires: ${snapshot.expiresAt}`,
    ].join('\n'),
  )

  core.setOutput('snapshot-id', snapshot.id)
  core.setOutput('package-name', snapshot.name)
  core.setOutput('package-version', snapshot.version)
  core.setOutput('tarball-url', snapshot.url)
  core.setOutput('integrity', snapshot.integrity)
  core.setOutput('runner-url', snapshot.runnerUrl)
  core.setOutput('editor-url', snapshot.editorUrl)
  core.setOutput('files-added', String(snapshot.changes?.added.length ?? 0))
  core.setOutput('files-changed', String(snapshot.changes?.modified.length ?? 0))
  core.setOutput('files-removed', String(snapshot.changes?.deleted.length ?? 0))
  await updateComment(snapshot, githubToken)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  run().catch((error: unknown) => core.setFailed(error instanceof Error ? error.message : String(error)))
}
