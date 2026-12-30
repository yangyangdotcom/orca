import { describe, expect, it } from 'vitest'
import { decideTaskStage } from './task-stages-engine'
import { decidePrDone } from './task-stages-pr-done'
import type {
  SessionState,
  TaskStagePrLink,
  TaskStageSession,
  TaskStageTaskSnapshot
} from './task-stages-types'

const session = (role: TaskStageSession['role'], state: SessionState): TaskStageSession => ({
  id: `${role}-${state}`,
  name: `mayou-brade${role === 'review' ? '-review' : ''}`,
  role,
  state,
  lastActivityAt: 0
})
const pr = (p: Partial<TaskStagePrLink> = {}): TaskStagePrLink => ({
  number: 123,
  title: 'Brade',
  url: 'https://github.com/o/mayou/pull/123',
  state: 'merged',
  checks: 'passing',
  ...p
})
const task = (p: Partial<TaskStageTaskSnapshot>): TaskStageTaskSnapshot => ({
  key: 'mayou/brade',
  game: 'mayou',
  task: 'brade',
  worktreePath: null,
  source: 'herdr',
  sessions: [session('build', 'working'), session('review', 'idle')],
  checklist: null,
  checklistSource: null,
  openDecisionForBen: false,
  prMerged: false,
  hostOnline: true,
  ...p
})

describe('decidePrDone', () => {
  it('merged PR and every tab idle/done/exited is Done with the PR number', () => {
    const idle = [session('build', 'idle'), session('review', 'done'), session('plan', 'exited')]
    expect(decidePrDone(task({ pr: pr(), sessions: idle }))).toEqual({
      stage: 'done',
      reason: 'PR #123 merged'
    })
    expect(decidePrDone(task({ pr: pr(), sessions: [] }))?.stage).toBe('done')
  })
  it('a working or permission tab keeps the task out of Done', () => {
    expect(decidePrDone(task({ pr: pr() }))).toBeNull()
    expect(decidePrDone(task({ pr: pr(), sessions: [session('build', 'permission')] }))).toBeNull()
  })
  it('open, draft, closed or missing PRs never mark Done', () => {
    const idle = [session('build', 'idle')]
    for (const state of ['open', 'draft', 'closed'] as const) {
      expect(decidePrDone(task({ pr: pr({ state }), sessions: idle }))).toBeNull()
    }
    expect(decidePrDone(task({ pr: null, sessions: idle }))).toBeNull()
    expect(decidePrDone(task({ sessions: idle }))).toBeNull()
  })
})

describe('decideTaskStage with a matched PR', () => {
  const idle = [session('build', 'idle'), session('review', 'done')]
  it('merged + idle → Done', () => {
    expect(
      decideTaskStage({
        task: task({ pr: pr(), sessions: idle }),
        current: 'review',
        override: null
      })
    ).toEqual({
      stage: 'done',
      reason: 'PR #123 merged'
    })
  })
  it('merged + working → unchanged by the PR rule', () => {
    const decision = decideTaskStage({ task: task({ pr: pr() }), current: 'build', override: null })
    expect(decision.stage).toBe('build')
  })
  it('a manual override still wins', () => {
    expect(
      decideTaskStage({
        task: task({ pr: pr(), sessions: idle }),
        current: 'review',
        override: 'review'
      })
    ).toEqual({ stage: 'review', reason: 'manual override' })
  })
  it('an open PR leaves the stage to the other rules', () => {
    expect(
      decideTaskStage({
        task: task({ pr: pr({ state: 'open' }) }),
        current: 'build',
        override: null
      }).stage
    ).toBe('build')
  })
})

describe('legacy worktree prMerged flag', () => {
  it('does not mark Done while a tab is still working', async () => {
    const { decideTaskStage } = await import('./task-stages-engine')
    const working = decideTaskStage({
      task: task({
        prMerged: true,
        sessions: [session('build', 'working')]
      }),
      current: 'review',
      override: null
    })
    expect(working.stage).not.toBe('done')
    const idle = decideTaskStage({
      task: task({ prMerged: true, sessions: [session('build', 'idle')] }),
      current: 'review',
      override: null
    })
    expect(idle.stage).toBe('done')
  })
})
