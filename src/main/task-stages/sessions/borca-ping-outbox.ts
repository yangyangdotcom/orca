import { createHmac, randomUUID } from 'node:crypto'
import { appendFile, mkdir, readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { errorMessage } from '#shared/errors/error-message'
import { asPlainRecord } from '#shared/validation/plain-record'
import {
  buildPingPayload,
  signPingBody,
  type BorcaPingInput
} from '#shared/task-stages/sessions/borca-session-ping'
import type { StoreRegistry } from '#shared/task-stages/task-store/task-store-types'
import { writeJsonAtomic } from '../task-store/task-store-files'
import type { BorcaPingsConfig } from './borca-sessions-config'
import type { PingRequest } from './borca-session-runtime'

/**
 * Delivers bot pings for Borca-managed sessions (spec 2.5). Opt-in: with `sessions.pings.enabled`
 * off, or no route for the project, nothing is queued or sent. Each project has its own outbox
 * (`projects/<p>/outbox.json`), so a ping can only go to that project's own route. Failed posts
 * retry with backoff and survive a restart; the event id lets the receiver drop duplicates.
 * The webhook secret is read from its file at send time and never logged or stored elsewhere.
 */

export const OUTBOX_FILE = 'outbox.json'
export const DRYRUN_FILE = 'pings-dryrun.jsonl'
const BACKOFF_MS = [5_000, 30_000, 120_000, 600_000, 1_800_000]
const MAX_PENDING = 200

export type OutboxEntry = {
  id: string
  project: string
  body: string
  attempts: number
  nextAt: number
  createdAt: number
  lastError: string | null
}

export type PingOutboxDeps = {
  root: () => string | null
  config: () => BorcaPingsConfig
  registry: (project: string) => StoreRegistry | null
  localMachine: () => string | null
  fetch?: typeof fetch
  readSecret?: (path: string) => Promise<string>
  now?: () => number
  log?: (message: string) => void
}

/** The bot's usual Herdr space name on this machine, so the relay's prefix routing still works. */
export function spaceNameOf(
  registry: StoreRegistry | null,
  bot: string,
  machine: string | null
): string {
  const def = registry?.bots.find((b) => b.id === bot)
  const local = def?.spaces.find((s) => machine && s.machine === machine) ?? def?.spaces[0]
  return local?.space ?? def?.herdrPrefix ?? bot
}

/** An entry read back from outbox.json; anything malformed or of another project is dropped. */
function outboxEntryOf(value: unknown, project: string): OutboxEntry[] {
  const e = asPlainRecord(value)
  if (!e || e.project !== project || typeof e.body !== 'string' || typeof e.id !== 'string') {
    return []
  }
  const num = (v: unknown, fallback: number): number =>
    typeof v === 'number' && Number.isFinite(v) ? v : fallback
  return [
    {
      id: e.id,
      project,
      body: e.body,
      attempts: num(e.attempts, 0),
      nextAt: num(e.nextAt, 0),
      createdAt: num(e.createdAt, 0),
      lastError: typeof e.lastError === 'string' ? e.lastError : null
    }
  ]
}

export class BorcaPingOutbox {
  private queues = new Map<string, OutboxEntry[]>()
  private loaded = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private flushing = false
  private disposed = false

  constructor(private readonly deps: PingOutboxDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private log(message: string): void {
    this.deps.log?.(`borca-pings: ${message}`)
  }

  private file(project: string): string | null {
    const root = this.deps.root()
    return root ? join(root, 'projects', project, OUTBOX_FILE) : null
  }

  private async load(project: string): Promise<OutboxEntry[]> {
    if (this.loaded.has(project)) {
      return this.queues.get(project) ?? []
    }
    this.loaded.add(project)
    const path = this.file(project)
    let entries: OutboxEntry[] = []
    if (path) {
      try {
        const raw: unknown = JSON.parse(await readFile(path, 'utf8'))
        const list = asPlainRecord(raw)?.pending
        entries = Array.isArray(list) ? list.flatMap((e: unknown) => outboxEntryOf(e, project)) : []
      } catch {
        entries = []
      }
    }
    this.queues.set(project, entries)
    return entries
  }

  private async save(project: string): Promise<void> {
    const path = this.file(project)
    if (!path) {
      return
    }
    await mkdir(join(path, '..'), { recursive: true })
    await writeJsonAtomic(path, { schemaVersion: 1, pending: this.queues.get(project) ?? [] })
  }

  /** The signed body for one ping, or null when pings are off or the project has no route. */
  buildBody(request: PingRequest): { id: string; body: string } | null {
    const config = this.deps.config()
    if (!config.enabled || !config.routes[request.project]) {
      return null
    }
    const id = randomUUID()
    const input: BorcaPingInput = {
      reason: request.reason,
      claudeSessionId: request.claudeSessionId,
      cwd: request.session.cwd,
      spaceName: spaceNameOf(
        this.deps.registry(request.project),
        request.session.bot,
        this.deps.localMachine()
      ),
      tab: request.session.title,
      session: request.session.id,
      terminalHandle: request.session.terminal ?? '',
      host: config.host ?? hostname(),
      at: request.at,
      lastMessage: request.lastMessage,
      notification: request.notification,
      project: request.project,
      task: request.task.id,
      bot: request.session.bot,
      eventId: id
    }
    return { id, body: JSON.stringify(buildPingPayload(input)) }
  }

  /** Queues one ping (sessions the runtime manages only) and tries to deliver it right away. */
  async enqueue(request: PingRequest): Promise<void> {
    const built = this.buildBody(request)
    if (!built) {
      return
    }
    const entries = await this.load(request.project)
    entries.push({
      id: built.id,
      project: request.project,
      body: built.body,
      attempts: 0,
      nextAt: this.now(),
      createdAt: this.now(),
      lastError: null
    })
    if (entries.length > MAX_PENDING) {
      entries.splice(0, entries.length - MAX_PENDING)
    }
    await this.save(request.project).catch((error: unknown) =>
      this.log(`outbox not saved: ${errorMessage(error)}`)
    )
    await this.flush()
  }

  /** Loads the outboxes left from the last run (pending pings survive a restart). */
  async resume(projects: readonly string[]): Promise<void> {
    for (const project of projects) {
      await this.load(project)
    }
    await this.flush()
  }

  private async post(entry: OutboxEntry): Promise<void> {
    const config = this.deps.config()
    const route = config.routes[entry.project]
    if (!route) {
      throw new Error(`no route for project ${entry.project}`)
    }
    const read = this.deps.readSecret ?? ((path: string) => readFile(path, 'utf8'))
    const secret = (await read(route.secretFile)).replace(/^﻿/, '').trim()
    if (!secret) {
      throw new Error('the webhook secret file is empty')
    }
    const header = signPingBody(entry.body, secret, this.now() / 1000, (key, data) =>
      createHmac('sha256', Buffer.from(key)).update(Buffer.from(data)).digest('hex')
    )
    if (config.dryRun) {
      const root = this.deps.root()
      if (root) {
        await appendFile(
          join(root, 'projects', entry.project, DRYRUN_FILE),
          `${JSON.stringify({ url: route.url, header: route.header, headerValue: header, body: entry.body })}\n`,
          'utf8'
        )
      }
      return
    }
    const response = await (this.deps.fetch ?? fetch)(route.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', [route.header]: header },
      body: entry.body,
      signal: AbortSignal.timeout(5_000)
    })
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`)
    }
  }

  /** Sends every due entry; failures back off (5 s, 30 s, 2 min, 10 min, 30 min, then dropped). */
  async flush(): Promise<void> {
    if (this.flushing || this.disposed) {
      return
    }
    this.flushing = true
    try {
      let next: number | null = null
      for (const [project, entries] of this.queues) {
        let dirty = false
        for (const entry of entries.slice()) {
          if (entry.nextAt > this.now()) {
            next = next === null ? entry.nextAt : Math.min(next, entry.nextAt)
            continue
          }
          try {
            await this.post(entry)
            entries.splice(entries.indexOf(entry), 1)
            dirty = true
          } catch (error) {
            entry.attempts += 1
            entry.lastError = errorMessage(error).slice(0, 200)
            dirty = true
            if (entry.attempts > BACKOFF_MS.length) {
              entries.splice(entries.indexOf(entry), 1)
              this.log(
                `dropped ping ${entry.id} (${project}) after ${entry.attempts} attempts: ${entry.lastError}`
              )
            } else {
              entry.nextAt = this.now() + BACKOFF_MS[entry.attempts - 1]!
              next = next === null ? entry.nextAt : Math.min(next, entry.nextAt)
            }
          }
        }
        if (dirty) {
          await this.save(project).catch(() => {})
        }
      }
      if (next !== null && !this.disposed) {
        if (this.timer) {
          clearTimeout(this.timer)
        }
        this.timer = setTimeout(() => void this.flush(), Math.max(1_000, next - this.now()))
        this.timer.unref?.()
      }
    } finally {
      this.flushing = false
    }
  }

  pending(project: string): readonly OutboxEntry[] {
    return this.queues.get(project) ?? []
  }

  dispose(): void {
    this.disposed = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }
}
