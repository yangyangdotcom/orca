import type { GitHubWorkItem } from '../../../shared/github/work-items/work-item-types'
import type { LinearIssue } from '../../../shared/linear/issue-types'
import type {
  HerdrTabSummary,
  TaskStage,
  TaskStagesSnapshot,
  TaskStageTaskSnapshot
} from '../../../shared/task-stages/task-stages-types'
import type { WorkItemMatchInput } from '../../../shared/task-stages/task-stages-work-item-match'
import { githubRepoNameOfUrl } from '../../../shared/task-stages/task-stages-pr-link'
import {
  compileApprovalPatterns,
  computeTaskStageCard,
  type ResolvedStageIds,
  type TaskStageCardModel
} from './task-stage-card-model'
import { effectiveTaskStageOverride } from './task-stages-store'

/**
 * Card models for every live Herdr task (matched to an Orca worktree or not), for the Tasks tab.
 * Read-only: the shown stage is the override if set, else the decided stage; nothing is written.
 */
export function deriveTaskPageHerdrCards(args: {
  snapshot: TaskStagesSnapshot
  localOverrides: Record<string, TaskStage | null>
  resolved: ResolvedStageIds
  /** Stage the task is in now (stored worktree status, or the last decided stage); null if none. */
  currentStageOf: (task: TaskStageTaskSnapshot) => TaskStage | null
  now: number
  /** Adds renderer-side inputs (matched PR, Orca's merged flag) before the stage is decided. */
  enrichTask?: (task: TaskStageTaskSnapshot) => TaskStageTaskSnapshot
}): TaskStageCardModel[] {
  const { snapshot, localOverrides, resolved, now } = args
  if (!snapshot.enabled) {
    return []
  }
  const approvalPatterns = compileApprovalPatterns(snapshot.approvalPhrases)
  return snapshot.tasks
    .filter((task) => task.source === 'herdr')
    .map((task) =>
      computeTaskStageCard({
        task: args.enrichTask ? args.enrichTask(task) : task,
        current: args.currentStageOf(task),
        override: effectiveTaskStageOverride({ snapshot, localOverrides }, task.key),
        resolved,
        now,
        stallMinutes: snapshot.stallMinutes,
        approvalPatterns
      })
    )
}

/** The tab a jump should land on: one asking for permission, else one working, else the first. */
export function mostActiveHerdrTab(tabs: readonly HerdrTabSummary[]): HerdrTabSummary | null {
  return (
    tabs.find((tab) => tab.state === 'permission') ??
    tabs.find((tab) => tab.state === 'working') ??
    tabs[0] ??
    null
  )
}

export function linearIssueHerdrInput(
  issue: Pick<LinearIssue, 'identifier' | 'title' | 'branchName' | 'project'>
): WorkItemMatchInput {
  return {
    kind: 'linear-issue',
    identifier: issue.identifier,
    title: issue.title,
    ...(issue.branchName ? { branchName: issue.branchName } : {}),
    ...(issue.project?.name ? { projectName: issue.project.name } : {})
  }
}

export { githubRepoNameOfUrl }

export function githubItemHerdrInput(
  item: Pick<GitHubWorkItem, 'type' | 'number' | 'title' | 'branchName' | 'url'>,
  repoName?: string
): WorkItemMatchInput {
  const repo = repoName ?? githubRepoNameOfUrl(item.url)
  return {
    kind: item.type === 'pr' ? 'github-pr' : 'github-issue',
    number: item.number,
    title: item.title,
    ...(item.type === 'pr' && item.branchName ? { branchName: item.branchName } : {}),
    ...(repo ? { repoName: repo } : {})
  }
}

/** The open GitHub issue or PR of the Tasks tab (its detail page), or null. */
export function githubDetailHerdrInput(groups: {
  sourceState: { taskSource: string }
  codeHostDetail: {
    dialogWorkItem?: Pick<GitHubWorkItem, 'type' | 'number' | 'title' | 'branchName' | 'url'> | null
  }
}): WorkItemMatchInput | null {
  const item = groups.codeHostDetail.dialogWorkItem
  return groups.sourceState.taskSource === 'github' && item ? githubItemHerdrInput(item) : null
}
