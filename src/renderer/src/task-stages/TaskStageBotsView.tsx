import React from 'react'
import { TaskStageBotsBoard } from './TaskStageBotsBoard'
import { TaskStageBotsOverview } from './TaskStageBotsOverview'
import { useTaskStagesStore } from './task-stages-store'

/**
 * The Bots view as mounted over the board (use-bots-board-overlay.tsx): the attention-first
 * Overview by default, or the detailed lanes (TaskStageBotsBoard) after "Detailed" (borca.16).
 */
export function TaskStageBotsView(): React.JSX.Element | null {
  const mode = useTaskStagesStore((s) => s.botsMode)
  return mode === 'detailed' ? <TaskStageBotsBoard /> : <TaskStageBotsOverview />
}
