import type { ChecklistStep, HerdrTabSummary, SessionState } from './task-stages-types'

/**
 * Borca live board: the compact "what is it doing right now" line on a Herdr card, shared by the
 * desktop card and the phone board (docs/borca-live-board.md).
 */

const pad = (n: number): string => String(n).padStart(2, '0')

/** "42s", "3m 05s", "1h 12m", "2d 3h"; negative or missing spans read as 0s. */
export function formatElapsed(ms: number): string {
  const seconds = Math.floor(Math.max(0, Number.isFinite(ms) ? ms : 0) / 1000)
  if (seconds < 60) {
    return `${seconds}s`
  }
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) {
    return `${minutes}m ${pad(seconds % 60)}s`
  }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) {
    return `${hours}h ${pad(minutes % 60)}m`
  }
  return `${Math.floor(hours / 24)}d ${hours % 24}h`
}

export type StepProgress = { done: number; total: number }

export function stepProgress(
  steps: readonly ChecklistStep[] | null | undefined
): StepProgress | null {
  if (!steps || steps.length === 0) {
    return null
  }
  return { done: steps.filter((s) => s.state === 'done').length, total: steps.length }
}

type LiveTab = Pick<HerdrTabSummary, 'tab' | 'state' | 'activity' | 'stateSince' | 'turns'>

const STATE_RANK: Record<SessionState, number> = {
  permission: 0,
  working: 1,
  done: 2,
  idle: 3,
  unknown: 4,
  exited: 5
}

/** The tab the card line describes: one waiting on permission, else working, else the latest. */
export function primaryLiveTab<T extends LiveTab>(tabs: readonly T[]): T | null {
  let best: T | null = null
  for (const tab of tabs) {
    if (
      !best ||
      STATE_RANK[tab.state] < STATE_RANK[best.state] ||
      (STATE_RANK[tab.state] === STATE_RANK[best.state] &&
        (tab.stateSince ?? -1) > (best.stateSince ?? -1))
    ) {
      best = tab
    }
  }
  return best
}

export type CardLiveProgress = {
  tab: string | null
  state: SessionState | null
  /** Herdr status.msg of the primary tab. */
  activity: string | null
  /** When the primary tab entered its state; the card ticks the elapsed time from it. */
  since: number | null
  turns: number | null
  steps: StepProgress | null
}

export function cardLiveProgress(
  tabs: readonly LiveTab[],
  steps: readonly ChecklistStep[] | null | undefined
): CardLiveProgress {
  const tab = primaryLiveTab(tabs)
  const live = tab !== null && tab.state !== 'exited'
  return {
    tab: tab?.tab ?? null,
    state: tab?.state ?? null,
    activity: live && tab.activity ? tab.activity : null,
    since: live && typeof tab.stateSince === 'number' ? tab.stateSince : null,
    turns: typeof tab?.turns === 'number' ? tab.turns : null,
    steps: stepProgress(steps)
  }
}

/** True when the line has anything worth a row on the card. */
export function hasLiveProgress(p: CardLiveProgress, showSteps: boolean): boolean {
  return (
    p.activity !== null || p.since !== null || p.turns !== null || (showSteps && p.steps !== null)
  )
}
