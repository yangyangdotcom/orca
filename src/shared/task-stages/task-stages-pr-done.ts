import type { TaskStageTaskSnapshot } from './task-stages-types'

/**
 * Auto-Done on merge: the task's matched GitHub PR is merged and none of its tabs is still
 * working or waiting on a permission prompt. A live tab means work continues (a follow-up fix,
 * a rebase), so the stage is left to the other rules until it goes idle. Manual overrides are
 * applied before this rule by the engine, so they still win.
 */
export function decidePrDone(
  task: Pick<TaskStageTaskSnapshot, 'pr' | 'sessions'>
): { stage: 'done'; reason: string } | null {
  const pr = task.pr
  if (!pr || pr.state !== 'merged') {
    return null
  }
  if (task.sessions.some((s) => s.state === 'working' || s.state === 'permission')) {
    return null
  }
  return { stage: 'done', reason: `PR #${pr.number} merged` }
}
