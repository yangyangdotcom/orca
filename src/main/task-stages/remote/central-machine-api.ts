import type { IncomingMessage } from 'node:http'
import { botIdentity, isStoreBotId } from '#shared/task-stages/task-store/task-store-registry'
import {
  SESSION_PATCH_KEYS,
  type SessionPatch
} from '#shared/task-stages/task-store/task-store-sessions'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import {
  TaskStoreError,
  type StoreIdentity,
  type StoreSession
} from '#shared/task-stages/task-store/task-store-types'
import { parseCreateTaskInput } from '#shared/task-stages/task-store/task-store-input'
import { isPlainRecord } from '#shared/validation/plain-record'
import type { StorePrStatusMap } from '#shared/task-stages/task-store/task-store-pr-status'
import type { TaskStore } from '../task-store/task-store'
import {
  machineForToken,
  type MachineScope,
  type MachineTokenTable
} from '../task-store/task-store-tokens'
import { parseReportedLive, type RemoteLiveBoard } from './remote-live'

/**
 * Central side of the remote store (docs/borca-rollout.md, "Remote store"): the routes a
 * satellite Borca calls with its machine token, under /v1/machine/. The central store stays the
 * only writer and the only place task and session ids are made. A machine token:
 * - reads a mirror of the projects its machine serves (registry, tasks, live states, PR status);
 * - reserves a session record for a bot it verified (X-Borca-As), always on its own machine;
 * - creates a task for Ben at its own desktop board (▶ Start session with a new title): in a
 *   project it serves, owned by a bot of that project, recorded as `admin@<its machine>`;
 * - updates only the session records of its own machine (terminal, status, Claude session id,
 *   folder trust), never a task, and never reopens a closed session;
 * - reports the live states of its own sessions.
 * It is never a bot token and never Ben's: every other route refuses it.
 */

export type CentralMachineApiDeps = {
  store: TaskStore
  machines: () => MachineTokenTable
  remoteLive: RemoteLiveBoard
  /** Live state of any session as this host knows it (local tracker, then remote reports). */
  liveOf: (sessionId: string) => StoreSessionLive | null
  /** PR status of the central store (null while it is off); the mirror carries its own PRs' part. */
  prStatus?: () => StorePrStatusMap | null
  now?: () => number
}

type Reply = { status: number; body: unknown }
type ReadBody = () => Promise<unknown>

const ADMIN: StoreIdentity = { kind: 'admin' }
const SESSION_STATUSES: ReadonlySet<string> = new Set(['starting', 'running', 'closed', 'failed'])
const KEY = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/
const ROLE = /^[a-z][a-z0-9-]{0,31}$/
const ACCOUNT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

function bearer(req: IncomingMessage): string | null {
  const auth = req.headers.authorization
  return typeof auth === 'string' && /^Bearer\s+/i.test(auth)
    ? auth.replace(/^Bearer\s+/i, '').trim()
    : null
}

function fields(value: unknown, allowed: readonly string[]): Record<string, unknown> {
  if (!isPlainRecord(value)) {
    throw new TaskStoreError('invalid', 'the request body must be a JSON object')
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new TaskStoreError('invalid', `unknown field ${key.slice(0, 40)}`)
    }
  }
  return value
}

function text(raw: Record<string, unknown>, name: string, max: number, test?: RegExp): string {
  const v = raw[name]
  if (typeof v !== 'string' || v.trim() === '' || v.length > max || (test && !test.test(v))) {
    throw new TaskStoreError('invalid', `${name} is missing or not valid`)
  }
  return v
}

function optionalText(value: unknown, max: number): string | null {
  if (value === null || value === undefined) {
    return null
  }
  if (typeof value !== 'string' || value.length > max) {
    throw new TaskStoreError('invalid', 'a text field is not valid')
  }
  return value
}

/** A satellite's session patch: only the record fields Borca itself maintains. */
export function parseMachinePatch(value: unknown): SessionPatch {
  const raw = fields(value, SESSION_PATCH_KEYS)
  const patch: SessionPatch = {}
  if ('terminal' in raw) {
    patch.terminal = optionalText(raw.terminal, 200)
  }
  if ('claudeSessionId' in raw) {
    patch.claudeSessionId = optionalText(raw.claudeSessionId, 200)
  }
  if ('status' in raw) {
    if (typeof raw.status !== 'string' || !SESSION_STATUSES.has(raw.status)) {
      throw new TaskStoreError('invalid', 'status is not valid')
    }
    patch.status = raw.status as StoreSession['status']
  }
  if ('closedAt' in raw) {
    const at = optionalText(raw.closedAt, 40)
    if (at !== null && !Number.isFinite(Date.parse(at))) {
      throw new TaskStoreError('invalid', 'closedAt is not a time')
    }
    patch.closedAt = at
  }
  if ('closeReason' in raw) {
    patch.closeReason = optionalText(raw.closeReason, 500)
  }
  if ('folderTrust' in raw) {
    const t = raw.folderTrust
    if (t !== null) {
      const r = fields(t, ['folder', 'account', 'configFile', 'outcome', 'at', 'by'])
      patch.folderTrust = {
        folder: text(r, 'folder', 1024),
        account: text(r, 'account', 64, ACCOUNT),
        configFile: text(r, 'configFile', 1024),
        outcome: text(r, 'outcome', 240),
        at: text(r, 'at', 40),
        by: text(r, 'by', 80)
      }
    } else {
      patch.folderTrust = null
    }
  }
  return patch
}

