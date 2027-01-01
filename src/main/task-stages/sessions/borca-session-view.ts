import {
  blockedReasonOf,
  type BorcaSessionLiveState
} from '#shared/task-stages/sessions/borca-session-gate'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import type { FoundSession } from '#shared/task-stages/task-store/task-store-sessions'
import type { SessionView } from './borca-session-types'

/** A session as the API and the CLI return it (docs/borca-terminals-pilot.md, "HTTP API"). */

export type BlockedField = { reason: 'trust'; message: string }

/** `blocked` on get/read/wait replies: the folder-trust prompt, which only Ben answers. */
export function blockedField(state: BorcaSessionLiveState): { blocked?: BlockedField } {
  const blocked = blockedReasonOf(state)
  return blocked ? { blocked } : {}
}

/** Live state when this process has none: from the record alone. */
export function recordedLive(status: FoundSession['session']['status']): StoreSessionLive {
  return status === 'closed' || status === 'failed'
    ? { state: 'exited', activity: null, stateSince: null, lastMessage: null }
    : {
        state: status === 'starting' ? 'starting' : 'unknown',
        activity: null,
        stateSince: null,
        lastMessage: null
      }
}

export function sessionView(
  project: string,
  found: FoundSession,
  tracked: StoreSessionLive | null
): SessionView {
  const { task, session } = found
  const live = tracked ?? recordedLive(session.status)
  return {
    id: session.id,
    task: task.id,
    project,
    backend: 'borca',
    bot: session.bot,
    title: session.title,
    role: session.role,
    machine: session.machine,
    cwd: session.cwd,
    model: session.model,
    account: session.account,
    status: session.status,
    terminal: session.terminal,
    claudeSessionId: session.claudeSessionId,
    startedAt: session.startedAt,
    closedAt: session.closedAt,
    closeReason: session.closeReason,
    live,
    ...blockedField(live.state),
    ...(session.folderTrust ? { folderTrust: session.folderTrust } : {})
  }
}
