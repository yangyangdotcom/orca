import type { BorcaSessionLiveState } from '#shared/task-stages/sessions/borca-session-gate'
import type { BorcaPingReason } from '#shared/task-stages/sessions/borca-session-ping'
import type { PortRow } from './borca-terminal-port'

/**
 * Which live-state change of a Borca session pings its bot (docs/borca-terminals-pilot.md,
 * "Pings"): a finished turn, a prompt or question, an error or usage limit, an exit. A close that
 * Borca itself did is not an exit ping, and a session boundary (start, resume, clear) is no turn.
 */
export function pingReasonFor(
  from: BorcaSessionLiveState,
  to: BorcaSessionLiveState,
  row: PortRow | null,
  closing: boolean
): BorcaPingReason | null {
  let reason: BorcaPingReason | null = null
  if (to === 'idle' && from === 'working' && !row?.sessionBoundary) {
    reason = 'turn-finished'
  } else if (to === 'permission' || to === 'question' || to === 'trust') {
    reason = 'needs-input'
  } else if (to === 'usage-limit' || to === 'account' || to === 'error') {
    reason = 'errored'
  } else if ((to === 'shell' || to === 'exited') && from !== 'shell' && from !== 'exited') {
    reason = closing ? null : 'exited'
  }
  return reason
}

/** The ping's `notification` text (what the Herdr hook put there for a Notification). */
export function pingNotification(to: BorcaSessionLiveState, row: PortRow | null): string {
  return to === 'trust'
    ? 'Claude asks whether to trust this folder; tell Ben (bots must not answer it)'
    : to === 'permission'
      ? `Claude needs your permission${row?.toolName ? ` to use ${row.toolName}` : ''}`
      : to === 'question'
        ? 'Claude is asking a question'
        : to === 'usage-limit'
          ? 'Claude hit a usage limit'
          : to === 'account'
            ? 'Claude shows a login or account screen'
            : to === 'error'
              ? 'The last turn ended in an error'
              : to === 'shell' || to === 'exited'
                ? 'The Claude session exited'
                : ''
}
