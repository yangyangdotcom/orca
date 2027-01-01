import { useSyncExternalStore } from 'react'

/**
 * One shared one-second clock for the live board's "time in state" counters, so many cards
 * cost one interval. Ticks stop while no card listens or the window is hidden.
 */
const TICK_MS = 1_000
const listeners = new Set<() => void>()
let now = Date.now()
let timer: ReturnType<typeof setInterval> | null = null

function tick(): void {
  if (typeof document !== 'undefined' && document.hidden) {
    return
  }
  now = Date.now()
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (!timer) {
    now = Date.now()
    timer = setInterval(tick, TICK_MS)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer) {
      clearInterval(timer)
      timer = null
    }
  }
}

const getSnapshot = (): number => now

/** Date.now(), refreshed every second while `enabled`; a fixed value otherwise. */
export function useSecondClock(enabled: boolean): number {
  return useSyncExternalStore(enabled ? subscribe : noopSubscribe, getSnapshot, getSnapshot)
}

const noopSubscribe = (): (() => void) => () => {}
