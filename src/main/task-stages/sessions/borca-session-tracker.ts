import { errorMessage } from '#shared/errors/error-message'
import {
  liveStateOf,
  type BorcaSessionLiveState,
  type GateFacts
} from '#shared/task-stages/sessions/borca-session-gate'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import type { StoreSession } from '#shared/task-stages/task-store/task-store-types'
import type { PortRow } from './borca-terminal-port'
import { PENDING_SEND_MS, SCREEN_LINES, runsElsewhere } from './borca-session-errors'
import { pingNotification, pingReasonFor } from './borca-session-ping-rules'
import type { SessionRuntimeDeps } from './borca-session-types'

/**
 * Live state of the Borca sessions this process manages (docs/borca-terminals-pilot.md): follows
 * Orca's agent rows and the PTY exit of each session's terminal, polls the screen for states no
 * hook reports (shell prompt, usage-limit dialog), records exits and the Claude session id, and
 * emits pings on the transitions that matter. Starts and types nothing.
 */

export type Track = {
  project: string
  sessionId: string
  handle: string
  paneKey: string | null
  ptyRef: string | null
  live: StoreSessionLive
  /** Seeded after a restart: the first observation never pings. */
  seeded: boolean
  pendingSendSince: number | null
  lastBotWriteAt: number | null
  lastPingKey: string | null
  offExit: () => void
  refreshing: Promise<void> | null
  /** A second read queued behind the one in flight. */
  refreshAgain: Promise<void> | null
  closing: boolean
}

export class BorcaSessionTracker {
  private tracks = new Map<string, Track>()
  private waiters = new Set<() => void>()
  private offRows: (() => void) | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  disposed = false

  constructor(
    private readonly deps: SessionRuntimeDeps,
    /** A start between "recorded" and "terminal created" (its record must not be failed). */
    private readonly startInFlight: (sessionId: string) => boolean
  ) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private log(message: string): void {
    this.deps.log?.(`borca-sessions: ${message}`)
  }

  find(sessionId: string): Track | null {
    return this.tracks.get(sessionId.toUpperCase()) ?? null
  }

