import type { TaskStageSession } from '../../shared/task-stages/task-stages-types'
import type { HerdrTerminalDetail } from './herdr-commands'

/** Borca live board: an event-triggered re-poll waits this long so a burst becomes one poll. */
export const LIVE_POLL_DEBOUNCE_MS = 250
/** Event-triggered polls start at most this often, however busy the mesh is. */
export const LIVE_POLL_MIN_GAP_MS = 1_000

/** Live sub-progress for a Herdr session (docs/borca-live-board.md); fields absent when unknown. */
export function liveSessionFields(
  read: Pick<HerdrTerminalDetail, 'statusMsg' | 'statusMs' | 'turn' | 'live'>
): Pick<TaskStageSession, 'activity' | 'stateSince' | 'turns'> {
  return {
    ...(read.live && read.statusMsg ? { activity: read.statusMsg } : {}),
    ...(read.statusMs !== null ? { stateSince: read.statusMs } : {}),
    ...(typeof read.turn === 'number' ? { turns: read.turn } : {})
  }
}

/** A closed tab's session: exited, and no longer doing what it last said. */
export function exitedSession({
  activity: _activity,
  ...session
}: TaskStageSession): TaskStageSession {
  return { ...session, state: 'exited' }
}

/**
 * Turns a burst of Herdr events into one poll LIVE_POLL_DEBOUNCE_MS after the first of them
 * (later if the previous event poll started under LIVE_POLL_MIN_GAP_MS ago). A request that lands
 * while that poll runs queues exactly one more, so the last change is always read after it
 * happened. `poll` is expected to wait for any regular poll in flight.
 */
export class LivePollCoalescer {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private again = false
  private disposed = false
  private lastStartAt = Number.NEGATIVE_INFINITY

  constructor(
    private readonly poll: () => Promise<void>,
    private readonly options: { debounceMs?: number; minGapMs?: number; now?: () => number } = {}
  ) {}

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  request(): void {
    if (this.disposed) {
      return
    }
    if (this.running) {
      this.again = true
      return
    }
    if (this.timer) {
      return
    }
    const debounce = this.options.debounceMs ?? LIVE_POLL_DEBOUNCE_MS
    const gap = this.options.minGapMs ?? LIVE_POLL_MIN_GAP_MS
    const delay = Math.max(debounce, this.lastStartAt + gap - this.now())
    this.timer = setTimeout(() => this.fire(), delay)
  }

  /** True while a request is waiting or its poll runs. */
  get pending(): boolean {
    return this.timer !== null || this.running
  }

  /** Drops a waiting request; a poll already running finishes but queues nothing more. */
  cancel(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.again = false
  }

  dispose(): void {
    this.disposed = true
    this.cancel()
  }

  private fire(): void {
    this.timer = null
    this.running = true
    this.lastStartAt = this.now()
    void this.poll()
      .catch(() => {})
      .finally(() => {
        this.running = false
        if (this.again) {
          this.again = false
          this.request()
        }
      })
  }
}
