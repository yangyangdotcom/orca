import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { errorMessage } from '#shared/errors/error-message'
import {
  storeBoardProject,
  type StoreBoardData,
  type StoreSessionLive
} from '#shared/task-stages/task-store/task-store-board'
import type { ProjectState } from '#shared/task-stages/task-store/task-store-mutations'
import type { SessionPatch } from '#shared/task-stages/task-store/task-store-sessions'
import { parseStoreRegistry } from '#shared/task-stages/task-store/task-store-registry'
import {
  TaskStoreError,
  isTaskStoreError,
  type ProjectTaskFile,
  type StoreIdentity,
  type StoreRegistry,
  type StoreTask
} from '#shared/task-stages/task-store/task-store-types'
import { asPlainRecord } from '#shared/validation/plain-record'
import {
  parseStorePrStatusMap,
  type StorePrStatusMap
} from '#shared/task-stages/task-store/task-store-pr-status'
import { readJsonFile, writeJsonAtomic } from '../task-store/task-store-files'
import { tokenDigest } from '../task-store/task-store-tokens'
import { CentralUnreachable, centralError, type CentralClient } from './central-client'
import { parseReportedLive } from './remote-live'

/**
 * A satellite Borca's link to the central store (docs/borca-rollout.md, "Remote store"):
 * - a read-only mirror of the projects this machine serves, refreshed every poll and saved to
 *   <store>/central-mirror.json, so the board still shows it (marked stale) when the central
 *   store is down or after a restart;
 * - an overlay of this satellite's own recent writes, until the mirror catches up;
 * - a pending queue (<store>/central-pending.json) of session-record changes that could not be
 *   sent, replayed in order and idempotently (each is an absolute field set, and the central
 *   store never reopens a closed record);
 * - the live states of this machine's sessions, reported every poll;
 * - bot tokens checked with the central store's /v1/whoami, remembered for a while.
 * It never makes a task or session id: those come from the central store only.
 */

export const MIRROR_FILE = 'central-mirror.json'
export const PENDING_FILE = 'central-pending.json'
const IDENTITY_FRESH_MS = 5 * 60_000
/** With the central store down, a token it accepted in the last day still works for local sessions. */
const IDENTITY_OFFLINE_MS = 24 * 3_600_000

export type MirrorProject = { registry: StoreRegistry; file: ProjectTaskFile }

export type Mirror = {
  machine: string
  projects: MirrorProject[]
  live: Record<string, StoreSessionLive>
  /** The central store's PR status for these projects' PRs; {} from older central stores. */
  prStatus: StorePrStatusMap
  at: number
}

export type PendingChange = {
  id: string
  project: string
  task: string
  /** The session id; null when only the start key is known (a reservation that may exist). */
  session: string | null
  key: string | null
  patch: SessionPatch
  /** Applies only while the record is still "starting" without a terminal. */
  onlyIfStarting: boolean
  queuedAt: string
}

export type CentralLinkDeps = {
  dir: string
  machine: string
  client: CentralClient
  pollMs: number
  /** This machine's tracked sessions and their live state, for the report. */
  localLive: () => { id: string; project: string; live: StoreSessionLive }[]
  onChange: () => void
  log: (message: string) => void
  now?: () => number
}

/** A mirror from the central store or the saved central-mirror.json; null when unreadable. */
export function parseMirror(value: unknown): Mirror | null {
  const raw = asPlainRecord(value)
  if (!raw || !Array.isArray(raw.projects) || typeof raw.machine !== 'string') {
    return null
  }
  const projects: MirrorProject[] = []
  for (const entry of raw.projects) {
    const e = asPlainRecord(entry) ?? {}
    const reg = asPlainRecord(e.registry)
    const id = asPlainRecord(reg?.project)?.id
    const registry = typeof id === 'string' ? parseStoreRegistry(reg, id) : null
    const file = asPlainRecord(e.file)
    if (registry && file && Array.isArray(file.tasks) && file.project === registry.project.id) {
      projects.push({ registry, file: file as unknown as ProjectTaskFile })
    }
  }
  const live: Record<string, StoreSessionLive> = {}
  for (const [id, l] of Object.entries(asPlainRecord(raw.live) ?? {})) {
    const parsed = parseReportedLive(l)
    if (parsed || asPlainRecord(l)?.state === 'offline') {
      live[id.toUpperCase()] = parsed ?? { ...(l as StoreSessionLive) }
    }
  }
  return {
    machine: raw.machine,
    projects,
    live,
    prStatus: parseStorePrStatusMap(raw.prStatus),
    at: typeof raw.at === 'number' ? raw.at : 0
  }
}

function applyPatch(tasks: Map<string, StoreTask>, change: PendingChange): void {
  if (!change.session) {
    return
  }
  const task = tasks.get(change.task.toUpperCase())
  if (!task?.sessions) {
    return
  }
  const id = change.session.toUpperCase()
  tasks.set(task.id.toUpperCase(), {
    ...task,
    sessions: task.sessions.map((s) => (s.id.toUpperCase() === id ? { ...s, ...change.patch } : s))
  })
}

