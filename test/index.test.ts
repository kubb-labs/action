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

const payload: { action?: string; pull_request?: { number: number; head?: { repo?: { fork: boolean } } }; repository?: { id: number } } = {
  pull_request: { number: 42 },
  repository: { id: 123456 },
}

vi.mock('@actions/github', () => ({
  context: {
    get payload() {
      return payload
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

const snapshot = {
  id: 'snap-1',
  name: '@acme/api',
  version: '1.0.0',
  integrity: 'sha512-abc',
  url: 'https://kubb.studio/packages/brave-otter/%40acme%2Fapi.tgz',
  snapshotIdUrl: 'https://kubb.studio/packages/snap-1/snapshot.tgz',
  expiresAt: '2026-01-08T00:00:00.000Z',
  runnerUrl: 'https://kubb.studio/runners/brave-otter',
  editorUrl: 'https://kubb.studio/runners/brave-otter/editor',
}

vi.mock('../src/utils/cli.js', async (importOriginal) => ({
  parseFailureDiagnostics: (await importOriginal<typeof import('../src/utils/cli.js')>()).parseFailureDiagnostics,
  runSnapshot: vi.fn().mockResolvedValue(snapshot),
  releaseRunner: vi.fn().mockResolvedValue(true),
  exchangeIdToken: vi.fn().mockResolvedValue('exchanged-token'),
  studioUrl: 'https://kubb.studio',
}))

vi.mock('../src/utils/install.js', () => ({ installDependencies: vi.fn().mockResolvedValue(false) }))

const { installDependencies } = await import('../src/utils/install.js')
const { initConfig, updateComment, updateFailureComment } = await import('../src/utils/github.js')
const { exchangeIdToken, runSnapshot, releaseRunner } = await import('../src/utils/cli.js')
const core = await import('@actions/core')
const { run } = await import('../src/index.js')

beforeEach(() => {
  payload.action = 'synchronize'
  payload.pull_request = { number: 42 }
  for (const key of Object.keys(outputs)) delete outputs[key]
  inputs.install = 'true'
  inputs.token = 'ci-token'
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('run', () => {
  it('skips fork pull requests, since their secrets are unavailable', async () => {
    payload.pull_request = { number: 42, head: { repo: { fork: true } } }

    await run()

    expect(runSnapshot).not.toHaveBeenCalled()
  })

  it('swaps the ID token of the run for a CI key when the token input is empty', async () => {
    inputs.token = ''

    await run()

    expect(core.getIDToken).toHaveBeenCalledWith('https://kubb.studio')
    expect(exchangeIdToken).toHaveBeenCalledWith('id-token')
    expect(core.setSecret).toHaveBeenCalledWith('exchanged-token')
    expect(runSnapshot).toHaveBeenCalledWith(expect.objectContaining({ token: 'exchanged-token' }))
  })

  it('uses the token input without asking for an ID token', async () => {
    await run()

    expect(core.getIDToken).not.toHaveBeenCalled()
    expect(runSnapshot).toHaveBeenCalledWith(expect.objectContaining({ token: 'ci-token' }))
  })

  it('says how to fix a run that has neither a token nor the id-token permission', async () => {
    inputs.token = ''
    vi.mocked(core.getIDToken).mockRejectedValueOnce(new Error('Unable to get ACTIONS_ID_TOKEN_REQUEST_URL env variable'))

    await expect(run()).rejects.toThrow('id-token: write')
    expect(runSnapshot).not.toHaveBeenCalled()
  })

  it('deletes the pull request runner instead of running a snapshot when the pull request closes', async () => {
    payload.action = 'closed'

    await run()

    expect(releaseRunner).toHaveBeenCalledWith({ token: 'ci-token', prNumber: 42 })
    expect(runSnapshot).not.toHaveBeenCalled()
    expect(setFailed).not.toHaveBeenCalled()
  })

  it('does not fail the workflow when deleting the runner fails', async () => {
    payload.action = 'closed'
    vi.mocked(releaseRunner).mockRejectedValueOnce(new Error('boom'))

    await expect(run()).resolves.toBeUndefined()
    expect(runSnapshot).not.toHaveBeenCalled()
  })

  it('installs dependencies before the snapshot', async () => {
    await run()

    expect(installDependencies).toHaveBeenCalledWith(process.cwd())
    expect(vi.mocked(installDependencies).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(runSnapshot).mock.invocationCallOrder[0]!)
  })

  it('skips the install when the install input is false', async () => {
    inputs.install = 'false'

    await run()

    expect(installDependencies).not.toHaveBeenCalled()
    expect(runSnapshot).toHaveBeenCalled()
  })

  it('reports a failed install on the pull request, like a failed snapshot', async () => {
    vi.mocked(installDependencies).mockRejectedValueOnce(new Error('Could not install dependencies with npm ci'))

    await expect(run()).rejects.toThrow('Could not install dependencies with npm ci')

    expect(updateFailureComment).toHaveBeenCalledWith('Could not install dependencies with npm ci', expect.any(String), undefined)
    expect(runSnapshot).not.toHaveBeenCalled()
  })

  it('does not install while the init pull request is pending, since initConfig commits with git add -A', async () => {
    vi.mocked(initConfig).mockResolvedValueOnce(true)

    await run()

    expect(installDependencies).not.toHaveBeenCalled()
  })

  it('lets the CLI detect the CI runner identity, instead of passing an id itself', async () => {
    await run()

    expect(vi.mocked(runSnapshot)).toHaveBeenCalledWith(expect.objectContaining({ token: 'ci-token' }))
    expect(vi.mocked(runSnapshot).mock.calls[0]?.[0]).not.toHaveProperty('id')
  })

  it('maps the snapshot onto the action outputs and updates the comment', async () => {
    await run()

    expect(outputs['tarball-url']).toBe(snapshot.url)
    expect(outputs['runner-url']).toBe(snapshot.runnerUrl)
    expect(outputs['editor-url']).toBe(snapshot.editorUrl)
    expect(outputs['files-added']).toBe('0')
    expect(outputs['files-changed']).toBe('0')
    expect(outputs['files-removed']).toBe('0')
    expect(vi.mocked(updateComment)).toHaveBeenCalledWith(snapshot, expect.any(String))
    expect(vi.mocked(await import('@actions/core')).info).toHaveBeenCalledWith(expect.stringContaining('Snapshot published'))
  })

  it('counts each kind of change into its own output', async () => {
    vi.mocked(runSnapshot).mockResolvedValueOnce({
      ...snapshot,
      changes: {
        base: { id: 'snap-0', version: '1.0.0', commit: '9f3e2a1', createdAt: '2026-01-01T00:00:00.000Z' },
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

  it('reports a failed snapshot on the pull request without the CI key, then still fails', async () => {
    const failure = new Error('kubb exited with 1\nStudio rejected ci-token')
    vi.mocked(runSnapshot).mockRejectedValueOnce(failure)

    await expect(run()).rejects.toBe(failure)

    expect(vi.mocked(updateFailureComment)).toHaveBeenCalledWith('kubb exited with 1\nStudio rejected ***', expect.any(String), undefined)
    expect(updateComment).not.toHaveBeenCalled()
  })

  it('reports the diagnostics a failed --json run printed, without the CI key', async () => {
    const stdout = JSON.stringify({ status: 'failed', diagnostics: [{ code: 'KUBB_REF_NOT_FOUND', severity: 'error', message: 'Missing ref, key ci-token' }] })
    const failure = new CommandError('kubb exited with 1\nfailed', `${stdout}\n`)
    vi.mocked(runSnapshot).mockRejectedValueOnce(failure)

    await expect(run()).rejects.toBe(failure)

    expect(vi.mocked(updateFailureComment)).toHaveBeenCalledWith('kubb exited with 1\nfailed', expect.any(String), [
      { code: 'KUBB_REF_NOT_FOUND', severity: 'error', message: 'Missing ref, key ***' },
    ])
  })

  it('still fails with the snapshot error when reporting it on the pull request fails', async () => {
    const failure = new Error('Studio unavailable')
    vi.mocked(runSnapshot).mockRejectedValueOnce(failure)
    vi.mocked(updateFailureComment).mockRejectedValueOnce(new Error('403'))

    await expect(run()).rejects.toBe(failure)
    expect(vi.mocked(await import('@actions/core')).warning).toHaveBeenCalledWith(expect.stringContaining('403'))
  })

  it('stops before a snapshot when the config still needs an init PR', async () => {
    vi.mocked(initConfig).mockResolvedValueOnce(true)

    await run()

    expect(runSnapshot).not.toHaveBeenCalled()
  })
})
