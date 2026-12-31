import { describe, expect, it } from 'vitest'
import type { SessionState } from '../../../shared/task-stages/task-stages-types'
import {
  boardHideAfterHours,
  boardHideReason,
  filterBoardVisibleIds,
  hiddenCardCount,
  herdrCardPinned,
  latestActivityAt,
  NO_HIDDEN_CARDS,
  readShowHidden,
  sameHiddenCards,
  showHiddenStorageKey,
  visibleHerdrCards,
  writeShowHidden,
  type BoardHideCardInput
} from './board-hide-finished-model'

const HOUR = 60 * 60 * 1000
const NOW = 1_000 * HOUR
const OPTS = { now: NOW, hideFinishedAfterHours: 24 }

function card(overrides: Partial<BoardHideCardInput> = {}): BoardHideCardInput {
  return { inDone: false, pinned: false, flag: null, sessions: [], ...overrides }
}

function session(state: SessionState, hoursAgo: number | null) {
  return { state, lastActivityAt: hoursAgo === null ? null : NOW - hoursAgo * HOUR }
}

describe('boardHideReason', () => {
  it('hides Done cards, with or without terminals', () => {
    expect(boardHideReason(card({ inDone: true }), OPTS)).toBe('done')
    expect(boardHideReason(card({ inDone: true, sessions: [session('idle', 0)] }), OPTS)).toBe(
      'done'
    )
  })

  it('hides an all-idle group older than the threshold', () => {
    const sessions = [session('idle', 30), session('done', 25), session('exited', 48)]
    expect(boardHideReason(card({ sessions }), OPTS)).toBe('idle')
    expect(boardHideReason(card({ sessions: [session('idle', 24)] }), OPTS)).toBe('idle')
  })

  it('keeps an idle group whose newest activity is within the threshold', () => {
    const sessions = [session('idle', 30), session('done', 2)]
    expect(boardHideReason(card({ sessions }), OPTS)).toBeNull()
  })

  it('threshold 0 turns only the idle rule off; Done still hides', () => {
    const opts = { now: NOW, hideFinishedAfterHours: 0 }
    expect(boardHideReason(card({ sessions: [session('idle', 500)] }), opts)).toBeNull()
    expect(boardHideReason(card({ inDone: true }), opts)).toBe('done')
  })

  it('never hides working, permission, stalled or pinned cards, even in Done', () => {
    const old = [session('idle', 100)]
    expect(boardHideReason(card({ inDone: true, sessions: [session('working', 100)] }), OPTS)).toBe(
      null
    )
    expect(
      boardHideReason(card({ inDone: true, sessions: [session('permission', 100)] }), OPTS)
    ).toBeNull()
    expect(
      boardHideReason(card({ inDone: true, flag: { kind: 'permission' }, sessions: old }), OPTS)
    ).toBeNull()
    expect(
      boardHideReason(
        card({ inDone: true, flag: { kind: 'stalled', minutes: 30 }, sessions: old }),
        OPTS
      )
    ).toBeNull()
    expect(boardHideReason(card({ inDone: true, pinned: true }), OPTS)).toBeNull()
    expect(boardHideReason(card({ pinned: true, sessions: old }), OPTS)).toBeNull()
  })

  it('keeps a mixed group with one working terminal', () => {
    const sessions = [session('idle', 100), session('working', 100), session('exited', 100)]
    expect(boardHideReason(card({ sessions }), OPTS)).toBeNull()
  })

  it('treats unknown terminals as possibly active for the idle rule', () => {
    expect(
      boardHideReason(card({ sessions: [session('idle', 100), session('unknown', 100)] }), OPTS)
    ).toBeNull()
  })

  it('does not hide by the idle rule when no activity time is known', () => {
    expect(boardHideReason(card({ sessions: [session('idle', null)] }), OPTS)).toBeNull()
    expect(boardHideReason(card({ sessions: [] }), OPTS)).toBeNull()
    // One known time is enough: the newest known one decides.
    expect(
      boardHideReason(card({ sessions: [session('idle', null), session('done', 30)] }), OPTS)
    ).toBe('idle')
  })

  it('keeps offline cards unless they are in Done', () => {
    const offline = { kind: 'offline' as const }
    expect(
      boardHideReason(card({ flag: offline, sessions: [session('idle', 100)] }), OPTS)
    ).toBeNull()
    expect(boardHideReason(card({ flag: offline, inDone: true }), OPTS)).toBe('done')
  })
})

