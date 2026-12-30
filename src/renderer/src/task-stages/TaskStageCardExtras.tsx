import React from 'react'
import type { Worktree } from '../../../shared/worktree/types'
import { TaskStageFlagBadge } from './TaskStageFlagBadge'
import { TaskStageStepStrip } from './TaskStageStepStrip'
import { setTaskStageOverride } from './task-stages-store'
import { useTaskStageCard } from './use-task-stage-cards'

/** Flag badge plus Build strip for one board card; renders nothing while the feature is off. */
export default function TaskStageCardExtras({
  worktree
}: {
  worktree: Worktree
}): React.JSX.Element | null {
  const view = useTaskStageCard(worktree)
  if (!view) {
    return null
  }
  const showStrip = view.steps !== null && (view.inBuild || view.inReview)
  return (
    <>
      <TaskStageFlagBadge
        flag={view.flag}
        override={view.override}
        onFollowAutomatic={() => setTaskStageOverride(view.key, null)}
      />
      {showStrip ? <TaskStageStepStrip steps={view.steps!} countOnly={!view.inBuild} /> : null}
    </>
  )
}
