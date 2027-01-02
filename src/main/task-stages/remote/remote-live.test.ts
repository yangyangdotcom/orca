import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import { REPORT_FRESH_MS, RemoteLiveBoard } from './remote-live'

const live = (state: StoreSessionLive['state'], stateSince = 1): StoreSessionLive => ({
  state,
  activity: null,
  stateSince,
  lastMessage: null
})

describe('RemoteLiveBoard (central side of satellite reports)', () => {
  let clock: number
  let changes: number
  let board: RemoteLiveBoard

  beforeEach(() => {
    vi.useFakeTimers()
    clock = 1_000_000
    changes = 0
    board = new RemoteLiveBoard(
      () => clock,
      () => (changes += 1)
    )
  })

  afterEach(() => {
    board.dispose()
    vi.useRealTimers()
  })

  it('asks for a publish when a machine is first seen and whenever its sessions change', () => {
    board.report('macbook', [])
    expect(changes).toBe(1)
    expect(board.machines()).toEqual([
      { machine: 'macbook', lastSeenAt: clock, sessions: 0, online: true }
    ])
    clock += 5_000
    board.report('macbook', [])
    expect(changes).toBe(1)
    clock += 5_000
    board.report('macbook', [{ id: 'DIT-56-s1', live: live('starting') }])
    expect(changes).toBe(2)
    expect(board.live('dit-56-s1')).toEqual(live('starting'))
    clock += 5_000
    board.report('macbook', [{ id: 'DIT-56-s1', live: live('trust', 2) }])
    expect(changes).toBe(3)
    expect(board.machines()[0]).toMatchObject({ sessions: 1, online: true })
    // The same report every poll: nothing to publish.
    clock += 5_000
    board.report('macbook', [{ id: 'DIT-56-s1', live: live('trust', 2) }])
    expect(changes).toBe(3)
    // The session ends: it leaves the report and the count.
    board.report('macbook', [])
    expect(changes).toBe(4)
    expect(board.live('DIT-56-s1')).toBeNull()
    expect(board.machines()[0]!.sessions).toBe(0)
  })

  it('publishes again when a silent machine turns offline, and when it is back', () => {
    board.report('mac-mini', [{ id: 'ZHY-1-s1', live: live('working') }])
    expect(changes).toBe(1)
    clock += REPORT_FRESH_MS + 1_000
    vi.advanceTimersByTime(REPORT_FRESH_MS + 1_000)
    expect(changes).toBe(2)
    expect(board.machines()[0]).toMatchObject({ machine: 'mac-mini', online: false })
    expect(board.live('ZHY-1-s1')).toMatchObject({
      state: 'offline',
      activity: 'mac-mini offline; last working'
    })
    // Back with the same session and state: still a change (offline → online).
    board.report('mac-mini', [{ id: 'ZHY-1-s1', live: live('working') }])
    expect(changes).toBe(3)
    expect(board.machines()[0]!.online).toBe(true)
  })

  it('keeps one offline timer per machine, re-armed by every report, and stops them on dispose', () => {
    board.report('macbook', [])
    for (let i = 0; i < 10; i += 1) {
      clock += 5_000
      vi.advanceTimersByTime(5_000)
      board.report('macbook', [])
    }
    expect(changes).toBe(1)
    expect(vi.getTimerCount()).toBe(1)
    board.dispose()
    expect(vi.getTimerCount()).toBe(0)
  })
})
