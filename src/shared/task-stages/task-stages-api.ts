import type {
  HerdrTabFocusResult,
  HerdrTabReadResult,
  TaskStage,
  TaskStagesSnapshot,
  TaskStagesWorktreeRef
} from './task-stages-types'

export const TASK_STAGES_IPC_CHANNELS = [
  'taskStages:snapshot',
  'taskStages:setOverride',
  'taskStages:setWorktrees',
  'taskStages:readHerdrTab',
  'taskStages:focusHerdrTab'
] as const
export const TASK_STAGES_CHANGED_CHANNEL = 'taskStages:changed'

/** Desktop only (window.api.taskStages). */
export type TaskStagesApi = {
  snapshot: () => Promise<TaskStagesSnapshot>
  setOverride: (cardKey: string, stage: TaskStage | null) => Promise<void>
  setWorktrees: (worktrees: TaskStagesWorktreeRef[]) => Promise<void>
  readHerdrTab: (terminal: string) => Promise<HerdrTabReadResult>
  focusHerdrTab: (terminal: string) => Promise<HerdrTabFocusResult>
  onChanged: (listener: (snapshot: TaskStagesSnapshot) => void) => () => void
}
