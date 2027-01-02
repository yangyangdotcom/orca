import { isPlainRecord } from '../../validation/plain-record'
import type {
  CloseTaskInput,
  CreateTaskInput,
  ReopenTaskInput,
  UpdateTaskInput
} from './task-store-input'
import { formatTaskId, registryHasBot } from './task-store-registry'
import {
  STORE_LIMITS,
  TASK_STORE_SCHEMA_VERSION,
  TaskStoreError,
  actorOf,
  type ProjectTaskFile,
  type StoreEvent,
  type StoreEventType,
  type StoreIdentity,
  type StoreRegistry,
  type StoreTask
} from './task-store-types'

/**
 * Pure task-store changes: every function takes one project's registry and snapshot and returns
 * the next snapshot plus the events to append, or throws a TaskStoreError. Nothing here reads or
 * writes files, so the same code runs in the app, in tests and when replaying events.
 */

export type ProjectState = { registry: StoreRegistry; file: ProjectTaskFile }

export type Mutation = {
  file: ProjectTaskFile
  events: StoreEvent[]
  task: StoreTask
  /** task start only: false when the idempotency key returned an existing task. */
  created?: boolean
}

export function emptyProjectFile(project: string): ProjectTaskFile {
  return {
    schemaVersion: TASK_STORE_SCHEMA_VERSION,
    project,
    nextNumber: 1,
    lastEventSeq: 0,
    idempotency: {},
    imports: {},
    tasks: []
  }
}

export const isoTime = (ms: number): string => new Date(ms).toISOString()

/** The shape check of a tasks.json read from disk (the tasks themselves were written by Borca). */
export function isProjectTaskFile(value: unknown, project: string): value is ProjectTaskFile {
  return (
    isPlainRecord(value) &&
    value.project === project &&
    typeof value.nextNumber === 'number' &&
    typeof value.lastEventSeq === 'number' &&
    Array.isArray(value.tasks) &&
    isPlainRecord(value.idempotency) &&
    isPlainRecord(value.imports)
  )
}

/** A task by id or alias, case-insensitive; only within this project's file. */
export function findStoreTask(file: ProjectTaskFile, idOrAlias: string): StoreTask | null {
  const wanted = idOrAlias.trim().toUpperCase()
  if (wanted === '') {
    return null
  }
  return (
    file.tasks.find((t) => t.id.toUpperCase() === wanted) ??
    file.tasks.find((t) => t.aliases.some((a) => a.toUpperCase() === wanted)) ??
    null
  )
}

/** Identity may see this task: Ben everything, the lead bot its project, a bot its own tasks. */
export function canSeeTask(identity: StoreIdentity, task: StoreTask): boolean {
  if (identity.kind === 'admin') {
    return true
  }
  if (identity.project !== task.project) {
    return false
  }
  return identity.lead || task.ownerBot === identity.bot
}

/** Another project's id, an unknown id and a task of another bot all read as not found. */
export function requireVisibleTask(
  state: ProjectState,
  identity: StoreIdentity,
  id: string
): StoreTask {
  if (identity.kind === 'bot' && identity.project !== state.registry.project.id) {
    throw notFound(id)
  }
  const task = findStoreTask(state.file, id)
  if (!task || !canSeeTask(identity, task)) {
    throw notFound(id)
  }
  return task
}

function notFound(id: string): TaskStoreError {
  return new TaskStoreError('not-found', `task ${id.slice(0, 40)} not found`)
}

export function checkRevision(task: StoreTask, ifRevision: number | null): void {
  if (ifRevision !== null && ifRevision !== task.revision) {
    throw new TaskStoreError(
      'revision-conflict',
      `task ${task.id} is at revision ${task.revision}, not ${ifRevision}; read it again and retry`,
      { revision: task.revision }
    )
  }
}

export function requireOpen(task: StoreTask, what: string): void {
  if (task.state !== 'open') {
    throw new TaskStoreError(
      'invalid-state',
      `task ${task.id} is ${task.state}; reopen it before you ${what}`
    )
  }
}

type EventArgs = {
  file: ProjectTaskFile
  offset: number
  at: string
  identity: StoreIdentity
  type: StoreEventType
  task: StoreTask
  detail: Record<string, unknown>
  idempotencyKey?: string
}

/** One event; seq continues from the snapshot's last event. */
export function storeEvent(a: EventArgs): StoreEvent {
  return {
    seq: a.file.lastEventSeq + a.offset,
    at: a.at,
    actor: actorOf(a.identity),
    project: a.file.project,
    task: a.task.id,
    type: a.type,
    revision: a.task.revision,
    detail: a.detail,
    after: a.task,
    nextNumber: a.file.nextNumber,
    ...(a.idempotencyKey ? { idempotencyKey: a.idempotencyKey } : {})
  }
}

function replaceTasks(file: ProjectTaskFile, changed: StoreTask[]): StoreTask[] {
  const byId = new Map(changed.map((t) => [t.id, t]))
  return file.tasks.map((t) => byId.get(t.id) ?? t)
}

