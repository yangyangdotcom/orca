import type { HerdrTabSummary, SessionRole, SessionState, TaskFlag } from '../task-stages-types'
import type { StoreBoardTask } from '../task-store/task-store-board'
import type { BorcaSessionLiveState } from './borca-session-gate'

/**
 * Borca-managed sessions as rows of a store card, beside its Herdr tabs (docs/borca-terminals-
 * pilot.md, "Board"). The row keeps Borca's exact state for its pill; the coarse SessionState
 * drives the card's shared logic (needs-you, working, hide rules) like a Herdr tab's would.
 */

export const BORCA_TAB_PREFIX = 'borca:'

/** The card's live line while Claude asks whether to trust the folder. */
export const TRUST_ACTIVITY = 'Trust prompt: Ben answers it'

export function isBorcaTab(tab: Pick<HerdrTabSummary, 'terminal'>): boolean {
  return tab.terminal.startsWith(BORCA_TAB_PREFIX)
}

export function sessionStateOfBorca(state: BorcaSessionLiveState): SessionState {
  switch (state) {
    case 'working':
    case 'starting':
      return 'working'
    case 'idle':
      return 'idle'
    case 'trust':
    case 'permission':
    case 'question':
    case 'usage-limit':
    case 'account':
    case 'error':
      return 'permission'
    case 'shell':
    case 'exited':
      return 'exited'
    case 'unknown':
    case 'offline':
      return 'unknown'
  }
}

/** plan and review keep their role; client, server, shell and the rest build. */
function roleOf(role: string): SessionRole {
  return role === 'plan' || role === 'planner'
    ? 'plan'
    : role.startsWith('review')
      ? 'review'
      : 'build'
}

export function borcaSessionTabs(task: Pick<StoreBoardTask, 'sessions'>): HerdrTabSummary[] {
  return (task.sessions ?? []).map((s) => ({
    terminal: `${BORCA_TAB_PREFIX}${s.id}`,
    tab: s.title,
    role: roleOf(s.role),
    state: sessionStateOfBorca(s.live.state),
    ...(s.live.lastMessage ? { lastMessage: s.live.lastMessage.slice(0, 500) } : {}),
    ...(s.live.state === 'trust'
      ? { activity: TRUST_ACTIVITY }
      : s.live.activity
        ? { activity: s.live.activity.slice(0, 200) }
        : {}),
    ...(s.live.stateSince !== null ? { stateSince: s.live.stateSince } : {}),
    borca: { session: s.id, state: s.live.state, ...(s.machine ? { machine: s.machine } : {}) }
  }))
}

/**
 * The card flag a store task's Borca sessions raise: any session blocked on Ben (a prompt, the
 * trust dialog, a usage limit, an account or error screen) is a `permission` flag, so the card and
 * its lane read Needs you on the desktop and the phone alike. When every blocked session is on
 * Claude's folder-trust dialog the flag says so, and the badge reads "Trust folder?".
 */
export function borcaSessionsFlag(
  sessions: readonly { live: { state: BorcaSessionLiveState } }[] | undefined
): TaskFlag {
  const blocked = (sessions ?? []).filter((s) => sessionStateOfBorca(s.live.state) === 'permission')
  if (blocked.length === 0) {
    return null
  }
  return blocked.every((s) => s.live.state === 'trust')
    ? { kind: 'permission', trust: true }
    : { kind: 'permission' }
}

/**
 * The state word of a card's live line: Borca's exact `trust` for a session on the folder-trust
 * prompt (its coarse state is `permission`), else the coarse state as before.
 */
export function liveStateWord(
  tabs: readonly Pick<HerdrTabSummary, 'tab' | 'borca'>[],
  progress: { tab: string | null; state: SessionState | null }
): string | null {
  const tab = progress.tab === null ? undefined : tabs.find((t) => t.tab === progress.tab)
  return tab?.borca?.state === 'trust' ? 'trust' : progress.state
}
