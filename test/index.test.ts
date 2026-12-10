import { CommandError } from '../src/utils/process.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const inputs: Record<string, string> = { token: 'ci-token', config: 'kubb.config.ts', install: 'true' }
const outputs: Record<string, string> = {}
const setFailed = vi.fn()

vi.mock('@actions/core', () => ({
  getInput: vi.fn((name: string) => inputs[name] ?? ''),
  getBooleanInput: vi.fn((name: string) => inputs[name] === 'true'),
  setSecret: vi.fn(),
  getIDToken: vi.fn(async () => 'id-token'),
  setOutput: vi.fn((name: string, value: string) => {
    outputs[name] = value
  }),
  setFailed,
  info: vi.fn(),
  warning: vi.fn(),
  group: vi.fn(async (_name: string, fn: () => Promise<unknown>) => fn()),
}))

const payload: {
  action?: string
  pull_request?: { number: number; head?: { repo?: { fork: boolean } } }
  repository?: { id: number }
  inputs?: Record<string, string>
} = {
  pull_request: { number: 42 },
  repository: { id: 123456 },
}

const event = { name: 'pull_request' }

vi.mock('@actions/github', () => ({
  context: {
    get payload() {
      return payload
    },
    get eventName() {
      return event.name
    },
    repo: { owner: 'acme', repo: 'api' },
    issue: { owner: 'acme', repo: 'api', number: 42 },
    sha: 'a'.repeat(40),
    runId: 999,
  },
  getOctokit: vi.fn(),
}))

vi.mock('../src/utils/github.js', () => ({
  initConfig: vi.fn().mockResolvedValue(false),
  updateComment: vi.fn().mockResolvedValue(undefined),
  updateFailureComment: vi.fn().mockResolvedValue(undefined),
}))

const build = {
  id: 'build-1',
  name: '@acme/api',
  version: '1.0.0',
  integrity: 'sha512-abc',
  url: 'https://kubb.studio/packages/@acme/api.tgz',
  versionUrl: 'https://kubb.studio/packages/@acme/api/-/api-1.0.0.tgz',
  buildIdUrl: 'https://kubb.studio/packages/build-1/build.tgz',
  expiresAt: '2026-01-08T00:00:00.000Z',
  runnerUrl: 'https://kubb.studio/runners/brave-otter',
  editorUrl: 'https://kubb.studio/runners/brave-otter/editor',
}

vi.mock('../src/utils/cli.js', async (importOriginal) => ({
  parseFailureDiagnostics: (await importOriginal<typeof import('../src/utils/cli.js')>()).parseFailureDiagnostics,
  runBuild: vi.fn().mockResolvedValue(build),
  releaseRunner: vi.fn().mockResolvedValue(true),
  exchangeIdToken: vi.fn().mockResolvedValue('exchanged-token'),
  studioUrl: 'https://kubb.studio',
}))

const downloaded = { tarball: '/tmp/acme-api-1.2.0.tgz', name: '@acme/api', version: '1.2.0', integrity: 'sha512-abc' }
vi.mock('../src/utils/download.js', () => ({ downloadBuild: vi.fn().mockResolvedValue(downloaded) }))

vi.mock('../src/utils/install.js', () => ({ installDependencies: vi.fn().mockResolvedValue(false) }))

const { downloadBuild } = await import('../src/utils/download.js')
const { installDependencies } = await import('../src/utils/install.js')
const { initConfig, updateComment, updateFailureComment } = await import('../src/utils/github.js')
const { exchangeIdToken, runBuild, releaseRunner } = await import('../src/utils/cli.js')
const core = await import('@actions/core')
const { run } = await import('../src/index.js')

