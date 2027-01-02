import { randomBytes } from 'node:crypto'
import { copyFile, mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import {
  isStoreProjectId,
  parseStoreRegistry
} from '#shared/task-stages/task-store/task-store-registry'
import type { StoreEvent, StoreRegistry } from '#shared/task-stages/task-store/task-store-types'
import { isPlainRecord } from '#shared/validation/plain-record'

const isMissing = (error: unknown): boolean => isPlainRecord(error) && error.code === 'ENOENT'

/** Enough of an event to replay it: the rest is written by this module only. */
function isStoreEvent(value: unknown): value is StoreEvent {
  return (
    isPlainRecord(value) &&
    typeof value.seq === 'number' &&
    typeof value.project === 'string' &&
    typeof value.task === 'string' &&
    isPlainRecord(value.after) &&
    typeof value.after.id === 'string'
  )
}

/**
 * Files of one project's store folder: tasks.json (snapshot), events.jsonl (append-only history),
 * registry.json and backups/. Async I/O only. Writes go to a temp file that is flushed and then
 * renamed over the target, so a crash leaves either the old or the new file, never half of one.
 */

export const TASKS_FILE = 'tasks.json'
export const EVENTS_FILE = 'events.jsonl'
export const REGISTRY_FILE = 'registry.json'
export const BACKUPS_DIR = 'backups'
const BACKUPS_KEPT = 7

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const temp = `${path}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`
  const handle = await open(temp, 'w', 0o600)
  try {
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await rename(temp, path)
  } catch (error) {
    await rm(temp, { force: true }).catch(() => {})
    throw error
  }
}

/** Parsed JSON, or null when the file does not exist. Anything unreadable throws. */
export async function readJsonFile(path: string): Promise<unknown> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw error
  }
  return JSON.parse(text.replace(/^﻿/, ''))
}

/** Appends events as JSON lines and flushes them to disk before returning. */
export async function appendEvents(dir: string, events: readonly StoreEvent[]): Promise<void> {
  if (events.length === 0) {
    return
  }
  const path = join(dir, EVENTS_FILE)
  await mkdir(dir, { recursive: true, mode: 0o700 })
  // A crash mid-line leaves a torn last line; start on a fresh line so the new event stays whole.
  let prefix = ''
  try {
    const info = await stat(path)
    if (info.size > 0) {
      const handle = await open(path, 'r')
      try {
        const buf = Buffer.alloc(1)
        await handle.read(buf, 0, 1, info.size - 1)
        prefix = buf[0] === 0x0a ? '' : '\n'
      } finally {
        await handle.close()
      }
    }
  } catch {
    // Missing file: created below.
  }
  const handle = await open(path, 'a', 0o600)
  try {
    await handle.writeFile(`${prefix}${events.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
}

/**
 * Events with seq > afterSeq, in order. A torn (unparsable) last line is ignored: it is a write
 * that never completed. An unparsable line in the middle throws, so the project stays offline
 * instead of silently losing history.
 */
export async function readEventsAfter(dir: string, afterSeq: number): Promise<StoreEvent[]> {
  let text: string
  try {
    text = await readFile(join(dir, EVENTS_FILE), 'utf8')
  } catch (error) {
    if (isMissing(error)) {
      return []
    }
    throw error
  }
  const lines = text.split('\n')
  const out: StoreEvent[] = []
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!.trim()
    if (line === '') {
      continue
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      const rest = lines.slice(i + 1).some((l) => l.trim() !== '')
      if (rest) {
        throw new Error(`${EVENTS_FILE} line ${i + 1} is not valid JSON`)
      }
      break
    }
    if (!isStoreEvent(parsed)) {
      throw new Error(`${EVENTS_FILE} line ${i + 1} is not an event`)
    }
    if (parsed.seq > afterSeq) {
      out.push(parsed)
    }
  }
  return out.sort((a, b) => a.seq - b.seq)
}

/** Every event of one task, oldest first, for its timeline. */
export async function readTaskEvents(dir: string, taskId: string): Promise<StoreEvent[]> {
  const all = await readEventsAfter(dir, 0)
  return all.filter((e) => e.task === taskId)
}

/** One copy of tasks.json per day in backups/, keeping the newest seven. */
export async function backupDaily(dir: string, day: string): Promise<void> {
  const backups = join(dir, BACKUPS_DIR)
  const target = join(backups, `tasks-${day}.json`)
  try {
    await stat(target)
    return
  } catch {
    // Not backed up today yet.
  }
  try {
    await mkdir(backups, { recursive: true, mode: 0o700 })
    await copyFile(join(dir, TASKS_FILE), target)
  } catch {
    return
  }
  const listed: string[] = await readdir(backups).catch(() => [])
  const names = listed.filter((n) => /^tasks-\d{8}\.json$/.test(n)).sort()
  for (const old of names.slice(0, Math.max(0, names.length - BACKUPS_KEPT))) {
    await rm(join(backups, old), { force: true }).catch(() => {})
  }
}

/** registry.json's modification time in a project folder; null when it cannot be read. */
export async function registryMtime(dir: string): Promise<number | null> {
  return stat(join(dir, REGISTRY_FILE)).then(
    (st) => st.mtimeMs,
    () => null
  )
}

/**
 * A project's registry.json if it changed since `lastMtime`: the new time and the parsed registry
 * (null when it is no longer valid), or 'unchanged' (same time, or unreadable).
 */
export async function readChangedRegistry(
  dir: string,
  project: string,
  lastMtime: number | undefined
): Promise<'unchanged' | { mtime: number; registry: StoreRegistry | null }> {
  const mtime = await registryMtime(dir)
  if (mtime === null || mtime === lastMtime) {
    return 'unchanged'
  }
  const registry = await readJsonFile(join(dir, REGISTRY_FILE))
    .then((raw) => parseStoreRegistry(raw, project))
    .catch(() => null)
  return { mtime, registry }
}

/**
 * Projects that have a valid registry.json in <root>/projects but are not in `known`: created by
 * `orca borca-task admin add-bot` (docs/borca-task-store.md, "Adding a bot or a project"), or kept
 * from a project task-stages.json no longer lists. A folder without a readable registry is skipped.
 */
export async function discoverProjectRegistries(
  root: string,
  known: ReadonlySet<string>
): Promise<StoreRegistry[]> {
  let names: string[]
  try {
    names = await readdir(join(root, 'projects'))
  } catch {
    return []
  }
  const out: StoreRegistry[] = []
  for (const name of names.sort()) {
    if (known.has(name) || !isStoreProjectId(name)) {
      continue
    }
    const registry = await readJsonFile(join(root, 'projects', name, REGISTRY_FILE))
      .then((raw) => parseStoreRegistry(raw, name))
      .catch(() => null)
    if (registry) {
      out.push(registry)
    }
  }
  return out
}
