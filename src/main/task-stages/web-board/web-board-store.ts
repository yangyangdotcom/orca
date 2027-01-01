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
  type StoreHistoryEntry
} from '#shared/task-stages/task-store/task-store-board'
import type { TaskFlag } from '#shared/task-stages/task-stages-types'
import type { WebBoardCard } from './web-board-model'

/**
 * The phone board's share of the Borca task store (docs/borca-task-store.md, "Board"): the same
 * matching the desktop uses turns open store tasks into cards with their live Herdr tabs. Read-only
 * data; the phone never writes the store (the task API is a separate listener).
 */

/** What a phone card shows of its store task; ids and text only, rendered with textContent. */
export type WebStoreInfo = {
  id: string
  ownerBot: string
  unassigned: boolean
  needsYou: string | null
  prs: number
  importedFrom: string | null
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
    const flag = worstFlag(sources)
    const stage = storeTaskShownStage(task)
    const attention =
      flag?.kind === 'permission' || flag?.kind === 'stalled' || stage === 'needs-you'
    const progress = cardLiveProgress(
      tabs.map((t) => ({ ...t, stateSince: t.since })),
      null
    )
    return {
      key: `store:${task.id}`,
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
        prs: task.prs.length,
        importedFrom: task.importedFrom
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
