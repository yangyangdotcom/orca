import { describe, expect, it } from 'vitest'
import {
  cardLiveProgress,
  formatElapsed,
  hasLiveProgress,
  primaryLiveTab,
  stepProgress
} from './task-stages-live-progress'
import type { HerdrTabSummary } from './task-stages-types'

const tab = (over: Partial<HerdrTabSummary>): HerdrTabSummary => ({
  terminal: 't1',
  tab: 'build',
  role: 'build',
  state: 'idle',
  ...over
})

describe('formatElapsed', () => {
  it('formats seconds, minutes, hours and days compactly', () => {
    expect(formatElapsed(0)).toBe('0s')
    expect(formatElapsed(42_900)).toBe('42s')
    expect(formatElapsed(185_000)).toBe('3m 05s')
    expect(formatElapsed(72 * 60_000 + 5_000)).toBe('1h 12m')
    expect(formatElapsed((51 * 60 + 1) * 60_000)).toBe('2d 3h')
  })

  it('treats negative (clock skew) and NaN as 0s', () => {
    expect(formatElapsed(-5_000)).toBe('0s')
    expect(formatElapsed(Number.NaN)).toBe('0s')
  })
})

describe('card live progress', () => {
  it('prefers permission, then working, then the latest state change', () => {
    const tabs = [
      tab({ terminal: 'a', state: 'done', stateSince: 900 }),
      tab({ terminal: 'b', state: 'working', stateSince: 100 }),
      tab({ terminal: 'c', state: 'working', stateSince: 500 })
    ]
    expect(primaryLiveTab(tabs)?.terminal).toBe('c')
    expect(primaryLiveTab([...tabs, tab({ terminal: 'd', state: 'permission' })])?.terminal).toBe(
      'd'
    )
    expect(primaryLiveTab([])).toBeNull()
  })

  it('shows activity, state start and turn of the primary tab, plus steps done/total', () => {
    const progress = cardLiveProgress(
      [
        tab({ tab: 'plan', state: 'idle', stateSince: 1 }),
        tab({
          tab: 'build',
          state: 'working',
          activity: 'Editing a.ts',
          stateSince: 1_000,
          turns: 12
        })
      ],
      [
        { label: 'a', state: 'done' },
        { label: 'b', state: 'in-progress' },
        { label: 'c', state: 'todo' }
      ]
    )
    expect(progress).toEqual({
      tab: 'build',
      state: 'working',
      activity: 'Editing a.ts',
      since: 1_000,
      turns: 12,
      steps: { done: 1, total: 3 }
    })
    expect(hasLiveProgress(progress, false)).toBe(true)
  })

  it('drops activity and elapsed for exited terminals and handles no data', () => {
    const progress = cardLiveProgress(
      [tab({ state: 'exited', activity: 'x', stateSince: 5 })],
      null
    )
    expect(progress).toMatchObject({ activity: null, since: null, steps: null })
    expect(hasLiveProgress(progress, true)).toBe(false)
    expect(hasLiveProgress(cardLiveProgress([], [{ label: 'a', state: 'todo' }]), true)).toBe(true)
    expect(hasLiveProgress(cardLiveProgress([], [{ label: 'a', state: 'todo' }]), false)).toBe(
      false
    )
  })

  it('counts steps', () => {
    expect(stepProgress([])).toBeNull()
    expect(stepProgress(null)).toBeNull()
    expect(stepProgress([{ label: 'a', state: 'done' }])).toEqual({ done: 1, total: 1 })
  })
})
