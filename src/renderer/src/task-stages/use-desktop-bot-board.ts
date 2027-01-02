import { useMemo } from 'react'
import type { BotBoard } from '#shared/task-stages/task-stages-bot-board'
import type { TaskStagesBots } from '#shared/task-stages/task-stages-bots'
import { buildDesktopBotBoard, herdrBoardCards, hiddenBoardKeys } from './bots-board-model'
import { storeBoardCards } from './store-board-cards'
import type { TaskStageCardModel } from './task-stage-card-model'
import { useTaskStagesStore } from './task-stages-store'

export type DesktopBotBoard = {
  bots: TaskStagesBots
  board: BotBoard<TaskStageCardModel>
  /** Projects whose cards come from the task store (Live | History, the store fallback). */
  storeProjects: Set<string>
}

/**
 * The Bots view's board for both its modes (Overview and Detailed): Herdr cards, with projects
 * that have store tasks taking their cards from the task store, grouped into bot lanes.
 */
export function useDesktopBotBoard(): DesktopBotBoard | null {
  const bots = useTaskStagesStore((s) => s.snapshot?.bots ?? null)
  const tasks = useTaskStagesStore((s) => s.snapshot?.tasks)
  const herdrOnlyCards = useTaskStagesStore((s) => s.herdrOnlyCards)
  const cardsByWorktreeId = useTaskStagesStore((s) => s.cardsByWorktreeId)
  const hiddenCards = useTaskStagesStore((s) => s.hiddenCards)
  const showHidden = useTaskStagesStore((s) => s.showHiddenCards)
  const taskStore = useTaskStagesStore((s) => s.snapshot?.taskStore)
  return useMemo(() => {
    if (!bots) {
      return null
    }
    const herdr = herdrBoardCards({ herdrOnlyCards, cardsByWorktreeId, tasks: tasks ?? [] })
    // Borca task store: projects with store tasks take their cards from it (fallback otherwise).
    const store = storeBoardCards({ cards: herdr, store: taskStore, bots })
    const hiddenKeys = hiddenBoardKeys(herdr, hiddenCards)
    return {
      bots,
      storeProjects: store.storeProjects,
      board: buildDesktopBotBoard({ cards: store.cards, bots, hiddenKeys, showHidden })
    }
  }, [bots, tasks, herdrOnlyCards, cardsByWorktreeId, hiddenCards, showHidden, taskStore])
}
