import { parseLinearExport } from '#shared/task-stages/task-store/task-store-linear-export'
import { join } from 'node:path'
import { errorMessage } from '#shared/errors/error-message'
import {
  storeBoardProject,
  unavailableStoreProject,
  type SessionLiveLookup,
  type StoreBoardData
} from '#shared/task-stages/task-store/task-store-board'
import type {
  CloseTaskInput,
  CreateTaskInput,
  LinkTabInput,
  ReopenTaskInput,
  UnlinkTabInput,
  UpdateTaskInput
} from '#shared/task-stages/task-store/task-store-input'
import {
  planLinearImport,
  type LinearImportOptions,
  type LinearImportReport
} from '#shared/task-stages/task-store/task-store-linear-import'
import {
  canSeeTask,
  closeStoreTask,
  createStoreTask,
  emptyProjectFile,
  findStoreTask,
  foldEvents,
  isProjectTaskFile,
  reopenStoreTask,
  requireVisibleTask,
  updateStoreTask,
  type Mutation,
  type ProjectState
} from '#shared/task-stages/task-store/task-store-mutations'
import { linkStoreTab, unlinkStoreTab } from '#shared/task-stages/task-store/task-store-links'
import {
  findSession,
  listStoreSessions,
  patchStoreSession,
  requireVisibleSession,
  reserveStoreSession,
  type FoundSession,
  type ReserveSessionInput,
  type SessionPatch
} from '#shared/task-stages/task-store/task-store-sessions'
import { parseStoreRegistry, parseTaskId } from '#shared/task-stages/task-store/task-store-registry'
import {
  TASK_STORE_SCHEMA_VERSION,
  TaskStoreError,
  type StoreEvent,
  type StoreIdentity,
  type StoreRegistry,
  type StoreSession,
  type StoreTask,
  type StoreTaskState
} from '#shared/task-stages/task-store/task-store-types'
import {
  appendEvents,
  backupDaily,
  discoverProjectRegistries,
  readChangedRegistry,
  registryMtime,
  readEventsAfter,
  readJsonFile,
  readTaskEvents,
  REGISTRY_FILE,
  TASKS_FILE,
  writeJsonAtomic
} from './task-store-files'

/**
 * Borca task store (docs/borca-task-store.md): one folder per project under <root>/projects.
 * The app is the only writer. Writes to one project run one at a time; different projects never
 * share a queue, a file or a counter. Each change appends its event first and then rewrites
 * tasks.json, so on startup any event newer than the snapshot is replayed.
 */

export type TaskStoreDeps = {
  root: string
  /** Fresh registries for projects that have no registry.json yet (seeded from the Bots view). */
  seedRegistries: () => StoreRegistry[]
  now?: () => number
  log?: (message: string) => void
}

type Loaded =
  | { kind: 'ok'; dir: string; state: ProjectState }
  | { kind: 'error'; dir: string; name: string; error: string }

export type TaskListQuery = {
  state?: StoreTaskState | 'all'
  owner?: string
  search?: string
  /** Ben's token only: which project. Bots always get their own. */
  project?: string
}

const errorText = (error: unknown): string => errorMessage(error).slice(0, 300)

export class TaskStore {
  private projects = new Map<string, Loaded>()
  /** registry.json modification time per project when last read (refreshRegistries). */
  private registryMtimes = new Map<string, number>()
  private queues = new Map<string, Promise<unknown>>()
  private listeners = new Set<() => void>()

  constructor(private readonly deps: TaskStoreDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  get root(): string {
    return this.deps.root
  }

  projectDir(project: string): string {
    return join(this.deps.root, 'projects', project)
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const listener of this.listeners) {
      listener()
    }
  }

