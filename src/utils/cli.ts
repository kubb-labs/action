import { hash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import type { Bump } from './inputs.js'
import { findLockfile } from './install.js'
import { captureCommand, runCommand } from './process.js'

const hostedStudioUrl = 'https://kubb.studio'

function studioUrlOf(env: Record<string, string | undefined>): string {
  return (env.KUBB_STUDIO_URL ?? hostedStudioUrl).replace(/\/$/, '')
}

export const studioUrl = studioUrlOf(process.env)

/** How a generated file differs, in the words `kubb generate` prints. */
export type FileStatus = 'added' | 'modified' | 'deleted'

/**
 * How generated files differ from an earlier build. `base` is `null` when there is none.
 */
export type BuildChanges = {
  base: { id: string; version: string | null; commit?: string; createdAt: string } | null
  added: Array<string>
  modified: Array<string>
  deleted: Array<string>
}

/**
 * `BuildChanges` against the pull request's base branch. `baseFound` tells apart the two reasons
 * `base` can be `null`: `false` when no CI runner is registered for the branch yet (the workflow has
 * never run there), `true` when that runner exists but has no build of this package to compare with.
 */
export type BranchBuildChanges = BuildChanges & { branch: string; baseFound: boolean }

/**
 * Package view `kubb studio build --json` prints, absolute and ready to use.
 */
/**
 * A Kubb diagnostic as `kubb studio build --json` prints it when the run fails: its code, the catalog's title, cause,
 * and fix, where in the spec, and the docs link.
 */
export type BuildDiagnostic = {
  code: string
  severity: string
  message: string
  title?: string
  cause?: string
  help?: string
  plugin?: string
  location?: { pointer?: string; ref?: string; file?: string; line?: number; column?: number }
  docsUrl?: string
}

/**
 * The diagnostics a failed `--json` run printed on stdout, or undefined when it printed none, as a CLI older than
 * that output does. The output is the CLI's, so each one is checked before the comment uses it.
 */
export function parseFailureDiagnostics(stdout: string): Array<BuildDiagnostic> | undefined {
  const line = stdout.trim().split('\n').at(-1)
  if (!line?.startsWith('{')) return undefined
  try {
    const parsed = JSON.parse(line) as { status?: unknown; diagnostics?: unknown }
    if (parsed.status !== 'failed' || !Array.isArray(parsed.diagnostics)) return undefined
    const diagnostics = parsed.diagnostics.filter(
      (diagnostic): diagnostic is BuildDiagnostic =>
        typeof diagnostic === 'object' && diagnostic !== null && typeof diagnostic.code === 'string' && typeof diagnostic.message === 'string',
    )
    return diagnostics.length ? diagnostics : undefined
  } catch {
    return undefined
  }
}

/** The `publish` and `published-url` inputs. */
export type Publish = { command: string; url: string }

type BuildBase = {
  id: string
  name: string | null
  version: string | null
  integrity: string | null
  buildIdUrl: string
  expiresAt: string
  runnerUrl: string
  editorUrl: string
  /**
   * Absent when the CLI or Studio predates it, like the one below.
   */
  changes?: BuildChanges
  /** Against the pull request's base branch. */
  branchChanges?: BranchBuildChanges
}

/** A build Kubb Studio stores. */
type StudioBuild = BuildBase & {
  /** Installs the latest build of the package. */
  url: string
  /** Installs this version of the package. Absent when the CLI predates it, or the build has no name or version. */
  versionUrl?: string
  publishedUrl?: undefined
}

/** A build the `publish` command pushed to your own registry or bucket. Studio records only where it went. */
type PublishedBuild = BuildBase & {
  /** The same link as `publishedUrl`. */
  url: string
  versionUrl?: undefined
  publishedUrl: string
}

export type BuildDetails = StudioBuild | PublishedBuild

/** A build as `kubb studio build --json` prints it: an older CLI sends no `editorUrl`. Distributes over the union. */
type CliBuild<T> = T extends unknown ? Omit<T, 'editorUrl'> & { editorUrl?: string } : never

/**
 * Where to run `kubb` from: the target repository's own install when it has one, since that is
 * the Kubb version its config and plugins are built against. In a workspace that hoists `kubb`,
 * that install sits next to the lockfile. Falls back to `npx`, so a repository
 * with no local `@kubb/cli` still works. A local CLI without `@kubb/build` next to it gets one from {@link installBuildPackage}. `@kubb/studio` is an optional peer of `@kubb/cli`, and the CLI loads
 * `@kubb/build` at run time, so the `npx` fallback names all three. `@kubb/build` brings the tsdown the build compiles with.
 */
export function resolveKubbBinary(workingDirectory: string): { command: string; args: Array<string> } {
  const root = findLockfile(workingDirectory)?.root
  const localBinary = [workingDirectory, root]
    .filter((dir): dir is string => dir !== undefined)
    .map((dir) => join(dir, 'node_modules', '.bin', 'kubb'))
    .find((binary) => existsSync(binary))

  if (localBinary) {
    return { command: localBinary, args: [] }
  }

  return { command: 'npx', args: ['--yes', '--package', '@kubb/cli@^5.38.0', '--package', '@kubb/studio@^5.38.0', '--package', '@kubb/build@^5.38.0', 'kubb'] }
}

/**
 * Whether `@kubb/build` sits in the `node_modules` of `dir` or a folder above it, where `kubb studio build` looks for it.
 */
export function hasBuildPackage(dir: string): boolean {
  for (let current = resolve(dir); ; current = dirname(current)) {
    if (existsSync(join(current, 'node_modules', '@kubb', 'build', 'package.json'))) return true
    if (dirname(current) === current) return false
  }
}

/**
 * The Kubb version a local `node_modules/.bin/kubb` runs, read from `@kubb/cli` or `kubb` in the same `node_modules`,
 * or `undefined` when neither is there.
 */
export function localKubbVersion(binary: string): string | undefined {
  const modules = dirname(dirname(binary))
  for (const name of ['@kubb/cli', 'kubb']) {
    const manifest = join(modules, name, 'package.json')
    if (existsSync(manifest)) return (JSON.parse(readFileSync(manifest, 'utf8')) as { version?: string }).version
  }
  return undefined
}

/**
 * Installs `@kubb/build` at `version` into a folder of its own and returns that folder, which the CLI reads from
 * `KUBB_BUILD_PATH`. A project then needs no `@kubb/build` devDependency to build in CI.
 */
export async function installBuildPackage(version: string, dir = join(process.env.RUNNER_TEMP || tmpdir(), 'kubb-build')): Promise<string> {
  mkdirSync(dir, { recursive: true })
  const pkg = `@kubb/build@${version}`
  try {
    await runCommand('npm', ['install', '--prefix', dir, '--no-audit', '--no-fund', '--no-package-lock', pkg])
  } catch (error) {
    // A registry guard such as a minimum package age can hide the versions a fresh install resolves.
    throw new Error(
      `Could not install ${pkg}: ${error instanceof Error ? error.message : String(error)}. Add @kubb/build as a devDependency at the version of kubb, so the build uses the version your lockfile pins.`,
      { cause: error },
    )
  }
  return dir
}

/**
 * Runs `kubb studio build --json` and returns the parsed build.
 *
 * The CI API key travels through the child's environment, never argv. The CLI accepts the Studio
 * URL through its `--url` option, and detects the CI runner identity from the environment on its
 * own, the same way it does for every CI provider it supports.
 */
export async function runBuild({
  workingDirectory,
  config,
  token,
  packageVersion,
  bump,
  publish,
}: {
  workingDirectory: string
  config: string
  token: string
  /** An exact version. Takes precedence over `bump` and the version in package.json. */
  packageVersion?: string
  /** Raises the last release when `packageVersion` is unset. */
  bump?: Bump
  /** Publishes the build with the caller's own credentials. The CLI runs `command` and reports `url` to Studio. */
  publish?: Publish
}): Promise<BuildDetails> {
  const { command, args } = resolveKubbBinary(workingDirectory)
  console.info(`Kubb Studio build: binary=${command}, url=${studioUrl}`)
  // A local CLI loads `@kubb/build` from the project. When the project has none, install the CLI's version for it.
  const version = command === 'npx' || hasBuildPackage(workingDirectory) ? undefined : localKubbVersion(command)
  const buildPath = version ? await installBuildPackage(version) : undefined
  const overrides = packageVersion ? ['--package-version', packageVersion] : bump ? ['--bump', bump] : []
  const publishArgs = publish ? ['--publish', publish.command, '--published-url', publish.url] : []
  const stdout = await captureCommand(command, [...args, 'studio', 'build', '--json', '--config', config, '--url', studioUrl, ...overrides, ...publishArgs], {
    ...process.env,
    ...(buildPath ? { KUBB_BUILD_PATH: buildPath } : {}),
    KUBB_TOKEN: token,
  })

  const json = stdout
    .trim()
    .split(/\r?\n/)
    .find((line) => line.startsWith('{'))

  const build = JSON.parse(json ?? stdout.trim()) as CliBuild<BuildDetails>
  return { ...build, editorUrl: build.editorUrl ?? `${build.runnerUrl.replace(/\/$/, '')}/editor` }
}

/**
 * CI id of a pull request's runner. It repeats the identity `kubb studio build` derives on GitHub
 * (`gh:<repositoryId>:<prNumber>`), so both name one runner.
 */
export function pullRequestCiId(prNumber: number, env: Record<string, string | undefined> = process.env): string {
  return `gh:${env.GITHUB_REPOSITORY_ID ?? env.GITHUB_REPOSITORY ?? ''}:${prNumber}`
}

/**
 * Machine token of a pull request's CI runner: its {@link pullRequestCiId}, hashed with SHA-256.
 */
export function pullRequestMachineToken(prNumber: number, env: Record<string, string | undefined> = process.env): string {
  return hash('sha256', pullRequestCiId(prNumber, env))
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])
const IP_HOST = /^(\d{1,3}\.){3}\d{1,3}$|^\[[\da-f:.]+\]$/i

