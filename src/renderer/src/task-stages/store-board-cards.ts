import { botOfHerdrCard } from '#shared/task-stages/task-stages-bot-board'
import type { TaskStagesBots } from '#shared/task-stages/task-stages-bots'
import {
  matchStoreTasks,
  remainingCardFlag,
  storeTaskLaneBot,
  storeTaskShownStage,
  type StoreBoardData,
  type StoreTaskTabs
} from '#shared/task-stages/task-store/task-store-board'
import type { TaskFlag, TaskStageTaskSnapshot } from '#shared/task-stages/task-stages-types'
import { borcaSessionTabs } from '#shared/task-stages/sessions/borca-session-tabs'
import { herdrBoardCards } from './bots-board-model'
import { visibleHerdrCards, type BoardHiddenCards } from './board-hide-finished-model'
import type { ResolvedStageIds, TaskStageCardModel } from './task-stage-card-model'

/**
 * Desktop board cards when the task store is on (docs/borca-task-store.md, "Board"): each open
 * store task becomes one card carrying the live Herdr tabs it is linked to; those tabs leave their
 * Herdr cards, so a task never shows twice. Projects with no store tasks keep their Herdr cards
 * untouched, so an empty, disabled or unreadable store changes nothing.
 *
 * Open store tasks are never hidden by "hide finished and idle": most imported Linear backlog has
 * no tab and an old update time, and would otherwise vanish at once. Finished tasks are in History.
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
  bots: TaskStagesBots,
  resolved: ResolvedStageIds | null
): TaskStageCardModel {
  const { task, project } = match
  const sources = [...new Set(match.tabs.map((t) => t.card))]
  const first = sources[0]
  // Borca-managed sessions (docs/borca-terminals-pilot.md) sit beside the linked Herdr tabs.
  const borcaTabs = borcaSessionTabs(task)
  const tabs = [...borcaTabs, ...match.tabs.map((t) => t.tab)]
  const borcaFlag: TaskFlag = borcaTabs.some((t) => t.state === 'permission')
    ? { kind: 'permission' }
    : null
  const withRepo = sources.find((c) => c.repo)
  const withPr = sources.find((c) => c.pr)
  const stage = storeTaskShownStage(task)
  return {
    key: `${STORE_CARD_KEY_PREFIX}${task.id}`,
    worktreeId: null,
    game: first?.game ?? task.project,
    ...(first && first.machine !== undefined ? { machine: first.machine } : {}),
    task: task.title,
    tabNames: tabs.map((t) => t.tab),
    tabs,
    stage,
    reason: 'Borca task store',
    // The Stages view column of this stage; null when Ben's board has no such column.
    statusId: resolved?.[stage] ?? null,
    writable: false,
    flag: worstFlag(sources) ?? borcaFlag,
    steps: sources.find((c) => c.steps)?.steps ?? null,
    override: null,
    ...(withRepo?.repo ? { repo: withRepo.repo } : {}),
    ...(withPr?.pr ? { pr: withPr.pr } : {}),
    storeTask: task,
    laneBot: storeTaskLaneBot(task, bots, project.leadBot)
  }
}

export type StoreBoardCards = {
  /** Store cards first, then the Herdr cards (or what is left of them). */
  cards: TaskStageCardModel[]
  /** Projects whose cards come from the store; they get the Live | History switch. */
  storeProjects: Set<string>
}

export function storeBoardCards(args: {
  cards: readonly TaskStageCardModel[]
  store: StoreBoardData | undefined
  bots: TaskStagesBots
  /** For the Stages view: the column each store card's stage maps to. */
  resolved?: ResolvedStageIds | null
}): StoreBoardCards {
  const match = matchStoreTasks(
    args.cards,
    args.store,
    args.bots,
    (card) => botOfHerdrCard(args.bots, card)?.project ?? null
  )
  if (match.storeProjects.size === 0) {
    return { cards: [...args.cards], storeProjects: match.storeProjects }
  }
  const cards = match.tasks.map((m) => storeCard(m, args.bots, args.resolved ?? null))
  for (const card of match.remaining) {
    cards.push(
      card.tabs.length === card.tabNames.length
        ? card
        : {
            ...card,
            tabNames: card.tabs.map((t) => t.tab),
            flag: remainingCardFlag(card.flag, card.tabs)
          }
    )
  }
  return { cards, storeProjects: match.storeProjects }
}