  /** Resolves on the next live change, or after `ms`. */
  changedOrAfter(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer)
        this.waiters.delete(done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      this.waiters.add(done)
    })
  }

  /** Every session this process tracks, with its live state (a satellite reports these). */
  tracked(): { id: string; project: string; live: StoreSessionLive }[] {
    return [...this.tracks.values()].map((t) => ({
      id: t.sessionId,
      project: t.project,
      live: t.live
    }))
  }

  /** Live state of a session for the board; null when this process does not track it. */
  live(sessionId: string): StoreSessionLive | null {
    return this.tracks.get(sessionId.toUpperCase())?.live ?? null
  }

  async gather(track: Track): Promise<{ facts: GateFacts; row: PortRow | null }> {
    const port = this.deps.port()
    const config = this.deps.config().sessions
    const pty = port.livePty(track.handle)
    if (pty) {
      track.ptyRef = pty.ptyId
      track.paneKey = pty.paneKey ?? track.paneKey
    }
    const row = track.paneKey ? port.agentRow(track.paneKey) : null
    let screen = ''
    let draft: string | null = null
    if (pty) {
      try {
        const read = await port.readScreen(track.handle, SCREEN_LINES)
        screen = read.text
        draft = read.draft
      } catch {
        screen = ''
      }
    }
    const now = this.now()
    if (
      track.pendingSendSince !== null &&
      ((row && row.stateStartedAt >= track.pendingSendSince) ||
        now - track.pendingSendSince > PENDING_SEND_MS)
    ) {
      track.pendingSendSince = null
    }
    const lastInput = pty ? port.lastInputAt(pty.ptyId) : null
    const lastUserInputAt =
      lastInput !== null &&
      (track.lastBotWriteAt === null || lastInput > track.lastBotWriteAt + 1500)
        ? lastInput
        : null
    const found = this.deps.store()?.findSessionInProject(track.project, track.sessionId)
    return {
      row,
      facts: {
        closed: !found || found.session.status === 'closed' || found.session.status === 'failed',
        ptyExited: pty === null,
        starting: found?.session.status === 'starting' || (!row && track.live.state === 'starting'),
        row,
        screen,
        now,
        staleStateMs: config.staleStateMs,
        pendingSendSince: track.pendingSendSince,
        lastUserInputAt,
        userInputGuardMs: config.userInputGuardMs,
        unsentText: draft !== null && draft.trim() !== '',
        agentExited: row?.agentEnded === true
      }
    }
  }

  async refresh(track: Track): Promise<void> {
    if (track.refreshing) {
      // A change that arrives mid-refresh may not be in what that refresh read: read once more.
      track.refreshAgain ??= track.refreshing.then(() => {
        track.refreshAgain = null
        return this.refresh(track)
      })
      return track.refreshAgain
    }
    track.refreshing = (async () => {
      try {
        const { facts, row } = await this.gather(track)
        const state = liveStateOf(facts)
        const previous = track.live.state
        const activity =
          state === 'working' && row?.toolName
            ? row.toolName
            : state === 'working'
              ? 'working'
              : null
        const next: StoreSessionLive = {
          state,
          activity,
          stateSince:
            state === previous ? track.live.stateSince : (row?.stateStartedAt ?? this.now()),
          lastMessage: row?.lastMessage?.slice(-500) ?? track.live.lastMessage
        }
        const changed =
          next.state !== track.live.state ||
          next.activity !== track.live.activity ||
          next.lastMessage !== track.live.lastMessage
        track.live = next
        if (row?.claudeSessionId) {
          this.rememberClaudeSession(track, row.claudeSessionId)
        }
        if (state !== previous) {
          this.transition(track, previous, state, row)
        }
        if (changed) {
          this.deps.onLiveChange?.()
          this.wake()
        }
      } catch (error) {
        this.log(`refresh of ${track.sessionId} failed: ${errorMessage(error)}`)
      } finally {
        track.refreshing = null
      }
    })()
    return track.refreshing
  }

  private rememberClaudeSession(track: Track, id: string): void {
    const found = this.deps.store()?.findSessionInProject(track.project, track.sessionId)
    if (found && found.session.claudeSessionId !== id) {
      void this.deps
        .store()
        ?.patchSession(track.project, null, track.sessionId, { claudeSessionId: id.slice(0, 200) })
        .catch((error: unknown) => this.log(`claude session id not saved: ${errorMessage(error)}`))
    }
  }

  private transition(
    track: Track,
    from: BorcaSessionLiveState,
    to: BorcaSessionLiveState,
    row: PortRow | null
  ): void {
    if (!track.seeded) {
      // First look after a restart (or at a session we did not see start): never a ping.
      track.seeded = true
      return
    }
    if (row?.restoredUnconfirmed) {
      return
    }
    const reason = pingReasonFor(from, to, row, track.closing)
    if (!reason) {
      return
    }
    const key = `${track.sessionId}:${reason}:${row?.stateStartedAt ?? Math.floor(this.now() / 1000)}`
    if (key === track.lastPingKey) {
      return
    }
    track.lastPingKey = key
    const found = this.deps.store()?.findSessionInProject(track.project, track.sessionId)
    if (!found || !this.deps.ping) {
      return
    }
    const notification = pingNotification(to, row)
    this.deps.ping({
      project: track.project,
      task: found.task,
      session: found.session,
      reason,
      notification,
      lastMessage: row?.lastMessage ?? '',
      claudeSessionId: row?.claudeSessionId ?? found.session.claudeSessionId ?? '',
      at: this.now(),
      eventKey: key
    })
  }

  private wake(): void {
    const waiters = [...this.waiters]
    this.waiters.clear()
    for (const w of waiters) {
      w()
    }
  }

  track(
    project: string,
    session: StoreSession,
    seeded: boolean,
    state: BorcaSessionLiveState
  ): Track | null {
    if (!session.terminal) {
      return null
    }
    const id = session.id.toUpperCase()
    const existing = this.tracks.get(id)
    if (existing) {
      return existing
    }
    const port = this.deps.port()
    const pty = port.livePty(session.terminal)
    const track: Track = {
      project,
      sessionId: session.id,
      handle: session.terminal,
      paneKey: pty?.paneKey ?? null,
      ptyRef: pty?.ptyId ?? null,
      live: { state, activity: null, stateSince: this.now(), lastMessage: null },
      seeded,
      pendingSendSince: null,
      lastBotWriteAt: null,
      lastPingKey: null,
      offExit: () => {},
      refreshing: null,
      refreshAgain: null,
      closing: false
    }
    if (pty) {
      track.offExit = port.onPtyExit(pty.ptyId, () => void this.onExit(track))
    }
    this.tracks.set(id, track)
    this.ensureListening()
    return track
  }

  private async onExit(track: Track): Promise<void> {
    await this.refresh(track)
    const store = this.deps.store()
    const found = store?.findSessionInProject(track.project, track.sessionId)
    if (store && found && found.session.status === 'running') {
      await store
        .patchSession(track.project, null, track.sessionId, {
          status: 'closed',
          closedAt: new Date(this.now()).toISOString(),
          closeReason: track.closing ? found.session.closeReason : 'terminal exited'
        })
        .catch((error: unknown) => this.log(`exit not recorded: ${errorMessage(error)}`))
    }
    this.untrack(track)
  }

  untrack(track: Track): void {
    track.offExit()
    this.tracks.delete(track.sessionId.toUpperCase())
    this.deps.onLiveChange?.()
    this.wake()
  }

  private ensureListening(): void {
    if (this.offRows || this.disposed) {
      return
    }
    const port = this.deps.port()
    this.offRows = port.onAgentRowChange((paneKey) => {
      for (const track of this.tracks.values()) {
        if (track.paneKey === paneKey) {
          void this.refresh(track)
        }
      }
    })
    const pollMs = this.deps.pollMs ?? 5_000
    if (pollMs > 0) {
      const tick = (): void => {
        this.timer = setTimeout(() => {
          for (const track of this.tracks.values()) {
            void this.refresh(track)
          }
          if (!this.disposed) {
            tick()
          }
        }, pollMs)
        this.timer.unref?.()
      }
      tick()
    }
  }

  /**
   * Re-attaches to the open sessions of the store (after launch or a config reload). A session
   * left "starting" without a terminal by a crash is marked failed; nothing is restarted.
   */
  async sync(): Promise<void> {
    const store = this.deps.store()
    const config = this.deps.config()
    if (!store || !config.enabled || !config.sessions.enabled) {
      for (const track of Array.from(this.tracks.values())) {
        this.untrack(track)
      }
      return
    }
    for (const found of store.allOpenSessions()) {
      const { session, project } = found
      if (runsElsewhere(config, session)) {
        // Another machine's Borca owns it: never tracked, failed or closed from here.
        continue
      }
      if (!session.terminal) {
        const age = this.now() - Date.parse(session.startedAt)
        if (!this.startInFlight(session.id) && age > 120_000) {
          await store
            .patchSession(project, null, session.id, {
              status: 'failed',
              closedAt: new Date(this.now()).toISOString(),
              closeReason: 'Borca restarted before the terminal started'
            })
            .catch(() => {})
        }
        continue
      }
      const track = this.track(project, session, false, 'unknown')
      if (track) {
        void this.refresh(track)
      }
    }
  }

  dispose(): void {
    this.disposed = true
    this.offRows?.()
    this.offRows = null
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    for (const track of this.tracks.values()) {
      track.offExit()
    }
    this.tracks.clear()
    this.wake()
  }
}
