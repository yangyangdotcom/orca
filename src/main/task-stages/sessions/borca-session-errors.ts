import { realpath, stat } from 'node:fs/promises'
import type { BorcaSessionLiveState } from '#shared/task-stages/sessions/borca-session-gate'
import type { SessionPolicyRefusal } from '#shared/task-stages/sessions/borca-session-policy'
import { TaskStoreError } from '#shared/task-stages/task-store/task-store-types'

/** Errors and small constants of Borca sessions; every one names what the bot should do next. */

export const ROLE = /^[a-z][a-z0-9-]{0,31}$/
export const KEY = /^[A-Za-z0-9][A-Za-z0-9._:@-]{0,127}$/
export const SCREEN_LINES = 60
/** A bot send counts as landed once Claude reports any new state; else it expires after this. */
export const PENDING_SEND_MS = 2 * 60_000
export const MAX_WAIT_SLICE_MS = 50_000

export const HERDR_HINT =
  'Nothing was started. Use Herdr as today: open a tab with herdr-app in your space ' +
  '(name it <task-id>-<bot>-<slug>-<role>), drive it with hc, then record it with ' +
  '`orca borca-task link <task> --machine … --space … --terminal …`.'

export function unavailable(message: string): TaskStoreError {
  return new TaskStoreError('unavailable', `${message}. ${HERDR_HINT}`, { backend: 'borca' })
}

export function refusal(r: SessionPolicyRefusal): TaskStoreError {
  return new TaskStoreError('forbidden', r.message, { reason: r.code })
}

export function invalid(message: string): TaskStoreError {
  return new TaskStoreError('invalid', message)
}

export const DEFAULT_FS = {
  realpath: (path: string) => realpath(path),
  isDirectory: async (path: string) => {
    try {
      return (await stat(path)).isDirectory()
    } catch {
      return false
    }
  }
}

export function refused(
  reason: string,
  state: BorcaSessionLiveState,
  message: string
): TaskStoreError {
  return new TaskStoreError('refused', `refused (${reason}): ${message}; nothing was typed`, {
    reason,
    state
  })
}