beforeEach(() => {
  payload.action = 'synchronize'
  payload.pull_request = { number: 42 }
  for (const key of Object.keys(outputs)) delete outputs[key]
  inputs.install = 'true'
  inputs.token = 'ci-token'
  inputs.bump = ''
  inputs.publish = ''
  inputs['published-url'] = ''
  event.name = 'pull_request'
  payload.inputs = undefined
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('run', () => {
  describe('a run Kubb Studio started', () => {
    it('downloads the build of its build-id input and sets its outputs, without building', async () => {
      event.name = 'workflow_dispatch'
      payload.inputs = { 'build-id': 'build-1', version: '1.2.0', 'package-name': '@acme/api' }
      payload.pull_request = undefined
      inputs.token = ''

      await run()

      expect(downloadBuild).toHaveBeenCalledWith({ token: 'exchanged-token', buildId: 'build-1' })
      expect(outputs).toEqual({
        'build-id': 'build-1',
        tarball: downloaded.tarball,
        'package-name': '@acme/api',
        'package-version': '1.2.0',
        integrity: 'sha512-abc',
      })
      expect(initConfig).not.toHaveBeenCalled()
      expect(runBuild).not.toHaveBeenCalled()
    })

    it('builds on a manual workflow_dispatch run without a build-id', async () => {
      event.name = 'workflow_dispatch'
      payload.inputs = {}
      payload.pull_request = undefined

      await run()

      expect(downloadBuild).not.toHaveBeenCalled()
      expect(runBuild).toHaveBeenCalled()
    })

    it('ignores a build-id on any other event', async () => {
      payload.inputs = { 'build-id': 'build-1' }

      await run()

      expect(downloadBuild).not.toHaveBeenCalled()
      expect(runBuild).toHaveBeenCalled()
    })
  })

  describe('publish', () => {
    const publishedUrl = 'https://www.npmjs.com/package/@acme/api/v/1.0.0'

    it('passes the publish inputs to the build and sets the published-url output', async () => {
      inputs.publish = 'npm publish "$KUBB_TARBALL"'
      inputs['published-url'] = 'https://www.npmjs.com/package/{name}/v/{version}'
      vi.mocked(runBuild).mockResolvedValueOnce({ ...build, url: publishedUrl, versionUrl: undefined, publishedUrl })

      await run()

      expect(runBuild).toHaveBeenCalledWith(
        expect.objectContaining({ publish: { command: 'npm publish "$KUBB_TARBALL"', url: 'https://www.npmjs.com/package/{name}/v/{version}' } }),
      )
      expect(outputs['published-url']).toBe(publishedUrl)
      expect(outputs['tarball-url']).toBeUndefined()
      expect(outputs['tarball-version-url']).toBeUndefined()
    })

    it.each([
      ['publish without published-url', { publish: 'npm publish "$KUBB_TARBALL"' }, 'Set published-url together with publish'],
      ['published-url without publish', { 'published-url': 'https://www.npmjs.com/package/{name}/v/{version}' }, 'Set publish together with published-url'],
      [
        'a published-url Studio cannot record',
        { publish: 'npm publish "$KUBB_TARBALL"', 'published-url': 'ftp://example.com/api.tgz' },
        'starts with https://, http://, s3:// or gs://',
      ],
    ])('refuses %s, before it builds', async (_, values, message) => {
      Object.assign(inputs, values)

      await expect(run()).rejects.toThrow(message)
      expect(runBuild).not.toHaveBeenCalled()
    })

    it('sets the Studio install URLs, and no published-url, for a build Studio stores', async () => {
      await run()

      expect(outputs['tarball-url']).toBe(build.url)
      expect(outputs['tarball-version-url']).toBe(build.versionUrl)
      expect(outputs['published-url']).toBeUndefined()
    })

    it('leaves publish out and sets no published-url output when both inputs are empty', async () => {
      await run()

      expect(runBuild).toHaveBeenCalledWith(expect.objectContaining({ publish: undefined }))
      expect(outputs['published-url']).toBeUndefined()
    })
  })

  it('skips fork pull requests, since their secrets are unavailable', async () => {
    payload.pull_request = { number: 42, head: { repo: { fork: true } } }

    await run()

    expect(runBuild).not.toHaveBeenCalled()
  })

  it('swaps the ID token of the run for a CI key when the token input is empty', async () => {
    inputs.token = ''

    await run()

    expect(core.getIDToken).toHaveBeenCalledWith('https://kubb.studio')
    expect(exchangeIdToken).toHaveBeenCalledWith('id-token')
    expect(core.setSecret).toHaveBeenCalledWith('exchanged-token')
    expect(runBuild).toHaveBeenCalledWith(expect.objectContaining({ token: 'exchanged-token' }))
  })

  it('uses the token input without asking for an ID token', async () => {
    await run()

    expect(core.getIDToken).not.toHaveBeenCalled()
    expect(runBuild).toHaveBeenCalledWith(expect.objectContaining({ token: 'ci-token' }))
  })

  it('says how to fix a run that has neither a token nor the id-token permission', async () => {
    inputs.token = ''
    vi.mocked(core.getIDToken).mockRejectedValueOnce(new Error('Unable to get ACTIONS_ID_TOKEN_REQUEST_URL env variable'))

    await expect(run()).rejects.toThrow('id-token: write')
    expect(runBuild).not.toHaveBeenCalled()
  })

  it('deletes the pull request runner instead of running a build when the pull request closes', async () => {
    payload.action = 'closed'

    await run()

    expect(releaseRunner).toHaveBeenCalledWith({ token: 'ci-token', prNumber: 42 })
    expect(runBuild).not.toHaveBeenCalled()
    expect(setFailed).not.toHaveBeenCalled()
  })

  it('does not fail the workflow when deleting the runner fails', async () => {
    payload.action = 'closed'
    vi.mocked(releaseRunner).mockRejectedValueOnce(new Error('boom'))

    await expect(run()).resolves.toBeUndefined()
    expect(runBuild).not.toHaveBeenCalled()
  })

  it('installs dependencies before the build', async () => {
    await run()

    expect(installDependencies).toHaveBeenCalledWith(process.cwd())
    expect(vi.mocked(installDependencies).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(runBuild).mock.invocationCallOrder[0]!)
  })

  it('skips the install when the install input is false', async () => {
    inputs.install = 'false'

    await run()

    expect(installDependencies).not.toHaveBeenCalled()
    expect(runBuild).toHaveBeenCalled()
  })

  it('reports a failed install on the pull request, like a failed build', async () => {
    vi.mocked(installDependencies).mockRejectedValueOnce(new Error('Could not install dependencies with npm ci'))

    await expect(run()).rejects.toThrow('Could not install dependencies with npm ci')

    expect(updateFailureComment).toHaveBeenCalledWith('Could not install dependencies with npm ci', expect.any(String), undefined)
    expect(runBuild).not.toHaveBeenCalled()
  })

  it('does not install while the init pull request is pending, since initConfig commits with git add -A', async () => {
    vi.mocked(initConfig).mockResolvedValueOnce(true)

    await run()

    expect(installDependencies).not.toHaveBeenCalled()
  })

  it('passes a valid bump input to the build', async () => {
    inputs.bump = 'minor'

    await run()

    expect(runBuild).toHaveBeenCalledWith(expect.objectContaining({ bump: 'minor' }))
  })

  it('passes no bump when the bump input is empty', async () => {
    await run()

    expect(runBuild).toHaveBeenCalledWith(expect.objectContaining({ bump: undefined }))
  })

  it('refuses any other bump before asking for a key or installing', async () => {
    inputs.bump = 'prerelease'
    inputs.token = ''

    await expect(run()).rejects.toThrow('bump must be patch, minor or major, got prerelease')
    expect(core.getIDToken).not.toHaveBeenCalled()
    expect(initConfig).not.toHaveBeenCalled()
    expect(installDependencies).not.toHaveBeenCalled()
    expect(runBuild).not.toHaveBeenCalled()
  })

  it('lets the CLI detect the CI runner identity, instead of passing an id itself', async () => {
    await run()

    expect(vi.mocked(runBuild)).toHaveBeenCalledWith(expect.objectContaining({ token: 'ci-token' }))
    expect(vi.mocked(runBuild).mock.calls[0]?.[0]).not.toHaveProperty('id')
  })

  it('maps the build onto the action outputs and updates the comment', async () => {
    await run()

    expect(outputs['tarball-url']).toBe(build.url)
    expect(outputs['tarball-version-url']).toBe(build.versionUrl)
    expect(outputs['runner-url']).toBe(build.runnerUrl)
    expect(outputs['editor-url']).toBe(build.editorUrl)
    expect(outputs['files-added']).toBe('0')
    expect(outputs['files-changed']).toBe('0')
    expect(outputs['files-removed']).toBe('0')
    expect(vi.mocked(updateComment)).toHaveBeenCalledWith(build, expect.any(String))
    expect(vi.mocked(await import('@actions/core')).info).toHaveBeenCalledWith(expect.stringContaining('Build published'))
  })

  it('counts each kind of change into its own output', async () => {
    vi.mocked(runBuild).mockResolvedValueOnce({
      ...build,
      changes: {
        base: { id: 'build-0', version: '1.0.0', commit: '9f3e2a1', createdAt: '2026-01-01T00:00:00.000Z' },
        added: ['a.ts', 'b.ts'],
        modified: ['c.ts'],
        deleted: [],
      },
    })

    await run()

    expect(outputs['files-added']).toBe('2')
    expect(outputs['files-changed']).toBe('1')
    expect(outputs['files-removed']).toBe('0')
  })

  it('reports a failed build on the pull request without the CI key, then still fails', async () => {
    const failure = new Error('kubb exited with 1\nStudio rejected ci-token')
    vi.mocked(runBuild).mockRejectedValueOnce(failure)

    await expect(run()).rejects.toBe(failure)

    expect(vi.mocked(updateFailureComment)).toHaveBeenCalledWith('kubb exited with 1\nStudio rejected ***', expect.any(String), undefined)
    expect(updateComment).not.toHaveBeenCalled()
  })

  it('reports the diagnostics a failed --json run printed, without the CI key', async () => {
    const stdout = JSON.stringify({ status: 'failed', diagnostics: [{ code: 'KUBB_REF_NOT_FOUND', severity: 'error', message: 'Missing ref, key ci-token' }] })
    const failure = new CommandError('kubb exited with 1\nfailed', `${stdout}\n`)
    vi.mocked(runBuild).mockRejectedValueOnce(failure)

    await expect(run()).rejects.toBe(failure)

    expect(vi.mocked(updateFailureComment)).toHaveBeenCalledWith('kubb exited with 1\nfailed', expect.any(String), [
      { code: 'KUBB_REF_NOT_FOUND', severity: 'error', message: 'Missing ref, key ***' },
    ])
  })

  it('still fails with the build error when reporting it on the pull request fails', async () => {
    const failure = new Error('Studio unavailable')
    vi.mocked(runBuild).mockRejectedValueOnce(failure)
    vi.mocked(updateFailureComment).mockRejectedValueOnce(new Error('403'))

    await expect(run()).rejects.toBe(failure)
    expect(vi.mocked(await import('@actions/core')).warning).toHaveBeenCalledWith(expect.stringContaining('403'))
  })

  it('stops before a build when the config still needs an init PR', async () => {
    vi.mocked(initConfig).mockResolvedValueOnce(true)

    await run()

    expect(runBuild).not.toHaveBeenCalled()
  })
})
