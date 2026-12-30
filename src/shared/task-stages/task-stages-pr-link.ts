import type { CheckStatus } from '../github/pull-requests/pull-request-types'
import type { GitHubWorkItem } from '../github/work-items/work-item-types'
import type {
  TaskStagePrChecks,
  TaskStagePrLink,
  TaskStagePrState,
  TaskStageTaskSnapshot
} from './task-stages-types'
import {
  matchWorkItemToHerdrCard,
  type WorkItemMatchCard,
  type WorkItemMatchInput
} from './task-stages-work-item-match'

/** The fields of a cached GitHub PR work item the matcher reads. */
export type PrWorkItem = Pick<
  GitHubWorkItem,
  'type' | 'number' | 'title' | 'state' | 'url' | 'branchName' | 'checksStatus' | 'updatedAt'
>

/** Branches a task worktree may sit on that never identify one task's PR. */
const SHARED_BRANCHES = new Set(['main', 'master', 'develop', 'dev', 'trunk', 'head'])

/** "owner/repo" from a GitHub issue or PR URL. */
export function githubRepoNameOfUrl(url: string | undefined): string | undefined {
  const match = url ? /^https?:\/\/[^/]+\/([^/]+\/[^/]+)\/(?:pull|issues)\/\d+/.exec(url) : null
  return match?.[1]
}

export function prChecksOfStatus(status: CheckStatus | undefined | null): TaskStagePrChecks {
  switch (status) {
    case 'success':
      return 'passing'
    case 'failure':
      return 'failing'
    case 'pending':
      return 'pending'
    default:
      return null
  }
}

export function prLinkOfWorkItem(item: PrWorkItem): TaskStagePrLink {
  return {
    number: item.number,
    title: item.title,
    url: item.url,
    state: item.state as TaskStagePrState,
    checks: prChecksOfStatus(item.checksStatus),
    ...(item.branchName ? { branch: item.branchName } : {}),
    ...(item.updatedAt ? { updatedAt: item.updatedAt } : {})
  }
}

function prMatchInput(item: PrWorkItem): WorkItemMatchInput {
  const repo = githubRepoNameOfUrl(item.url)
  return {
    kind: 'github-pr',
    number: item.number,
    title: item.title,
    ...(item.branchName ? { branchName: item.branchName } : {}),
    ...(repo ? { repoName: repo } : {})
  }
}

const STATE_RANK: Record<TaskStagePrState, number> = { open: 0, draft: 0, merged: 1, closed: 2 }

/**
 * Best PR of several matched to one task: a live (open/draft) PR beats a merged one, so an old
 * merged PR never marks a task Done while its follow-up PR is still open; then the newest.
 */
export function pickTaskPr(prs: readonly TaskStagePrLink[]): TaskStagePrLink | null {
  if (prs.length === 0) {
    return null
  }
  return [...prs].sort(
    (a, b) =>
      STATE_RANK[a.state] - STATE_RANK[b.state] ||
      (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '') ||
      b.number - a.number
  )[0]!
}

function dedupePrs(items: readonly PrWorkItem[]): PrWorkItem[] {
  const byUrl = new Map<string, PrWorkItem>()
  for (const item of items) {
    if (item.type !== 'pr' || !item.url) {
      continue
    }
    const key = item.url.toLowerCase()
    const seen = byUrl.get(key)
    if (!seen || (item.updatedAt ?? '') > (seen.updatedAt ?? '')) {
      byUrl.set(key, item)
    }
  }
  return [...byUrl.values()]
}

type MatchTask = Pick<
  TaskStageTaskSnapshot,
  'key' | 'game' | 'machine' | 'task' | 'sessions' | 'source' | 'repo'
>

function matchCardOf(task: MatchTask): WorkItemMatchCard {
  return {
    key: task.key,
    game: task.game,
    machine: task.machine,
    task: task.task,
    tabNames: task.sessions.map((s) => s.name),
    tabs: task.sessions.map((s) => ({ state: s.state }))
  }
}

/**
 * Herdr task key → its GitHub PR, from PR work items Orca has already cached (no new requests).
 * A PR belongs to a task when its head branch is exactly the branch checked out in the task's
 * linked repo (unless several tasks share that branch), else when the Tasks-tab matcher
 * (matchWorkItemToHerdrCard: links, number, branch stem) picks that task for it.
 */
export function matchPrsToTasks(
  tasks: readonly MatchTask[],
  items: readonly PrWorkItem[],
  workItemLinks: Readonly<Record<string, string>> = {}
): Map<string, TaskStagePrLink> {
  const herdr = tasks.filter((t) => t.source === 'herdr')
  const out = new Map<string, TaskStagePrLink>()
  if (herdr.length === 0) {
    return out
  }
  const cards = herdr.map(matchCardOf)
  const tasksByBranch = new Map<string, string[]>()
  for (const task of herdr) {
    const branch = task.repo?.branch?.toLowerCase()
    if (branch && !SHARED_BRANCHES.has(branch)) {
      tasksByBranch.set(branch, [...(tasksByBranch.get(branch) ?? []), task.key])
    }
  }
  const matched = new Map<string, TaskStagePrLink[]>()
  for (const item of dedupePrs(items)) {
    const byBranch = item.branchName ? tasksByBranch.get(item.branchName.toLowerCase()) : undefined
    const key =
      byBranch?.length === 1
        ? byBranch[0]!
        : matchWorkItemToHerdrCard(prMatchInput(item), cards, workItemLinks)?.card.key
    if (key) {
      matched.set(key, [...(matched.get(key) ?? []), prLinkOfWorkItem(item)])
    }
  }
  for (const [key, prs] of matched) {
    const best = pickTaskPr(prs)
    if (best) {
      out.set(key, best)
    }
  }
  return out
}
