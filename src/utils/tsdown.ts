import { existsSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as core from '@actions/core'
import * as toolCache from '@actions/tool-cache'
import lockfile from '../../tools/tsdown/package-lock.json'
import manifest from '../../tools/tsdown/package.json'
import { runCommand } from './process.js'

const TOOL_NAME = 'kubb-tsdown'

/**
 * The tsdown version `tools/tsdown/package-lock.json` locks.
 */
export const TSDOWN_VERSION = manifest.dependencies.tsdown

/**
 * Returns the folder whose `tsdown` the snapshot finds on PATH, or `undefined` when the repository installs tsdown
 * itself. The first call on a runner installs the locked tsdown into the tool cache, without install scripts.
 */
export async function provideTsdown(workingDirectory: string): Promise<string | undefined> {
  if (existsSync(join(workingDirectory, 'node_modules', 'tsdown', 'package.json'))) return undefined

  const dir = toolCache.find(TOOL_NAME, TSDOWN_VERSION) || (await installTsdown())
  return join(dir, 'node_modules', '.bin')
}

async function installTsdown(): Promise<string> {
  core.info(`Installing tsdown ${TSDOWN_VERSION} for the snapshot build, since the repository has none.`)
  const dir = await mkdtemp(join(tmpdir(), 'kubb-tsdown-'))
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest))
  await writeFile(join(dir, 'package-lock.json'), JSON.stringify(lockfile))
  await runCommand('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix', dir])
  return toolCache.cacheDir(dir, TOOL_NAME, TSDOWN_VERSION)
}