  /** Loads every seeded project. A broken project is marked unavailable; the others still load. */
  async open(): Promise<void> {
    await writeJsonAtomic(join(this.deps.root, 'host.json'), {
      schemaVersion: TASK_STORE_SCHEMA_VERSION,
      openedAt: new Date(this.now()).toISOString()
    }).catch((error: unknown) =>
      this.deps.log?.(`task-store: host.json not written: ${errorText(error)}`)
    )
    const next = new Map<string, Loaded>()
    for (const seed of this.deps.seedRegistries()) {
      const id = seed.project.id
      next.set(id, await this.loadProject(seed))
    }
    for (const registry of await discoverProjectRegistries(this.deps.root, new Set(next.keys()))) {
      next.set(registry.project.id, await this.loadProject(registry))
    }
    this.projects = next
    this.changed()
  }

  /**
   * Picks up registry.json changes without a restart (called on every config reload): a project
   * folder added since the store opened is loaded, and a loaded project's registry.json that
   * changed on disk (a bot added with `admin add-bot`, or Ben's edit) replaces the one in memory.
   * A registry that became unreadable, or that changes the project's id prefix (ids would no
   * longer match), is refused and the one in memory kept. True when anything changed.
   */
  async refreshRegistries(): Promise<boolean> {
    let changed = false
    const known = new Set(this.projects.keys())
    for (const registry of await discoverProjectRegistries(this.deps.root, known)) {
      const loaded = await this.loadProject(registry)
      this.projects.set(registry.project.id, loaded)
      this.deps.log?.(`task-store: project ${registry.project.id} added (${REGISTRY_FILE})`)
      changed = true
    }
    for (const [id, p] of this.projects) {
      if (p.kind !== 'ok') {
        continue
      }
      const read = await readChangedRegistry(p.dir, id, this.registryMtimes.get(id))
      if (read === 'unchanged') {
        continue
      }
      this.registryMtimes.set(id, read.mtime)
      const next = read.registry
      const current = p.state.registry
      if (!next) {
        this.deps.log?.(
          `task-store: ${id}: ${REGISTRY_FILE} changed but is not valid; kept the previous one`
        )
        continue
      }
      if (next.project.prefix !== current.project.prefix) {
        this.deps.log?.(
          `task-store: ${id}: ${REGISTRY_FILE} changes the id prefix ${current.project.prefix} to ${next.project.prefix}; refused, kept ${current.project.prefix}`
        )
        continue
      }
      if (JSON.stringify(next) !== JSON.stringify(current)) {
        await this.serialize(id, async () => {
          p.state = { ...p.state, registry: next }
        })
        this.deps.log?.(`task-store: ${id}: ${REGISTRY_FILE} reloaded`)
        changed = true
      }
    }
    if (changed) {
      this.changed()
    }
    return changed
  }

  private async loadProject(seed: StoreRegistry): Promise<Loaded> {
    const id = seed.project.id
    const dir = this.projectDir(id)
    try {
      const rawRegistry = await readJsonFile(join(dir, REGISTRY_FILE))
      let registry: StoreRegistry
      if (rawRegistry === null) {
        registry = seed
        await writeJsonAtomic(join(dir, REGISTRY_FILE), seed)
      } else {
        const parsed = parseStoreRegistry(rawRegistry, id)
        if (!parsed) {
          throw new Error(`${REGISTRY_FILE} is not a valid registry for ${id}`)
        }
        registry = parsed
      }
      const rawFile = await readJsonFile(join(dir, TASKS_FILE))
      if (rawFile !== null && !isProjectTaskFile(rawFile, id)) {
        throw new Error(`${TASKS_FILE} is not a task file for ${id}`)
      }
      let file = rawFile ?? emptyProjectFile(id)
      const newer = (await readEventsAfter(dir, file.lastEventSeq)).filter((e) => e.project === id)
      if (newer.length > 0) {
        file = foldEvents(file, newer)
        await writeJsonAtomic(join(dir, TASKS_FILE), file)
        this.deps.log?.(
          `task-store: ${id}: replayed ${newer.length} event(s) newer than ${TASKS_FILE}`
        )
      }
      const mtime = await registryMtime(dir)
      if (mtime !== null) {
        this.registryMtimes.set(id, mtime)
      }
      return { kind: 'ok', dir, state: { registry, file } }
    } catch (error) {
      const message = errorText(error)
      this.deps.log?.(`task-store: project ${id} unavailable: ${message}`)
      return { kind: 'error', dir, name: seed.project.name, error: message }
    }
  }

