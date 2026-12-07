import { spawn } from 'node:child_process'

export function runCommand(command: string, args: string[], { env = process.env, cwd }: { env?: NodeJS.ProcessEnv; cwd?: string } = {}): Promise<void> {
  return new Promise((resolveCommand, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit' })
    child.once('error', reject)
    child.once('exit', (code) => (code === 0 ? resolveCommand() : reject(new Error(`${command} exited with ${code}`))))
  })
}

/** A command that exited non-zero, with what it printed on stdout, such as the diagnostics of a `--json` run. */
export class CommandError extends Error {
  override name = 'CommandError'
  constructor(
    message: string,
    readonly stdout: string,
  ) {
    super(message)
  }
}

/**
 * Runs a command, routes stderr to the Actions log, and returns stdout for structured parsing. A
 * failure's error ends with the last of stderr, where the CLI says why it failed, and keeps its stdout.
 */
export function captureCommand(command: string, args: string[], env = process.env): Promise<string> {
  return new Promise((resolveCommand, reject) => {
    const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString()
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      process.stderr.write(chunk)
      stderr = (stderr + chunk.toString()).slice(-2_000)
    })
    child.once('error', reject)
    child.once('exit', (code) => (code === 0 ? resolveCommand(stdout) : reject(new CommandError(`${command} exited with ${code}\n${stderr.trim()}`, stdout))))
  })
}
