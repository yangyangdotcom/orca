import type { BorcaSessionLiveState } from '#shared/task-stages/sessions/borca-session-gate'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'

/**
 * Central side: the live states satellite machines report for the sessions they run
 * (docs/borca-rollout.md, "Remote store"). In memory only, like local live state. A machine that
 * stopped reporting keeps its last states, shown as `offline` with the last known state — never
 * as idle or finished.
 */

export const REPORT_FRESH_MS = 30_000

export type MachineSeen = {
  machine: string
  lastSeenAt: number
  /** Open sessions of that machine in its last report. */
  sessions: number
  /** Reported within REPORT_FRESH_MS when the board data was built. */
  online: boolean
}

type Report = { machine: string; at: number; live: StoreSessionLive }

const LIVE_STATES: ReadonlySet<string> = new Set<BorcaSessionLiveState>([
  'starting',
  'working',
  'idle',
  'permission',
  'question',
  'usage-limit',
  'account',
  'error',
  'shell',
  'exited',
  'unknown',
  'trust'
])

/** A reported live state from a satellite's body; null when it is not one. */
export function parseReportedLive(value: unknown): StoreSessionLive | null {
  if (!value || typeof value !== 'object') {
    return null
  }
  const v = value as Record<string, unknown>
  if (typeof v.state !== 'string' || !LIVE_STATES.has(v.state)) {
    return null
  }
  const text = (x: unknown, max: number): string | null =>
    typeof x === 'string' ? x.slice(0, max) : null
  return {
    state: v.state as BorcaSessionLiveState,
    activity: text(v.activity, 200),
    stateSince:
      typeof v.stateSince === 'number' && Number.isFinite(v.stateSince) ? v.stateSince : null,
    lastMessage: text(v.lastMessage, 500)
  }
}

export class RemoteLiveBoard {
  private reports = new Map<string, Report>()
  private seen = new Map<string, { at: number; sessions: number; key: string }>()
  private offlineTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(
    private readonly now: () => number = () => Date.now(),
    /**
     * The board must be published again: a machine's sessions or their states changed, a machine
     * was seen for the first time or again after going offline, or it just went offline. Without
     * this the central board kept the snapshot of the last Herdr change or store write, so a
     * satellite's session stayed "unknown" and its machine at the previous count (2 Jan rollout).
     */
    private readonly onChange: () => void = () => {}
  ) {}

  private online(at: number): boolean {
    return this.now() - at <= REPORT_FRESH_MS
  }

  /**
   * A satellite's report: replaces that machine's live states for the sessions it names.
   * `sessions` are the open sessions of that machine the central store accepted.
   */
  report(machine: string, sessions: readonly { id: string; live: StoreSessionLive }[]): void {
    const at = this.now()
    for (const [id, r] of this.reports) {
      if (r.machine === machine && !sessions.some((s) => s.id.toUpperCase() === id)) {
        this.reports.delete(id)
      }
    }
    for (const s of sessions) {
      this.reports.set(s.id.toUpperCase(), { machine, at, live: s.live })
    }
    const key = JSON.stringify(
      sessions
        .map((s) => [
          s.id.toUpperCase(),
          s.live.state,
          s.live.activity,
          s.live.stateSince,
          s.live.lastMessage
        ])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    )
    const previous = this.seen.get(machine)
    this.seen.set(machine, { at, sessions: sessions.length, key })
    this.armOfflineTimer(machine)
    if (!previous || previous.key !== key || !this.online(previous.at)) {
      this.onChange()
    }
  }

  /** Publishes once more when the machine goes silent long enough to show as offline. */
  private armOfflineTimer(machine: string): void {
    const previous = this.offlineTimers.get(machine)
    if (previous) {
      clearTimeout(previous)
    }
    const timer = setTimeout(() => {
      this.offlineTimers.delete(machine)
      this.onChange()
    }, REPORT_FRESH_MS + 1_000)
    timer.unref?.()
    this.offlineTimers.set(machine, timer)
  }

  /** The live state a machine reported for a session; `offline` once the report is stale. */
  live(sessionId: string): StoreSessionLive | null {
    const r = this.reports.get(sessionId.toUpperCase())
    if (!r) {
      return null
    }
    const seen = this.seen.get(r.machine)?.at ?? r.at
    if (this.online(seen)) {
      return r.live
    }
    return {
      state: 'offline',
      activity: `${r.machine} offline; last ${r.live.state}`,
      stateSince: seen,
      lastMessage: r.live.lastMessage
    }
  }

  /** Each satellite's last report, with whether it still counts as online (checked here, now). */
  machines(): MachineSeen[] {
    return [...this.seen.entries()]
      .map(([machine, s]) => ({
        machine,
        lastSeenAt: s.at,
        sessions: s.sessions,
        online: this.online(s.at)
      }))
      .sort((a, b) => a.machine.localeCompare(b.machine))
  }

  /** Stops the offline timers (the store closed). */
  dispose(): void {
    for (const timer of this.offlineTimers.values()) {
      clearTimeout(timer)
    }
    this.offlineTimers.clear()
  }
}