  registries(): StoreRegistry[] {
    return [...this.projects.values()].flatMap((p) => (p.kind === 'ok' ? [p.state.registry] : []))
  }

  /** Board data for the snapshot: every project, readable or not. `live`: Borca sessions' state. */
  boardData(live?: SessionLiveLookup): StoreBoardData {
    return {
      projects: [...this.projects.entries()].map(([id, p]) =>
        p.kind === 'ok'
          ? storeBoardProject(p.state.registry, p.state.file, live)
          : unavailableStoreProject(id, p.name, p.error)
      )
    }
  }

  private loaded(project: string): Extract<Loaded, { kind: 'ok' }> {
    const p = this.projects.get(project)
    if (!p) {
      throw new TaskStoreError('not-found', `no project ${project.slice(0, 40)}`)
    }
    if (p.kind === 'error') {
      throw new TaskStoreError(
        'unavailable',
        `the ${project} task store cannot be read: ${p.error}`
      )
    }
    return p
  }

  /** The project a request acts on: a bot's own; Ben's by id prefix, alias, or explicit project. */
  private projectFor(identity: StoreIdentity, id: string | null, explicit?: string): string {
    if (identity.kind === 'bot') {
      if (explicit && explicit !== identity.project) {
        // Reads of another project look like an empty/unknown project, never like a refusal.
        throw new TaskStoreError('not-found', `no project ${explicit.slice(0, 40)}`)
      }
      return identity.project
    }
    if (explicit) {
      return explicit
    }
    if (id) {
      const prefix = parseTaskId(id)?.prefix
      for (const [project, p] of this.projects) {
        if (
          p.kind === 'ok' &&
          p.state.registry.project.prefix === prefix &&
          findStoreTask(p.state.file, id)
        ) {
          return project
        }
      }
      for (const [project, p] of this.projects) {
        if (p.kind === 'ok' && findStoreTask(p.state.file, id)) {
          return project
        }
      }
      for (const [project, p] of this.projects) {
        if (p.kind === 'ok' && p.state.registry.project.prefix === prefix) {
          return project
        }
      }
    }
    throw new TaskStoreError(
      id ? 'not-found' : 'invalid',
      id ? `task ${id.slice(0, 40)} not found` : 'project is required with this token'
    )
  }

  get(identity: StoreIdentity, id: string): StoreTask {
    const p = this.loaded(this.projectFor(identity, id))
    return requireVisibleTask(p.state, identity, id)
  }

  list(identity: StoreIdentity, query: TaskListQuery): StoreTask[] {
    const p = this.loaded(this.projectFor(identity, null, query.project))
    const state = query.state ?? 'open'
    const words = (query.search ?? '').toLowerCase().split(/\s+/).filter(Boolean)
    return p.state.file.tasks.filter((t) => {
      if (!canSeeTask(identity, t) || (state !== 'all' && t.state !== state)) {
        return false
      }
      if (query.owner && t.ownerBot !== query.owner) {
        return false
      }
      if (words.length === 0) {
        return true
      }
      const hay = [
        t.id,
        ...t.aliases,
        t.import?.key ?? '',
        t.title,
        t.closingSummary ?? '',
        t.ownerBot
      ]
        .join('\n')
        .toLowerCase()
      return words.every((w) => hay.includes(w))
    })
  }

  async events(identity: StoreIdentity, id: string): Promise<StoreEvent[]> {
    const p = this.loaded(this.projectFor(identity, id))
    const task = requireVisibleTask(p.state, identity, id)
    return readTaskEvents(p.dir, task.id)
  }

