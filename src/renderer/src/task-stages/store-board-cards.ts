import { botOfHerdrCard } from '#shared/task-stages/task-stages-bot-board'
import type { TaskStagesBots } from '#shared/task-stages/task-stages-bots'
import {
  matchStoreTasks,
  storeTaskHidden,
  storeTaskLaneBot,
  storeTaskShownStage,
  type StoreBoardData,
  type StoreTaskTabs
} from '#shared/task-stages/task-store/task-store-board'
import type { TaskFlag } from '#shared/task-stages/task-stages-types'
import type { TaskStageCardModel } from './task-stage-card-model'

/**
 * Desktop Bots view cards when the task store is on (docs/borca-task-store.md, "Board"): each
 * open store task becomes one card in its owner's lane, carrying the live Herdr tabs it is linked
 * to; those tabs leave their Herdr cards. Projects with no store tasks keep their Herdr cards
 * untouched, so an empty, disabled or unreadable store changes nothing.
 */

export const STORE_CARD_KEY_PREFIX = 'store:'

const FLAG_RANK: Record<NonNullable<TaskFlag>['kind'], number> = {
  permission: 0,
  stalled: 1,
  offline: 2
}

/** The most urgent flag among the Herdr cards a store task's tabs came from. */
function worstFlag(cards: readonly TaskStageCardModel[]): TaskFlag {
  let worst: TaskFlag = null
  for (const card of cards) {
    if (card.flag && (!worst || FLAG_RANK[card.flag.kind] < FLAG_RANK[worst.kind])) {
      worst = card.flag
    }
  }
  return worst
}

function storeCard(
  match: StoreTaskTabs<TaskStageCardModel>,
  bots: TaskStagesBots
): TaskStageCardModel {
  const { task, project } = match
  const sources = [...new Set(match.tabs.map((t) => t.card))]
  const first = sources[0]
  const tabs = match.tabs.map((t) => t.tab)
  const withRepo = sources.find((c) => c.repo)
  const withPr = sources.find((c) => c.pr)
  return {
    key: `${STORE_CARD_KEY_PREFIX}${task.id}`,
    worktreeId: null,
    game: first?.game ?? task.project,
    ...(first && first.machine !== undefined ? { machine: first.machine } : {}),
    task: task.title,
    tabNames: tabs.map((t) => t.tab),
    tabs,
    stage: storeTaskShownStage(task),
    reason: 'Borca task store',
    statusId: null,
    writable: false,
    flag: worstFlag(sources),
    steps: sources.find((c) => c.steps)?.steps ?? null,
    override: null,
    ...(withRepo?.repo ? { repo: withRepo.repo } : {}),
    ...(withPr?.pr ? { pr: withPr.pr } : {}),
    storeTask: task,
    laneBot: storeTaskLaneBot(task, bots, project.leadBot)
  }
}

export type StoreBoardCards = {
  cards: TaskStageCardModel[]
  /** Keys the hide rule hides among the store cards (Herdr cards keep their own rule). */
  hiddenKeys: Set<string>
  /** Projects whose lanes come from the store; they get the Live | History switch. */
  storeProjects: Set<string>
}

export function storeBoardCards(args: {
  cards: readonly TaskStageCardModel[]
  store: StoreBoardData | undefined
  bots: TaskStagesBots
  /** The snapshot's time, so hiding does not depend on when the renderer happens to render. */
  now: number
  hideFinishedAfterHours: number
}): StoreBoardCards {
  const match = matchStoreTasks(
    args.cards,
    args.store,
    args.bots,
    (card) => botOfHerdrCard(args.bots, card)?.project ?? null
  )
  if (match.storeProjects.size === 0) {
    return { cards: [...args.cards], hiddenKeys: new Set(), storeProjects: match.storeProjects }
  }
  const hiddenKeys = new Set<string>()
  const cards: TaskStageCardModel[] = []
  for (const m of match.tasks) {
    const card = storeCard(m, args.bots)
    const attention = card.flag?.kind === 'permission' || card.flag?.kind === 'stalled'
    if (
      storeTaskHidden(m.task, card.tabs, {
        now: args.now,
        hideFinishedAfterHours: args.hideFinishedAfterHours,
        attention
      })
    ) {
      hiddenKeys.add(card.key)
    }
    cards.push(card)
  }
  for (const card of match.remaining) {
    cards.push(
      card.tabs.length === card.tabNames.length
        ? card
        : { ...card, tabNames: card.tabs.map((t) => t.tab) }
    )
  }
  return { cards, hiddenKeys, storeProjects: match.storeProjects }
}
