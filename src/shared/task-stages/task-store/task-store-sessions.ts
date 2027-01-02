import {
  bump,
  commit,
  findStoreTask,
  isoTime,
  requireOpen,
  requireVisibleTask,
  type Mutation,
  type ProjectState
} from './task-store-mutations'
import {
  STORE_LIMITS,
  TaskStoreError,
  actorOf,
  type StoreIdentity,
  type StoreSession,
  type StoreTask
} from './task-store-types'

/**
 * Session records of Borca-managed terminals (docs/borca-terminals-pilot.md). Pure, like the other
 * store mutations: the record is written before a terminal starts, so a retry with the same key
 * finds it and never starts a second terminal. Sessions live on their task, so the event log,
 * replay, project isolation and "another bot's task is not found" all apply unchanged.
 */

export type ReserveSessionInput = {
  key: string
  machine: string
  title: string
  role: string
  bot: string
  cwd: string
  model: string | null
  account: string
  /**
   * Who started it, when not the caller: Ben at a satellite's desktop board starts for a bot
   * through the machine token, recorded as `admin@<machine>` (docs/borca-terminals-pilot.md).
   */
  by?: string
}

export type SessionPatch = Partial<
  Pick<
    StoreSession,
    'terminal' | 'claudeSessionId' | 'status' | 'closedAt' | 'closeReason' | 'folderTrust'
  >
>

export const SESSION_PATCH_KEYS: readonly (keyof SessionPatch)[] = [
  'terminal',
  'claudeSessionId',
  'status',
  'closedAt',
  'closeReason',
  'folderTrust'
]
const PATCH_KEYS = SESSION_PATCH_KEYS

/** Changes made by Borca itself (terminal exited, Claude session id learned) carry this actor. */
export const BORCA_SYSTEM_ACTOR = 'borca'

const SESSION_ID = /^([A-Za-z][A-Za-z0-9]{1,9}-\d{1,7})-[sS](\d{1,4})$/

export function sessionsOf(task: Pick<StoreTask, 'sessions'>): StoreSession[] {
  return task.sessions ?? []
}

/** "ZHY-241-s2" → { task: "ZHY-241", number: 2 }; null when it is not a session id. */
export function parseSessionId(value: unknown): { task: string; number: number } | null {
  if (typeof value !== 'string') {
    return null
  }
  const match = SESSION_ID.exec(value.trim())
  if (!match) {
    return null
  }
  return { task: match[1]!.toUpperCase(), number: Number(match[2]) }
}

export type FoundSession = { task: StoreTask; session: StoreSession }

/** A session by id inside this project's file, whatever the task's state. */
export function findSession(state: ProjectState, sessionId: string): FoundSession | null {
  const parsed = parseSessionId(sessionId)
  if (!parsed) {
    return null
  }
  const task = findStoreTask(state.file, parsed.task)
  const session = task
    ? sessionsOf(task).find((s) => s.id.toUpperCase() === sessionId.trim().toUpperCase())
    : undefined
  return task && session ? { task, session } : null
}

/** The session, if the identity may see its task; otherwise not found (like another bot's task). */
export function requireVisibleSession(
  state: ProjectState,
  identity: StoreIdentity,
  sessionId: string
): FoundSession {
  const parsed = parseSessionId(sessionId)
  if (!parsed) {
    throw new TaskStoreError('not-found', `session ${String(sessionId).slice(0, 40)} not found`)
  }
  const task = requireVisibleTask(state, identity, parsed.task)
  const session = sessionsOf(task).find(
    (s) => s.id.toUpperCase() === sessionId.trim().toUpperCase()
  )
  if (!session) {
    throw new TaskStoreError('not-found', `session ${sessionId.slice(0, 40)} not found`)
  }
  return { task, session }
}

function sessionByKey(state: ProjectState, key: string): FoundSession | null {
  for (const task of state.file.tasks) {
    const session = sessionsOf(task).find((s) => s.key === key)
    if (session) {
      return { task, session }
    }
  }
  return null
}

function nextSessionId(task: StoreTask): string {
  const used = sessionsOf(task).map((s) => parseSessionId(s.id)?.number ?? 0)
  return `${task.id}-s${Math.max(0, ...used) + 1}`
}

export type ReserveResult = Mutation & { session: StoreSession; reused: boolean }

/**
 * Records a new session (status "starting") before its terminal exists. A key already used in
 * this project returns that session (reused: true) when it is on the same task and visible to the
 * caller; a key used on another task, or on a task the caller cannot see, is a key conflict.
 */
