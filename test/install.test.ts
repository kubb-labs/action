import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@actions/core', () => ({
  info: vi.fn(),
  warning: vi.fn(),
  group: vi.fn(async (_name: string, fn: () => Promise<unknown>) => fn()),
}))
vi.mock('../src/utils/process.js', () => ({ runCommand: vi.fn().mockResolvedValue(undefined) }))

const { runCommand } = await import('../src/utils/process.js')
const { findLockfile, installCommand, installDependencies, installEnv } = await import('../src/utils/install.js')

const tempDirs: Array<string> = []

function makeDir(files: Record<string, string> = {}): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'kubb-action-install-'))
  tempDirs.push(dir)
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    writeFileSync(path.join(dir, file), content)
  }
  return dir
}

const kubbPackage = JSON.stringify({ devDependencies: { kubb: '^5.34.0', '@kubb/plugin-ts': '^5.34.0' } })

afterEach(() => {
  vi.clearAllMocks()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('installCommand', () => {
  it('installs exactly what each lockfile pins', () => {
    const dir = makeDir()
    expect(installCommand(dir, { file: 'package-lock.json', manager: 'npm' })).toEqual({ command: 'npm', args: ['ci', '--no-audit', '--no-fund'] })
    expect(installCommand(dir, { file: 'pnpm-lock.yaml', manager: 'pnpm' })).toEqual({ command: 'pnpm', args: ['install', '--frozen-lockfile'] })
    expect(installCommand(dir, { file: 'bun.lock', manager: 'bun' })).toEqual({ command: 'bun', args: ['install', '--frozen-lockfile'] })
  })

  it('uses --frozen-lockfile for Yarn 1 and --immutable for Yarn 2 and later', () => {
    const lockfile = { file: 'yarn.lock', manager: 'yarn' } as const
    expect(installCommand(makeDir({ 'package.json': '{}' }), lockfile).args).toEqual(['install', '--frozen-lockfile'])
    expect(installCommand(makeDir({ 'package.json': JSON.stringify({ packageManager: 'yarn@1.22.22' }) }), lockfile).args).toEqual([
      'install',
      '--frozen-lockfile',
    ])
    expect(installCommand(makeDir({ 'package.json': JSON.stringify({ packageManager: 'yarn@4.5.0' }) }), lockfile).args).toEqual(['install', '--immutable'])
    expect(installCommand(makeDir({ '.yarnrc.yml': '' }), lockfile).args).toEqual(['install', '--immutable'])
  })
})

describe('findLockfile', () => {
  it('finds the lockfile at the workspace root of a monorepo package', () => {
    const root = makeDir({ 'pnpm-lock.yaml': '', 'packages/api/package.json': kubbPackage })

    expect(findLockfile(path.join(root, 'packages/api'), root)).toEqual({ root, lockfile: { file: 'pnpm-lock.yaml', manager: 'pnpm' } })
  })

  it('stops at GITHUB_WORKSPACE', () => {
    const outer = makeDir({ 'package-lock.json': '', 'repo/package.json': kubbPackage })

    expect(findLockfile(path.join(outer, 'repo'), path.join(outer, 'repo'))).toBeUndefined()
  })
})

describe('installEnv', () => {
  it('drops the action inputs and runtime tokens, so install scripts never see them', () => {
    const env = installEnv({
      PATH: '/safe-chain/shims:/usr/bin',
      INPUT_TOKEN: 'kubb-key',
      'INPUT_GITHUB-TOKEN': 'gh-token',
      ACTIONS_RUNTIME_TOKEN: 'runtime',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc',
      ACTIONS_STEP_DEBUG: 'true',
      CI: 'true',
    })

    expect(env).toEqual({ PATH: '/safe-chain/shims:/usr/bin', ACTIONS_STEP_DEBUG: 'true', CI: 'true', COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' })
  })
})

describe('installDependencies', () => {
  it('skips a repository whose package.json does not list Kubb', async () => {
    const dir = makeDir({ 'package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }), 'package-lock.json': '' })

    await expect(installDependencies(dir)).resolves.toBe(false)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('skips a repository with no package.json', async () => {
    await expect(installDependencies(makeDir())).resolves.toBe(false)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('skips the install when an earlier step installed dependencies', async () => {
    const dir = makeDir({ 'package.json': kubbPackage, 'package-lock.json': '', 'node_modules/.keep': '' })

    await expect(installDependencies(dir)).resolves.toBe(false)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('runs npm ci by name in the lockfile folder, without the action inputs', async () => {
    vi.stubEnv('INPUT_TOKEN', 'kubb-key')
    const dir = makeDir({ 'package.json': kubbPackage, 'package-lock.json': '' })

    await expect(installDependencies(dir)).resolves.toBe(true)

    expect(runCommand).toHaveBeenCalledTimes(1)
    const [command, args, env, cwd] = vi.mocked(runCommand).mock.calls[0]!
    expect([command, args, cwd]).toEqual(['npm', ['ci', '--no-audit', '--no-fund'], dir])
    expect(env).not.toHaveProperty('INPUT_TOKEN')
    vi.unstubAllEnvs()
  })

  it('turns on corepack before a pnpm install at the monorepo root', async () => {
    const root = makeDir({ 'pnpm-lock.yaml': '', 'packages/api/package.json': kubbPackage })
    vi.stubEnv('GITHUB_WORKSPACE', root)

    await installDependencies(path.join(root, 'packages/api'))

    expect(vi.mocked(runCommand).mock.calls.map(([command, args, , cwd]) => [command, args, cwd])).toEqual([
      ['corepack', ['enable'], undefined],
      ['pnpm', ['install', '--frozen-lockfile'], root],
    ])
    vi.unstubAllEnvs()
  })

  it('still installs when corepack is missing, in case pnpm is on PATH', async () => {
    vi.mocked(runCommand).mockRejectedValueOnce(new Error('spawn corepack ENOENT'))
    const dir = makeDir({ 'package.json': kubbPackage, 'pnpm-lock.yaml': '' })

    await expect(installDependencies(dir)).resolves.toBe(true)
    expect(vi.mocked(runCommand).mock.calls.at(-1)?.[0]).toBe('pnpm')
  })

  it('fails with a next step when there is no lockfile', async () => {
    const dir = makeDir({ 'package.json': kubbPackage })
    vi.stubEnv('GITHUB_WORKSPACE', dir)

    await expect(installDependencies(dir)).rejects.toThrow(/no lockfile was found/)
    expect(runCommand).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('says how to install manually when the install fails', async () => {
    vi.mocked(runCommand).mockRejectedValueOnce(new Error('npm exited with 1'))
    const dir = makeDir({ 'package.json': kubbPackage, 'package-lock.json': '' })

    await expect(installDependencies(dir)).rejects.toThrow(
      'Could not install dependencies with npm ci --no-audit --no-fund: npm exited with 1. Install them in a step before this action and set `install: false`.',
    )
  })
})
