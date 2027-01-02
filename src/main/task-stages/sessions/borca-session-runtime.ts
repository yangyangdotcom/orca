import { errorMessage } from '#shared/errors/error-message'
import {
  decideClose,
  decideSend,
  waitSatisfied,
  type BorcaSessionLiveState
} from '#shared/task-stages/sessions/borca-session-gate'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import type { FoundSession } from '#shared/task-stages/task-store/task-store-sessions'
import {
  STORE_LIMITS,
  TaskStoreError,
  actorOf,
  type StoreIdentity,
  type StoreTask
} from '#shared/task-stages/task-store/task-store-types'
import {
  backendForBot,
  parseBorcaSessionBackend,
  type BorcaSessionBackend
} from './borca-sessions-config'
import { BorcaSessionTracker, type Track } from './borca-session-tracker'
import {
  DEFAULT_FS,
  localSessionMachine,
  runsElsewhere,
  wrongMachine,
  MAX_WAIT_SLICE_MS,
  invalid,
  createFailure,
  refused,
  sendNotSubmitted,
  unavailable
} from './borca-session-errors'
import { BorcaSendGuard } from './borca-send-guard'
import { planSessionStart, type SessionStartPlan } from './borca-session-start'
import type {
  SessionRuntimeDeps,
  SessionStorePort,
  SessionView,
  StartSessionInput
} from './borca-session-types'
import { blockedField, sessionView, type BlockedField } from './borca-session-view'
import { DEFAULT_TRUST_WRITER, recordFolderTrust } from './borca-session-trust'
import { checkStartInput, deliveryObserved } from './borca-session-checks'
import {
  DEFAULT_ACCOUNT_PROBE,
  SESSION_ENV_TO_DELETE,
  accountLaunchEnv
} from './borca-session-account'

export type { PingRequest, SessionRuntimeConfig, StartSessionInput } from './borca-session-types'

/**
 * Borca-managed Claude sessions (docs/borca-terminals-pilot.md): the rules behind the bots'
 * `session` commands. One instance per app; it owns no files (session records live in the task
 * store) and starts nothing on its own: every terminal comes from an explicit bot or Ben request.
 */

export class BorcaSessionRuntime {
  private locks = new Map<string, Promise<unknown>>()
  /** Starts between "recorded" and "terminal created": sync must not fail those records. */
  private startsInFlight = 0
  private readonly tracker: BorcaSessionTracker

  constructor(private readonly deps: SessionRuntimeDeps) {
    this.tracker = new BorcaSessionTracker(
      deps,
      (id) => this.startsInFlight > 0 || this.locks.has(id.toUpperCase())
    )
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private get fs(): NonNullable<SessionRuntimeDeps['fs']> {
    return this.deps.fs ?? DEFAULT_FS
  }

  private log(message: string): void {
    this.deps.log?.(`borca-sessions: ${message}`)
  }

  private requireStore(): SessionStorePort {
    const config = this.deps.config()
    if (!config.enabled || !config.sessions.enabled) {
      throw unavailable('Borca sessions are off (task-stages.json sessions.enabled)')
    }
    const store = this.deps.store()
    if (!store) {
      throw unavailable('the Borca task store is not open')
    }
    return store
  }

  /** Live state of a session for the board; null when this process does not track it. */
  live(sessionId: string): StoreSessionLive | null {
    return this.tracker.live(sessionId)
  }

  /** This process's sessions and their live state (a satellite reports them to the central store). */
  trackedLive(): { id: string; project: string; live: StoreSessionLive }[] {
    return this.tracker.tracked()
  }

  /** Re-attaches to the open sessions of the store (after launch or a config reload). */
  sync(): Promise<void> {
    return this.tracker.sync()
  }

  dispose(): void {
    this.tracker.dispose()
  }

  // ─── Requests ────────────────────────────────────────────────────────────

  private lock<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
    const id = sessionId.toUpperCase()
    const previous = this.locks.get(id) ?? Promise.resolve()
    const run = previous.then(fn, fn)
    const settled = run.catch(() => {})
    this.locks.set(id, settled)
    void settled.then(() => {
      if (this.locks.get(id) === settled) {
        this.locks.delete(id)
      }
    })
    return run
  }

  /** Backend a bot's next session uses, after the config and an explicit --backend. */
  backendFor(identity: StoreIdentity, bot: string, requested: string | null): BorcaSessionBackend {
    const config = this.deps.config()
    const configured =
      config.enabled && config.sessions.enabled ? backendForBot(config.sessions, bot) : 'herdr'
    if (requested === null) {
      return configured
    }
    const parsed = parseBorcaSessionBackend(requested)
    if (!parsed) {
      throw invalid('backend must be borca (orca) or herdr')
    }
    // --backend may only step down to Herdr; Borca terminals need the bot to be in the pilot.
    if (parsed === 'borca' && configured !== 'borca' && identity.kind !== 'admin') {
      return 'herdr'
    }
    return parsed
  }

