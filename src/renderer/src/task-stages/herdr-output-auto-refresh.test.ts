import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startOutputAutoRefresh, type VisibilitySource } from './herdr-output-auto-refresh'

function fakeVisibility(hidden = false) {
  let isHidden = hidden
  const listeners = new Set<() => void>()
  const source: VisibilitySource = {
    hidden: () => isHidden,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
  return {
    source,
    set(value: boolean) {
      isHidden = value
      for (const l of listeners) {
        l()
      }
    },
    listeners
  }
}

describe('startOutputAutoRefresh', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('refreshes every 2.5 s while visible', async () => {
    const refresh = vi.fn(async () => {})
    const stop = startOutputAutoRefresh({ refresh, visibility: fakeVisibility().source })
    await vi.advanceTimersByTimeAsync(2_499)
    expect(refresh).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(refresh).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(refresh).toHaveBeenCalledTimes(3)
    stop()
  })

  it('never overlaps: the next read waits for the previous one', async () => {
    let resolve: () => void = () => {}
    const refresh = vi.fn(() => new Promise<void>((r) => (resolve = r)))
    const stop = startOutputAutoRefresh({ refresh, visibility: fakeVisibility().source })
    await vi.advanceTimersByTimeAsync(2_500)
    await vi.advanceTimersByTimeAsync(20_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    resolve()
    await vi.advanceTimersByTimeAsync(2_500)
    expect(refresh).toHaveBeenCalledTimes(2)
    stop()
  })

  it('pauses while hidden and reads at once when visible again', async () => {
    const refresh = vi.fn(async () => {})
    const vis = fakeVisibility()
    const stop = startOutputAutoRefresh({ refresh, visibility: vis.source })
    vis.set(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(refresh).not.toHaveBeenCalled()
    vis.set(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(refresh).toHaveBeenCalledTimes(1)
    stop()
  })

  it('starts paused in a hidden window', async () => {
    const refresh = vi.fn(async () => {})
    const stop = startOutputAutoRefresh({ refresh, visibility: fakeVisibility(true).source })
    await vi.advanceTimersByTimeAsync(30_000)
    expect(refresh).not.toHaveBeenCalled()
    stop()
  })

  it('stops for good on collapse or unmount', async () => {
    const refresh = vi.fn(async () => {})
    const vis = fakeVisibility()
    const stop = startOutputAutoRefresh({ refresh, visibility: vis.source })
    stop()
    expect(vis.listeners.size).toBe(0)
    vis.set(false)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(refresh).not.toHaveBeenCalled()
  })
})
