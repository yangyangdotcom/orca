import type { BorcaSessionLiveState } from '#shared/task-stages/sessions/borca-session-gate'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'

/**
 * Central side: the live states satellite machines report for the sessions they run
 * (docs/borca-rollout.md, "Remote store"). In memory only, like local live state. A machine that
 * stopped reporting keeps its last states, shown as `offline` with the last known state — never
 * as idle or finished.
 */

export const REPORT_FRESH_MS = 30_000

export type MachineSeen = { machine: string; lastSeenAt: number; sessions: number }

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
  private seen = new Map<string, { at: number; sessions: number }>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  /** A satellite's report: replaces that machine's live states for the sessions it names. */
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
    this.seen.set(machine, { at, sessions: sessions.length })
  }

  /** The live state a machine reported for a session; `offline` once the report is stale. */
  live(sessionId: string): StoreSessionLive | null {
    const r = this.reports.get(sessionId.toUpperCase())
    if (!r) {
      return null
    }
    const seen = this.seen.get(r.machine)?.at ?? r.at
    if (this.now() - seen <= REPORT_FRESH_MS) {
      return r.live
    }
    return {
      state: 'offline',
      activity: `${r.machine} offline; last ${r.live.state}`,
      stateSince: seen,
      lastMessage: r.live.lastMessage
    }
  }

  machines(): MachineSeen[] {
    return [...this.seen.entries()]
      .map(([machine, s]) => ({ machine, lastSeenAt: s.at, sessions: s.sessions }))
      .sort((a, b) => a.machine.localeCompare(b.machine))
  }
}
