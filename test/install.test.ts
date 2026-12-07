import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@actions/core', () => ({
  info: vi.fn(),
  warning: vi.fn(),
  group: vi.fn(async (_name: string, fn: () => Promise<unknown>) => fn()),
}))
vi.mock('../src/utils/process.js', () => ({ runCommand: vi.fn().mockResolvedValue(undefined) }))

const { runCommand } = await import('../src/utils/process.js')
const { findLockfile, installCommand, installDependencies, installEnv, isOnPath, readPackageJson } = await import('../src/utils/install.js')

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
const berryLockfile = '__metadata:\n  version: 8\n'
const classicLockfile = '# yarn lockfile v1\n'

beforeEach(() => {
  // An empty PATH, so no package manager counts as installed unless a test puts one there.
  vi.stubEnv('PATH', makeDir())
})

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllEnvs()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function calls(): Array<[string, Array<string>, string | undefined]> {
  return vi.mocked(runCommand).mock.calls.map(([command, args, options]) => [command, args, options?.cwd])
}

describe('readPackageJson', () => {
  it('names the file when package.json does not parse', () => {
    const dir = makeDir({ 'package.json': '{ "name": ' })

    expect(() => readPackageJson(dir)).toThrow(`Could not parse ${path.join(dir, 'package.json')}:`)
  })

  it('ignores a leading byte order mark, as npm does', () => {
    expect(readPackageJson(makeDir({ 'package.json': '﻿{"name":"api"}' }))).toEqual({ name: 'api' })
  })
})

describe('installCommand', () => {
  it('installs exactly what each lockfile pins', () => {
    const root = makeDir()
    expect(installCommand({ root, lockfile: { file: 'package-lock.json', manager: 'npm' } })).toEqual({
      command: 'npm',
      args: ['ci', '--no-audit', '--no-fund'],
    })
    expect(installCommand({ root, lockfile: { file: 'pnpm-lock.yaml', manager: 'pnpm' } })).toEqual({ command: 'pnpm', args: ['install', '--frozen-lockfile'] })
    expect(installCommand({ root, lockfile: { file: 'bun.lock', manager: 'bun' } })).toEqual({ command: 'bun', args: ['install', '--frozen-lockfile'] })
  })

  it('tells Yarn 1 from Yarn 2 and later by the lockfile', () => {
    const lockfile = { file: 'yarn.lock', manager: 'yarn' } as const
    expect(installCommand({ root: makeDir({ 'yarn.lock': classicLockfile }), lockfile }).args).toEqual(['install', '--frozen-lockfile'])
    expect(installCommand({ root: makeDir({ 'yarn.lock': berryLockfile }), lockfile }).args).toEqual(['install', '--immutable'])
  })
})

describe('findLockfile', () => {
  it('finds the lockfile at the workspace root of a monorepo package', () => {
    const root = makeDir({ 'pnpm-lock.yaml': '', 'packages/api/package.json': kubbPackage })

    expect(findLockfile(path.join(root, 'packages/api'), root)).toMatchObject({ root, lockfile: { file: 'pnpm-lock.yaml', manager: 'pnpm' } })
  })

  it('stops at GITHUB_WORKSPACE', () => {
    const outer = makeDir({ 'package-lock.json': '', 'repo/package.json': kubbPackage })

    expect(findLockfile(path.join(outer, 'repo'), path.join(outer, 'repo'))).toBeUndefined()
  })

  it('checks a working directory outside GITHUB_WORKSPACE, then stops', () => {
    const outer = makeDir({ 'package-lock.json': '', 'elsewhere/package.json': kubbPackage, 'repo/.keep': '' })

    expect(findLockfile(path.join(outer, 'elsewhere'), path.join(outer, 'repo'))).toBeUndefined()
  })

  it('keeps walking through a folder whose name starts with two dots', () => {
    const root = makeDir({ 'package-lock.json': '', '..cache/api/package.json': kubbPackage })

    expect(findLockfile(path.join(root, '..cache/api'), root)?.root).toBe(root)
  })

  it('prefers the lockfile packageManager names when a folder holds several', () => {
    const root = makeDir({ 'pnpm-lock.yaml': '', 'package-lock.json': '', 'package.json': JSON.stringify({ packageManager: 'npm@11.0.0' }) })

    expect(findLockfile(root, root)?.lockfile).toEqual({ file: 'package-lock.json', manager: 'npm' })
  })
})

describe('installEnv', () => {
  it('drops the action inputs and runtime tokens, so install scripts do not get them', () => {
    const env = installEnv({
      PATH: '/safe-chain/shims:/usr/bin',
      INPUT_TOKEN: 'kubb-key',
      'INPUT_GITHUB-TOKEN': 'gh-token',
      ACTIONS_RUNTIME_TOKEN: 'runtime',
      ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc',
      ACTIONS_STEP_DEBUG: 'true',
      NPM_TOKEN: 'registry-token',
    })

    expect(env).toEqual({
      PATH: '/safe-chain/shims:/usr/bin',
      ACTIONS_STEP_DEBUG: 'true',
      NPM_TOKEN: 'registry-token',
      COREPACK_ENABLE_DOWNLOAD_PROMPT: '0',
    })
  })
})

describe('isOnPath', () => {
  it('finds a command in one of the PATH folders', () => {
    const bin = makeDir({ pnpm: '' })

    expect(isOnPath('pnpm', { PATH: [makeDir(), bin].join(path.delimiter) })).toBe(true)
    expect(isOnPath('yarn', { PATH: bin })).toBe(false)
  })
})

