import { createHash } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { publicApiUrl } from './cli.js'

/** A build Studio sent to the workflow, saved as a tarball on the runner. */
export type DownloadedBuild = {
  /** Absolute path of the `.tgz` file. */
  tarball: string
  name: string
  version: string
  /** `sha512-<base64>` of the file, checked against the one Studio stored. */
  integrity: string
}

// Studio build ids are UUIDs. Anything else is refused before it reaches a URL or a file name.
const BUILD_ID = /^[\w-]{1,64}$/
// The name and version come back in headers and go into a file name and step outputs, which later steps may put in a
// shell, so only an npm package name and a semver version pass. Date versions such as `2026.1210.3` are semver too.
const PACKAGE_NAME = /^(?:@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/
const VERSION = /^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/

/**
 * The file name `npm pack` gives a package: `@acme/api` at `1.2.0` becomes `acme-api-1.2.0.tgz`.
 */
export function tarballName(name: string, version: string): string {
  return `${name.replace(/^@/, '').replaceAll('/', '-')}-${version}.tgz`
}

/**
 * Downloads a build from Studio (`GET /v1/builds/{id}/package` on its public API) and writes it to `directory`. Throws
 * when Studio refuses the build, when its name or version is not an npm name and a semver version, or when the bytes do
 * not match the integrity Studio stored for them, so a later step never publishes a damaged download.
 */
export async function downloadBuild({
  token,
  buildId,
  directory = process.env.RUNNER_TEMP || tmpdir(),
}: {
  token: string
  buildId: string
  directory?: string
}): Promise<DownloadedBuild> {
  if (!BUILD_ID.test(buildId)) throw new Error(`build-id must be a Kubb Studio build id, got ${JSON.stringify(buildId)}`)

  const response = await fetch(publicApiUrl(`/builds/${buildId}/package`), { headers: { 'x-api-key': token } })
  if (!response.ok) {
    const body = (await response.json().catch(() => undefined)) as { message?: unknown } | undefined
    const reason = typeof body?.message === 'string' ? `: ${body.message}` : ''
    throw new Error(`Kubb Studio gave this run no package for build ${buildId} (HTTP ${response.status})${reason}`)
  }

  const name = response.headers.get('x-kubb-package-name')
  const version = response.headers.get('x-kubb-package-version')
  const expected = response.headers.get('x-kubb-integrity')
  if (!name || !version || !expected) throw new Error(`Kubb Studio sent build ${buildId} without its name, version, or integrity`)
  if (!PACKAGE_NAME.test(name) || !VERSION.test(version)) throw new Error(`Kubb Studio sent build ${buildId} with an invalid name or version`)

  const bytes = Buffer.from(await response.arrayBuffer())
  const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
  if (integrity !== expected) throw new Error(`The package of build ${buildId} does not match its integrity ${expected}`)

  await mkdir(directory, { recursive: true })
  const tarball = join(directory, tarballName(name, version))
  await writeFile(tarball, bytes)

  return { tarball, name, version, integrity }
}
