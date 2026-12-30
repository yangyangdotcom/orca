import type { AppState } from '@/store/types'
import type { Worktree } from '../../../shared/worktree/types'
import { matchPrsToTasks, type PrWorkItem } from '../../../shared/task-stages/task-stages-pr-link'
import type {
  TaskStagePrLink,
  TaskStagesSnapshot,
  TaskStageTaskSnapshot
} from '../../../shared/task-stages/task-stages-types'
import { readWorktreePrLink } from './use-task-stage-cards'

/**
 * GitHub PR work items already in Orca's cache (the Tasks tab's GitHub lists). Reads only what
 * is cached: PRs Orca has never listed are unknown, and nothing here starts a request.
 */
export function cachedGitHubPrItems(cache: AppState['workItemsCache']): PrWorkItem[] {
  const out: PrWorkItem[] = []
  for (const entry of Object.values(cache)) {
    for (const item of entry?.data ?? []) {
      if (item.type === 'pr') {
        out.push(item)
      }
    }
  }
  return out
}

let memo: {
  cache: AppState['workItemsCache']
  tasks: TaskStagesSnapshot['tasks']
  links: TaskStagesSnapshot['workItemLinks']
  result: Map<string, TaskStagePrLink>
} | null = null

/** Herdr task key → matched cached PR; memoized so the board and the Tasks tab share one pass. */
export function herdrPrsByTaskKey(
  state: Pick<AppState, 'workItemsCache'>,
  snapshot: Pick<TaskStagesSnapshot, 'tasks' | 'workItemLinks'>
): Map<string, TaskStagePrLink> {
  if (
    memo &&
    memo.cache === state.workItemsCache &&
    memo.tasks === snapshot.tasks &&
    memo.links === snapshot.workItemLinks
  ) {
    return memo.result
  }
  const result = matchPrsToTasks(
    snapshot.tasks,
    cachedGitHubPrItems(state.workItemsCache),
    snapshot.workItemLinks ?? {}
  )
  memo = {
    cache: state.workItemsCache,
    tasks: snapshot.tasks,
    links: snapshot.workItemLinks,
    result
  }
  return result
}

/**
 * The task's PR: the one its Orca worktree card shows, else the cached PR matched to it. Added
 * to the task (not stored anywhere) so the engine's PR-merged rule sees the same PR on the board
 * and in the Tasks tab.
 */
export function withTaskPr(
  task: TaskStageTaskSnapshot,
  state: AppState,
  prs: ReadonlyMap<string, TaskStagePrLink>,
  worktree: Worktree | undefined
): TaskStageTaskSnapshot {
  const pr = (worktree ? readWorktreePrLink(state, worktree) : null) ?? prs.get(task.key) ?? null
  return pr ? { ...task, pr } : task
}
