import { describe, expect, it } from 'vitest'
import { resolveStageStatusIds, stageOfStatusId } from './task-stage-card-model'

const stageIds = {
  plan: 'todo',
  build: 'in-progress',
  review: 'in-review',
  'needs-you': 'needs-you',
  done: 'completed'
} as const

describe('resolveStageStatusIds', () => {
  it('falls back to the label when an added status got a seeded id', () => {
    const resolved = resolveStageStatusIds(stageIds, [
      { id: 'todo', label: 'Plan' },
      { id: 'in-progress', label: 'Build' },
      { id: 'in-review', label: 'Review' },
      { id: 'status-5', label: 'Needs you' },
      { id: 'completed', label: 'Done' }
    ])
    expect(resolved['needs-you']).toBe('status-5')
    expect(stageOfStatusId('status-5', resolved)).toBe('needs-you')
  })
  it('never maps a stage whose column is missing, and leaves custom columns unmanaged', () => {
    const resolved = resolveStageStatusIds(stageIds, [
      { id: 'todo', label: 'Todo' },
      { id: 'blocked', label: 'Blocked' }
    ])
    expect(resolved['needs-you']).toBeNull()
    expect(resolved.build).toBeNull()
    expect(stageOfStatusId('blocked', resolved)).toBeNull()
  })
})

describe('computeTaskStageCard live fields', () => {
  it('copies activity, state start and turns onto the tab summaries', async () => {
    const { computeTaskStageCard } = await import('./task-stage-card-model')
    const card = computeTaskStageCard({
      task: {
        key: 'xy/feature',
        game: 'xy',
        task: 'feature',
        worktreePath: null,
        source: 'herdr',
        sessions: [
          {
            id: 't1',
            name: 'xy-feature',
            role: 'build',
            state: 'working',
            lastActivityAt: 10,
            activity: 'x'.repeat(400),
            stateSince: 10,
            turns: 4
          },
          { id: 't2', name: 'xy-feature-review', role: 'review', state: 'idle', lastActivityAt: 1 }
        ],
        checklist: null,
        checklistSource: null,
        openDecisionForBen: false,
        prMerged: false,
        hostOnline: true
      },
      current: null,
      override: null,
      resolved: { plan: 'a', build: 'b', review: 'c', 'needs-you': 'd', done: 'e' },
      now: 20,
      stallMinutes: 10,
      approvalPatterns: []
    })
    expect(card.tabs[0]).toMatchObject({ stateSince: 10, turns: 4 })
    expect(card.tabs[0]?.activity).toHaveLength(200)
    expect(card.tabs[1]).not.toHaveProperty('activity')
    expect(card.tabs[1]).not.toHaveProperty('stateSince')
  })
})