  async start(
    identity: StoreIdentity,
    taskId: string,
    input: StartSessionInput
  ): Promise<{ session: SessionView; reused: boolean; warning?: string }> {
    const store = this.requireStore()
    checkStartInput(input)
    const task = await store.get(identity, taskId)
    // A retry with a known key answers from the record, before any other check can differ.
    const previous = (task.sessions ?? []).find((s) => s.key === input.key)
    if (previous) {
      return { session: this.view(task.project, { task, session: previous }), reused: true }
    }
    const plan = await planSessionStart(
      {
        config: this.deps.config(),
        port: this.deps.port(),
        fs: this.fs,
        accounts: this.deps.accounts ?? DEFAULT_ACCOUNT_PROBE,
        backendFor: (who, bot, requested) => this.backendFor(who, bot, requested)
      },
      identity,
      task,
      input
    )
    this.startsInFlight += 1
    try {
      return await this.startReserved(identity, store, task, input, plan)
    } finally {
      this.startsInFlight -= 1
    }
  }

  private async startReserved(
    identity: StoreIdentity,
    store: SessionStorePort,
    task: StoreTask,
    input: StartSessionInput,
    plan: SessionStartPlan
  ): Promise<{ session: SessionView; reused: boolean; warning?: string }> {
    const { project, bot, machine, title, realCwd, account } = plan
    const port = this.deps.port()
    const reserved = await store.reserveSession(identity, task.id, {
      key: input.key,
      machine,
      title,
      role: input.role,
      bot,
      cwd: realCwd,
      model: input.model,
      account: account.key,
      by: input.actor
    })
    if (reserved.reused) {
      return {
        session: this.view(project, { task: reserved.task, session: reserved.session }),
        reused: true
      }
    }
    const session = reserved.session
    const launchEnv = accountLaunchEnv(account)
    return this.lock(session.id, async () => {
      // Before the terminal: Claude reads folder trust when it starts.
      const trust = input.trustFolder
        ? await recordFolderTrust(
            { write: this.deps.trustFolder ?? DEFAULT_TRUST_WRITER, log: (m) => this.log(m) },
            { identity, store, plan, sessionId: session.id, now: this.now(), actor: input.actor }
          )
        : {}
      let created
      try {
        created = await port.create({
          cwd: realCwd,
          title,
          env: {
            ...launchEnv.env,
            BORCA_PROJECT: project,
            BORCA_TASK: task.id,
            BORCA_SESSION: session.id,
            BORCA_BOT: bot
          },
          envToDelete: [...SESSION_ENV_TO_DELETE, ...launchEnv.envToDelete],
          model: input.model,
          prompt: input.prompt
        })
      } catch (error) {
        const failed = createFailure(error, { id: session.id, task: task.id, title })
        await store
          .patchSession(project, null, session.id, {
            status: 'failed',
            closedAt: new Date(this.now()).toISOString(),
            closeReason: failed.closeReason
          })
          .catch(() => {})
        this.log(`start of ${session.id} failed: ${failed.closeReason}`)
        throw failed.error
      }
      let warning: string | undefined = trust.warning
      let saved: FoundSession = { task: reserved.task, session }
      try {
        const patched = await store.patchSession(project, null, session.id, {
          terminal: created.handle,
          status: 'running'
        })
        saved = patched
        if (patched.queued) {
          // Satellite: the terminal runs; its record reaches the central store when it is back.
          warning = `${warning ? `${warning}; ` : ''}the central store did not get the terminal of ${session.id} yet; it is queued and sent when the desktop is reachable (do not start again)`
        }
      } catch (error) {
        // The terminal runs; do not start another one. The handle is returned for the bot/Ben.
        warning = `${warning ? `${warning}; ` : ''}terminal ${created.handle} started but could not be recorded (${errorMessage(error)}); do not retry, tell Ben`
        saved = {
          task: reserved.task,
          session: { ...session, terminal: created.handle, status: 'running' }
        }
      }
      const track = this.tracker.track(project, saved.session, true, 'starting')
      if (track) {
        track.paneKey = created.paneKey ?? track.paneKey
        track.ptyRef = created.ptyId ?? track.ptyRef
        track.lastBotWriteAt = this.now()
        if (input.prompt) {
          track.pendingSendSince = this.now()
        }
        void this.tracker.refresh(track)
      }
      this.log(
        `started ${session.id} (${title}) in ${realCwd} as ${account.key} for ${input.actor ?? actorOf(identity)}`
      )
      return { session: this.view(project, saved), reused: false, ...(warning ? { warning } : {}) }
    })
  }

