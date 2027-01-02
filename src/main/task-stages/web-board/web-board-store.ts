import { botOfHerdrCard } from '#shared/task-stages/task-stages-bot-board'
import type { TaskStagesBots } from '#shared/task-stages/task-stages-bots'
import { cardLiveProgress } from '#shared/task-stages/task-stages-live-progress'
import {
  matchStoreTasks,
  remainingCardFlag,
  searchStoreHistory,
  storeTaskLaneBot,
  storeTaskShownStage,
  type StoreBoardData,
  type StoreBoardTask,
  type StoreHistoryEntry
} from '#shared/task-stages/task-store/task-store-board'
import {
  borcaSessionTabs,
  borcaSessionsFlag
} from '#shared/task-stages/sessions/borca-session-tabs'
import type { SessionState, TaskFlag } from '#shared/task-stages/task-stages-types'
import type { StoreTaskStage } from '#shared/task-stages/task-store/task-store-types'
import { prChip, type PrChip } from '#shared/task-stages/task-store/task-store-pr-status'
import type { WebBoardCard } from './web-board-model'

/**
 * The phone board's share of the Borca task store (docs/borca-task-store.md, "Board"): the same
 * matching the desktop uses turns open store tasks into cards with their live Herdr tabs. Read-only
 * data; the phone never writes the store (the task API is a separate listener).
 */

/** A Borca-managed session on a phone store card (docs/borca-rollout.md): read-only, no output. */
export type WebBorcaSession = {
  id: string
  title: string
  role: string
  machine: string
  /** Borca's exact live state (working, trust, permission, offline, …). */
  state: string
  /** The coarse state the card's shared logic uses (needs-you, working, idle). */
  coarse: SessionState
  activity: string | null
  since: number | null
}

/** What a phone card shows of its store task; ids and text only, rendered with textContent. */
export type WebStoreInfo = {
  id: string
  ownerBot: string
  unassigned: boolean
  needsYou: string | null
  /** When the question was raised (epoch ms). */
  needsYouAt: number | null
  prs: number
  /** borca.16: one chip per linked PR ("PR #11 · merged"), from the central store's PR status. */
  prChips: PrChip[]
  importedFrom: string | null
  /** The stage the bot recorded (the card's `stage` is the shown one: Needs you while asked). */
  recordedStage: StoreTaskStage
  updatedAt: number
  pinned: boolean
  /** Other keys search finds (old Linear keys). */
  aliases: string[]
  sessions?: WebBorcaSession[]
}

function webSessions(task: StoreBoardTask): WebBorcaSession[] {
  return borcaSessionTabs(task).flatMap((tab) => {
    const s = task.sessions?.find((x) => x.id === tab.borca?.session)
    return s
      ? [
          {
            id: s.id,
            title: s.title.slice(0, 120),
            role: s.role,
            machine: s.machine,
            state: s.live.state,
            coarse: tab.state,
            activity: tab.activity ?? null,
            since: s.live.stateSince
          }
        ]
      : []
  })
}

const FLAG_RANK = { permission: 0, stalled: 1, offline: 2 } as const
const MAX_HISTORY = 200

function worstFlag(cards: readonly WebBoardCard[]): TaskFlag {
  let worst: TaskFlag = null
  for (const c of cards) {
    if (c.flag && (!worst || FLAG_RANK[c.flag.kind] < FLAG_RANK[worst.kind])) {
      worst = c.flag
    }
  }
  return worst
}

/** Store cards first, then the Herdr cards a store task did not take. */
export function webStoreCards(
  cards: readonly WebBoardCard[],
  store: StoreBoardData | undefined,
  bots: TaskStagesBots | undefined
): { cards: WebBoardCard[]; storeProjects: Set<string> } {
  if (!bots) {
    return { cards: [...cards], storeProjects: new Set() }
  }
  const match = matchStoreTasks(cards, store, bots, (c) => botOfHerdrCard(bots, c)?.project ?? null)
  if (match.storeProjects.size === 0) {
    return { cards: [...cards], storeProjects: match.storeProjects }
  }
  const out: WebBoardCard[] = match.tasks.map(({ task, project, tabs: matched }) => {
    const sources = [...new Set(matched.map((m) => m.card))]
    const tabs = matched.map((m) => m.tab)
    const sessions = webSessions(task)
    // A blocked Borca session flags the card like a Herdr prompt does (trust: "Trust folder?").
    const flag = worstFlag(sources) ?? borcaSessionsFlag(task.sessions)
    const stage = storeTaskShownStage(task)
    const attention =
      flag?.kind === 'permission' ||
      flag?.kind === 'stalled' ||
      stage === 'needs-you' ||
      sessions.some((s) => s.coarse === 'permission')
    // Borca sessions count for the live line like the Herdr tabs do.
    const progress = cardLiveProgress(
      [
        ...tabs.map((t) => ({ ...t, stateSince: t.since })),
        ...sessions.map((s) => ({
          tab: s.title,
          state: s.coarse,
          ...(s.activity ? { activity: s.activity } : {}),
          ...(s.since !== null ? { stateSince: s.since } : {})
        }))
      ],
      null
    )
    // Same word as the desktop card's live line (liveStateWord): `trust`, not `permission`.
    const primary = sessions.find((x) => x.title === progress.tab)
    const stateWord = primary?.state === 'trust' ? 'trust' : undefined
    return {
      key: `store:${task.id}`,
      ...(stateWord ? { stateWord } : {}),
      game: sources[0]?.game ?? task.project,
      task: task.title,
      taskKey: task.id,
      machine: sources[0]?.machine ?? null,
      stage,
      flag,
      attention,
      // Open store tasks are never hidden (imported backlog has no tabs); finished ones are History.
      hidden: null,
      state: progress.state,
      activity: progress.activity,
      since: progress.since,
      turns: progress.turns,
      steps: sources.find((s) => s.steps)?.steps ?? null,
      tabs,
      laneBot: storeTaskLaneBot(task, bots, project.leadBot),
      store: {
        id: task.id,
        ownerBot: task.ownerBot,
        unassigned: task.unassigned,
        needsYou: task.needsYou?.question ?? null,
        needsYouAt: task.needsYou?.raisedAt ?? null,
        prs: task.prs.length,
        prChips: task.prs.slice(0, 10).map((url) => prChip(url, store?.prStatus?.[url])),
        importedFrom: task.importedFrom,
        recordedStage: task.stage,
        updatedAt: task.updatedAt,
        pinned: task.pinned,
        aliases: task.aliases.slice(0, 10),
        ...(sessions.length > 0 ? { sessions } : {})
      }
    }
  })
  const remaining = match.remaining.map((c) => {
    const original = cards.find((x) => x.key === c.key)
    if (!original || original.tabs.length === c.tabs.length) {
      return c
    }
    const flag = remainingCardFlag(c.flag, c.tabs)
    const attention =
      flag?.kind === 'permission' || flag?.kind === 'stalled' || c.stage === 'needs-you'
    return { ...c, flag, attention }
  })
  return { cards: [...out, ...remaining], storeProjects: match.storeProjects }
}

/** GET /api/history: one store-backed project's History, searched; null for any other project. */
export function webStoreHistory(
  store: StoreBoardData | undefined,
  project: string,
  query: string
): StoreHistoryEntry[] | null {
  const p = store?.projects.find((x) => x.project === project && x.status === 'ok')
  if (!p) {
    return null
  }
  return searchStoreHistory(p.history, query.slice(0, 200)).slice(0, MAX_HISTORY)
}
