import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const runCommand = vi.fn().mockResolvedValue(undefined)
vi.mock('../src/utils/process.js', () => ({ runCommand }))

const existsSync = vi.fn()
const mkdirSync = vi.fn()
const renameSync = vi.fn()
const readFileSync = vi.fn()
const writeFileSync = vi.fn()
vi.mock('node:fs', () => ({ existsSync, mkdirSync, readFileSync, renameSync, writeFileSync }))

const warning = vi.fn()
vi.mock('@actions/core', () => ({ warning }))

const listPulls = vi.fn().mockResolvedValue([])
const createPull = vi.fn().mockResolvedValue(undefined)
const listComments = vi.fn().mockResolvedValue([])
const updateIssueComment = vi.fn().mockResolvedValue(undefined)
const createIssueComment = vi.fn().mockResolvedValue(undefined)
const paginate = vi.fn((fn: unknown, options: unknown) => (fn === listComments ? listComments(options) : listPulls(options)))
const getOctokit = vi.fn(() => ({
  rest: { pulls: { list: listPulls, create: createPull }, issues: { listComments, updateComment: updateIssueComment, createComment: createIssueComment } },
  paginate,
}))

let issueNumber: number | undefined = 42

const payload: { repository: { default_branch: string }; pull_request?: { head: { sha: string } } } = { repository: { default_branch: 'main' } }

vi.mock('@actions/github', () => ({
  context: {
    repo: { owner: 'kubb-labs', repo: 'action' },
    payload,
    runId: 321,
    serverUrl: 'https://github.com',
    get issue() {
      return { owner: 'kubb-labs', repo: 'action', number: issueNumber }
    },
    sha: '9f3e2a1bbccdd00112233445566778899aabbcc',
  },
  getOctokit,
}))

const { initConfig, updateComment, updateFailureComment } = await import('../src/utils/github.js')

beforeEach(() => {
  vi.clearAllMocks()
  runCommand.mockReset().mockResolvedValue(undefined)
  existsSync.mockReset()
  readFileSync.mockReset()
  issueNumber = 42
  delete payload.pull_request
  listPulls.mockResolvedValue([])
  listComments.mockResolvedValue([])
  paginate.mockImplementation((fn: unknown, options: unknown) => (fn === listComments ? listComments(options) : listPulls(options)))
})

afterEach(() => {
  vi.restoreAllMocks()
})

test('does nothing when a Kubb config already exists', async () => {
  existsSync.mockReturnValue(true)

  await expect(initConfig('gh-token', 'kubb.config.ts')).resolves.toBe(false)
  expect(runCommand).not.toHaveBeenCalled()
})

test('runs `kubb init --yes` and opens an initialization pull request when no config exists', async () => {
  existsSync.mockReturnValue(false)

  await expect(initConfig('gh-token', 'kubb.config.ts')).resolves.toBe(true)

  expect(runCommand).toHaveBeenCalledWith('npx', ['kubb', 'init', '--yes'])
  const commandNames = runCommand.mock.calls.map((call) => call[0])
  expect(commandNames).toEqual(['git', 'git', 'npx', 'git', 'git', 'git', 'git', 'git'])
  expect(createPull).toHaveBeenCalledWith(expect.objectContaining({ owner: 'kubb-labs', repo: 'action', base: 'main', title: 'chore: initialize Kubb' }))
})

test('still opens the pull request when `kubb init` wrote the config but its first generation failed', async () => {
  // No config before the run, one after it.
  existsSync.mockReturnValueOnce(false).mockReturnValue(true)
  runCommand.mockImplementation((command: string) => (command === 'npx' ? Promise.reject(new Error('npx exited with 1')) : Promise.resolve()))

  await expect(initConfig('gh-token', 'kubb.config.ts')).resolves.toBe(true)

  const body = createPull.mock.calls[0]![0].body as string
  expect(body).toContain('Kubb could not generate from this config yet')
  expect(body).toContain('https://github.com/kubb-labs/action/actions/runs/321')
})

test('fails when `kubb init` failed before it wrote a config', async () => {
  existsSync.mockReturnValue(false)
  runCommand.mockImplementation((command: string) => (command === 'npx' ? Promise.reject(new Error('npx exited with 1')) : Promise.resolve()))

  await expect(initConfig('gh-token', 'kubb.config.ts')).rejects.toThrow('npx exited with 1')
  expect(createPull).not.toHaveBeenCalled()
})

/** The pathspecs `git add` read from its pathspec file. */
function addedPathspecs(): Array<string> {
  return (writeFileSync.mock.calls[0]![1] as string).split('\0')
}

