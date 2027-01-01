/**
 * Borca live board: re-reads an expanded Herdr card's "Last output" every few seconds while the
 * window is visible. Reads never overlap: the next one is scheduled after the previous settles.
 * Hidden windows schedule nothing; becoming visible reads at once.
 */
export const HERDR_OUTPUT_REFRESH_MS = 2_500

export type VisibilitySource = {
  hidden: () => boolean
  /** Calls back on every visibility change; returns the unsubscribe. */
  subscribe: (listener: () => void) => () => void
}

export function documentVisibility(doc: Document = document): VisibilitySource {
  return {
    hidden: () => doc.hidden,
    subscribe: (listener) => {
      doc.addEventListener('visibilitychange', listener)
      return () => doc.removeEventListener('visibilitychange', listener)
    }
  }
}

export function startOutputAutoRefresh(options: {
  refresh: () => Promise<void>
  visibility: VisibilitySource
  intervalMs?: number
}): () => void {
  const intervalMs = options.intervalMs ?? HERDR_OUTPUT_REFRESH_MS
  let stopped = false
  let inFlight = false
  let timer: ReturnType<typeof setTimeout> | null = null

  const schedule = (): void => {
    if (!stopped && !timer && !inFlight && !options.visibility.hidden()) {
      timer = setTimeout(tick, intervalMs)
    }
  }
  const tick = (): void => {
    timer = null
    if (stopped || inFlight || options.visibility.hidden()) {
      return
    }
    inFlight = true
    void options
      .refresh()
      .catch(() => {})
      .finally(() => {
        inFlight = false
        schedule()
      })
  }
  const unsubscribe = options.visibility.subscribe(() => {
    if (options.visibility.hidden()) {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
    } else if (!timer && !inFlight) {
      tick()
    }
  })
  schedule()
  return () => {
    stopped = true
    unsubscribe()
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }
}
