import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  loadOrCreateWebBoardToken,
  webBoardTokenMatches,
  webBoardTokenPath
} from './web-board-token'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})
async function root(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'web-board-token-'))
  roots.push(dir)
  return dir
}

describe('web board token', () => {
  it('creates a 256-bit token once (mode 0600) and reuses it', async () => {
    const dir = await root()
    const token = await loadOrCreateWebBoardToken(dir)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(Buffer.from(token, 'base64url')).toHaveLength(32)
    expect(await loadOrCreateWebBoardToken(dir)).toBe(token)
    expect((await readFile(webBoardTokenPath(dir), 'utf8')).trim()).toBe(token)
    if (process.platform !== 'win32') {
      expect((await stat(webBoardTokenPath(dir))).mode & 0o777).toBe(0o600)
    }
  })

  it('replaces a malformed token file', async () => {
    const dir = await root()
    await writeFile(webBoardTokenPath(dir), 'short', { mode: 0o644 })
    const token = await loadOrCreateWebBoardToken(dir)
    expect(token).not.toBe('short')
    expect(token).toHaveLength(43)
    if (process.platform !== 'win32') {
      expect((await stat(webBoardTokenPath(dir))).mode & 0o777).toBe(0o600)
    }
  })

  it('matches only the exact token', () => {
    const token = 'a'.repeat(43)
    expect(webBoardTokenMatches(token, token)).toBe(true)
    for (const wrong of ['a'.repeat(42), 'a'.repeat(44), 'b'.repeat(43), '', null, undefined]) {
      expect(webBoardTokenMatches(wrong, token)).toBe(false)
    }
    expect(webBoardTokenMatches('', '')).toBe(false)
  })
})
