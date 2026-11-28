import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@actions/core', () => ({ info: vi.fn() }))
vi.mock('@actions/tool-cache', () => ({ find: vi.fn(), cacheDir: vi.fn() }))
vi.mock('../src/utils/process.js', () => ({ runCommand: vi.fn() }))

const toolCache = await import('@actions/tool-cache')
const { runCommand } = await import('../src/utils/process.js')
const { provideTsdown, TSDOWN_VERSION } = await import('../src/utils/tsdown.js')

const tempDirs: Array<string> = []

function makeProject({ withTsdown }: { withTsdown: boolean }): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'kubb-action-tsdown-'))
  tempDirs.push(dir)
  if (withTsdown) {
    mkdirSync(path.join(dir, 'node_modules', 'tsdown'), { recursive: true })
    writeFileSync(path.join(dir, 'node_modules', 'tsdown', 'package.json'), '{}')
  }
  return dir
}

afterEach(() => {
  vi.clearAllMocks()
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('provideTsdown', () => {
  it('leaves PATH alone when the repository installs tsdown itself', async () => {
    await expect(provideTsdown(makeProject({ withTsdown: true }))).resolves.toBeUndefined()
    expect(toolCache.find).not.toHaveBeenCalled()
  })

  it('reuses the tsdown in the tool cache', async () => {
    vi.mocked(toolCache.find).mockReturnValue('/tool-cache/kubb-tsdown/0.23.7/x64')

    await expect(provideTsdown(makeProject({ withTsdown: false }))).resolves.toBe(path.join('/tool-cache/kubb-tsdown/0.23.7/x64', 'node_modules', '.bin'))
    expect(toolCache.find).toHaveBeenCalledWith('kubb-tsdown', TSDOWN_VERSION)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('installs the locked tsdown without install scripts and caches it', async () => {
    vi.mocked(toolCache.find).mockReturnValue('')
    vi.mocked(toolCache.cacheDir).mockResolvedValue('/tool-cache/kubb-tsdown/0.23.7/x64')
    let installed: { manifest: unknown; lockfile: { packages: Record<string, { version?: string }> } } | undefined
    vi.mocked(runCommand).mockImplementation(async (_command, args) => {
      const dir = args.at(-1)!
      installed = {
        manifest: JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')),
        lockfile: JSON.parse(readFileSync(path.join(dir, 'package-lock.json'), 'utf8')),
      }
    })

    await expect(provideTsdown(makeProject({ withTsdown: false }))).resolves.toBe(path.join('/tool-cache/kubb-tsdown/0.23.7/x64', 'node_modules', '.bin'))

    const [command, args] = vi.mocked(runCommand).mock.calls[0]!
    expect([command, args.slice(0, -1)]).toEqual(['npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefix']])
    expect(installed?.manifest).toMatchObject({ dependencies: { tsdown: TSDOWN_VERSION } })
    expect(installed?.lockfile.packages['node_modules/tsdown']?.version).toBe(TSDOWN_VERSION)
    expect(toolCache.cacheDir).toHaveBeenCalledWith(args.at(-1), 'kubb-tsdown', TSDOWN_VERSION)
  })
})
