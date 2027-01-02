import { randomBytes } from 'node:crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync
} from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import {
  BUNDLED_BOT_AVATAR_NAMES,
  MAX_AVATAR_DATA_URI,
  NO_AVATAR_IMAGE,
  isPngDataUri
} from '#shared/task-stages/task-stages-bot-avatar-core'
import { parseBotsConfig } from '#shared/task-stages/task-stages-bots'
import {
  isStoreProjectId,
  parseStoreRegistry
} from '#shared/task-stages/task-store/task-store-registry'
import type { StoreRegistry } from '#shared/task-stages/task-store/task-store-types'
import { asPlainRecord } from '#shared/validation/plain-record'
import { EXIT, TaskCliError } from './borca-task-client'

/**
 * Files `orca borca-task admin add-bot` reads and writes in the central store folder (and the
 * DR4BFHS task-stages.json it reads), with the store's own rules: atomic JSON, 0600 files, 0700
 * folders, tokens created only when missing.
 */

export const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43,128}$/
/** Raw PNG bytes whose base64 data URI fits MAX_AVATAR_DATA_URI. */
const MAX_PNG_BYTES = Math.floor(((MAX_AVATAR_DATA_URI - 'data:image/png;base64,'.length) / 4) * 3)
const MAX_PNG_SIDE = 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''))
  } catch {
    return null
  }
}

/** Atomic write (temp file + rename), 0600, folders 0700: the store's own file rules. */
export function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  renameSync(temp, path)
}

export function writeToken(path: string, token: string): void {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  writeFileSync(path, `${token}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  try {
    chmodSync(path, 0o600)
  } catch {
    // Windows: no POSIX modes; the profile folder's ACL applies.
  }
}

export function readToken(path: string): string | null {
  try {
    const token = readFileSync(path, 'utf8').trim()
    return TOKEN_SHAPE.test(token) ? token : null
  } catch {
    return null
  }
}

/** Every project with a readable registry.json in the store. */
export function storeRegistries(storeDir: string): StoreRegistry[] {
  let names: string[] = []
  try {
    names = readdirSync(join(storeDir, 'projects'))
  } catch {
    return []
  }
  return names.sort().flatMap((name) => {
    if (!isStoreProjectId(name)) {
      return []
    }
    const registry = parseStoreRegistry(
      readJson(join(storeDir, 'projects', name, 'registry.json')),
      name
    )
    return registry ? [registry] : []
  })
}

/** A PNG file as a data URI the boards accept (signature, size, dimensions checked). */
export function pngAvatar(path: string): string {
  let bytes: Buffer
  try {
    bytes = readFileSync(path)
  } catch (error) {
    throw new TaskCliError(EXIT.usage, `cannot read --avatar ${path}: ${String(error)}`)
  }
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new TaskCliError(EXIT.usage, `--avatar ${path} is not a PNG file`)
  }
  if (bytes.subarray(12, 16).toString('latin1') !== 'IHDR') {
    throw new TaskCliError(EXIT.usage, `--avatar ${path} is not a valid PNG (no IHDR)`)
  }
  const width = bytes.readUInt32BE(16)
  const height = bytes.readUInt32BE(20)
  if (width < 1 || height < 1 || width > MAX_PNG_SIDE || height > MAX_PNG_SIDE) {
    throw new TaskCliError(
      EXIT.usage,
      `--avatar ${path} is ${width}x${height}; use a PNG of at most ${MAX_PNG_SIDE}x${MAX_PNG_SIDE} (96x96 is plenty)`
    )
  }
  if (bytes.length > MAX_PNG_BYTES) {
    throw new TaskCliError(
      EXIT.usage,
      `--avatar ${path} is ${bytes.length} bytes; the limit is ${MAX_PNG_BYTES} (about 96 KB)`
    )
  }
  const uri = `data:image/png;base64,${bytes.toString('base64')}`
  if (!isPngDataUri(uri)) {
    throw new TaskCliError(EXIT.usage, `--avatar ${path} cannot be used as a lane icon`)
  }
  return uri
}

export function avatarImage(value: string | undefined, cwd: string): string | null {
  if (value === undefined) {
    return null
  }
  const v = value.trim()
  const name = v.toLowerCase()
  if (name === NO_AVATAR_IMAGE || BUNDLED_BOT_AVATAR_NAMES.includes(name)) {
    return name
  }
  if (!/\.png$/i.test(v)) {
    throw new TaskCliError(
      EXIT.usage,
      `--avatar must be a .png file, "none" or a bundled icon (${BUNDLED_BOT_AVATAR_NAMES.join(', ')})`
    )
  }
  return pngAvatar(isAbsolute(v) ? v : resolve(cwd, v))
}

/** Reads DR4BFHS's task-stages.json (read only): current satellites and configured bots. */
export function centralConfig(path: string | null): {
  satellites: Record<string, string[]>
  botIds: Set<string>
  prefixes: Map<string, string>
} {
  const raw = path ? asPlainRecord(readJson(path)) : null
  const satellites: Record<string, string[]> = {}
  const store = asPlainRecord(raw?.taskStore)
  for (const [machine, value] of Object.entries(asPlainRecord(store?.satellites) ?? {})) {
    const projects = asPlainRecord(value)?.projects
    if (Array.isArray(projects)) {
      satellites[machine] = projects.filter((p): p is string => typeof p === 'string')
    }
  }
  const bots = parseBotsConfig(raw?.bots)
  return {
    satellites,
    botIds: new Set(bots.bots.map((b) => `${b.project}/${b.id}`)),
    prefixes: new Map(bots.projects.flatMap((p) => (p.prefix ? [[p.id, p.prefix]] : [])))
  }
}

export function refuseSatelliteStore(storeDir: string): void {
  const api = asPlainRecord(readJson(join(storeDir, 'api.json')))
  if (existsSync(join(storeDir, 'central-mirror.json')) || typeof api?.central === 'string') {
    throw new TaskCliError(
      EXIT.auth,
      `${storeDir} belongs to a satellite (it mirrors ${typeof api?.central === 'string' ? api.central : 'the central store'}); run admin add-bot on the machine that holds the central store (DR4BFHS)`,
      'forbidden'
    )
  }
}
