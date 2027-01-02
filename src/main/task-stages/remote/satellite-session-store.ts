import { requireVisibleTask } from '#shared/task-stages/task-store/task-store-mutations'
import {
  findSession,
  listStoreSessions,
  requireVisibleSession,
  type FoundSession,
  type ReserveSessionInput,
  type SessionPatch
} from '#shared/task-stages/task-store/task-store-sessions'
import { parseTaskId } from '#shared/task-stages/task-store/task-store-registry'
import {
  TaskStoreError,
  type StoreIdentity,
  type StoreRegistry,
  type StoreSession,
  type StoreTask
} from '#shared/task-stages/task-store/task-store-types'
import { asPlainRecord } from '#shared/validation/plain-record'
import type { SessionStorePort } from '../sessions/borca-session-types'
import { CentralUnreachable } from './central-client'
import type { CentralLink } from './central-link'

/**
 * The session runtime's store on a satellite (docs/borca-rollout.md): reads come from the
 * central store's mirror (plus this satellite's own newer writes), writes go to the central store
 * with the machine token. A start needs the central store (it makes the session id); an update
 * after the terminal started never fails: it is queued and replayed when the central store is back.
 */

const HOW_TO_CONTINUE =
  'Nothing was started on this machine. Wait until the desktop Borca is reachable and run the ' +
  'same command again; if the work cannot wait, use Herdr (name the tab <bot>-<slug>-<role>, no ' +
  'numbered id) and link it with `orca borca-task link` once the desktop is back.'

export function centralUnreachable(
  message: string,
  extra: Record<string, unknown> = {}
): TaskStoreError {
  return new TaskStoreError('central-unreachable', message, { central: 'unreachable', ...extra })
}

function record(body: Record<string, unknown>, name: string): Record<string, unknown> {
  const value = asPlainRecord(body[name])
  if (!value) {
    throw new TaskStoreError('unavailable', `the central store's reply has no ${name}`)
  }
  return value
}

export class SatelliteSessionStore implements SessionStorePort {
  constructor(private readonly link: CentralLink) {}

  get root(): string {
    return this.link.dir
  }

  private states(identity: StoreIdentity, project?: string) {
    const ids =
      identity.kind === 'bot' ? [identity.project] : project ? [project] : this.link.projects()
    return ids.flatMap((id) => {
      const state = this.link.state(id)
      return state ? [{ id, state }] : []
    })
  }

  private projectOfTask(identity: StoreIdentity, taskId: string): string {
    const prefix = parseTaskId(taskId)?.prefix
    for (const { id, state } of this.states(identity)) {
      if (
        state.registry.project.prefix === prefix ||
        state.file.tasks.some((t) => t.id === taskId)
      ) {
        return id
      }
    }
    throw new TaskStoreError('not-found', `task ${taskId.slice(0, 40)} not found`)
  }

  /** Fresh from the central store: a start right after `task start` must see the new task. */
  async get(identity: StoreIdentity, taskId: string): Promise<StoreTask> {
    if (identity.kind !== 'bot') {
      throw new TaskStoreError('forbidden', 'sessions are started by bots on a satellite')
    }
    let body: Record<string, unknown>
    try {
      body = await this.link.client.machine(
        'GET',
        `/v1/machine/tasks/${encodeURIComponent(taskId)}`,
        {
          as: identity.bot
        }
      )
    } catch (error) {
      if (error instanceof CentralUnreachable) {
        throw centralUnreachable(`${error.message}. ${HOW_TO_CONTINUE}`)
      }
      throw error
    }
    const task = record(body, 'task') as unknown as StoreTask
    this.link.remember(task.project, task)
    return task
  }

  /**
   * Ben's new task (▶ Start session with a new title): the central store makes it, with its id,
   * recorded as admin@<this machine>. When the central store is away nothing is made here and
   * nothing is queued: the form keeps the key, so pressing Start again (with the store back)
   * returns the task a request that may have arrived did make, never a second one.
   */
  async createTaskForBen(input: {
    project: string
    ownerBot: string
    title: string
    key: string
  }): Promise<{ task: StoreTask; created: boolean }> {
    let body: Record<string, unknown>
    try {
      body = await this.link.client.machine('POST', '/v1/machine/create', { body: input })
    } catch (error) {
      if (error instanceof CentralUnreachable) {
        throw centralUnreachable(
          `${error.message}. No task was created here${error.maybeSent ? ' (the central store may have made it; pressing Start again with the store back returns that task, never a second one)' : ''}. ${HOW_TO_CONTINUE}`,
          { recorded: error.maybeSent ? 'maybe' : false }
        )
      }
      throw error
    }
    const task = record(body, 'task') as unknown as StoreTask
    this.link.remember(task.project, task)
    return { task, created: body.created === true }
  }

