import { afterEach, describe, expect, it, vi } from 'vitest'
import { CommandError, captureCommand } from '../src/utils/process.js'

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