export class CentralLink {
  mirror: Mirror | null = null
  syncedAt: number | null = null
  lastError: string | null = null
  private staleSince: number | null = null
  private pending: PendingChange[] = []
  private overlay = new Map<string, { project: string; task: StoreTask }>()
  private identities = new Map<string, { identity: StoreIdentity; at: number }>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private refreshing: Promise<boolean> | null = null
  private stopped = false

  constructor(private readonly deps: CentralLinkDeps) {}

  get client(): CentralClient {
    return this.deps.client
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  get machine(): string {
    return this.deps.machine
  }

  get dir(): string {
    return this.deps.dir
  }

  get centralUrl(): string {
    return this.deps.client.url
  }

  /** Loads the saved mirror and pending queue, then refreshes and keeps polling. */
  async start(): Promise<void> {
    try {
      const saved = asPlainRecord(await readJsonFile(join(this.dir, MIRROR_FILE)))
      const mirror = parseMirror(saved?.mirror)
      if (mirror) {
        this.mirror = mirror
        this.syncedAt = typeof saved?.savedAt === 'number' ? saved.savedAt : mirror.at
        this.staleSince = this.syncedAt
      }
    } catch (error) {
      this.deps.log(`central-link: saved mirror not readable: ${errorMessage(error)}`)
    }
    try {
      const saved = asPlainRecord(await readJsonFile(join(this.dir, PENDING_FILE)))
      this.pending = Array.isArray(saved?.items) ? (saved.items as PendingChange[]) : []
    } catch (error) {
      this.deps.log(`central-link: pending queue not readable: ${errorMessage(error)}`)
    }
    this.deps.onChange()
    await this.refresh()
    this.schedule()
  }

  private schedule(): void {
    if (this.stopped || this.deps.pollMs <= 0) {
      return
    }
    this.timer = setTimeout(() => {
      void this.refresh().finally(() => this.schedule())
    }, this.deps.pollMs)
    this.timer.unref?.()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  /** One round: the mirror, then the pending queue, then the live report. True when reached. */
  refresh(): Promise<boolean> {
    this.refreshing ??= this.refreshNow().finally(() => {
      this.refreshing = null
    })
    return this.refreshing
  }

  private async refreshNow(): Promise<boolean> {
    try {
      const body = await this.deps.client.machine('GET', '/v1/machine/mirror')
      const mirror = parseMirror(body)
      if (!mirror) {
        throw new Error('the central store sent a mirror Borca cannot read')
      }
      this.mirror = mirror
      this.syncedAt = this.now()
      this.staleSince = null
      if (this.lastError) {
        this.deps.log(`central-link: central store reachable again at ${this.centralUrl}`)
      }
      this.lastError = null
      this.dropCaughtUpOverlay()
      await writeJsonAtomic(join(this.dir, MIRROR_FILE), { savedAt: this.syncedAt, mirror }).catch(
        (error: unknown) => this.deps.log(`central-link: mirror not saved: ${errorMessage(error)}`)
      )
      await this.replay()
      await this.report()
      this.deps.onChange()
      return true
    } catch (error) {
      const message = errorMessage(error).slice(0, 300)
      if (message !== this.lastError) {
        this.deps.log(`central-link: ${message}`)
      }
      this.lastError = message
      this.staleSince ??= this.syncedAt ?? this.now()
      this.deps.onChange()
      return false
    }
  }

  private dropCaughtUpOverlay(): void {
    for (const [id, o] of this.overlay) {
      const mirrored = this.mirror?.projects
        .find((p) => p.registry.project.id === o.project)
        ?.file.tasks.find((t) => t.id.toUpperCase() === id)
      if (mirrored && mirrored.revision >= o.task.revision) {
        this.overlay.delete(id)
      }
    }
  }

  private async savePending(): Promise<void> {
    await writeJsonAtomic(join(this.dir, PENDING_FILE), { schemaVersion: 1, items: this.pending })
  }

  /** Queues a session change the central store did not get; it is replayed in order. */
  async enqueue(change: Omit<PendingChange, 'id' | 'queuedAt'>): Promise<void> {
    this.pending.push({ ...change, id: randomUUID(), queuedAt: new Date(this.now()).toISOString() })
    await this.savePending().catch((error: unknown) =>
      this.deps.log(`central-link: pending queue not saved: ${errorMessage(error)}`)
    )
    this.deps.onChange()
  }

  get pendingCount(): number {
    return this.pending.length
  }

  private async replay(): Promise<void> {
    let changed = false
    while (this.pending.length > 0) {
      const change = this.pending[0]!
      try {
        const body = await this.deps.client.machine('POST', '/v1/machine/patch', {
          body: {
            project: change.project,
            task: change.task,
            ...(change.session ? { session: change.session } : { key: change.key }),
            patch: change.patch,
            ...(change.onlyIfStarting ? { onlyIfStarting: true } : {})
          }
        })
        this.rememberFrom(change.project, body)
      } catch (error) {
        if (
          error instanceof CentralUnreachable ||
          (isTaskStoreError(error) && error.code === 'unavailable')
        ) {
          break
        }
        // The central store refused it (e.g. the record is gone): it can never apply; drop it.
        this.deps.log(
          `central-link: dropped a queued change of ${change.session ?? change.key}: ${errorMessage(error)}`
        )
      }
      this.pending.shift()
      changed = true
    }
    if (changed) {
      await this.savePending().catch(() => {})
    }
  }

  private async report(): Promise<void> {
    const sessions = this.deps.localLive()
    await this.deps.client.machine('POST', '/v1/machine/live', { body: { sessions } })
  }

  /** Keeps a task the central store just returned until the mirror has it too. */
  remember(project: string, task: StoreTask): void {
    const id = task.id.toUpperCase()
    const current = this.overlay.get(id)
    if (!current || current.task.revision <= task.revision) {
      this.overlay.set(id, { project, task })
    }
  }

  private rememberFrom(project: string, body: Record<string, unknown>): void {
    const task = asPlainRecord(body.task)
    if (task && typeof task.id === 'string' && typeof task.revision === 'number') {
      this.remember(project, task as unknown as StoreTask)
    }
  }

  /** Mirror + this satellite's newer writes + queued changes, as a project state. */
  state(project: string): ProjectState | null {
    const m = this.mirror?.projects.find((p) => p.registry.project.id === project)
    if (!m) {
      return null
    }
    const tasks = new Map(m.file.tasks.map((t) => [t.id.toUpperCase(), t]))
    for (const [id, o] of this.overlay) {
      const current = tasks.get(id)
      if (o.project === project && (!current || current.revision < o.task.revision)) {
        tasks.set(id, o.task)
      }
    }
    for (const change of this.pending) {
      if (change.project === project) {
        applyPatch(tasks, change)
      }
    }
    return { registry: m.registry, file: { ...m.file, tasks: [...tasks.values()] } }
  }

  projects(): string[] {
    return this.mirror?.projects.map((p) => p.registry.project.id) ?? []
  }

  /** The central store's view of a session's live state (another machine's sessions included). */
  mirroredLive(sessionId: string): StoreSessionLive | null {
    return this.mirror?.live[sessionId.toUpperCase()] ?? null
  }

  /**
   * Who a bot token belongs to, asked of the central store (cached 5 minutes). With the central
   * store down, a token it accepted within a day still works on this machine's sessions.
   */
  async identify(token: string | null): Promise<StoreIdentity> {
    if (!token) {
      throw new TaskStoreError('unauthorized', 'missing token (Authorization: Bearer <token>)')
    }
    const digest = tokenDigest(token)
    const cached = this.identities.get(digest)
    const now = this.now()
    if (cached && now - cached.at < IDENTITY_FRESH_MS) {
      return cached.identity
    }
    let reply
    try {
      reply = await this.deps.client.call('GET', '/v1/whoami', { token, timeoutMs: 8_000 })
    } catch (error) {
      if (cached && now - cached.at < IDENTITY_OFFLINE_MS) {
        return cached.identity
      }
      throw new TaskStoreError(
        'central-unreachable',
        `${errorMessage(error)}; this machine cannot check your token, so nothing was done`
      )
    }
    if (reply.status !== 200 || reply.body.ok !== true) {
      this.identities.delete(digest)
      throw centralError(reply)
    }
    const who = asPlainRecord(reply.body.identity) ?? {}
    if (who.kind !== 'bot' || typeof who.bot !== 'string' || typeof who.project !== 'string') {
      throw new TaskStoreError(
        'unauthorized',
        'only bot tokens work on a satellite; Ben acts on the desktop that holds the store'
      )
    }
    const identity: StoreIdentity = {
      kind: 'bot',
      bot: who.bot,
      project: who.project,
      lead: who.lead === true
    }
    this.identities.set(digest, { identity, at: now })
    return identity
  }

  /** Board data: the mirror (read-only), with this machine's live states over the mirrored ones. */
  boardData(localLive: (id: string) => StoreSessionLive | null): StoreBoardData {
    const projects = this.projects().flatMap((id) => {
      const state = this.state(id)
      return state
        ? [
            storeBoardProject(
              state.registry,
              state.file,
              (s) => localLive(s) ?? this.mirroredLive(s)
            )
          ]
        : []
    })
    const prStatus = this.mirror?.prStatus ?? {}
    return {
      projects,
      ...(Object.keys(prStatus).length > 0 ? { prStatus } : {}),
      mirror: {
        central: this.centralUrl,
        machine: this.machine,
        syncedAt: this.syncedAt,
        staleSince: this.staleSince,
        error: this.lastError,
        pending: this.pending.length
      }
    }
  }
}
