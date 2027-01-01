import { STORE_LIMITS, TaskStoreError } from '#shared/task-stages/task-store/task-store-types'
import { KEY, ROLE, SCREEN_LINES, invalid } from './borca-session-errors'
import type { Track } from './borca-session-tracker'
import type { BorcaTerminalPort, PortRow } from './borca-terminal-port'
import type { StartSessionInput } from './borca-session-types'

/** Small checks of the session runtime (docs/borca-terminals-pilot.md), kept out of its file. */

export function checkStartInput(input: StartSessionInput): void {
  if (!KEY.test(input.key)) {
    throw invalid('key must be 1–128 letters, digits or ._:@- (start with a letter or digit)')
  }
  if (!ROLE.test(input.role)) {
    throw invalid('role must be lower-case letters, digits or -, e.g. client, server, review')
  }
  if (input.prompt !== null && input.prompt.length > STORE_LIMITS.sendText) {
    throw new TaskStoreError(
      'too-large',
      `the prompt is longer than ${STORE_LIMITS.sendText} characters`
    )
  }
}

/** Read once after sending: did Claude pick it up (a new state, or the text on screen)? */
export async function deliveryObserved(
  port: BorcaTerminalPort,
  track: Track,
  text: string,
  before: PortRow | null
): Promise<boolean> {
  const probe = text.trim().split('\n')[0]!.slice(0, 40)
  try {
    const after = await port.readScreen(track.handle, SCREEN_LINES)
    const rowAfter = track.paneKey ? port.agentRow(track.paneKey) : null
    return (
      (rowAfter !== null && rowAfter.stateStartedAt > (before?.stateStartedAt ?? 0)) ||
      (probe !== '' && after.text.includes(probe))
    )
  } catch {
    return false
  }
}
