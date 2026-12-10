import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/utils/process.js', () => ({ captureCommand: vi.fn(), runCommand: vi.fn() }))

const { captureCommand, runCommand } = await import('../src/utils/process.js')
const { exchangeIdToken, parseFailureDiagnostics, publicApiUrl, pullRequestCiId, pullRequestMachineToken, releaseRunner, resolveKubbBinary, runBuild } =
  await import('../src/utils/cli.js')

const tempDirs: Array<string> = []

function makeProject(withLocalBinary: boolean): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'kubb-action-'))
  tempDirs.push(dir)

  if (withLocalBinary) {
    mkdirSync(path.join(dir, 'node_modules', '.bin'), { recursive: true })
    writeFileSync(path.join(dir, 'node_modules', '.bin', 'kubb'), '#!/usr/bin/env node\n')
  }

  return dir
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.clearAllMocks()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('resolveKubbBinary', () => {
  it("prefers the project's own kubb binary when it has one", () => {
    const project = makeProject(true)

    expect(resolveKubbBinary(project)).toEqual({ command: path.join(project, 'node_modules', '.bin', 'kubb'), args: [] })
  })

  it('finds a kubb that a workspace hoists to the lockfile folder', () => {
    const root = makeProject(true)
    writeFileSync(path.join(root, 'package-lock.json'), '{}')
    mkdirSync(path.join(root, 'packages', 'api'), { recursive: true })
    vi.stubEnv('GITHUB_WORKSPACE', root)

    expect(resolveKubbBinary(path.join(root, 'packages', 'api'))).toEqual({ command: path.join(root, 'node_modules', '.bin', 'kubb'), args: [] })
  })

  it('falls back to npx with @kubb/cli, @kubb/studio and @kubb/build when the project has no local kubb', () => {
    const project = makeProject(false)

    expect(resolveKubbBinary(project)).toEqual({
      command: 'npx',
      args: ['--yes', '--package', '@kubb/cli@^5.38.0', '--package', '@kubb/studio@^5.38.0', '--package', '@kubb/build@^5.38.0', 'kubb'],
    })
  })
})

/** Writes `node_modules/<name>/package.json` under `dir`. */
function installPackage(dir: string, name: string, version: string): void {
  mkdirSync(path.join(dir, 'node_modules', name), { recursive: true })
  writeFileSync(path.join(dir, 'node_modules', name, 'package.json'), JSON.stringify({ name, version }))
}

describe('@kubb/build install', () => {
  const output = JSON.stringify({ id: 'build-1', runnerUrl: 'https://kubb.studio/runners/brave-otter' })

  beforeEach(() => {
    vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.mocked(captureCommand).mockResolvedValue(output)
  })

  it('installs the CLI version of @kubb/build and passes its folder as KUBB_BUILD_PATH when the project has none', async () => {
    const project = makeProject(true)
    installPackage(project, '@kubb/cli', '5.40.0')
    const runnerTemp = mkdtempSync(path.join(tmpdir(), 'kubb-runner-temp-'))
    tempDirs.push(runnerTemp)
    vi.stubEnv('RUNNER_TEMP', runnerTemp)

    await runBuild({ workingDirectory: project, config: '/repo/kubb.config.ts', token: 'ci-token' })

    const buildPath = path.join(runnerTemp, 'kubb-build')
    expect(runCommand).toHaveBeenCalledWith('npm', ['install', '--prefix', buildPath, '--no-audit', '--no-fund', '--no-package-lock', '@kubb/build@5.40.0'])
    expect(vi.mocked(captureCommand).mock.calls[0]![2]?.KUBB_BUILD_PATH).toBe(buildPath)
  })

  it('reads the version from kubb when the project depends on kubb', async () => {
    const project = makeProject(true)
    installPackage(project, 'kubb', '5.41.1')
    vi.stubEnv('RUNNER_TEMP', project)

    await runBuild({ workingDirectory: project, config: '/repo/kubb.config.ts', token: 'ci-token' })

    expect(vi.mocked(runCommand).mock.calls[0]![1]).toContain('@kubb/build@5.41.1')
  })

  it('says to add @kubb/build as a devDependency when the install fails', async () => {
    const project = makeProject(true)
    installPackage(project, '@kubb/cli', '5.40.0')
    vi.stubEnv('RUNNER_TEMP', project)
    vi.mocked(runCommand).mockRejectedValueOnce(new Error('npm exited with 1'))

    await expect(runBuild({ workingDirectory: project, config: '/repo/kubb.config.ts', token: 'ci-token' })).rejects.toThrow(
      'Could not install @kubb/build@5.40.0: npm exited with 1. Add @kubb/build as a devDependency at the version of kubb, so the build uses the version your lockfile pins.',
    )
    expect(captureCommand).not.toHaveBeenCalled()
  })

  it('installs nothing when the project has @kubb/build', async () => {
    const project = makeProject(true)
    installPackage(project, '@kubb/cli', '5.40.0')
    installPackage(project, '@kubb/build', '5.40.0')

    await runBuild({ workingDirectory: project, config: '/repo/kubb.config.ts', token: 'ci-token' })

    expect(runCommand).not.toHaveBeenCalled()
    expect(vi.mocked(captureCommand).mock.calls[0]![2]?.KUBB_BUILD_PATH).toBeUndefined()
  })

  it('installs nothing for the npx fallback, which brings its own @kubb/build', async () => {
    const project = makeProject(false)

    await runBuild({ workingDirectory: project, config: '/repo/kubb.config.ts', token: 'ci-token' })

    expect(runCommand).not.toHaveBeenCalled()
  })
})

