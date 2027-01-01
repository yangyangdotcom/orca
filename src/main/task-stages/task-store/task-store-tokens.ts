import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { botIdentity } from '#shared/task-stages/task-store/task-store-registry'
import type { StoreIdentity, StoreRegistry } from '#shared/task-stages/task-store/task-store-types'

/**
 * Task API tokens (docs/borca-task-store.md, "Tokens"). One file per bot, created on first start:
 *   <store>/tokens/bots/<bot id>.token   scoped to that bot's project (the lead bot: whole project)
 *   <store>/tokens/admin.token           Ben: every project, accepted on 127.0.0.1 only
 * Only the store folder holds them, never a repo. Delete a file and restart Borca (or wait for the
 * next config reload) to rotate it.
 */

export const TOKENS_DIR = 'tokens'
export const ADMIN_TOKEN_FILE = 'admin.token'
export const BOT_TOKENS_DIR = 'bots'
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43,128}$/

export function tokenDigest(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

export function botTokenPath(root: string, bot: string): string {
  return join(root, TOKENS_DIR, BOT_TOKENS_DIR, `${bot}.token`)
}

export function adminTokenPath(root: string): string {
  return join(root, TOKENS_DIR, ADMIN_TOKEN_FILE)
}

async function loadOrCreate(path: string): Promise<string> {
  try {
    const saved = (await readFile(path, 'utf8')).trim()
    if (TOKEN_SHAPE.test(saved)) {
      return saved
    }
  } catch {
    // Missing: create it below.
  }
  const token = randomBytes(32).toString('base64url')
  await writeFile(path, `${token}\n`, { encoding: 'utf8', mode: 0o600 })
  await chmod(path, 0o600).catch(() => {})
  return token
}

/** Token digest → identity. Lookup by SHA-256 digest, so the raw token is never compared. */
export type TokenTable = Map<string, StoreIdentity>

/** Ensures a token file for Ben and for every registered bot, and returns the lookup table. */
export async function loadTaskStoreTokens(
  root: string,
  registries: readonly StoreRegistry[]
): Promise<TokenTable> {
  await mkdir(join(root, TOKENS_DIR, BOT_TOKENS_DIR), { recursive: true, mode: 0o700 })
  await chmod(join(root, TOKENS_DIR), 0o700).catch(() => {})
  const table: TokenTable = new Map()
  table.set(tokenDigest(await loadOrCreate(adminTokenPath(root))), { kind: 'admin' })
  const seen = new Set<string>()
  for (const registry of registries) {
    for (const bot of registry.bots) {
      // Bot ids are unique across projects; a second project listing the same id gets nothing.
      if (seen.has(bot.id)) {
        continue
      }
      seen.add(bot.id)
      const identity = botIdentity(registry, bot.id)
      if (identity) {
        table.set(tokenDigest(await loadOrCreate(botTokenPath(root, bot.id))), identity)
      }
    }
  }
  return table
}

export function identityForToken(table: TokenTable, token: string | null): StoreIdentity | null {
  if (!token || !TOKEN_SHAPE.test(token)) {
    return null
  }
  return table.get(tokenDigest(token)) ?? null
}

// ─── Satellite machines (docs/borca-rollout.md) ─────────────────────────────

export const MACHINE_TOKENS_DIR = 'machines'

/** What a satellite machine's token allows: its own session records, in its projects only. */
export type MachineScope = { machine: string; projects: readonly string[] }

/** Token digest → machine scope. A separate table: a machine token is never a bot or Ben. */
export type MachineTokenTable = Map<string, MachineScope>

export function machineTokenPath(root: string, machine: string): string {
  return join(root, TOKENS_DIR, MACHINE_TOKENS_DIR, `${machine}.token`)
}

/**
 * Ensures <store>/tokens/machines/<machine>.token for each configured satellite. Ben copies the
 * file to that machine (outside any repo) and names it in its taskStore.central.tokenFile.
 */
export async function loadMachineTokens(
  root: string,
  satellites: Readonly<Record<string, { projects: readonly string[] }>>
): Promise<MachineTokenTable> {
  const table: MachineTokenTable = new Map()
  const entries = Object.entries(satellites)
  if (entries.length === 0) {
    return table
  }
  await mkdir(join(root, TOKENS_DIR, MACHINE_TOKENS_DIR), { recursive: true, mode: 0o700 })
  for (const [machine, { projects }] of entries) {
    const token = await loadOrCreate(machineTokenPath(root, machine))
    table.set(tokenDigest(token), { machine, projects: [...projects] })
  }
  return table
}

export function machineForToken(
  table: MachineTokenTable,
  token: string | null
): MachineScope | null {
  if (!token || !TOKEN_SHAPE.test(token)) {
    return null
  }
  return table.get(tokenDigest(token)) ?? null
}