describe('Herdr-only card override pinning', () => {
  const old = [session('idle', 100)]
  const herdrCard = (override: Parameters<typeof herdrCardPinned>[0], stage: string) =>
    card({ inDone: stage === 'done', pinned: herdrCardPinned(override), sessions: old })

  it('an override to Done is not pinned, so the Done rule hides the card', () => {
    expect(herdrCardPinned('done')).toBe(false)
    expect(boardHideReason(herdrCard('done', 'done'), OPTS)).toBe('done')
  })

  it('an override to any other stage stays pinned and is never hidden', () => {
    for (const stage of ['plan', 'build', 'review', 'needs-you'] as const) {
      expect(herdrCardPinned(stage)).toBe(true)
      expect(boardHideReason(herdrCard(stage, stage), OPTS)).toBeNull()
    }
    expect(herdrCardPinned(null)).toBe(false)
  })

  it('a Done override still never hides a working, permission or stalled card', () => {
    const pinned = herdrCardPinned('done')
    expect(
      boardHideReason(card({ inDone: true, pinned, sessions: [session('working', 100)] }), OPTS)
    ).toBeNull()
    expect(
      boardHideReason(
        card({ inDone: true, pinned, flag: { kind: 'permission' }, sessions: old }),
        OPTS
      )
    ).toBeNull()
    expect(
      boardHideReason(
        card({ inDone: true, pinned, flag: { kind: 'stalled', minutes: 30 }, sessions: old }),
        OPTS
      )
    ).toBeNull()
  })
})

describe('boardHideAfterHours / latestActivityAt', () => {
  it('falls back to 24 hours for a missing or invalid value', () => {
    expect(boardHideAfterHours(undefined)).toBe(24)
    expect(boardHideAfterHours(-1)).toBe(24)
    expect(boardHideAfterHours(Number.NaN)).toBe(24)
    expect(boardHideAfterHours(0)).toBe(0)
    expect(boardHideAfterHours(1.5)).toBe(1.5)
  })
  it('picks the newest known time', () => {
    expect(
      latestActivityAt([{ lastActivityAt: 5 }, { lastActivityAt: null }, { lastActivityAt: 9 }])
    ).toBe(9)
    expect(latestActivityAt([{ lastActivityAt: null }])).toBeNull()
  })
})

describe('filterBoardVisibleIds', () => {
  it('drops hidden identities, keeps the active one, and counts only visible ones', () => {
    const visibleIds = new Set(['h::a', 'h::b', 'h::c'])
    const out = filterBoardVisibleIds({
      visibleIds,
      hiddenIdentities: new Set(['h::a', 'h::b', 'h::filtered-out']),
      keepIdentity: 'h::b'
    })
    expect([...out.visibleIds]).toEqual(['h::b', 'h::c'])
    expect(out.hiddenCount).toBe(1)
  })
  it('returns the same set when nothing is hidden', () => {
    const visibleIds = new Set(['h::a'])
    const out = filterBoardVisibleIds({
      visibleIds,
      hiddenIdentities: new Set(),
      keepIdentity: null
    })
    expect(out.visibleIds).toBe(visibleIds)
    expect(out.hiddenCount).toBe(0)
  })
})

describe('Herdr-only cards and the toggle count', () => {
  const cards = [{ key: 'mayou/a' }, { key: 'mayou/b' }]
  const hidden = { worktreeIds: ['w1'], herdrKeys: ['mayou/a'] }
  it('filters hidden Herdr cards unless showing all', () => {
    expect(visibleHerdrCards(cards, hidden, false)).toEqual([{ key: 'mayou/b' }])
    expect(visibleHerdrCards(cards, hidden, true)).toBe(cards)
    expect(visibleHerdrCards(cards, NO_HIDDEN_CARDS, false)).toBe(cards)
  })
  it('counts worktree and Herdr-only cards, zero while task-stages is off', () => {
    expect(hiddenCardCount({ enabled: true, hidden, hiddenWorktreeCount: 3 })).toBe(4)
    expect(hiddenCardCount({ enabled: false, hidden, hiddenWorktreeCount: 3 })).toBe(0)
  })
  it('compares hidden sets by value', () => {
    expect(sameHiddenCards(hidden, { worktreeIds: ['w1'], herdrKeys: ['mayou/a'] })).toBe(true)
    expect(sameHiddenCards(hidden, NO_HIDDEN_CARDS)).toBe(false)
  })
})

describe('show-all persistence', () => {
  function memoryStorage() {
    const data = new Map<string, string>()
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v)
    }
  }
  it('is stored per Orca profile and defaults to hiding', () => {
    const storage = memoryStorage()
    expect(readShowHidden(storage, 'p1')).toBe(false)
    writeShowHidden(storage, 'p1', true)
    expect(readShowHidden(storage, 'p1')).toBe(true)
    expect(readShowHidden(storage, 'p2')).toBe(false)
    expect(readShowHidden(storage, null)).toBe(false)
    expect(storage.data.has(showHiddenStorageKey('p1'))).toBe(true)
    writeShowHidden(storage, 'p1', false)
    expect(readShowHidden(storage, 'p1')).toBe(false)
  })
  it('survives a storage that throws or is missing', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      }
    }
    expect(readShowHidden(broken, 'p1')).toBe(false)
    expect(() => writeShowHidden(broken, 'p1', true)).not.toThrow()
    expect(readShowHidden(null, 'p1')).toBe(false)
  })
})