describe('runBuild', () => {
  it('runs kubb studio build with --json and parses the result', async () => {
    const project = makeProject(true)
    const info = vi.spyOn(console, 'info').mockImplementation(() => {})
    vi.mocked(captureCommand).mockResolvedValue(
      `${JSON.stringify({
        id: 'build-1',
        name: '@kubb/demo',
        version: '1.0.0',
        integrity: 'sha512-abc',
        url: 'https://kubb.studio/packages/demo.tgz',
        buildIdUrl: 'https://kubb.studio/packages/build-1/build.tgz',
        expiresAt: '2026-01-08T00:00:00.000Z',
        runnerUrl: 'https://kubb.studio/runners/brave-otter',
      })}\n[four-walls-vanish] Disconnected from Studio\n`,
    )

    const build = await runBuild({ workingDirectory: project, config: '/repo/kubb.config.ts', token: 'ci-token' })

    expect(build).toMatchObject({ id: 'build-1', name: '@kubb/demo', editorUrl: 'https://kubb.studio/runners/brave-otter/editor' })
    const [command, args, env] = vi.mocked(captureCommand).mock.calls[0]!
    expect(command).toBe(path.join(project, 'node_modules', '.bin', 'kubb'))
    // No --id: the CLI detects the CI runner identity from the environment on its own.
    expect(args).toEqual(['studio', 'build', '--json', '--config', '/repo/kubb.config.ts', '--url', 'https://kubb.studio'])
    expect(env?.KUBB_TOKEN).toBe('ci-token')
    expect(info).toHaveBeenCalledWith(`Kubb Studio build: binary=${command}, url=https://kubb.studio`)
  })

  describe('version overrides', () => {
    const base = ['studio', 'build', '--json', '--config', '/repo/kubb.config.ts', '--url', 'https://kubb.studio']

    beforeEach(() => {
      vi.spyOn(console, 'info').mockImplementation(() => {})
      vi.mocked(captureCommand).mockResolvedValue(
        JSON.stringify({
          id: 'build-1',
          name: '@acme/api',
          version: '2.0.0-pr.12',
          integrity: 'sha512-abc',
          url: 'https://kubb.studio/packages/demo.tgz',
          buildIdUrl: 'https://kubb.studio/packages/build-1/build.tgz',
          expiresAt: '2026-01-08T00:00:00.000Z',
          runnerUrl: 'https://kubb.studio/runners/brave-otter',
        }),
      )
    })

    it('passes the package version to the CLI', async () => {
      await runBuild({ workingDirectory: makeProject(true), config: '/repo/kubb.config.ts', token: 'ci-token', packageVersion: '2.0.0-beta.1' })

      expect(vi.mocked(captureCommand).mock.calls[0]![1]).toEqual([...base, '--package-version', '2.0.0-beta.1'])
    })

    it('passes the bump to the CLI', async () => {
      await runBuild({ workingDirectory: makeProject(true), config: '/repo/kubb.config.ts', token: 'ci-token', bump: 'minor' })

      expect(vi.mocked(captureCommand).mock.calls[0]![1]).toEqual([...base, '--bump', 'minor'])
    })

    it('passes the publish command and URL as separate arguments', async () => {
      const publish = { command: 'npm publish "$KUBB_TARBALL"', url: 'https://www.npmjs.com/package/{name}/v/{version}' }
      await runBuild({ workingDirectory: makeProject(true), config: '/repo/kubb.config.ts', token: 'ci-token', publish })

      expect(vi.mocked(captureCommand).mock.calls[0]![1]).toEqual([...base, '--publish', publish.command, '--published-url', publish.url])
    })

    it('passes only the package version when both are set, since it takes precedence', async () => {
      await runBuild({ workingDirectory: makeProject(true), config: '/repo/kubb.config.ts', token: 'ci-token', packageVersion: '2.0.0-beta.1', bump: 'minor' })

      expect(vi.mocked(captureCommand).mock.calls[0]![1]).toEqual([...base, '--package-version', '2.0.0-beta.1'])
    })
  })

  it('passes the changes the CLI reports through untouched', async () => {
    const project = makeProject(true)
    vi.spyOn(console, 'info').mockImplementation(() => {})
    const changes = {
      base: { id: 'build-0', version: '1.0.0', commit: '9f3e2a1', createdAt: '2026-01-01T00:00:00.000Z' },
      added: ['a.ts'],
      modified: [],
      deleted: [],
    }
    vi.mocked(captureCommand).mockResolvedValue(
      JSON.stringify({
        id: 'build-1',
        name: '@kubb/demo',
        version: '1.0.0',
        integrity: 'sha512-abc',
        url: 'https://kubb.studio/packages/demo.tgz',
        buildIdUrl: 'https://kubb.studio/packages/build-1/build.tgz',
        expiresAt: '2026-01-08T00:00:00.000Z',
        runnerUrl: 'https://kubb.studio/runners/brave-otter',
        changes,
      }),
    )

    const build = await runBuild({ workingDirectory: project, config: '/repo/kubb.config.ts', token: 'ci-token' })

    expect(build.changes).toEqual(changes)
  })
})