/** Herdr tasks Orca matched to a worktree: in the Stages view they are upstream worktree cards. */
export type StagesLinkedCards = {
  cardsByWorktreeId: Readonly<Record<string, TaskStageCardModel>>
  tasks: readonly TaskStageTaskSnapshot[]
}

/**
 * The cards the Stages view mounts in its lanes (use-herdr-lane-cards.tsx): Herdr-only cards
 * after the hide filter, plus one card per open store task in its stage's column. Matching runs
 * over every Herdr-only card, hidden or not, so a claimed tab never comes back on a hidden card.
 * With `linked`, the Herdr tabs of worktree cards can join a store card too (their worktree card
 * is then hidden, storeClaimedWorktreeIds). Without store tasks this is exactly
 * visibleHerdrCards(), the pre-store behaviour.
 */
export function stagesViewCards(args: {
  herdrOnlyCards: readonly TaskStageCardModel[]
  hidden: BoardHiddenCards
  showHidden: boolean
  store: StoreBoardData | undefined
  bots: TaskStagesBots | null | undefined
  resolved: ResolvedStageIds | null
  linked?: StagesLinkedCards
}): readonly TaskStageCardModel[] {
  const plain = visibleHerdrCards(args.herdrOnlyCards, args.hidden, args.showHidden)
  if (!args.bots || !args.store) {
    return plain
  }
  const linked = args.linked ? linkedWorktreeCards(args.herdrOnlyCards, args.linked) : []
  const merged = storeBoardCards({
    cards: [...args.herdrOnlyCards, ...linked],
    store: args.store,
    bots: args.bots,
    resolved: args.resolved
  })
  if (merged.storeProjects.size === 0) {
    return plain
  }
  const linkedKeys = new Set(linked.map((c) => c.key))
  const storeCards = merged.cards.filter((c) => c.storeTask)
  // Worktree cards stay upstream cards; only their claimed tabs moved onto the store card.
  const herdr = merged.cards.filter((c) => !c.storeTask && !linkedKeys.has(c.key))
  return [...storeCards, ...visibleHerdrCards(herdr, args.hidden, args.showHidden)]
}

function linkedWorktreeCards(
  herdrOnlyCards: readonly TaskStageCardModel[],
  linked: StagesLinkedCards
): TaskStageCardModel[] {
  const all = herdrBoardCards({
    herdrOnlyCards: [],
    cardsByWorktreeId: linked.cardsByWorktreeId,
    tasks: linked.tasks
  })
  const own = new Set(herdrOnlyCards.map((c) => c.key))
  return all.filter((c) => !own.has(c.key))
}

/**
 * Worktree ids whose upstream card would only repeat a store task in the Stages view: every tab
 * on the worktree card is a Herdr tab, and a store task linked all of them. A worktree card that
 * still holds another tab (or an Orca terminal) stays. Empty with the store off or without tasks.
 */
export function storeClaimedWorktreeIds(args: {
  herdrOnlyCards: readonly TaskStageCardModel[]
  linked: StagesLinkedCards
  store: StoreBoardData | undefined
  bots: TaskStagesBots | null | undefined
}): Set<string> {
  const out = new Set<string>()
  if (!args.bots || !args.store) {
    return out
  }
  const linked = linkedWorktreeCards(args.herdrOnlyCards, args.linked)
  if (linked.length === 0) {
    return out
  }
  const merged = storeBoardCards({
    cards: [...args.herdrOnlyCards, ...linked],
    store: args.store,
    bots: args.bots
  })
  if (merged.storeProjects.size === 0) {
    return out
  }
  const left = new Map(merged.cards.filter((c) => !c.storeTask).map((c) => [c.key, c]))
  for (const card of linked) {
    const full = card.worktreeId ? args.linked.cardsByWorktreeId[card.worktreeId] : undefined
    const onlyHerdrTabs = full !== undefined && full.tabs.length === card.tabs.length
    if (card.worktreeId && onlyHerdrTabs && card.tabs.length > 0 && !left.has(card.key)) {
      out.add(card.worktreeId)
    }
  }
  return out
}
