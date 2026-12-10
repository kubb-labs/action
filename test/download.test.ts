import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { downloadBuild, tarballName } from '../src/utils/download.js'

const bytes = Buffer.from('fake tarball')
const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`
const headers = { 'x-kubb-package-name': '@acme/api', 'x-kubb-package-version': '1.2.0', 'x-kubb-integrity': integrity }

const fetchMock = vi.fn()
let directory: string

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  directory = mkdtempSync(path.join(tmpdir(), 'kubb-download-'))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  rmSync(directory, { recursive: true, force: true })
})

describe('tarballName', () => {
  it('names the file the way npm pack does', () => {
    expect(tarballName('@acme/api', '1.2.0')).toBe('acme-api-1.2.0.tgz')
    expect(tarballName('petstore', '0.1.0')).toBe('petstore-0.1.0.tgz')
  })
})

describe('downloadBuild', () => {
  it('fetches the package with the CI key in a header and writes it to the directory', async () => {
    fetchMock.mockResolvedValue(new Response(bytes, { headers }))

    const build = await downloadBuild({ token: 'kubb_ci_abc', buildId: 'build-1', directory })

    expect(fetchMock).toHaveBeenCalledWith('https://api.kubb.studio/v1/builds/build-1/package', { headers: { 'x-api-key': 'kubb_ci_abc' } })
    expect(build).toEqual({ tarball: path.join(directory, 'acme-api-1.2.0.tgz'), name: '@acme/api', version: '1.2.0', integrity })
    expect(readFileSync(build.tarball)).toEqual(bytes)
  })

  it('refuses bytes that do not match the integrity Studio stored', async () => {
    fetchMock.mockResolvedValue(new Response(Buffer.from('swapped'), { headers }))

    await expect(downloadBuild({ token: 'kubb_ci_abc', buildId: 'build-1', directory })).rejects.toThrow('does not match its integrity')
  })

  it('says why Studio refused the build', async () => {
    fetchMock.mockResolvedValue(Response.json({ message: 'Build not found' }, { status: 404 }))

    await expect(downloadBuild({ token: 'kubb_ci_abc', buildId: 'build-1', directory })).rejects.toThrow('(HTTP 404): Build not found')
  })

  it('refuses a package without its name, version, or integrity', async () => {
    fetchMock.mockResolvedValue(new Response(bytes))

    await expect(downloadBuild({ token: 'kubb_ci_abc', buildId: 'build-1', directory })).rejects.toThrow('without its name, version, or integrity')
  })

  it.each([
    ['a version that leaves the directory', { 'x-kubb-package-version': '1.0.0/../../x' }],
    ['a version that is not semver', { 'x-kubb-package-version': '$(whoami)' }],
    ['a name that is not an npm name', { 'x-kubb-package-name': '@acme/api;rm' }],
  ])('refuses %s', async (_label, header) => {
    fetchMock.mockResolvedValue(new Response(bytes, { headers: { ...headers, ...header } }))

    await expect(downloadBuild({ token: 'kubb_ci_abc', buildId: 'build-1', directory })).rejects.toThrow('invalid name or version')
  })

  it('accepts a date version', async () => {
    fetchMock.mockResolvedValue(new Response(bytes, { headers: { ...headers, 'x-kubb-package-version': '2026.1210.3' } }))

    await expect(downloadBuild({ token: 'kubb_ci_abc', buildId: 'build-1', directory })).resolves.toMatchObject({ version: '2026.1210.3' })
  })

  it('refuses a build id that is not one, before any request', async () => {
    await expect(downloadBuild({ token: 'kubb_ci_abc', buildId: '../runners', directory })).rejects.toThrow('build-id must be a Kubb Studio build id')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