export function reserveStoreSession(
  state: ProjectState,
  identity: StoreIdentity,
  taskId: string,
  input: ReserveSessionInput,
  now: number
): ReserveResult {
  const task = requireVisibleTask(state, identity, taskId)
  const existing = sessionByKey(state, input.key)
  if (existing) {
    if (existing.task.id !== task.id) {
      throw new TaskStoreError(
        'key-conflict',
        `session key ${input.key.slice(0, 60)} was already used for another task`
      )
    }
    return { file: state.file, events: [], task, session: existing.session, reused: true }
  }
  requireOpen(task, 'start a session')
  if (sessionsOf(task).length >= STORE_LIMITS.sessionsPerTask) {
    throw new TaskStoreError(
      'too-large',
      `a task holds at most ${STORE_LIMITS.sessionsPerTask} sessions`
    )
  }
  const at = isoTime(now)
  const session: StoreSession = {
    id: nextSessionId(task),
    backend: 'borca',
    machine: input.machine,
    title: input.title,
    role: input.role,
    bot: input.bot,
    cwd: input.cwd,
    model: input.model,
    account: input.account,
    key: input.key,
    terminal: null,
    claudeSessionId: null,
    status: 'starting',
    startedAt: at,
    closedAt: null,
    closeReason: null,
    by: input.by ?? actorOf(identity)
  }
  const next = bump({ ...task, sessions: [...sessionsOf(task), session] }, at)
  const m = commit(
    state,
    identity,
    'session-started',
    [
      {
        task: next,
        detail: { session: session.id, title: session.title, role: session.role, cwd: session.cwd }
      }
    ],
    at
  )
  const events = input.by ? m.events.map((e) => ({ ...e, actor: input.by! })) : m.events
  return { ...m, events, session, reused: false }
}

/**
 * Updates one session record (terminal handle, Claude session id, closed). Allowed on done tasks
 * too: a task can close while its terminal keeps running, and the exit still has to be recorded.
 * `actor` null = a change Borca made itself.
 */
export function patchStoreSession(
  state: ProjectState,
  identity: StoreIdentity | null,
  sessionId: string,
  patch: SessionPatch,
  now: number,
  /** Actor of a change Borca made itself; a satellite's changes are "borca@<machine>". */
  systemActor: string = BORCA_SYSTEM_ACTOR
): Mutation & { session: StoreSession } {
  const found = identity
    ? requireVisibleSession(state, identity, sessionId)
    : findSession(state, sessionId)
  if (!found) {
    throw new TaskStoreError('not-found', `session ${sessionId.slice(0, 40)} not found`)
  }
  const { task, session } = found
  const updated: StoreSession = { ...session, ...patch }
  const changed = PATCH_KEYS.filter(
    (k) => k in patch && JSON.stringify(session[k] ?? null) !== JSON.stringify(updated[k] ?? null)
  )
  if (changed.length === 0) {
    return { file: state.file, events: [], task, session }
  }
  const at = isoTime(now)
  const next = bump(
    { ...task, sessions: sessionsOf(task).map((s) => (s.id === session.id ? updated : s)) },
    at
  )
  const closing = updated.status === 'closed' || updated.status === 'failed'
  const type = closing && session.status !== updated.status ? 'session-closed' : 'session-updated'
  const detail: Record<string, unknown> = { session: session.id }
  for (const k of changed) {
    detail[k] = updated[k]
  }
  // Borca's own changes are recorded under the "admin" identity's rules but the "borca" actor.
  const m = commit(state, identity ?? { kind: 'admin' }, type, [{ task: next, detail }], at)
  const events = identity ? m.events : m.events.map((e) => ({ ...e, actor: systemActor }))
  return { ...m, events, session: updated }
}

/** Sessions the identity may see, newest first; `openOnly` skips closed and failed ones. */
export function listStoreSessions(
  state: ProjectState,
  identity: StoreIdentity,
  options: { task?: string; openOnly?: boolean } = {}
): FoundSession[] {
  const tasks = options.task
    ? [requireVisibleTask(state, identity, options.task)]
    : state.file.tasks.filter((t) => {
        if (identity.kind === 'admin') {
          return true
        }
        return identity.project === t.project && (identity.lead || t.ownerBot === identity.bot)
      })
  const out: FoundSession[] = []
  for (const task of tasks) {
    for (const session of sessionsOf(task)) {
      if (options.openOnly && (session.status === 'closed' || session.status === 'failed')) {
        continue
      }
      out.push({ task, session })
    }
  }
  return out.sort((a, b) => b.session.startedAt.localeCompare(a.session.startedAt))
}
