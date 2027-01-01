import {
  botCardSignal,
  buildBotBoard,
  type BotBoard
} from '../../../shared/task-stages/task-stages-bot-board'
import type { TaskStagesBots } from '../../../shared/task-stages/task-stages-bots'
import type { TaskStageTaskSnapshot } from '../../../shared/task-stages/task-stages-types'
import type { BoardHiddenCards } from './board-hide-finished-model'
import type { TaskStageCardModel } from './task-stage-card-model'

/** Workspace board view: the upstream stage lanes, or Borca's bot lanes (docs/borca-bots-view.md). */
export type BoardView = 'stages' | 'bots'
/** Bots is the default view (spec 3.1); Stages stays one click away. */
export const DEFAULT_BOARD_VIEW: BoardView = 'bots'

type KeyValueStorage = Pick<Storage, 'getItem' | 'setItem'>

export function boardViewStorageKey(profileId: string | null): string {
  return `borca.taskStages.board.view:${profileId ?? 'default'}`
}

export function botsProjectStorageKey(profileId: string | null): string {
  return `borca.taskStages.board.botsProject:${profileId ?? 'default'}`
}

function read(storage: KeyValueStorage | null, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function write(storage: KeyValueStorage | null, key: string, value: string): void {
  try {
    storage?.setItem(key, value)
  } catch {
    // Storage full or blocked: the choice still holds for this session.
  }
}

export function readBoardView(
  storage: KeyValueStorage | null,
  profileId: string | null
): BoardView {
  const value = read(storage, boardViewStorageKey(profileId))
  return value === 'stages' || value === 'bots' ? value : DEFAULT_BOARD_VIEW
}

export function writeBoardView(
  storage: KeyValueStorage | null,
  profileId: string | null,
  view: BoardView
): void {
  write(storage, boardViewStorageKey(profileId), view)
}

/** The remembered project filter, unvalidated (normalizeBotSelection checks it per snapshot). */
export function readBotsProject(
  storage: KeyValueStorage | null,
  profileId: string | null
): string | null {
  return read(storage, botsProjectStorageKey(profileId))
}

export function writeBotsProject(
  storage: KeyValueStorage | null,
  profileId: string | null,
  selection: string
): void {
  write(storage, botsProjectStorageKey(profileId), selection)
}

/**
 * Every Herdr task card the desktop board knows: Herdr-only cards, plus Herdr tasks linked to an
 * Orca worktree (those are upstream worktree cards in the Stages view). A linked card keeps only
 * its Herdr tabs, so read, jump and reply on the reused Herdr card address Herdr terminals.
 * Orca-only worktrees have no Herdr space and no bot; they stay in the Stages view.
 */
export function herdrBoardCards(args: {
  herdrOnlyCards: readonly TaskStageCardModel[]
  cardsByWorktreeId: Readonly<Record<string, TaskStageCardModel>>
  tasks: readonly TaskStageTaskSnapshot[]
}): TaskStageCardModel[] {
  const herdrTasks = new Map<string, Set<string>>()
  for (const task of args.tasks) {
    if (task.source === 'herdr') {
      herdrTasks.set(task.key, new Set(task.sessions.map((s) => s.id)))
    }
  }
  const linked: TaskStageCardModel[] = []
  for (const card of Object.values(args.cardsByWorktreeId)) {
    const terminals = herdrTasks.get(card.key)
    if (!terminals || card.machine === undefined) {
      continue
    }
    const tabs = card.tabs.filter((tab) => terminals.has(tab.terminal))
    linked.push(
      tabs.length === card.tabs.length
        ? card
        : { ...card, tabs, tabNames: tabs.map((tab) => tab.tab) }
    )
  }
  linked.sort((a, b) => a.key.localeCompare(b.key))
  return [...args.herdrOnlyCards, ...linked]
}

/** Keys the hide filter hides right now: Herdr-only keys, and linked cards by worktree id. */
export function hiddenBoardKeys(
  cards: readonly TaskStageCardModel[],
  hidden: BoardHiddenCards
): Set<string> {
  const keys = new Set(hidden.herdrKeys)
  const worktrees = new Set(hidden.worktreeIds)
  for (const card of cards) {
    if (card.worktreeId && worktrees.has(card.worktreeId)) {
      keys.add(card.key)
    }
  }
  return keys
}

export function buildDesktopBotBoard(args: {
  cards: readonly TaskStageCardModel[]
  bots: TaskStagesBots
  hiddenKeys: ReadonlySet<string>
  showHidden: boolean
}): BotBoard<TaskStageCardModel> {
  return buildBotBoard(
    args.cards,
    args.bots,
    (card) => botCardSignal(card, args.hiddenKeys.has(card.key)),
    { showHidden: args.showHidden }
  )
}
