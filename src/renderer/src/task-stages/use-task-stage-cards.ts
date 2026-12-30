import type { AppState } from '@/store/types'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { getWorkspaceStatus } from '../../../shared/workspace/status/workspace-statuses'
import { workspaceAgentPaneKeys } from '@/store/slices/workspace-attention/workspace-agent-pane-index'
import { paneKeyTabId } from '@/store/slices/workspace-attention/workspace-live-markers'
import {
  deriveWorktreeCardPrDisplay,
  getWorktreeReviewCacheKeys
} from '@/components/sidebar/workspace-card/review/worktree-card-pr-derivation'
import type { Worktree } from '../../../shared/worktree/types'
import type { RoleSuffixes } from '../../../shared/task-stages/task-stages-roles'
import type {
  ChecklistStep,
  TaskFlag,
  TaskStage,
  TaskStageSession
} from '../../../shared/task-stages/task-stages-types'
import { orcaSessionOfAgentStatus } from './task-stage-card-model'
import { useTaskStagesStore } from './task-stages-store'

/** Orca's own agent panes for a worktree, as engine sessions (non-reactive read). */
export function readOrcaSessions(
  state: AppState,
  worktreeId: string,
  roles: RoleSuffixes | undefined
): TaskStageSession[] {
  const tabs = state.tabsByWorktree[worktreeId] ?? []
  const sessions: TaskStageSession[] = []
  for (const paneKey of workspaceAgentPaneKeys(state, worktreeId)) {
    const entry = state.agentStatusByPaneKey.get(paneKey)
    if (!entry) {
      continue
    }
    const tabId = entry.tabId ?? paneKeyTabId(paneKey)
    const tab = tabs.find((t) => t.id === tabId)
    const name = tab?.customTitle ?? tab?.title ?? entry.terminalTitle ?? ''
    sessions.push(orcaSessionOfAgentStatus(entry, name, roles))
  }
  return sessions
}

export function readPrMerged(state: AppState, worktree: Worktree): boolean {
  const repo = state.repos.find((r) => r.id === worktree.repoId)
  const keys = getWorktreeReviewCacheKeys(worktree, repo, state.settings)
  const { prDisplay } = deriveWorktreeCardPrDisplay(
    worktree,
    state.hostedReviewCache[keys.hostedReviewCacheKey],
    state.prCache[keys.prCacheKey]
  )
  return prDisplay?.state === 'merged'
}

export type TaskStageCardView = {
  key: string
  flag: TaskFlag
  steps: ChecklistStep[] | null
  inBuild: boolean
  inReview: boolean
  override: TaskStage | null
}

/** Per-card flag and strip data, computed by useTaskStageAutoWrite; null when the feature is off. */
export function useTaskStageCard(worktree: Worktree): TaskStageCardView | null {
  const model = useTaskStagesStore((s) => s.cardsByWorktreeId[worktree.id])
  const buildId = useTaskStagesStore((s) => s.resolved?.build ?? null)
  const reviewId = useTaskStagesStore((s) => s.resolved?.review ?? null)
  const statuses = useAppStoreKey('workspaceStatuses')
  if (!model) {
    return null
  }
  const statusId = getWorkspaceStatus(worktree, statuses)
  return {
    key: model.key,
    flag: model.flag,
    steps: model.steps,
    inBuild: statusId === buildId,
    inReview: statusId === reviewId,
    override: model.override
  }
}
