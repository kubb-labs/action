import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommandError, captureCommand, runCommand } from '../src/utils/process.js'

afterEach(() => vi.restoreAllMocks())

describe('captureCommand', () => {
  it('captures stdout and routes stderr', async () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    await expect(captureCommand(process.execPath, ['-e', "process.stdout.write('snapshot output'); process.stderr.write('snapshot error')"])).resolves.toBe(
      'snapshot output',
    )
    expect(stdout).not.toHaveBeenCalled()
    expect(stderr).toHaveBeenCalledWith(expect.any(Buffer))
  })

  it('keeps the stdout of a failed command on its error, for the diagnostics of a --json run', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    const error = await captureCommand(process.execPath, ['-e', 'process.stdout.write(\'{"status":"failed"}\'); process.exit(1)']).catch(
      (caught: unknown) => caught,
    )

    expect(error).toBeInstanceOf(CommandError)
    expect((error as CommandError).stdout).toBe('{"status":"failed"}')
  })

  it('rejects a failed command with the end of its stderr', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    await expect(captureCommand(process.execPath, ['-e', "process.stderr.write('Snapshot job failed: offline'); process.exit(1)"])).rejects.toThrow(
      'exited with 1\nSnapshot job failed: offline',
    )
  })
})

describe('runCommand', () => {
  it('runs the command in the given folder', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'kubb-action-process-'))
    try {
      await runCommand(process.execPath, ['-e', "require('node:fs').writeFileSync('cwd.txt', process.cwd())"], process.env, dir)

      expect(readFileSync(path.join(dir, 'cwd.txt'), 'utf8')).toBe(dir)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('rejects a command that exits non-zero', async () => {
    await expect(runCommand(process.execPath, ['-e', 'process.exit(3)'])).rejects.toThrow('exited with 3')
  })
})