export class CentralMachineApi {
  constructor(private readonly deps: CentralMachineApiDeps) {}

  private authenticate(req: IncomingMessage): MachineScope {
    if (req.headers.origin !== undefined) {
      throw new TaskStoreError('forbidden', 'browser requests are not accepted')
    }
    const scope = machineForToken(this.deps.machines(), bearer(req))
    if (!scope) {
      throw new TaskStoreError('unauthorized', 'missing or unknown machine token')
    }
    return scope
  }

  /** The bot a satellite vouches for (it verified the bot's token with /v1/whoami first). */
  private botFor(req: IncomingMessage, scope: MachineScope): StoreIdentity {
    const as = String(req.headers['x-borca-as'] ?? '')
      .trim()
      .toLowerCase()
    if (!isStoreBotId(as)) {
      throw new TaskStoreError('invalid', 'X-Borca-As must name the bot the request is for')
    }
    for (const project of scope.projects) {
      const registry = this.deps.store.registryOf(project)
      const identity = registry ? botIdentity(registry, as) : null
      if (identity) {
        return identity
      }
    }
    throw new TaskStoreError(
      'forbidden',
      `@${as} is not a bot of a project ${scope.machine} serves`
    )
  }

  private inScope(scope: MachineScope, project: string): void {
    if (!scope.projects.includes(project)) {
      throw new TaskStoreError('not-found', 'not found')
    }
  }