test('leaves node_modules out of the initialization commit', async () => {
  existsSync.mockReturnValue(false)

  await initConfig('gh-token', 'kubb.config.ts')

  const pathspecFile = writeFileSync.mock.calls[0]![0] as string
  expect(pathspecFile).toContain('kubb-init-pathspec-321')
  expect(runCommand).toHaveBeenCalledWith('git', ['add', '-A', `--pathspec-from-file=${pathspecFile}`, '--pathspec-file-nul'])
  expect(addedPathspecs()).toEqual(['.', ':(exclude,glob)**/node_modules/**'])
})

test('leaves the generated files and kubb-lock.json out of the initialization commit', async () => {
  // No config before the run. After it, `kubb init` has written kubb-lock.json.
  existsSync.mockReturnValueOnce(false).mockReturnValue(true)
  readFileSync.mockReturnValue(
    JSON.stringify({ lockfileVersion: 1, files: { 'src/gen/types/Pet.ts': { source: 'a', output: 'b' }, '../outside.ts': { source: 'a', output: 'b' } } }),
  )

  await initConfig('gh-token', 'kubb.config.ts')

  expect(addedPathspecs()).toEqual(['.', ':(exclude,glob)**/node_modules/**', ':(exclude,literal)kubb-lock.json', ':(exclude,literal)src/gen/types/Pet.ts'])
  expect(warning).not.toHaveBeenCalled()
})

test('warns when kubb-lock.json cannot be read, and still leaves it out of the initialization commit', async () => {
  existsSync.mockReturnValueOnce(false).mockReturnValue(true)
  readFileSync.mockReturnValue('{')

  await initConfig('gh-token', 'kubb.config.ts')

  expect(addedPathspecs()).toEqual(['.', ':(exclude,glob)**/node_modules/**', ':(exclude,literal)kubb-lock.json'])
  expect(warning).toHaveBeenCalledWith('Could not read kubb-lock.json, so the init pull request may include generated files.')
})

test('says in the initialization pull request that the generated files are left out', async () => {
  existsSync.mockReturnValue(false)

  await initConfig('gh-token', 'kubb.config.ts')

  const body = createPull.mock.calls[0]![0].body as string
  expect(body).toContain('adds the Kubb config and its dependencies, not the generated files')
})

test('skips creating another pull request when one is already open', async () => {
  existsSync.mockReturnValue(false)
  listPulls.mockResolvedValue([{ head: { ref: 'kubb/init-1', repo: { full_name: 'kubb-labs/action' } } }])

  await expect(initConfig('gh-token', 'kubb.config.ts')).resolves.toBe(true)

  expect(runCommand).not.toHaveBeenCalled()
  expect(createPull).not.toHaveBeenCalled()
})

const build = {
  id: 'build-1',
  name: '@acme/api',
  version: '1.0.0',
  integrity: 'sha512-abc',
  url: 'https://kubb.studio/packages/@acme/api.tgz',
  versionUrl: 'https://kubb.studio/packages/@acme/api/-/api-1.0.0.tgz',
  buildIdUrl: 'https://kubb.studio/packages/build-1/build.tgz',
  expiresAt: '2026-01-08T00:00:00.000Z',
  runnerUrl: 'https://kubb.studio/runners/brave-otter',
  editorUrl: 'https://kubb.studio/runners/brave-otter/editor',
}

test('does nothing off a pull request, where there is no comment to update', async () => {
  issueNumber = undefined

  await updateComment(build, 'gh-token')

  expect(createIssueComment).not.toHaveBeenCalled()
})

test('creates the comment on the first build, with no changes block', async () => {
  await updateComment(build, 'gh-token')

  expect(createIssueComment).toHaveBeenCalledOnce()
  const body = createIssueComment.mock.calls[0]![0].body as string
  expect(body).toContain('# This version\nnpm i https://kubb.studio/packages/@acme/api/-/api-1.0.0.tgz')
  expect(body).toContain('# Latest release\nnpm i https://kubb.studio/packages/@acme/api.tgz')
  expect(body).toContain('**[Open editor](https://kubb.studio/runners/brave-otter/editor)**')
  expect(body).not.toContain('| Compared to |')
  expect(body).not.toContain('First build')
})

test('prints one install command when the CLI sends no version url', async () => {
  await updateComment({ ...build, versionUrl: undefined }, 'gh-token')

  const body = createIssueComment.mock.calls[0]![0].body as string
  expect(body).toContain('```bash\nnpm i https://kubb.studio/packages/@acme/api.tgz\n```')
  expect(body).not.toContain('# This version')
})

