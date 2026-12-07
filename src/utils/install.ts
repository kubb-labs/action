import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import * as core from '@actions/core'
import { runCommand } from './process.js'

type Lockfile = { file: string; manager: 'npm' | 'pnpm' | 'yarn' | 'bun' }

const lockfiles: Array<Lockfile> = [
  { file: 'pnpm-lock.yaml', manager: 'pnpm' },
  { file: 'yarn.lock', manager: 'yarn' },
  { file: 'package-lock.json', manager: 'npm' },
  { file: 'npm-shrinkwrap.json', manager: 'npm' },
  { file: 'bun.lock', manager: 'bun' },
  { file: 'bun.lockb', manager: 'bun' },
]

type PackageJson = { packageManager?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }

function readPackageJson(dir: string): PackageJson | undefined {
  const path = join(dir, 'package.json')
  if (!existsSync(path)) return undefined
  return JSON.parse(readFileSync(path, 'utf8')) as PackageJson
}

/** Whether the package lists `kubb` or an `@kubb/*` package, so its config imports need an install. */
function dependsOnKubb(pkg: PackageJson): boolean {
  return Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((name) => name === 'kubb' || name.startsWith('@kubb/'))
}

/**
 * The closest lockfile at or above `workingDirectory`, stopping at `GITHUB_WORKSPACE`, so a package
 * inside a monorepo installs from the workspace root.
 */
export function findLockfile(workingDirectory: string, workspace = process.env.GITHUB_WORKSPACE): { root: string; lockfile: Lockfile } | undefined {
  const stop = workspace ? resolve(workspace) : undefined
  let dir = resolve(workingDirectory)
  while (true) {
    const lockfile = lockfiles.find(({ file }) => existsSync(join(dir, file)))
    if (lockfile) return { root: dir, lockfile }
    const parent = dirname(dir)
    if (dir === stop || parent === dir || (stop && relative(stop, parent).startsWith('..'))) return undefined
    dir = parent
  }
}

/**
 * The install command for a lockfile. Each one installs exactly what the lockfile pins and fails
 * instead of resolving new versions.
 */
export function installCommand(root: string, { manager }: Lockfile): { command: string; args: Array<string> } {
  if (manager === 'npm') return { command: 'npm', args: ['ci', '--no-audit', '--no-fund'] }
  if (manager === 'pnpm') return { command: 'pnpm', args: ['install', '--frozen-lockfile'] }
  if (manager === 'bun') return { command: 'bun', args: ['install', '--frozen-lockfile'] }
  const packageManager = readPackageJson(root)?.packageManager ?? ''
  const classic = !existsSync(join(root, '.yarnrc.yml')) && !/^yarn@([2-9]|\d{2,})\./.test(packageManager)
  return { command: 'yarn', args: classic ? ['install', '--frozen-lockfile'] : ['install', '--immutable'] }
}

/**
 * The action's environment without its inputs and runtime tokens. Install scripts of the
 * repository's dependencies then see what a `run:` step would, and never the Kubb or GitHub token.
 */
export function installEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const safe = Object.fromEntries(Object.entries(env).filter(([name]) => !name.startsWith('INPUT_') && !/^ACTIONS_.*(TOKEN|URL)$/.test(name)))
  return { ...safe, COREPACK_ENABLE_DOWNLOAD_PROMPT: '0' }
}

/**
 * Installs the repository's dependencies from its lockfile when its `package.json` lists Kubb and
 * nothing installed them yet, so `kubb.config.ts` can import its plugins. Package managers run by
 * name from PATH, so shims such as Aikido Safe Chain check every package.
 *
 * Returns whether it installed.
 */
export async function installDependencies(workingDirectory: string): Promise<boolean> {
  const pkg = readPackageJson(workingDirectory)
  if (!pkg || !dependsOnKubb(pkg)) return false

  const found = findLockfile(workingDirectory)
  if (found && existsSync(join(found.root, 'node_modules'))) return false
  if (existsSync(join(workingDirectory, 'node_modules'))) return false
  if (!found) {
    throw new Error(
      'package.json lists Kubb, but no lockfile was found and node_modules is missing. Commit a lockfile, or install dependencies in a step before this action and set `install: false`.',
    )
  }

  const { command, args } = installCommand(found.root, found.lockfile)
  const env = installEnv()
  await core.group(`Install dependencies with ${command}`, async () => {
    if (command === 'pnpm' || command === 'yarn') {
      await runCommand('corepack', ['enable'], env).catch((error: unknown) =>
        core.warning(`Could not run corepack enable, so ${command} must already be on PATH: ${String(error)}`),
      )
    }
    await runCommand(command, args, env, found.root).catch((error: unknown) => {
      throw new Error(
        `Could not install dependencies with ${command} ${args.join(' ')}: ${error instanceof Error ? error.message : String(error)}. Install them in a step before this action and set \`install: false\`.`,
      )
    })
  })
  return true
}
