import { context, getOctokit } from '@actions/github'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { runCommand } from './process.js'
import type { SnapshotChanges, SnapshotDetails, SnapshotDiagnostic } from './cli.js'

const marker = '<!-- kubb-studio-snapshot -->'
type Pull = { head: { ref: string; repo?: { full_name?: string } | null } }

/**
 * Each file table stays short enough that both together keep the comment under GitHub's
 * ~65,536-char limit, even on a package with thousands of generated files.
 */
const MAX_LISTED_FILES = 50

type Status = 'added' | 'changed' | 'removed'

const STATUSES: ReadonlyArray<Status> = ['added', 'changed', 'removed']
// The words `kubb generate` prints, and each file's mark in a `diff` block: GitHub colors `+` green and `-` red.
const STATUS_WORD: Record<Status, string> = { added: 'added', changed: 'modified', removed: 'deleted' }
const STATUS_MARK: Record<Status, string> = { added: '+', changed: '!', removed: '-' }

function commitLink(owner: string, repo: string, commit: string): string {
  return `[\`${commit.slice(0, 7)}\`](https://github.com/${owner}/${repo}/commit/${commit})`
}

/**
 * The commit this run builds: a pull request's head, not the merge commit `context.sha` points at.
 */
export function headSha(): string {
  return (context.payload.pull_request?.head as { sha?: string } | undefined)?.sha ?? context.sha
}

function totalOf(changes: SnapshotChanges): number {
  return changes.added.length + changes.changed.length + changes.removed.length
}

/** `1 added · 2 deleted`: only the non-zero counts, in the words `kubb generate` uses. */
function counts(changes: SnapshotChanges): string {
  return STATUSES.filter((status) => changes[status].length)
    .map((status) => `${changes[status].length} ${STATUS_WORD[status]}`)
    .join(' · ')
}