  async handle(
    req: IncomingMessage,
    method: string,
    path: string,
    readBody: ReadBody
  ): Promise<Reply> {
    const scope = this.authenticate(req)
    const store = this.deps.store
    if (path === '/v1/machine/mirror' && method === 'GET') {
      const projects = store.mirrorOf(scope.projects)
      const live: Record<string, StoreSessionLive> = {}
      const statuses = this.deps.prStatus?.() ?? null
      const prStatus: StorePrStatusMap = {}
      for (const { file } of projects) {
        for (const task of file.tasks) {
          for (const pr of statuses ? task.prs : []) {
            const status = statuses![pr.url]
            if (status) {
              prStatus[pr.url] = status
            }
          }
          for (const s of task.sessions ?? []) {
            const l =
              s.status === 'starting' || s.status === 'running' ? this.deps.liveOf(s.id) : null
            if (l) {
              live[s.id] = l
            }
          }
        }
      }
      return {
        status: 200,
        body: {
          ok: true,
          machine: scope.machine,
          projects,
          live,
          ...(statuses ? { prStatus } : {}),
          at: this.now()
        }
      }
    }
    const task = /^\/v1\/machine\/tasks\/([A-Za-z0-9][A-Za-z0-9-]{0,40})$/.exec(path)
    if (task && method === 'GET') {
      const found = store.get(this.botFor(req, scope), task[1]!)
      this.inScope(scope, found.project)
      return { status: 200, body: { ok: true, task: found } }
    }
    if (method !== 'POST') {
      throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
    }
    if (path === '/v1/machine/reserve') {
      return this.reserve(req, scope, await readBody())
    }
    if (path === '/v1/machine/create') {
      return this.createForBen(scope, await readBody())
    }
    if (path === '/v1/machine/patch') {
      return this.patch(scope, await readBody())
    }
    if (path === '/v1/machine/live') {
      return this.live(scope, await readBody())
    }
    throw new TaskStoreError('not-found', `no route ${method} ${path.slice(0, 80)}`)
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private async reserve(req: IncomingMessage, scope: MachineScope, body: unknown): Promise<Reply> {
    const identity = this.botFor(req, scope)
    const raw = fields(body, [
      'task',
      'key',
      'title',
      'role',
      'bot',
      'cwd',
      'model',
      'account',
      'by'
    ])
    // Ben's Start session on the satellite's desktop board: the satellite vouches for Ben on its
    // own machine only, as it vouches for its bots (docs/borca-terminals-pilot.md).
    const by = raw.by
    if (by !== undefined && by !== `admin@${scope.machine}`) {
      throw new TaskStoreError('invalid', `by may only be admin@${scope.machine}`)
    }
    const taskId = text(raw, 'task', 41)
    const task = this.deps.store.get(identity, taskId)
    this.inScope(scope, task.project)
    const reserved = await this.deps.store.reserveSession(identity, task.id, {
      key: text(raw, 'key', 128, KEY),
      // Always the machine of the token: a satellite cannot record a session elsewhere.
      machine: scope.machine,
      title: text(raw, 'title', 120),
      role: text(raw, 'role', 32, ROLE),
      bot: text(raw, 'bot', 64),
      cwd: text(raw, 'cwd', 1024),
      model: optionalText(raw.model, 64),
      account: text(raw, 'account', 64, ACCOUNT),
      ...(typeof by === 'string' ? { by } : {})
    })
    return { status: reserved.reused ? 200 : 201, body: { ok: true, ...reserved } }
  }

  /**
   * Ben's new task from the satellite's desktop board. The satellite vouches for Ben on its own
   * machine only (Ben's admin token never travels through it), so the task is recorded as
   * `admin@<machine>`, in a project the machine serves, owned by a bot of that project, with the
   * fields the desktop form sets and nothing else. The key makes a retry return the same task.
   */
  private async createForBen(scope: MachineScope, body: unknown): Promise<Reply> {
    const raw = fields(body, ['project', 'ownerBot', 'title', 'key'])
    const input = parseCreateTaskInput(raw)
    if (!input.project || !input.ownerBot) {
      throw new TaskStoreError('invalid', 'project and ownerBot are required')
    }
    this.inScope(scope, input.project)
    const registry = this.deps.store.registryOf(input.project)
    if (!registry || !botIdentity(registry, input.ownerBot)) {
      throw new TaskStoreError(
        'forbidden',
        `@${input.ownerBot} is not a bot of project ${input.project}`
      )
    }
    const { task, created } = await this.deps.store.create(ADMIN, input, {
      actor: `admin@${scope.machine}`
    })
    if (!created && (task.project !== input.project || task.ownerBot !== input.ownerBot)) {
      throw new TaskStoreError(
        'key-conflict',
        `key ${input.key.slice(0, 60)} was already used for another task`
      )
    }
    return { status: created ? 201 : 200, body: { ok: true, task, created } }
  }

  private async patch(scope: MachineScope, body: unknown): Promise<Reply> {
    const raw = fields(body, ['project', 'task', 'session', 'key', 'patch', 'onlyIfStarting'])
    const project = text(raw, 'project', 32)
    this.inScope(scope, project)
    const store = this.deps.store
    let found: ReturnType<typeof store.findSessionInProject> = null
    if (typeof raw.session === 'string') {
      found = store.findSessionInProject(project, raw.session)
    } else if (typeof raw.key === 'string' && typeof raw.task === 'string') {
      const t = store.listSessions({ kind: 'admin' }, { project, task: raw.task })
      const match = t.find((f) => f.session.key === raw.key)
      found = match ? { task: match.task, session: match.session } : null
    }
    if (!found || found.session.machine !== scope.machine) {
      throw new TaskStoreError('not-found', 'no such session of this machine')
    }
    let patch = parseMachinePatch(raw.patch)
    const current = found.session
    if (raw.onlyIfStarting === true && (current.status !== 'starting' || current.terminal)) {
      return { status: 200, body: { ok: true, session: current, skipped: true } }
    }
    // A closed or failed record stays closed: a late replay never reopens it.
    if (current.status === 'closed' || current.status === 'failed') {
      const { status: _s, terminal: _t, closedAt: _c, closeReason: _r, ...rest } = patch
      patch = rest
    }
    const saved = await store.patchSession(
      project,
      null,
      current.id,
      patch,
      `borca@${scope.machine}`
    )
    return { status: 200, body: { ok: true, session: saved.session, task: saved.task } }
  }

  private live(scope: MachineScope, body: unknown): Reply {
    const raw = fields(body, ['sessions'])
    const list = Array.isArray(raw.sessions) ? raw.sessions.slice(0, 500) : []
    const accepted: { id: string; live: StoreSessionLive }[] = []
    for (const entry of list) {
      const r = isPlainRecord(entry) ? entry : {}
      const live = parseReportedLive(r.live)
      if (typeof r.id !== 'string' || typeof r.project !== 'string' || !live) {
        continue
      }
      if (!scope.projects.includes(r.project)) {
        continue
      }
      const found = findSessionOf(this.deps.store, r.project, r.id)
      // Open sessions of this machine only: the machines strip counts them.
      if (
        found?.machine === scope.machine &&
        (found.status === 'starting' || found.status === 'running')
      ) {
        accepted.push({ id: found.id, live })
      }
    }
    this.deps.remoteLive.report(scope.machine, accepted)
    return { status: 200, body: { ok: true, accepted: accepted.length } }
  }
}

function findSessionOf(store: TaskStore, project: string, id: string): StoreSession | null {
  return store.findSessionInProject(project, id)?.session ?? null
}
