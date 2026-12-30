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