describe('pullRequestMachineToken', () => {
  it('hashes the identity `kubb studio build` derives for a pull request', () => {
    const token = pullRequestMachineToken(42, { GITHUB_REPOSITORY_ID: '123456' })

    expect(token).toBe(createHash('sha256').update('gh:123456:42').digest('hex'))
  })

  it('falls back to the repository name without an id', () => {
    expect(pullRequestMachineToken(7, { GITHUB_REPOSITORY: 'acme/api' })).toBe(createHash('sha256').update('gh:acme/api:7').digest('hex'))
  })
})

describe('publicApiUrl', () => {
  it.each([
    ['the hosted Studio', {}, 'https://api.kubb.studio/v1/runners'],
    ['the hosted Studio with a trailing slash', { KUBB_STUDIO_URL: 'https://kubb.studio/' }, 'https://api.kubb.studio/v1/runners'],
    ['the dev Studio', { KUBB_STUDIO_URL: 'https://dev.kubb.studio' }, 'https://api.dev.kubb.studio/v1/runners'],
    ['a self-hosted Studio', { KUBB_STUDIO_URL: 'https://studio.acme.dev' }, 'https://api.studio.acme.dev/v1/runners'],
    ['a Studio on this machine', { KUBB_STUDIO_URL: 'http://localhost:3000' }, 'http://localhost:3000/v1/runners'],
  ])('resolves %s', (_label, env, expected) => {
    expect(publicApiUrl('/runners', env)).toBe(expected)
  })

  it.each(['https://10.0.0.5', 'https://[2001:db8::10]'])('refuses %s, which has no api. hostname', (studioUrl) => {
    expect(() => publicApiUrl('/runners', { KUBB_STUDIO_URL: studioUrl })).toThrow('has no api. hostname')
  })
})

describe('releaseRunner', () => {
  const fetchMock = vi.fn()
  const studio = (status: number) => fetchMock.mockResolvedValue(new Response(null, { status }))

  beforeEach(() => vi.stubGlobal('fetch', fetchMock))
  afterEach(() => vi.unstubAllGlobals())

  it('sends the machine token with the CI key in a header', async () => {
    studio(200)

    await expect(releaseRunner({ token: 'ci-token', prNumber: 42 })).resolves.toBe(true)

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.kubb.studio/v1/runners')
    expect(init.method).toBe('DELETE')
    expect(init.headers).toMatchObject({ 'x-api-key': 'ci-token' })
    expect(JSON.parse(init.body as string)).toEqual({ machineToken: pullRequestMachineToken(42), id: pullRequestCiId(42) })
  })

  it('returns false when Studio has no such runner', async () => {
    studio(404)

    await expect(releaseRunner({ token: 'ci-token', prNumber: 42 })).resolves.toBe(false)
  })

  it('throws on any other failure without echoing the key', async () => {
    studio(500)

    await expect(releaseRunner({ token: 'ci-token', prNumber: 42 })).rejects.toThrow('HTTP 500')
  })
})

describe('parseFailureDiagnostics', () => {
  it('reads the diagnostics from the last line a failed --json run printed', () => {
    const diagnostic = { code: 'KUBB_REF_NOT_FOUND', severity: 'error', message: 'Missing' }
    expect(parseFailureDiagnostics(`log line\n${JSON.stringify({ status: 'failed', diagnostics: [diagnostic, { code: 42 }] })}\n`)).toStrictEqual([diagnostic])
  })

  it('reads nothing from a CLI that printed no failure JSON', () => {
    expect(parseFailureDiagnostics('')).toBeUndefined()
    expect(parseFailureDiagnostics('{"id":"build-1"}')).toBeUndefined()
    expect(parseFailureDiagnostics('{not json')).toBeUndefined()
  })
})

describe('exchangeIdToken', () => {
  const fetchMock = vi.fn()

  beforeEach(() => vi.stubGlobal('fetch', fetchMock))
  afterEach(() => vi.unstubAllGlobals())

  it('sends the ID token to the public API and returns the CI key', async () => {
    fetchMock.mockResolvedValue(Response.json({ token: 'kubb_ci_abc', expiresIn: 3600 }))

    await expect(exchangeIdToken('id-token')).resolves.toBe('kubb_ci_abc')

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.kubb.studio/v1/ci/token')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ token: 'id-token' })
  })

  it('throws with the reason Studio gives, such as a repository that was not added', async () => {
    fetchMock.mockResolvedValue(Response.json({ message: 'No organization added this repository.' }, { status: 403 }))

    await expect(exchangeIdToken('id-token')).rejects.toThrow('HTTP 403): No organization added this repository.')
  })
})
