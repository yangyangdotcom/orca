import { create } from 'zustand'
import type { TaskStage, TaskStagesSnapshot } from '../../../shared/task-stages/task-stages-types'
import type { ResolvedStageIds, TaskStageCardModel } from './task-stage-card-model'

type TaskStagesState = {
  snapshot: TaskStagesSnapshot | null
  resolved: ResolvedStageIds | null
  cardsByWorktreeId: Record<string, TaskStageCardModel>
  herdrOnlyCards: TaskStageCardModel[]
  /** Optimistic overrides until main publishes the next snapshot; null means cleared. */
  localOverrides: Record<string, TaskStage | null>
}

export const useTaskStagesStore = create<TaskStagesState>(() => ({
  snapshot: null,
  resolved: null,
  cardsByWorktreeId: {},
  herdrOnlyCards: [],
  localOverrides: {}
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
        herdrOnlyCards: []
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