  private view(project: string, found: FoundSession): SessionView {
    const id = found.session.id
    const elsewhere = runsElsewhere(this.deps.config(), found.session)
    return sessionView(
      project,
      found,
      this.live(id) ?? (elsewhere ? (this.deps.remoteLive?.(id) ?? null) : null)
    )
  }

  /** read/send/wait/close act on this machine's terminals only (docs/borca-rollout.md). */
  private requireHere(found: FoundSession): void {
    if (runsElsewhere(this.deps.config(), found.session)) {
      throw wrongMachine(found.session)
    }
  }

  list(
    identity: StoreIdentity,
    options: { task?: string; all?: boolean; project?: string }
  ): SessionView[] {
    const store = this.requireStore()
    return store
      .listSessions(identity, {
        ...(options.task ? { task: options.task } : {}),
        ...(options.project ? { project: options.project } : {}),
        openOnly: !options.all
      })
      .map((f) => this.view(f.project, f))
  }

  async get(identity: StoreIdentity, sessionId: string): Promise<SessionView> {
    const store = this.requireStore()
    const found = store.getSession(identity, sessionId)
    const track = this.tracker.find(found.session.id)
    if (track) {
      await this.tracker.refresh(track)
    }
    return this.view(found.project, found)
  }

  private liveTrack(
    identity: StoreIdentity,
    sessionId: string,
    /** Ben may record a remote session closed (its terminal is not touched). */
    allowElsewhere = false
  ): { found: FoundSession & { project: string }; track: Track | null } {
    const store = this.requireStore()
    const found = store.getSession(identity, sessionId)
    if (!(allowElsewhere && identity.kind === 'admin')) {
      this.requireHere(found)
    }
    const track = this.tracker.find(found.session.id) ?? null
    return { found, track }
  }

  async read(
    identity: StoreIdentity,
    sessionId: string,
    lines: number
  ): Promise<{
    session: string
    lines: number
    output: string
    state: BorcaSessionLiveState
    blocked?: BlockedField
  }> {
    const { found, track } = this.liveTrack(identity, sessionId)
    if (!track || !found.session.terminal) {
      throw new TaskStoreError(
        'invalid-state',
        `session ${found.session.id} has no live terminal`,
        {
          state: 'exited'
        }
      )
    }
    const n = Math.max(1, Math.min(500, Math.floor(lines)))
    const screen = await this.deps.port().readScreen(track.handle, n)
    await this.tracker.refresh(track)
    return {
      session: found.session.id,
      lines: n,
      output: screen.text.split('\n').slice(-n).join('\n'),
      state: track.live.state,
      ...blockedField(track.live.state)
    }
  }

  /**
   * Types text into the session only if Claude is idle. The gate runs on facts read in this call;
   * Orca's writer then calls back before the paste and again before Enter (borca-send-guard.ts).
   * Anything that moved before the paste refuses the send with nothing typed; something unsafe
   * after it keeps Enter back and reports the text as typed but not sent.
   */
  async send(
    identity: StoreIdentity,
    sessionId: string,
    text: string
  ): Promise<{ session: string; sent: true; delivered: boolean; state: BorcaSessionLiveState }> {
    if (text.trim() === '') {
      throw invalid('the text to send is empty')
    }
    if (text.length > STORE_LIMITS.sendText) {
      throw new TaskStoreError(
        'too-large',
        `the text is longer than ${STORE_LIMITS.sendText} characters`
      )
    }
    const { found, track } = this.liveTrack(identity, sessionId)
    if (found.session.status === 'closed' || found.session.status === 'failed') {
      throw refused('closed', 'exited', 'the session is closed')
    }
    if (!track) {
      throw refused(
        found.session.status === 'starting' ? 'starting' : 'unknown',
        'unknown',
        'Borca has no live terminal for this session'
      )
    }
    return this.lock(track.sessionId, async () => {
      const port = this.deps.port()
      const { facts, row } = await this.tracker.gather(track)
      const decision = decideSend(facts)
      if (!decision.ok) {
        throw refused(decision.reason, decision.state, decision.message)
      }
      const guard = BorcaSendGuard.forTrack(port, track, row!)
      const before = { pending: track.pendingSendSince, botWrite: track.lastBotWriteAt }
      try {
        await port.send(track.handle, text, () => {
          const why = guard.check()
          if (why) {
            throw new Error(why)
          }
          const at = this.now()
          track.pendingSendSince = guard.passed === 1 ? at : track.pendingSendSince
          // Every passed check precedes a Borca write (the paste, then Enter): its input is Borca's.
          track.lastBotWriteAt = at
        })
      } catch (error) {
        const why = guard.refusal ?? errorMessage(error).slice(0, 200)
        const outcome = guard.outcome()
        if (outcome !== 'nothing') {
          throw sendNotSubmitted(track.sessionId, outcome, why, track.live.state)
        }
        track.pendingSendSince = before.pending
        track.lastBotWriteAt = before.botWrite
        throw guard.refusal
          ? refused('working', 'unknown', why)
          : new TaskStoreError('refused', `nothing was typed: ${why}`, {
              reason: 'write-refused',
              state: track.live.state
            })
      }
      const delivered = await deliveryObserved(port, track, text, row)
      await this.tracker.refresh(track)
      return { session: track.sessionId, sent: true as const, delivered, state: track.live.state }
    })
  }

