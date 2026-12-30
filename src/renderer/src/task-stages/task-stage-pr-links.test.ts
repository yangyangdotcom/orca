import { describe, expect, it } from 'vitest'
import type { AppState } from '@/store/types'
import type { GitHubWorkItem } from '../../../shared/github/work-items/work-item-types'
import type { TaskStagesSnapshot } from '../../../shared/task-stages/task-stages-types'
import { cachedGitHubPrItems, herdrPrsByTaskKey } from './task-stage-pr-links'

const pr = (p: Partial<GitHubWorkItem>): GitHubWorkItem => ({
  id: `pr-${p.number ?? 1}`,
  type: 'pr',
  number: 1,
  title: 'Brade',
  state: 'merged',
  url: 'https://github.com/o/mayou/pull/1',
  labels: [],
  updatedAt: '2026-12-01T00:00:00Z',
  author: null,
  repoId: 'repo-1',
  ...p
})

const cache = (items: GitHubWorkItem[][]): AppState['workItemsCache'] =>
  Object.fromEntries(items.map((data, i) => [`k${i}`, { data, fetchedAt: 0 }]))

const tasks: TaskStagesSnapshot['tasks'] = [
  {
    key: 'mayou/brade',
    game: 'mayou',
    task: 'brade',
    worktreePath: null,
    source: 'herdr',
    sessions: [],
    checklist: null,
    checklistSource: null,
    openDecisionForBen: false,
    prMerged: false,
    hostOnline: true
  }
]

describe('cached PR work items', () => {
  it('collects PRs from every cache entry and skips issues and empty entries', () => {
    const items = cachedGitHubPrItems({
      ...cache([[pr({ number: 1 }), pr({ number: 2, type: 'issue' })], [pr({ number: 3 })]]),
      empty: { data: null, fetchedAt: 0 }
    })
    expect(items.map((i) => i.number)).toEqual([1, 3])
  })

  it('matches cached PRs to Herdr tasks and reuses the result for the same inputs', () => {
    const workItemsCache = cache([[pr({ branchName: 'feature/20261201-brade' })]])
    const snapshot = { tasks, workItemLinks: {} }
    const first = herdrPrsByTaskKey({ workItemsCache }, snapshot)
    expect(first.get('mayou/brade')).toMatchObject({ number: 1, state: 'merged' })
    expect(herdrPrsByTaskKey({ workItemsCache }, snapshot)).toBe(first)
    expect(herdrPrsByTaskKey({ workItemsCache: cache([]) }, snapshot).size).toBe(0)
  })
})