/**
 * Where an API key request goes: `/v1{path}` on the Studio's public API, the `KUBB_STUDIO_URL` host with `api.` in
 * front, such as `https://api.dev.kubb.studio` for `https://dev.kubb.studio`. A Studio on this machine serves `/v1`
 * on its own origin.
 */
export function publicApiUrl(path: string, env: Record<string, string | undefined> = process.env): string {
  const url = new URL(studioUrlOf(env))
  if (!LOOPBACK_HOSTS.has(url.hostname)) {
    // An IP address has no `api.` name to put in front of it.
    if (IP_HOST.test(url.hostname)) throw new Error(`KUBB_STUDIO_URL ${url.origin} has no api. hostname; set it to the Studio hostname, not an IP address`)
    url.hostname = `api.${url.hostname}`
  }

  return `${url.origin}/v1${path}`
}

/**
 * Swaps the run's GitHub Actions ID token for a CI key that lives one hour (`POST /v1/ci/token` on Studio's public
 * API), so a workflow needs no `KUBB_TOKEN` secret. Studio answers only for a repository added to it.
 */
export async function exchangeIdToken(idToken: string): Promise<string> {
  const response = await fetch(publicApiUrl('/ci/token'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: idToken }),
  })
  const body = (await response.json().catch(() => undefined)) as { token?: unknown; message?: unknown } | undefined
  if (!response.ok || typeof body?.token !== 'string') {
    const reason = typeof body?.message === 'string' ? `: ${body.message}` : ''
    throw new Error(`Kubb Studio gave this run no CI token (HTTP ${response.status})${reason}`)
  }

  return body.token
}

/**
 * Deletes the pull request's CI runner from Studio (`DELETE /v1/runners` on its public API).
 *
 * Returns `false` when Studio has no such runner, like a pull request that never ran the workflow
 * or one cleaned up already. The CI API key goes in `x-api-key`, never in the URL. The CI id goes along with its
 * hash, since a key from an ID token exchange deletes only the runners Studio can tell are this repository's.
 */
export async function releaseRunner({ token, prNumber }: { token: string; prNumber: number }): Promise<boolean> {
  const response = await fetch(publicApiUrl('/runners'), {
    method: 'DELETE',
    headers: { 'content-type': 'application/json', 'x-api-key': token },
    body: JSON.stringify({ machineToken: pullRequestMachineToken(prNumber), id: pullRequestCiId(prNumber) }),
  })

  if (response.status === 404) return false
  if (!response.ok) throw new Error(`Kubb Studio could not delete the runner (HTTP ${response.status})`)

  return true
}
