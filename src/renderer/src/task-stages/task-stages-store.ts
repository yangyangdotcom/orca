import { create } from 'zustand'
import type { TaskStage, TaskStagesSnapshot } from '../../../shared/task-stages/task-stages-types'
import type { ResolvedStageIds, TaskStageCardModel } from './task-stage-card-model'
import { NO_HIDDEN_CARDS, type BoardHiddenCards } from './board-hide-finished-model'
import { DEFAULT_BOARD_VIEW, type BoardView } from './bots-board-model'
import { DEFAULT_BOTS_MODE, type BotsMode } from './bots-overview-model'

type TaskStagesState = {
  snapshot: TaskStagesSnapshot | null
  resolved: ResolvedStageIds | null
  cardsByWorktreeId: Record<string, TaskStageCardModel>
  herdrOnlyCards: TaskStageCardModel[]
  /** Optimistic overrides until main publishes the next snapshot; null means cleared. */
  localOverrides: Record<string, TaskStage | null>
  /** Cards the "hide finished and idle" filter would hide (board-hide-finished-model.ts). */
  hiddenCards: BoardHiddenCards
  /** Of hiddenCards.worktreeIds, how many the board would otherwise show (after upstream filters). */
  hiddenWorktreeCount: number
  /** The header's show-all toggle, persisted per Orca profile. */
  showHiddenCards: boolean
  /** Borca Bots view: Stages or Bots, persisted per Orca profile. */
  boardView: BoardView
  /** Bots view project filter as remembered (project id, "all" or "unassigned"); null = first. */
  botsSelection: string | null
  /** Bots view: the attention-first Overview (default) or the detailed lanes (borca.16). */
  botsMode: BotsMode
}

export const useTaskStagesStore = create<TaskStagesState>(() => ({
  snapshot: null,
  resolved: null,
  cardsByWorktreeId: {},
  herdrOnlyCards: [],
  localOverrides: {},
  hiddenCards: NO_HIDDEN_CARDS,
  hiddenWorktreeCount: 0,
  showHiddenCards: false,
  boardView: DEFAULT_BOARD_VIEW,
  botsSelection: null,
  botsMode: DEFAULT_BOTS_MODE
}))

let followers = 0
let stopFollowing: (() => void) | null = null

/** Ref-counted subscription to main's snapshot; the feature stays inert without window.api.taskStages. */
export function followTaskStages(): () => void {
  const api = window.api?.taskStages
  if (!api) {
    return () => {}
  }
  followers += 1
  if (followers === 1) {
    let live = true
    const accept = (snapshot: TaskStagesSnapshot): void => {
      if (!live) {
        return
      }
      useTaskStagesStore.setState((state) =>
        state.snapshot && state.snapshot.generatedAt > snapshot.generatedAt
          ? state
          : { snapshot, localOverrides: {} }
      )
    }
    const off = api.onChanged(accept)
    void api
      .snapshot()
      .then(accept)
      .catch(() => {})
    stopFollowing = () => {
      live = false
      off()
    }
  }
  return () => {
    followers -= 1
    if (followers === 0) {
      stopFollowing?.()
      stopFollowing = null
      useTaskStagesStore.setState({
        snapshot: null,
        resolved: null,
        cardsByWorktreeId: {},
        herdrOnlyCards: [],
        hiddenCards: NO_HIDDEN_CARDS,
        hiddenWorktreeCount: 0
      })
    }
  }
}

export function effectiveTaskStageOverride(
  state: Pick<TaskStagesState, 'snapshot' | 'localOverrides'>,
  key: string
): TaskStage | null {
  if (key in state.localOverrides) {
    return state.localOverrides[key] ?? null
  }
  return state.snapshot?.overrides[key] ?? null
}

export function setTaskStageOverride(key: string, stage: TaskStage | null): void {
  useTaskStagesStore.setState((state) => ({
    localOverrides: { ...state.localOverrides, [key]: stage }
  }))
  void window.api?.taskStages?.setOverride(key, stage).catch(() => {})
}
