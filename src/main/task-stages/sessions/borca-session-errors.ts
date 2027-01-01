import { realpath, stat } from 'node:fs/promises'
import type { BorcaSessionLiveState } from '#shared/task-stages/sessions/borca-session-gate'
import type { SessionPolicyRefusal } from '#shared/task-stages/sessions/borca-session-policy'
import { errorMessage } from '#shared/errors/error-message'
import { TaskStoreError } from '#shared/task-stages/task-store/task-store-types'
import { PortNotStartedError } from './borca-terminal-port'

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

/**
 * A start whose terminal may exist although Borca could not confirm it. Never says "nothing was
 * started" and never points at Herdr: a Herdr tab now could run a second Claude on the task.
 */
export function startOutcomeUnknown(
  message: string,
  session: { id: string; task: string; title: string }
): TaskStoreError {
  return new TaskStoreError(
    'outcome-unknown',
    `the Borca terminal for session ${session.id} failed while starting (${message}); it may or may ` +
      `not be running (title ${session.title}). The session is recorded as failed. Do NOT open a ` +
      `Herdr tab for it and do not retry with a new --key: tell Ben, who can look for that terminal ` +
      `in Borca and close it. \`orca borca-task session list --task ${session.task} --all\` shows the record.`,
    { backend: 'borca', outcome: 'unknown', session: session.id, title: session.title }
  )
}

/**
 * What a failed `port.create` means. Only PortNotStartedError proves no terminal exists (Herdr
 * fallback); any other error may come after Orca created one, so the outcome is unknown.
 */
export function createFailure(
  error: unknown,
  session: { id: string; task: string; title: string }
): { closeReason: string; error: TaskStoreError } {
  const message = errorMessage(error).slice(0, 300)
  if (error instanceof PortNotStartedError) {
    return {
      closeReason: `terminal did not start: ${message}`,
      error: unavailable(
        `the Borca terminal did not start (${message}); session ${session.id} is recorded as failed`
      )
    }
  }
  return {
    closeReason: `terminal start failed, outcome unknown (a terminal may remain): ${message}`,
    error: startOutcomeUnknown(message, session)
  }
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

/**
 * A send that typed something (or may have) before it failed. Never "nothing was typed": a second
 * send would stack on it, so it is outcome-unknown (CLI exit 10: read the session first).
 * - `maybe-typed` / `typed`: Enter was not pressed; the text may sit unsent in Claude's input box.
 * - `entered`: Enter was pressed, but Orca did not see Claude take the text.
 */
export function sendNotSubmitted(
  session: string,
  outcome: 'maybe-typed' | 'typed' | 'entered',
  why: string,
  state: BorcaSessionLiveState
): TaskStoreError {
  const what =
    outcome === 'entered'
      ? `the text was typed into Claude's input box of session ${session} and Enter was pressed, ` +
        `but Orca did not see Claude take it (${why})`
      : `the text ${outcome === 'typed' ? 'was' : 'may have been'} typed into Claude's input box ` +
        `of session ${session}, but Enter was not pressed (${why})`
  return new TaskStoreError(
    'outcome-unknown',
    `${what}. Do not send it again: run \`orca borca-task session read ${session}\` to see ` +
      `whether it arrived or sits there unsent; if it sits there, tell Ben (he can press Enter or ` +
      `clear it).`,
    {
      operation: 'send',
      reason: outcome === 'entered' ? 'not-confirmed' : 'not-submitted',
      typed: outcome === 'maybe-typed' ? 'maybe' : true,
      entered: outcome === 'entered',
      session,
      state
    }
  )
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

/** This Borca's machine name for sessions: sessions.machine, else bots.localMachine / host name. */
export function localSessionMachine(config: {
  sessions: { machine: string | null }
  localMachine: string | null
}): string | null {
  return config.sessions.machine ?? config.localMachine
}

/**
 * The session's terminal runs on another machine (a satellite's session seen on the central
 * store, or the other way round). Unknown local machine = treat every session as local, as before.
 */
export function runsElsewhere(
  config: Parameters<typeof localSessionMachine>[0],
  session: { machine: string }
): boolean {
  const local = localSessionMachine(config)
  return Boolean(local && session.machine && session.machine.toLowerCase() !== local)
}

/** read/send/wait/close on a session whose terminal another machine's Borca owns. */
export function wrongMachine(session: { id: string; machine: string }): TaskStoreError {
  return new TaskStoreError(
    'wrong-machine',
    `session ${session.id} runs on ${session.machine}; nothing was done here. Run the same ` +
      `\`orca borca-task session …\` command on ${session.machine} (its Borca owns the terminal).`,
    { machine: session.machine, session: session.id }
  )
}