  /** Long-poll slice: returns when idle-or-blocked is reached or after `timeoutMs` (≤ 50 s). */
  async wait(
    identity: StoreIdentity,
    sessionId: string,
    timeoutMs: number
  ): Promise<{
    session: string
    reached: boolean
    state: BorcaSessionLiveState
    pendingSend: boolean
    blocked?: BlockedField
  }> {
    const { found, track } = this.liveTrack(identity, sessionId)
    if (!track) {
      return {
        session: found.session.id,
        reached: true,
        state: this.view(found.project, found).live.state,
        pendingSend: false
      }
    }
    const deadline = this.now() + Math.max(0, Math.min(MAX_WAIT_SLICE_MS, timeoutMs))
    for (;;) {
      await this.tracker.refresh(track)
      const state = this.tracker.find(track.sessionId) ? track.live.state : 'exited'
      const pendingSend = track.pendingSendSince !== null
      if (waitSatisfied(state) && !pendingSend) {
        return {
          session: track.sessionId,
          reached: true,
          state,
          pendingSend,
          ...blockedField(state)
        }
      }
      const left = deadline - this.now()
      if (left <= 0 || this.tracker.disposed) {
        return { session: track.sessionId, reached: false, state, pendingSend }
      }
      await this.tracker.changedOrAfter(Math.min(left, 1_000))
    }
  }

  /** Closes the terminal only when the session is idle (or Claude already exited). */
  async close(identity: StoreIdentity, sessionId: string): Promise<{ session: SessionView }> {
    const store = this.requireStore()
    const { found, track } = this.liveTrack(identity, sessionId, true)
    if (found.session.status === 'closed' || found.session.status === 'failed') {
      throw new TaskStoreError(
        'invalid-state',
        `session ${found.session.id} is already ${found.session.status}`
      )
    }
    const closedAt = (): string => new Date(this.now()).toISOString()
    if (runsElsewhere(this.deps.config(), found.session)) {
      const saved = await store.patchSession(found.project, identity, found.session.id, {
        status: 'closed',
        closedAt: closedAt(),
        closeReason: `closed by ${actorOf(identity)} on ${localSessionMachine(this.deps.config()) ?? 'this machine'} (it ran on ${found.session.machine}; its terminal was not touched)`
      })
      return { session: this.view(found.project, saved) }
    }
    if (!track) {
      // Nothing live to close (e.g. the terminal vanished in a restart): record it closed.
      const saved = await store.patchSession(found.project, identity, found.session.id, {
        status: 'closed',
        closedAt: closedAt(),
        closeReason: `closed by ${actorOf(identity)} (no live terminal)`
      })
      return { session: this.view(found.project, { ...saved }) }
    }
    return this.lock(track.sessionId, async () => {
      const { facts } = await this.tracker.gather(track)
      const decision = decideClose(facts)
      const shellOnly = !decision.ok && decision.reason === 'shell'
      if (!decision.ok && !shellOnly) {
        throw refused(decision.reason, decision.state, decision.message)
      }
      track.closing = true
      const saved = await store.patchSession(found.project, identity, found.session.id, {
        status: 'closed',
        closedAt: closedAt(),
        closeReason: `closed by ${actorOf(identity)}`
      })
      if (!facts.ptyExited) {
        try {
          await this.deps.port().close(track.handle)
        } catch (error) {
          this.log(`close of ${track.handle} failed: ${errorMessage(error)}`)
        }
      }
      this.tracker.untrack(track)
      return { session: this.view(found.project, saved) }
    })
  }

  /** Desktop Jump: reveal the session's Orca terminal. */
  async focus(identity: StoreIdentity, sessionId: string): Promise<boolean> {
    const found = this.requireStore().getSession(identity, sessionId)
    if (runsElsewhere(this.deps.config(), found.session)) {
      return false
    }
    const { track } = this.liveTrack(identity, sessionId)
    if (!track) {
      return false
    }
    return this.deps.port().focus(track.handle)
  }
}