test('prints one install command for a preview, whose url is its version url', async () => {
  await updateComment({ ...build, url: build.versionUrl! }, 'gh-token')

  const body = createIssueComment.mock.calls[0]![0].body as string
  expect(body).toContain('```bash\nnpm i https://kubb.studio/packages/@acme/api/-/api-1.0.0.tgz\n```')
  expect(body).not.toContain('# Latest release')
})

test('links where the publish command put the build, with no install command', async () => {
  const publishedUrl = 'https://www.npmjs.com/package/@acme/api/v/1.0.0'
  await updateComment({ ...build, url: publishedUrl, versionUrl: undefined, publishedUrl }, 'gh-token')

  const body = createIssueComment.mock.calls[0]![0].body as string
  expect(body).toContain(`Published to ${publishedUrl}`)
  expect(body).toContain(`**[View package](${publishedUrl})**`)
  expect(body).not.toContain('npm i')
  expect(body).not.toContain('Download package')
})

test('reports a first build when Studio sent changes with no base', async () => {
  await updateComment({ ...build, changes: { base: null, added: ['pet.ts', 'user.ts'], modified: [], deleted: [] } }, 'gh-token')

  const body = createIssueComment.mock.calls[0]![0].body as string
  expect(body).toContain('**First build for this pull request**: 2 files generated')
  expect(body).not.toContain('<details>')
})

test('summarizes and lists changes against the previous build, linking its commit', async () => {
  await updateComment(
    {
      ...build,
      changes: {
        base: { id: 'build-0', version: '1.0.0', commit: '9f3e2a1bbccdd00112233445566778899aabbcc', createdAt: '2026-01-01T00:00:00.000Z' },
        added: ['models/PetStatus.ts'],
        modified: ['clients/updatePet.ts'],
        deleted: ['models/LegacyPetStatus.ts'],
      },
    },
    'gh-token',
  )

  const body = createIssueComment.mock.calls[0]![0].body as string
  expect(body).toContain(
    '| Previous build at [`9f3e2a1`](https://github.com/kubb-labs/action/commit/9f3e2a1bbccdd00112233445566778899aabbcc) | 1 added · 1 modified · 1 deleted |',
  )
  expect(body).toContain('```diff\n+ models/PetStatus.ts\n! clients/updatePet.ts\n- models/LegacyPetStatus.ts\n```')
  expect(body).toContain('<summary>3 files changed since the previous build</summary>')
})

test('reports no changes without a file list when nothing changed', async () => {
  await updateComment(
    {
      ...build,
      changes: { base: { id: 'build-0', version: '1.0.0', createdAt: '2026-01-01T00:00:00.000Z' }, added: [], modified: [], deleted: [] },
    },
    'gh-token',
  )

  const body = createIssueComment.mock.calls[0]![0].body as string
  expect(body).toContain('| Previous build at 2026-01-01 | No changes |')
  expect(body).toContain('Expires 2026-01-08 ·')
  expect(body).toContain('**[Download package](https://kubb.studio/packages/@acme/api/-/api-1.0.0.tgz)**')
  expect(body).not.toContain('<details>')
})

test('caps the listed files and says how many more, past the GitHub comment size limit', async () => {
  const added = Array.from({ length: 62 }, (_, index) => `file-${index}.ts`)

  await updateComment(
    {
      ...build,
      changes: { base: { id: 'build-0', version: '1.0.0', createdAt: '2026-01-01T00:00:00.000Z' }, added, modified: [], deleted: [] },
    },
    'gh-token',
  )

  const body = createIssueComment.mock.calls[0]![0].body as string
  expect(body).toContain('file-49.ts')
  expect(body).not.toContain('file-50.ts')
  expect(body).toContain('…and 12 more files. Install the package to see everything.')
})

test('updates the existing comment instead of creating a second one', async () => {
  listComments.mockResolvedValue([{ id: 7, body: '<!-- kubb-studio-build -->\nold' }])

  await updateComment(build, 'gh-token')

  expect(updateIssueComment).toHaveBeenCalledWith(expect.objectContaining({ comment_id: 7 }))
  expect(createIssueComment).not.toHaveBeenCalled()
})