/** Applies events to the snapshot: the shared last step of every mutation and of replay. */
export function foldEvents(file: ProjectTaskFile, events: readonly StoreEvent[]): ProjectTaskFile {
  let next = file
  for (const e of events) {
    const exists = next.tasks.some((t) => t.id === e.after.id)
    next = {
      ...next,
      nextNumber: Math.max(next.nextNumber, e.nextNumber),
      lastEventSeq: Math.max(next.lastEventSeq, e.seq),
      idempotency: e.idempotencyKey
        ? { ...next.idempotency, [e.idempotencyKey]: e.after.id }
        : next.idempotency,
      imports: e.importKey ? { ...next.imports, [e.importKey]: e.after.id } : next.imports,
      tasks: exists ? replaceTasks(next, [e.after]) : [...next.tasks, e.after]
    }
  }
  return next
}

function ownerFor(state: ProjectState, identity: StoreIdentity, requested: string | null): string {
  const owner =
    requested ?? (identity.kind === 'bot' ? identity.bot : state.registry.project.leadBot)
  if (identity.kind === 'bot' && !identity.lead && owner !== identity.bot) {
    throw new TaskStoreError(
      'forbidden',
      'only the lead bot or Ben can create a task for another bot'
    )
  }
  if (!registryHasBot(state.registry, owner)) {
    throw new TaskStoreError(
      'invalid',
      `${owner} is not a bot of project ${state.registry.project.id}`
    )
  }
  return owner
}

/** The next unused number; numbers already taken (for example by imported keys) are skipped. */
function allocateId(state: ProjectState): { id: string; nextNumber: number } {
  const taken = new Set(state.file.tasks.map((t) => t.id))
  let n = state.file.nextNumber
  while (taken.has(formatTaskId(state.registry.project.prefix, n))) {
    n += 1
  }
  return { id: formatTaskId(state.registry.project.prefix, n), nextNumber: n + 1 }
}

/**
 * `actor` replaces the identity's actor in the task and its event: Ben at a desktop board is
 * recorded as `admin@<machine>` (docs/borca-terminals-pilot.md, "Desktop buttons").
 */
export function createStoreTask(
  state: ProjectState,
  identity: StoreIdentity,
  input: CreateTaskInput,
  now: number,
  actor?: string
): Mutation {
  const projectId = state.registry.project.id
  if (identity.kind === 'bot' && identity.project !== projectId) {
    throw new TaskStoreError('forbidden', 'a bot can only create tasks in its own project')
  }
  if (input.project !== null && input.project !== projectId) {
    throw new TaskStoreError(
      'forbidden',
      `this token belongs to project ${projectId}; --project ${input.project} is refused`
    )
  }
  const existingId = state.file.idempotency[input.key]
  if (existingId) {
    const existing = findStoreTask(state.file, existingId)
    if (existing && canSeeTask(identity, existing)) {
      return { file: state.file, events: [], task: existing, created: false }
    }
    throw new TaskStoreError('key-conflict', `key ${input.key} is already used in this project`)
  }
  const ownerBot = ownerFor(state, identity, input.ownerBot)
  const { id, nextNumber } = allocateId(state)
  const at = isoTime(now)
  const createdBy = actor ?? actorOf(identity)
  const task: StoreTask = {
    id,
    project: projectId,
    ownerBot,
    unassigned: false,
    title: input.title,
    description: input.description,
    state: 'open',
    stage: input.stage,
    pinned: input.pinned,
    needsYou: null,
    notes: [],
    prs: [],
    aliases: [],
    links: [],
    createdAt: at,
    updatedAt: at,
    closedAt: null,
    closingSummary: null,
    createdBy,
    revision: 1,
    import: null
  }
  const base = { ...state.file, nextNumber }
  const events = [
    storeEvent({
      file: base,
      offset: 1,
      at,
      identity,
      type: 'created',
      task,
      detail: { title: task.title, ownerBot },
      idempotencyKey: input.key
    })
  ].map((e) => (actor ? { ...e, actor } : e))
  return { file: foldEvents(base, events), events, task, created: true }
}

