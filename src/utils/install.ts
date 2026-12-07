import { existsSync, readFileSync } from 'node:fs'
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import * as core from '@actions/core'
import { runCommand } from './process.js'

type Manager = 'npm' | 'pnpm' | 'yarn' | 'bun'

type Lockfile = { file: string; manager: Manager }

type PackageJson = { packageManager?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }

const lockfiles: Array<Lockfile> = [
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
  { file: 'yarn.lock', manager: 'yarn' },
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'npm-shrinkwrap.json', manager: 'npm' },
  { file: 'bun.lock', manager: 'bun' },
  { file: 'bun.lockb', manager: 'bun' },
]

const lockedInstallArgs: Record<Exclude<Manager, 'yarn'>, Array<string>> = {
  npm: ['ci', '--no-audit', '--no-fund'],
  pnpm: ['install', '--frozen-lockfile'],
  bun: ['install', '--frozen-lockfile'],
}

/**
 * Reads `package.json` in `dir`, or returns `undefined` when there is none. A parse error names the
 * file, and a leading byte order mark, which npm accepts, is ignored.
 */
export function readPackageJson(dir: string): PackageJson | undefined {
  const path = join(dir, 'package.json')
  if (!existsSync(path)) return undefined
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')) as PackageJson
  } catch (error) {
    throw new Error(`Could not parse ${path}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
  }
}

// `kubb.config.ts` imports `kubb` and `@kubb/*` plugins, so listing one means the config needs an install.
function hasKubbDependency(pkg: PackageJson | undefined): boolean {
  return Object.keys({ ...pkg?.dependencies, ...pkg?.devDependencies }).some((name) => name === 'kubb' || name.startsWith('@kubb/'))
}

function isOutside(parent: string, dir: string): boolean {
  const rel = relative(parent, dir)
  return rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)
}

/**
 * The closest lockfile at or above `workingDirectory`, stopping at `GITHUB_WORKSPACE`, so a package
 * inside a monorepo installs from the workspace root. When one folder holds several lockfiles, the
 * one `packageManager` names wins. Returns the folder's `package.json` as `pkg`.
 */
export function findLockfile(
  workingDirectory: string,
  workspace = process.env.GITHUB_WORKSPACE,
): { root: string; lockfile: Lockfile; pkg: PackageJson | undefined } | undefined {
  const stop = workspace ? resolve(workspace) : undefined
  let dir = resolve(workingDirectory)
  while (true) {
    const found = lockfiles.filter(({ file }) => existsSync(join(dir, file)))
    if (found.length > 0) {
      const pkg = readPackageJson(dir)
      const named = pkg?.packageManager?.split('@')[0]
      return { root: dir, lockfile: found.find(({ manager }) => manager === named) ?? found[0]!, pkg }
    }
    const parent = dirname(dir)
    if (dir === stop || parent === dir || (stop && isOutside(stop, parent))) return undefined
    dir = parent
  }
}

/**
 * The install command for a lockfile. Each one installs what the lockfile pins instead of resolving
 * new versions, though Yarn 1 can still miss a stale lockfile in some workspace setups.
 */
export function installCommand({ root, lockfile }: { root: string; lockfile: Lockfile }): { command: Manager; args: Array<string> } {
  if (lockfile.manager !== 'yarn') return { command: lockfile.manager, args: lockedInstallArgs[lockfile.manager] }
  const berry = /^__metadata:/m.test(readFileSync(join(root, lockfile.file), 'utf8'))
  return { command: 'yarn', args: ['install', berry ? '--immutable' : '--frozen-lockfile'] }
}

/**
 * The action's environment without its inputs and runtime tokens, so the action does not pass
 * `token` or `github-token` to install scripts. They still run as the same user as the action.
 */
export function installEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const safe = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('INPUT_') && !/^ACTIONS_.*(TOKEN|URL)$/.test(name)))
  return { ...safe, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }
}

/**
 * Whether `command` resolves from `env.PATH`, so a manager the workflow installed, such as with
 * `pnpm/action-setup`, is used as is.
 */
export function isOnPath(command: string, env: NodeJS.ProcessEnv = process.env): boolean {
  const extensions = process.platform === 'win32' ? ['', '.cmd', '.exe'] : ['']
  return (env.PATH ?? '')
    .split(delimiter)
    .filter(Boolean)
    .some((dir) => extensions.some((extension) => existsSync(join(dir, `${command}${extension}`))))
}

/**
 * Installs the repository's dependencies from its lockfile when its `package.json`, or the one next
 * to the lockfile, lists Kubb and nothing installed them yet, so `kubb.config.ts` can import its
 * plugins. Package managers run by name from PATH, so shims such as Aikido Safe Chain check the
 * packages they install. Corepack runs only when `packageManager` names a manager that is not on PATH.
 *
 * Returns whether it installed.
 */
export async function installDependencies(workingDirectory: string): Promise<boolean> {
  const found = findLockfile(workingDirectory)
  const pkg = found?.root === resolve(workingDirectory) ? found.pkg : readPackageJson(workingDirectory)
  if (!hasKubbDependency(pkg) && !hasKubbDependency(found?.pkg)) return false

  if (found && existsSync(join(found.root, 'node_modules'))) return false
  if (existsSync(join(workingDirectory, 'node_modules'))) return false
  if (!found) {
    throw new Error(
      'package.json lists Kubb, but no lockfile was found and node_modules is missing. Commit a lockfile, or install dependencies in a step before this action.',
    )
  }

  const { command, args } = installCommand(found)
  const env = installEnv()
  await core.group(`Install dependencies with ${command}`, async () => {
    if (found.pkg?.packageManager?.startsWith(`${command}@`) && !isOnPath(command, env)) {
      await runCommand('corepack', ['enable', command], { env }).catch((error: unknown) =>
        core.warning(`Could not run corepack enable ${command}: ${error instanceof Error ? error.message : String(error)}`),
      )
    }
    await runCommand(command, args, { env, cwd: found.root }).catch((error: unknown) => {
      throw new Error(
        `Could not install dependencies with ${command} ${args.join(' ')}: ${error instanceof Error ? error.message : String(error)}. Install them in a step before this action.`,
      )
    })
  })
  return true
}