  /** Runs fn after every earlier write to this project has finished (per-project queue). */
  private serialize<T>(project: string, fn: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(project) ?? Promise.resolve()
    const run = previous.then(fn, fn)
    this.queues.set(
      project,
      run.catch(() => {})
    )
    return run
  }

  private write(
    project: string,
    change: (state: ProjectState, now: number) => Mutation
  ): Promise<Mutation> {
    return this.serialize(project, async () => {
      const p = this.loaded(project)
      const mutation = change(p.state, this.now())
      await this.commit(p, mutation.events, mutation.file)
      return mutation
    })
  }

  private async commit(
    p: Extract<Loaded, { kind: 'ok' }>,
    events: readonly StoreEvent[],
    file: ProjectState['file']
  ): Promise<void> {
    if (events.length === 0) {
      return
    }
    try {
      await appendEvents(p.dir, events)
    } catch (error) {
      throw new TaskStoreError('unavailable', `could not write the event log: ${errorText(error)}`)
    }
    // The event is on disk now, so the change counts even if the snapshot write fails: the next
    // start replays it.
    p.state = { ...p.state, file }
    try {
      await writeJsonAtomic(join(p.dir, TASKS_FILE), file)
      await backupDaily(p.dir, new Date(this.now()).toISOString().slice(0, 10).replace(/-/g, ''))
    } catch (error) {
      this.deps.log?.(
        `task-store: ${TASKS_FILE} not rewritten (events are saved): ${errorText(error)}`
      )
    }
    this.changed()
  }

  /** `options.actor`: recorded instead of the identity's actor (Ben as `admin@<machine>`). */
  async create(
    identity: StoreIdentity,
    input: CreateTaskInput,
    options: { actor?: string } = {}
  ): Promise<{ task: StoreTask; created: boolean }> {
    // A bot always writes to its own project; a different --project is refused by createStoreTask
    // with a clear 403 (it is the bot's own mistake, so nothing leaks by saying so).
    const project =
      identity.kind === 'bot'
        ? identity.project
        : this.projectFor(identity, null, input.project ?? undefined)
    const m = await this.write(project, (state, now) =>
      createStoreTask(state, identity, input, now, options.actor)
    )
    return { task: m.task, created: m.created !== false }
  }

  async update(identity: StoreIdentity, id: string, input: UpdateTaskInput): Promise<StoreTask> {
    const project = this.projectFor(identity, id)
    return (await this.write(project, (s, now) => updateStoreTask(s, identity, id, input, now)))
      .task
  }

  async close(identity: StoreIdentity, id: string, input: CloseTaskInput): Promise<StoreTask> {
    const project = this.projectFor(identity, id)
    return (await this.write(project, (s, now) => closeStoreTask(s, identity, id, input, now))).task
  }

  async reopen(identity: StoreIdentity, id: string, input: ReopenTaskInput): Promise<StoreTask> {
    const project = this.projectFor(identity, id)
    return (await this.write(project, (s, now) => reopenStoreTask(s, identity, id, input, now)))
      .task
  }

  async link(identity: StoreIdentity, id: string, input: LinkTabInput): Promise<StoreTask> {
    const project = this.projectFor(identity, id)
    return (await this.write(project, (s, now) => linkStoreTab(s, identity, id, input, now))).task
  }

  async unlink(identity: StoreIdentity, id: string, input: UnlinkTabInput): Promise<StoreTask> {
    const project = this.projectFor(identity, id)
    return (await this.write(project, (s, now) => unlinkStoreTab(s, identity, id, input, now))).task
  }

  // Borca-managed sessions (docs/borca-terminals-pilot.md). The record is written before the
  // terminal starts; a retried start with the same key finds it in the same write queue.

  /** The project an identity's session request acts on (Ben: by the session's task id). */
  projectOfSession(identity: StoreIdentity, sessionId: string): string {
    const taskId = sessionId.replace(/-s\d{1,4}$/i, '')
    return this.projectFor(identity, taskId)
  }