function applyUpdateFields(
  state: ProjectState,
  identity: StoreIdentity,
  task: StoreTask,
  input: UpdateTaskInput,
  at: string
): { next: StoreTask; detail: Record<string, unknown> } {
  const by = actorOf(identity)
  const detail: Record<string, unknown> = {}
  let next: StoreTask = { ...task }
  const onlyAnnotations =
    input.title === undefined &&
    input.description === undefined &&
    input.stage === undefined &&
    input.needsYou === undefined &&
    !input.clearNeedsYou &&
    input.ownerBot === undefined &&
    input.pinned === undefined
  if (!onlyAnnotations) {
    // Notes and PR links may still be added to a closed task; everything else needs it open.
    requireOpen(task, 'change it')
  }
  if (input.title !== undefined && input.title !== task.title) {
    next.title = input.title
    detail.title = input.title
  }
  if (input.description !== undefined && input.description !== task.description) {
    next.description = input.description
    detail.description = 'changed'
  }
  if (input.stage !== undefined && input.stage !== task.stage) {
    next.stage = input.stage
    detail.stage = input.stage
  }
  if (input.note !== undefined) {
    if (task.notes.length >= STORE_LIMITS.notesPerTask) {
      throw new TaskStoreError(
        'too-large',
        `task ${task.id} already has ${task.notes.length} notes`
      )
    }
    next.notes = [...task.notes, { at, by, text: input.note }]
    detail.note = input.note.slice(0, 200)
  }
  if (input.addPrs.length > 0 || input.removePrs.length > 0) {
    const removed = new Set(input.removePrs)
    const kept = task.prs.filter((p) => !removed.has(p.url))
    const known = new Set(kept.map((p) => p.url))
    const added = input.addPrs.filter((url) => !known.has(url))
    if (kept.length + added.length > STORE_LIMITS.prsPerTask) {
      throw new TaskStoreError(
        'too-large',
        `a task holds at most ${STORE_LIMITS.prsPerTask} PR links`
      )
    }
    next.prs = [...kept, ...added.map((url) => ({ url, addedAt: at, by }))]
    if (added.length > 0) {
      detail.addPrs = added
    }
    if (kept.length !== task.prs.length) {
      detail.removePrs = input.removePrs
    }
  }
  if (input.needsYou !== undefined) {
    next.needsYou = { question: input.needsYou, raisedAt: at, by }
    detail.needsYou = input.needsYou.slice(0, 200)
  }
  if (input.clearNeedsYou && task.needsYou) {
    next.needsYou = null
    detail.clearNeedsYou = true
  }
  if (input.ownerBot !== undefined && input.ownerBot !== task.ownerBot) {
    if (!registryHasBot(state.registry, input.ownerBot)) {
      throw new TaskStoreError(
        'invalid',
        `${input.ownerBot} is not a bot of project ${state.registry.project.id}`
      )
    }
    next.ownerBot = input.ownerBot
    next.unassigned = false
    detail.ownerBot = input.ownerBot
  }
  if (input.pinned !== undefined && input.pinned !== task.pinned) {
    next.pinned = input.pinned
    detail.pinned = input.pinned
  }
  if (Object.keys(detail).length === 0) {
    next = task
  }
  return { next, detail }
}

export type ChangedTask = {
  task: StoreTask
  detail: Record<string, unknown>
  type?: StoreEventType
}

export function commit(
  state: ProjectState,
  identity: StoreIdentity,
  type: StoreEventType,
  changed: ChangedTask[],
  at: string
): Mutation {
  const events = changed.map((c, i) =>
    storeEvent({
      file: state.file,
      offset: i + 1,
      at,
      identity,
      type: c.type ?? type,
      task: c.task,
      detail: c.detail
    })
  )
  return { file: foldEvents(state.file, events), events, task: changed.at(-1)!.task }
}

export function bump(task: StoreTask, at: string): StoreTask {
  return { ...task, revision: task.revision + 1, updatedAt: at }
}

export function updateStoreTask(
  state: ProjectState,
  identity: StoreIdentity,
  id: string,
  input: UpdateTaskInput,
  now: number
): Mutation {
  const task = requireVisibleTask(state, identity, id)
  checkRevision(task, input.ifRevision)
  const at = isoTime(now)
  const { next, detail } = applyUpdateFields(state, identity, task, input, at)
  if (next === task) {
    // Nothing changed (same stage, same owner, …): no event, no new revision.
    return { file: state.file, events: [], task }
  }
  return commit(state, identity, 'updated', [{ task: bump(next, at), detail }], at)
}

export function closeStoreTask(
  state: ProjectState,
  identity: StoreIdentity,
  id: string,
  input: CloseTaskInput,
  now: number
): Mutation {
  const task = requireVisibleTask(state, identity, id)
  checkRevision(task, input.ifRevision)
  requireOpen(task, input.outcome === 'done' ? 'close it' : 'cancel it')
  const at = isoTime(now)
  // Closing never touches the linked terminals; the links stay for the history.
  const next = bump(
    { ...task, state: input.outcome, closedAt: at, closingSummary: input.summary, needsYou: null },
    at
  )
  const type = input.outcome === 'done' ? 'closed' : 'cancelled'
  return commit(state, identity, type, [{ task: next, detail: { summary: input.summary } }], at)
}

export function reopenStoreTask(
  state: ProjectState,
  identity: StoreIdentity,
  id: string,
  input: ReopenTaskInput,
  now: number
): Mutation {
  const task = requireVisibleTask(state, identity, id)
  checkRevision(task, input.ifRevision)
  if (task.state === 'open') {
    throw new TaskStoreError('invalid-state', `task ${task.id} is already open`)
  }
  const at = isoTime(now)
  const next = bump({ ...task, state: 'open', closedAt: null }, at)
  return commit(state, identity, 'reopened', [{ task: next, detail: { from: task.state } }], at)
}
