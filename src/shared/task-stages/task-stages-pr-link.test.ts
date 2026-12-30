import { describe, expect, it } from 'vitest'
import {
  githubRepoNameOfUrl,
  matchPrsToTasks,
  pickTaskPr,
  prChecksOfStatus,
  prLinkOfWorkItem,
  type PrWorkItem
} from './task-stages-pr-link'
import type { TaskStageTaskSnapshot } from './task-stages-types'

const task = (p: Partial<TaskStageTaskSnapshot>): TaskStageTaskSnapshot => ({
  key: 'mayou/brade',
  game: 'mayou',
  task: 'brade',
  worktreePath: null,
  source: 'herdr',
  sessions: [{ id: 't1', name: 'mayou-brade', role: 'build', state: 'idle', lastActivityAt: 0 }],
  checklist: null,
  checklistSource: null,
  openDecisionForBen: false,
  prMerged: false,
  hostOnline: true,
  ...p
})
const item = (p: Partial<PrWorkItem>): PrWorkItem => ({
  type: 'pr',
  number: 12,
  title: 'Some change',
  state: 'open',
  url: 'https://github.com/o/mayou_apk-client/pull/12',
  updatedAt: '2026-12-01T00:00:00Z',
  ...p
})

describe('PR link helpers', () => {
  it('maps check status and work items', () => {
    expect(prChecksOfStatus('success')).toBe('passing')
    expect(prChecksOfStatus('failure')).toBe('failing')
    expect(prChecksOfStatus('pending')).toBe('pending')
    expect(prChecksOfStatus('neutral')).toBeNull()
    expect(prChecksOfStatus(undefined)).toBeNull()
    expect(prLinkOfWorkItem(item({ checksStatus: 'failure', branchName: 'b' }))).toEqual({
      number: 12,
      title: 'Some change',
      url: 'https://github.com/o/mayou_apk-client/pull/12',
      state: 'open',
      checks: 'failing',
      branch: 'b',
      updatedAt: '2026-12-01T00:00:00Z'
    })
    expect(githubRepoNameOfUrl('https://github.com/o/r/pull/3')).toBe('o/r')
  })

  it('prefers a live PR over a merged one, then the newest', () => {
    const merged = prLinkOfWorkItem(item({ number: 1, state: 'merged', updatedAt: '2026-12-09' }))
    const open = prLinkOfWorkItem(item({ number: 2, state: 'open', updatedAt: '2026-12-01' }))
    const closed = prLinkOfWorkItem(item({ number: 3, state: 'closed', updatedAt: '2026-12-10' }))
    expect(pickTaskPr([merged, closed, open])?.number).toBe(2)
    expect(pickTaskPr([closed, merged])?.number).toBe(1)
    expect(pickTaskPr([])).toBeNull()
  })
})

describe('matchPrsToTasks', () => {
  it('matches by the branch stem through the Tasks-tab matcher', () => {
    const out = matchPrsToTasks(
      [task({})],
      [item({ branchName: 'feature/20261201-brade-v0.1', state: 'merged' })]
    )
    expect(out.get('mayou/brade')).toMatchObject({ number: 12, state: 'merged' })
  })

  it('matches the exact branch checked out in the linked repo', () => {
    const repo = {
      path: '/dl/mayou',
      branch: 'ben/odd-name',
      dirty: 0,
      insertions: 0,
      deletions: 0,
      ahead: null,
      behind: null,
      source: 'folder' as const
    }
    const tasks = [task({ repo }), task({ key: 'mayou/other', task: 'other' })]
    const out = matchPrsToTasks(tasks, [item({ branchName: 'ben/odd-name' })])
    expect(out.get('mayou/brade')?.number).toBe(12)
    expect(out.has('mayou/other')).toBe(false)
    // A shared branch such as main never identifies a task.
    const onMain = matchPrsToTasks(
      [task({ repo: { ...repo, branch: 'main' } })],
      [item({ branchName: 'main' })]
    )
    expect(onMain.size).toBe(0)
  })

  it('honours herdr.workItemLinks and ignores issues, Orca-only tasks and duplicates', () => {
    const tasks = [task({}), task({ key: 'wt-1', game: '', task: 'brade', source: 'orca' })]
    const out = matchPrsToTasks(
      tasks,
      [
        item({ number: 40, title: 'unrelated', state: 'merged', updatedAt: '2026-12-02' }),
        item({ number: 40, title: 'unrelated', state: 'merged', updatedAt: '2026-12-01' }),
        item({ type: 'issue', number: 41, branchName: 'brade' })
      ],
      { 'pr#40': 'mayou/brade' }
    )
    expect([...out.keys()]).toEqual(['mayou/brade'])
    expect(out.get('mayou/brade')).toMatchObject({ number: 40, updatedAt: '2026-12-02' })
  })

  it('an open follow-up PR keeps a task with an older merged PR from reading as merged', () => {
    const out = matchPrsToTasks(
      [task({})],
      [
        item({
          number: 10,
          branchName: 'feature/brade',
          state: 'merged',
          url: 'https://github.com/o/mayou/pull/10'
        }),
        item({
          number: 11,
          branchName: 'feature/brade',
          state: 'open',
          url: 'https://github.com/o/mayou/pull/11'
        })
      ]
    )
    expect(out.get('mayou/brade')?.number).toBe(11)
  })

  it('returns nothing without Herdr tasks or PRs', () => {
    expect(matchPrsToTasks([], [item({})]).size).toBe(0)
    expect(matchPrsToTasks([task({})], []).size).toBe(0)
  })
})