function day(iso: string): string {
  return iso.slice(0, 10)
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** A collapsed `diff` block of the changed paths: `+` added, `!` modified, `-` deleted. */
function renderFileList({ title, changes }: { title: string; changes: SnapshotChanges }): Array<string> {
  const lines = STATUSES.flatMap((status) => changes[status].map((path) => `${STATUS_MARK[status]} ${path.replaceAll('`', "'")}`))
  const omitted = lines.length - MAX_LISTED_FILES
  if (!lines.length) return []

  return [
    '',
    '<details>',
    `<summary>${plural(lines.length, 'file')} ${title}</summary>`,
    '',
    '```diff',
    ...lines.slice(0, MAX_LISTED_FILES),
    ...(omitted > 0 ? [`…and ${plural(omitted, 'more file')}. Install the package to see everything.`] : []),
    '```',
    '',
    '</details>',
  ]
}

type Comparison = { label: string; changes: SnapshotChanges; fileListTitle: string }

/** The base branch and the previous snapshot, when each has a snapshot to compare with, and a note for each that has none. */
function listComparisons({ snapshot, owner, repo }: { snapshot: SnapshotDetails; owner: string; repo: string }): {
  rows: Array<Comparison>
  notes: Array<string>
} {
  const rows: Array<Comparison> = []
  const notes: Array<string> = []
  const branchChanges = snapshot.branchChanges
  const changes = snapshot.changes

  if (branchChanges) {
    const branch = `\`${branchChanges.branch}\``
    if (branchChanges.base) {
      const at = branchChanges.base.commit ? ` at ${commitLink(owner, repo, branchChanges.base.commit)}` : ''
      // `<summary>` is HTML, where Markdown backticks stay literal.
      rows.push({ label: `Branch ${branch}${at}`, changes: branchChanges, fileListTitle: `changed compared to <code>${branchChanges.branch}</code>` })
    }
    if (!branchChanges.base) {
      notes.push(
        branchChanges.baseFound
          ? `**No snapshot of ${branch} for this package yet.**`
          : `**No snapshot of ${branch} to compare with yet.** Run this workflow on pushes to ${branch} to compare pull requests with it.`,
      )
    }
  }
  if (changes?.base) {
    const at = changes.base.commit ? commitLink(owner, repo, changes.base.commit) : day(changes.base.createdAt)
    rows.push({ label: `Previous snapshot at ${at}`, changes, fileListTitle: 'changed since the previous snapshot' })
  }
  // A first snapshot lists no files: every one is "added" by definition.
  if (changes && !changes.base) notes.push(`**First snapshot for this pull request**: ${plural(totalOf(changes), 'file')} generated`)

  return { rows, notes }
}

/** One table with a row per comparison, the notes, then the files of each comparison that changed any. */
function renderChanges({ snapshot, owner, repo }: { snapshot: SnapshotDetails; owner: string; repo: string }): Array<string> {
  const { rows, notes } = listComparisons({ snapshot, owner, repo })
  const table = rows.length
    ? [
        '',
        '| Compared to | Files changed |',
        '| --- | --- |',
        ...rows.map(({ label, changes }) => `| ${label} | ${totalOf(changes) ? counts(changes) : 'No changes'} |`),
      ]
    : []

  return [...table, ...notes.flatMap((note) => ['', note]), ...rows.flatMap(({ changes, fileListTitle }) => renderFileList({ title: fileListTitle, changes }))]
}

async function upsertComment(body: string, token: string): Promise<void> {
  if (!token || !context.issue.number) return
  const github = getOctokit(token)
  const { owner, repo } = context.repo
  const comments = await github.paginate(github.rest.issues.listComments, { owner, repo, issue_number: context.issue.number })
  const existing = comments.find((item: { body?: string }) => item.body?.includes(marker))
  if (existing) await github.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body })
  else await github.rest.issues.createComment({ owner, repo, issue_number: context.issue.number, body })
}

function commitFooter(owner: string, repo: string): string {
  const sha = headSha()

  return `commit <a href="https://github.com/${owner}/${repo}/commit/${sha}"><code>${sha.slice(0, 7)}</code></a>`
}

export async function updateComment(snapshot: SnapshotDetails, token: string): Promise<void> {
  const { owner, repo } = context.repo
  const body = [
    marker,
    `### Kubb snapshot · \`${snapshot.name ?? 'unnamed'}@${snapshot.version ?? '0.0.0'}\``,
    '',
    '```bash',
    `npm i ${snapshot.url}`,
    '```',
    ...renderChanges({ snapshot, owner, repo }),
    '',
    `**[Download package](${snapshot.url})** · **[Open editor](${snapshot.editorUrl})**`,
    '',
    `<sub>Expires ${snapshot.expiresAt ? day(snapshot.expiresAt) : 'soon'} · ${commitFooter(owner, repo)}</sub>`,
  ].join('\n')

  await upsertComment(body, token)
}

/** Text for one Markdown table cell: a `|` would end the cell and a line break the row. */
const tableCell = (text: string) => text.replaceAll('|', '\\|').replaceAll(/\r?\n/g, ' ')

/** `1 error · 1 warning`, as `kubb generate` counts a failed run. */
function severityCounts(diagnostics: ReadonlyArray<SnapshotDiagnostic>): string {
  const count = (severity: string) => diagnostics.filter((diagnostic) => diagnostic.severity === severity).length
  return (['error', 'warning'] as const)
    .filter((severity) => count(severity))
    .map((severity) => plural(count(severity), severity))
    .join(' · ')
}

const ALERT_BY_SEVERITY: Record<string, string> = { error: 'CAUTION', warning: 'WARNING' }

/**
 * One diagnostic as a GitHub alert, red for an error and yellow for a warning: the code and message, then the rows
 * `kubb generate` prints, `at`, `why`, `fix`, and `docs`.
 */
function renderDiagnostic(diagnostic: SnapshotDiagnostic): Array<string> {
  const at = diagnostic.location?.file
    ? `\`${diagnostic.location.file}${diagnostic.location.line ? `:${diagnostic.location.line}` : ''}\``
    : (diagnostic.location?.pointer ?? diagnostic.location?.ref) && `\`${diagnostic.location.pointer ?? diagnostic.location.ref}\``
  const rows = [
    ['at', at],
    ['why', diagnostic.cause && tableCell(diagnostic.cause)],
    ['fix', diagnostic.help && tableCell(diagnostic.help)],
    ['plugin', diagnostic.plugin && `\`${diagnostic.plugin}\``],
    ['docs', diagnostic.docsUrl && `[${diagnostic.code.toLowerCase().replaceAll('_', '-')}](${diagnostic.docsUrl})`],
  ].filter((row): row is [string, string] => Boolean(row[1]))
  const lines = [
    `[!${ALERT_BY_SEVERITY[diagnostic.severity] ?? 'NOTE'}]`,
    `**${diagnostic.severity}** \`${diagnostic.code}\`: ${tableCell(diagnostic.message)}`,
    ...(rows.length ? ['', '| | |', '| --- | --- |', ...rows.map(([label, value]) => `| ${label} | ${value} |`)] : []),
  ]

  return ['', ...lines.map((line) => (line ? `> ${line}` : '>'))]
}

/**
 * Replaces the snapshot comment with why this run failed, so a failure shows on the pull request
 * even when the step may fail. The previous package no longer matches, so its install line goes.
 * With the run's `diagnostics`, it shows each in the rows `kubb generate` prints, and the log goes
 * in a collapsed section.
 */
export async function updateFailureComment(message: string, token: string, diagnostics: ReadonlyArray<SnapshotDiagnostic> = []): Promise<void> {
  const { owner, repo } = context.repo
  const run = `[workflow run](https://github.com/${owner}/${repo}/actions/runs/${context.runId})`
  const log = ['```text', message.replaceAll('```', "'''"), '```']
  const body = [
    marker,
    '### Kubb snapshot failed',
    '',
    ...(diagnostics.length
      ? [
          `**Generation failed** · ${severityCounts(diagnostics)}. No snapshot was published for this commit.`,
          ...diagnostics.flatMap(renderDiagnostic),
          '',
          `<details>`,
          `<summary>The end of the log</summary>`,
          '',
          ...log,
          '',
          '</details>',
          '',
          `See the ${run} for the full log.`,
        ]
      : [`No snapshot was published for this commit. See the ${run} for the full log.`, '', ...log]),
    '',
    `<sub>${commitFooter(owner, repo)}</sub>`,
  ].join('\n')

  await upsertComment(body, token)
}

export async function initConfig(token: string, config = 'kubb.config.ts'): Promise<boolean> {
  const workingDirectory = process.cwd()
  const configPath = resolve(config)
  if (existsSync(configPath)) return false
  const { owner, repo } = context.repo
  const defaultBranch = context.payload.repository?.default_branch ?? 'main'
  const github = token ? getOctokit(token) : undefined
  if (github) {
    const pulls = await github.paginate(github.rest.pulls.list, { owner, repo, base: defaultBranch, state: 'open' })
    if (pulls.some((pull: Pull) => pull.head.repo?.full_name === `${owner}/${repo}` && pull.head.ref.startsWith('kubb/init-'))) return true
  }
  const branch = `kubb/init-${context.runId}`
  await runCommand('git', ['fetch', 'origin', defaultBranch])
  await runCommand('git', ['switch', '-c', branch, `origin/${defaultBranch}`])
  const configDirectory = dirname(configPath)
  mkdirSync(configDirectory, { recursive: true })
  process.chdir(configDirectory)
  try {
    await runCommand('npx', ['kubb', 'init', '--yes'])
    if (configPath !== resolve(configDirectory, 'kubb.config.ts')) renameSync(resolve(configDirectory, 'kubb.config.ts'), configPath)
  } finally {
    process.chdir(workingDirectory)
  }
  await runCommand('git', ['config', 'user.name', 'github-actions[bot]'])
  await runCommand('git', ['config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com'])
  await runCommand('git', ['add', '-A'])
  await runCommand('git', ['commit', '-m', 'chore: initialize Kubb'])
  await runCommand('git', ['push', '--set-upstream', 'origin', branch])
  if (!github) return true
  await github.rest.pulls.create({
    owner,
    repo,
    head: branch,
    base: defaultBranch,
    title: 'chore: initialize Kubb',
    body: 'Generated by the Kubb snapshot action.',
  })
  return true
}
