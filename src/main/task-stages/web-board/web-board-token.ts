import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

/** In the Borca profile folder, never in a repo; keeps the phone URL stable across restarts. */
export const WEB_BOARD_TOKEN_FILE = 'task-stages-web-token'

/** 32 random bytes = 256 bits, base64url (43 characters). */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43,128}$/

export function webBoardTokenPath(profileDir: string): string {
  return join(profileDir, WEB_BOARD_TOKEN_FILE)
}

export function newWebBoardToken(): string {
  return randomBytes(32).toString('base64url')
}

/** Reads the saved token, or creates one (mode 0600). A malformed file is replaced. */
export async function loadOrCreateWebBoardToken(profileDir: string): Promise<string> {
  const path = webBoardTokenPath(profileDir)
  try {
    const saved = (await readFile(path, 'utf8')).trim()
    if (TOKEN_SHAPE.test(saved)) {
      return saved
    }
  } catch {
    // Missing: create it below.
  }
  const token = newWebBoardToken()
  await writeFile(path, `${token}\n`, { encoding: 'utf8', mode: 0o600 })
  // mode only applies when the file is created; tighten an existing (malformed) one too.
  await chmod(path, 0o600).catch(() => {})
  return token
}

const digest = (value: string): Buffer => createHash('sha256').update(value, 'utf8').digest()

/** Constant-time: compares equal-length SHA-256 digests, so length leaks nothing either. */
export function webBoardTokenMatches(candidate: string | null | undefined, token: string): boolean {
  if (typeof candidate !== 'string' || candidate === '' || token === '') {
    return false
  }
  return timingSafeEqual(digest(candidate), digest(token))
}