  async reserveSession(
    identity: StoreIdentity,
    taskId: string,
    input: ReserveSessionInput
  ): Promise<{ task: StoreTask; session: StoreSession; reused: boolean }> {
    const project = this.projectFor(identity, taskId)
    let result: { session: StoreSession; reused: boolean } | null = null
    const m = await this.write(project, (s, now) => {
      const r = reserveStoreSession(s, identity, taskId, input, now)
      result = { session: r.session, reused: r.reused }
      return r
    })
    return { task: m.task, ...result! }
  }

  /** identity null: a change Borca made itself (terminal exited, Claude session id learned). */
  async patchSession(
    project: string,
    identity: StoreIdentity | null,
    sessionId: string,
    patch: SessionPatch,
    systemActor?: string
  ): Promise<{ task: StoreTask; session: StoreSession }> {
    let session: StoreSession | null = null
    const m = await this.write(project, (s, now) => {
      const r = patchStoreSession(s, identity, sessionId, patch, now, systemActor)
      session = r.session
      return r
    })
    return { task: m.task, session: session! }
  }

  getSession(identity: StoreIdentity, sessionId: string): FoundSession & { project: string } {
    const project = this.projectOfSession(identity, sessionId)
    const p = this.loaded(project)
    return { ...requireVisibleSession(p.state, identity, sessionId), project }
  }

  /** Any session by id in a project, without a caller (the runtime's own bookkeeping). */
  findSessionInProject(project: string, sessionId: string): FoundSession | null {
    const p = this.projects.get(project)
    return p?.kind === 'ok' ? findSession(p.state, sessionId) : null
  }

  listSessions(
    identity: StoreIdentity,
    options: { task?: string; openOnly?: boolean; project?: string } = {}
  ): (FoundSession & { project: string })[] {
    const project = options.task
      ? this.projectFor(identity, options.task)
      : this.projectFor(identity, null, options.project)
    const p = this.loaded(project)
    return listStoreSessions(p.state, identity, options).map((f) => ({ ...f, project }))
  }

  /** Every open (starting/running) session of every readable project, for the runtime. */
  allOpenSessions(): (FoundSession & { project: string })[] {
    const out: (FoundSession & { project: string })[] = []
    for (const [project, p] of this.projects) {
      if (p.kind !== 'ok') {
        continue
      }
      for (const found of listStoreSessions(p.state, { kind: 'admin' }, { openOnly: true })) {
        out.push({ ...found, project })
      }
    }
    return out
  }

  /**
   * A read-only copy of these projects for a satellite's mirror (docs/borca-rollout.md): the
   * registry and the tasks. Idempotency and import keys stay here (the satellite never writes).
   */
  mirrorOf(projects: readonly string[]): { registry: StoreRegistry; file: ProjectState['file'] }[] {
    const out: { registry: StoreRegistry; file: ProjectState['file'] }[] = []
    for (const id of projects) {
      const p = this.projects.get(id)
      if (p?.kind === 'ok') {
        out.push({
          registry: p.state.registry,
          file: { ...p.state.file, idempotency: {}, imports: {} }
        })
      }
    }
    return out
  }

  registryOf(project: string): StoreRegistry | null {
    const p = this.projects.get(project)
    return p?.kind === 'ok' ? p.state.registry : null
  }

  /** Ben only. dryRun reports the counts and writes nothing. */
  async importLinear(
    identity: StoreIdentity,
    exportJson: unknown,
    options: LinearImportOptions,
    dryRun: boolean
  ): Promise<LinearImportReport> {
    if (identity.kind !== 'admin') {
      throw new TaskStoreError('forbidden', 'only Ben (the admin token) can import')
    }
    const exp = parseLinearExport(exportJson)
    const project = exp.project
    return this.serialize(project, async () => {
      const p = this.loaded(project)
      const planned = planLinearImport(p.state, exp, options, this.now(), dryRun)
      if (!dryRun) {
        await this.commit(p, planned.events, planned.file)
      }
      return planned.report
    })
  }
}