const main = { id: 'build-main', version: '1.0.0', commit: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', createdAt: '2026-01-01T00:00:00.000Z' }

function commentBody(): string {
  return (createIssueComment.mock.calls[0]![0] as { body: string }).body
}

test('leads with the changes against the base branch, linking its build commit', async () => {
  await updateComment(
    {
      ...build,
      branchChanges: { branch: 'main', base: main, added: ['models/PetStatus.ts'], modified: ['models/Pet.ts'], deleted: [], baseFound: true },
      changes: { base: null, added: ['models/Pet.ts', 'models/PetStatus.ts'], modified: [], deleted: [] },
    },
    'gh-token',
  )

  const body = commentBody()
  expect(body).toContain(
    '| Branch `main` at [`a1b2c3d`](https://github.com/kubb-labs/action/commit/a1b2c3d4e5f60718293a4b5c6d7e8f9012345678) | 1 added · 1 modified |',
  )
  expect(body).toContain('+ models/PetStatus.ts')
  expect(body).toContain('<summary>2 files changed compared to <code>main</code></summary>')
  expect(body.indexOf('| Branch `main` at')).toBeLessThan(body.indexOf('First build for this pull request'))
})

test('says when the pull request changes nothing against the base branch', async () => {
  await updateComment(
    { ...build, branchChanges: { branch: 'main', base: { ...main, commit: undefined }, added: [], modified: [], deleted: [], baseFound: true } },
    'gh-token',
  )

  expect(commentBody()).toContain('| Branch `main` | No changes |')
  expect(commentBody()).not.toContain('<details>')
})

test('says how to get a base branch build when no runner has run there yet', async () => {
  await updateComment({ ...build, branchChanges: { branch: 'main', base: null, added: [], modified: [], deleted: [], baseFound: false } }, 'gh-token')

  expect(commentBody()).toContain('**No build of `main` to compare with yet.** Run this workflow on pushes to `main` to compare pull requests with it.')
})

test('says the package is new to the base branch when its runner exists but has no build yet', async () => {
  await updateComment({ ...build, branchChanges: { branch: 'main', base: null, added: [], modified: [], deleted: [], baseFound: true } }, 'gh-token')

  expect(commentBody()).toContain('**No build of `main` for this package yet.**')
  expect(commentBody()).not.toContain('Run this workflow on pushes to')
})

test("links the pull request's head commit, not the merge commit the run checks out", async () => {
  payload.pull_request = { head: { sha: 'feedface00112233445566778899aabbccddeeff' } }

  await updateComment(build, 'gh-token')

  expect(commentBody()).toContain(
    'commit <a href="https://github.com/kubb-labs/action/commit/feedface00112233445566778899aabbccddeeff"><code>feedfac</code></a>',
  )
})

test('replaces the comment with the failure and a link to the run', async () => {
  listComments.mockResolvedValue([{ id: 7, body: '<!-- kubb-studio-build -->\nold' }])

  await updateFailureComment('Build job failed: offline', 'gh-token')

  const body = (updateIssueComment.mock.calls[0]![0] as { body: string }).body
  expect(body).toContain('### Kubb build failed')
  expect(body).toContain('Build job failed: offline')
  expect(body).toContain('https://github.com/kubb-labs/action/actions/runs/321')
  expect(body).not.toContain('npm i')
})

test('shows each diagnostic of a failed run in the rows kubb generate prints, with the log collapsed', async () => {
  listComments.mockResolvedValue([{ id: 7, body: '<!-- kubb-studio-build -->\nold' }])

  await updateFailureComment('kubb exited with 1\nlog tail', 'gh-token', [
    {
      code: 'KUBB_REF_NOT_FOUND',
      severity: 'error',
      message: 'Could not find a definition for #/components/schemas/Missing.',
      cause: 'A `$ref` could not be resolved in the source document.',
      help: 'Add the schema under `components.schemas`, or fix the `$ref`.',
      location: { pointer: '#/components/schemas/Missing' },
      docsUrl: 'https://kubb.dev/docs/5.x/reference/diagnostics#kubb-ref-not-found',
    },
    { code: 'KUBB_INVALID_SPEC', severity: 'warning', message: 'A | B is not a valid name.' },
  ])

  const body = (updateIssueComment.mock.calls[0]![0] as { body: string }).body
  expect(body).toContain('**Generation failed** · 1 error · 1 warning. No build was published for this commit.')
  // Each diagnostic is a GitHub alert: red for an error, yellow for a warning.
  expect(body).toContain('> [!CAUTION]\n> **error** `KUBB_REF_NOT_FOUND`: Could not find a definition for #/components/schemas/Missing.')
  expect(body).toContain('> | at | `#/components/schemas/Missing` |')
  expect(body).toContain('> | why | A `$ref` could not be resolved in the source document. |')
  expect(body).toContain('> | docs | [kubb-ref-not-found](https://kubb.dev/docs/5.x/reference/diagnostics#kubb-ref-not-found) |')
  // A `|` in a message would end the table cell.
  expect(body).toContain('> [!WARNING]\n> **warning** `KUBB_INVALID_SPEC`: A \\| B is not a valid name.')
  expect(body).toContain('<summary>The end of the log</summary>')
  expect(body).toContain('log tail')
})