  async reserveSession(
    identity: StoreIdentity,
    taskId: string,
    input: ReserveSessionInput
  ): Promise<{ task: StoreTask; session: StoreSession; reused: boolean }> {
    if (identity.kind !== 'bot') {
      throw new TaskStoreError('forbidden', 'sessions are started by bots on a satellite')
    }
    // `by` (Ben at this desktop board) is only ever admin@<this machine>; the central store checks.
    const { machine: _machine, ...rest } = input
    let body: Record<string, unknown>
    try {
      body = await this.link.client.machine('POST', '/v1/machine/reserve', {
        as: identity.bot,
        body: { task: taskId, ...rest }
      })
    } catch (error) {
      if (!(error instanceof CentralUnreachable)) {
        throw error
      }
      if (error.maybeSent) {
        // A record may exist there now; nothing runs here. Mark it failed once the store is back.
        const project = this.projectOfTask(identity, taskId)
        await this.link.enqueue({
          project,
          task: taskId,
          session: null,
          key: input.key,
          onlyIfStarting: true,
          patch: {
            status: 'failed',
            closedAt: new Date().toISOString(),
            closeReason: `nothing was started on ${this.link.machine}: the central store did not answer the start; start again with a new --key`
          }
        })
        throw centralUnreachable(
          `${error.message}; the start may have been recorded there and will be marked failed (nothing runs here). ${HOW_TO_CONTINUE} If \`session start\` then answers \`exists … failed\`, use a new --key.`,
          { recorded: 'maybe' }
        )
      }
      throw centralUnreachable(`${error.message}. ${HOW_TO_CONTINUE}`, { recorded: false })
    }
    const task = record(body, 'task') as unknown as StoreTask
    const session = record(body, 'session') as unknown as StoreSession
    this.link.remember(task.project, task)
    return { task, session, reused: body.reused === true }
  }

  /** Never fails for want of the central store: the change is queued and replayed in order. */
  async patchSession(
    project: string,
    _identity: StoreIdentity | null,
    sessionId: string,
    patch: SessionPatch
  ): Promise<{ task: StoreTask; session: StoreSession; queued?: boolean }> {
    const found = this.findSessionInProject(project, sessionId)
    if (!found) {
      throw new TaskStoreError('not-found', `session ${sessionId.slice(0, 40)} not found`)
    }
    try {
      const body = await this.link.client.machine('POST', '/v1/machine/patch', {
        body: { project, task: found.task.id, session: found.session.id, patch }
      })
      const task = record(body, 'task') as unknown as StoreTask
      this.link.remember(project, task)
      return { task, session: record(body, 'session') as unknown as StoreSession }
    } catch (error) {
      if (
        !(error instanceof CentralUnreachable) &&
        !(error instanceof TaskStoreError && error.code === 'unavailable')
      ) {
        throw error
      }
      await this.link.enqueue({
        project,
        task: found.task.id,
        session: found.session.id,
        key: null,
        onlyIfStarting: false,
        patch
      })
      const after = this.findSessionInProject(project, sessionId) ?? found
      return { task: after.task, session: after.session, queued: true }
    }
  }

  getSession(identity: StoreIdentity, sessionId: string): FoundSession & { project: string } {
    const taskId = sessionId.replace(/-s\d{1,4}$/i, '')
    const project = this.projectOfTask(identity, taskId)
    const state = this.link.state(project)
    if (!state) {
      throw new TaskStoreError('not-found', `session ${sessionId.slice(0, 40)} not found`)
    }
    return { ...requireVisibleSession(state, identity, sessionId), project }
  }

  findSessionInProject(project: string, sessionId: string): FoundSession | null {
    const state = this.link.state(project)
    return state ? findSession(state, sessionId) : null
  }

  listSessions(
    identity: StoreIdentity,
    options: { task?: string; openOnly?: boolean; project?: string } = {}
  ): (FoundSession & { project: string })[] {
    if (options.task) {
      const project = this.projectOfTask(identity, options.task)
      const state = this.link.state(project)!
      requireVisibleTask(state, identity, options.task)
      return listStoreSessions(state, identity, options).map((f) => ({ ...f, project }))
    }
    if (identity.kind === 'bot' && options.project && options.project !== identity.project) {
      throw new TaskStoreError('not-found', `no project ${options.project.slice(0, 40)}`)
    }
    return this.states(identity, options.project)
      .flatMap(({ id, state }) =>
        listStoreSessions(state, identity, options).map((f) => ({ ...f, project: id }))
      )
      .sort((a, b) => b.session.startedAt.localeCompare(a.session.startedAt))
  }

  /** This machine's open sessions (the tracker re-attaches to these after a restart). */
  allOpenSessions(): (FoundSession & { project: string })[] {
    return this.link
      .projects()
      .flatMap((id) => {
        const state = this.link.state(id)
        return state
          ? listStoreSessions(state, { kind: 'admin' }, { openOnly: true }).map((f) => ({
              ...f,
              project: id
            }))
          : []
      })
      .filter((f) => f.session.machine === this.link.machine)
  }

  registryOf(project: string): StoreRegistry | null {
    return this.link.state(project)?.registry ?? null
  }

  registries(): StoreRegistry[] {
    return this.link.projects().flatMap((id) => this.link.state(id)?.registry ?? [])
  }
}
