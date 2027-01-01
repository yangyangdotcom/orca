import {
  DEFAULT_HIDE_FINISHED_AFTER_HOURS,
  type SessionState,
  type TaskFlag,
  type TaskStage,
  type TaskStageSession
} from './task-stages-types'

/**
 * Which Workspace board cards the "hide finished and idle" filter hides. Display-only: a hidden
 * card is never closed, restaged or given an override; "Show N hidden" brings it straight back.
 *
 * A card hides when nothing on it needs Ben and either
 *   - done: it sits in the Done stage (worktree in the Done column, Herdr-only card staged done), or
 *   - idle: it has terminals, every one is idle/done/exited, and the newest known activity across
 *     them is at least hideFinishedAfterHours old (0 turns this rule off; Done still hides).
 * Never hidden: pinned cards, cards with a working or permission terminal, permission/stalled flags.
 * Offline cards are not hidden by the idle rule (their session times are stale), only by Done.
 */
export type BoardHideReason = 'done' | 'idle'

export type BoardHideCardInput = {
  inDone: boolean
  /** Worktree isPinned, or a manual stage override (other than Done) on a Herdr-only card. */
  pinned: boolean
  flag: TaskFlag
  sessions: readonly Pick<TaskStageSession, 'state' | 'lastActivityAt'>[]
}

export type BoardHideOptions = { now: number; hideFinishedAfterHours: number }

const HOUR_MS = 60 * 60 * 1000
/** "unknown" counts as possibly active, so it blocks the idle rule. */
const FINISHED_STATES: ReadonlySet<SessionState> = new Set(['idle', 'done', 'exited'])

/**
 * Herdr-only cards have no isPinned; a manual stage override pins them, except an override to
 * Done, which is the user saying the card is finished and so lets the Done rule hide it.
 */
export function herdrCardPinned(override: TaskStage | null): boolean {
  return override !== null && override !== 'done'
}

export function boardHideAfterHours(value: number | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : DEFAULT_HIDE_FINISHED_AFTER_HOURS
}

/** Newest known activity across a card's terminals; null when none is known. */
export function latestActivityAt(
  sessions: readonly Pick<TaskStageSession, 'lastActivityAt'>[]
): number | null {
  let latest: number | null = null
  for (const s of sessions) {
    if (s.lastActivityAt !== null && (latest === null || s.lastActivityAt > latest)) {
      latest = s.lastActivityAt
    }
  }
  return latest
}

export function boardHideReason(
  card: BoardHideCardInput,
  options: BoardHideOptions
): BoardHideReason | null {
  if (card.pinned) {
    return null
  }
  if (card.flag?.kind === 'permission' || card.flag?.kind === 'stalled') {
    return null
  }
  if (card.sessions.some((s) => s.state === 'working' || s.state === 'permission')) {
    return null
  }
  if (card.inDone) {
    return 'done'
  }
  const hours = options.hideFinishedAfterHours
  if (!(hours > 0) || card.flag?.kind === 'offline' || card.sessions.length === 0) {
    return null
  }
  if (!card.sessions.every((s) => FINISHED_STATES.has(s.state))) {
    return null
  }
  const latest = latestActivityAt(card.sessions)
  if (latest === null) {
    return null
  }
  return options.now - latest >= hours * HOUR_MS ? 'idle' : null
}