describe('installDependencies', () => {
  it('skips a repository whose package.json does not list Kubb', async () => {
    const dir = makeDir({ 'package.json': JSON.stringify({ dependencies: { react: '^19.0.0' } }), 'package-lock.json': '' })

    await expect(installDependencies(dir)).resolves.toBe(false)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('skips a repository with no package.json', async () => {
    const dir = makeDir()
    vi.stubEnv('GITHUB_WORKSPACE', dir)

    await expect(installDependencies(dir)).resolves.toBe(false)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('installs when only the root package.json of a monorepo lists Kubb', async () => {
    const root = makeDir({ 'package.json': kubbPackage, 'package-lock.json': '', 'api/kubb.config.ts': '' })
    vi.stubEnv('GITHUB_WORKSPACE', root)

    await expect(installDependencies(path.join(root, 'api'))).resolves.toBe(true)
    expect(calls()).toEqual([['npm', ['ci', '--no-audit', '--no-fund'], root]])
  })

  it('skips the install when an earlier step installed dependencies', async () => {
    const dir = makeDir({ 'package.json': kubbPackage, 'package-lock.json': '', 'node_modules/.keep': '' })

    await expect(installDependencies(dir)).resolves.toBe(false)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('skips the install when the workspace root has node_modules but the package has none', async () => {
    const root = makeDir({ 'pnpm-lock.yaml': '', 'node_modules/.keep': '', 'packages/api/package.json': kubbPackage })
    vi.stubEnv('GITHUB_WORKSPACE', root)

    await expect(installDependencies(path.join(root, 'packages/api'))).resolves.toBe(false)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('runs npm ci by name in the lockfile folder, without the action inputs', async () => {
    vi.stubEnv('INPUT_TOKEN', 'kubb-key')
    const dir = makeDir({ 'package.json': kubbPackage, 'package-lock.json': '' })

    await expect(installDependencies(dir)).resolves.toBe(true)

    expect(calls()).toEqual([['npm', ['ci', '--no-audit', '--no-fund'], dir]])
    expect(vi.mocked(runCommand).mock.calls[0]?.[2]?.env).not.toHaveProperty('INPUT_TOKEN')
  })

  it('enables only the manager packageManager names when it is not on PATH', async () => {
    const root = makeDir({ 'pnpm-lock.yaml': '', 'package.json': JSON.stringify({ packageManager: 'pnpm@10.4.0' }), 'packages/api/package.json': kubbPackage })
    vi.stubEnv('GITHUB_WORKSPACE', root)

    await installDependencies(path.join(root, 'packages/api'))

    expect(calls()).toEqual([
      ['corepack', ['enable', 'pnpm'], undefined],
      ['pnpm', ['install', '--frozen-lockfile'], root],
    ])
  })

  it('uses a manager already on PATH without corepack', async () => {
    vi.stubEnv('PATH', makeDir({ pnpm: '' }))
    const dir = makeDir({ 'pnpm-lock.yaml': '', 'package.json': JSON.stringify({ ...JSON.parse(kubbPackage), packageManager: 'pnpm@10.4.0' }) })

    await installDependencies(dir)

    expect(calls()).toEqual([['pnpm', ['install', '--frozen-lockfile'], dir]])
  })

  it('leaves corepack alone when packageManager is not set', async () => {
    const dir = makeDir({ 'package.json': kubbPackage, 'pnpm-lock.yaml': '' })

    await installDependencies(dir)

    expect(calls()).toEqual([['pnpm', ['install', '--frozen-lockfile'], dir]])
  })

  it('installs Yarn 2 and later with --immutable through corepack', async () => {
    const dir = makeDir({ 'yarn.lock': berryLockfile, 'package.json': JSON.stringify({ ...JSON.parse(kubbPackage), packageManager: 'yarn@4.5.0' }) })

    await installDependencies(dir)

    expect(calls()).toEqual([
      ['corepack', ['enable', 'yarn'], undefined],
      ['yarn', ['install', '--immutable'], dir],
    ])
  })

  it('still installs when corepack fails, in case the manager resolves anyway', async () => {
    vi.mocked(runCommand).mockRejectedValueOnce(new Error('spawn corepack ENOENT'))
    const dir = makeDir({ 'pnpm-lock.yaml': '', 'package.json': JSON.stringify({ ...JSON.parse(kubbPackage), packageManager: 'pnpm@10.4.0' }) })

    await expect(installDependencies(dir)).resolves.toBe(true)
    expect(calls().at(-1)?.[0]).toBe('pnpm')
  })

  it('fails with a next step when there is no lockfile', async () => {
    const dir = makeDir({ 'package.json': kubbPackage })
    vi.stubEnv('GITHUB_WORKSPACE', dir)

    await expect(installDependencies(dir)).rejects.toThrow('Commit a lockfile, or install dependencies in a step before this action.')
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('says how to install manually when the install fails', async () => {
    vi.mocked(runCommand).mockRejectedValueOnce(new Error('npm exited with 1'))
    const dir = makeDir({ 'package.json': kubbPackage, 'package-lock.json': '' })

    await expect(installDependencies(dir)).rejects.toThrow(
      'Could not install dependencies with npm ci --no-audit --no-fund: npm exited with 1. Install them in a step before this action.',
    )
  })
})
