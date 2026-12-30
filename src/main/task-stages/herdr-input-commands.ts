/**
 * The only commands that type into a Herdr terminal. They run solely from a click on a Borca
 * card (never from polling), and only in these exact shapes:
 *
 *   hc send <terminal> <text>   reply / nudge (hc pastes the text, then presses Enter)
 *   hc keys <terminal> <key>    answer a permission dialog: 1, 2 or esc
 *
 * `--force` is never passed, so `hc send` keeps refusing a blocked terminal (exit 9) and a
 * permission decision can only be made with `hc keys` after main checked the dialog is showing.
 * Polling keeps assertReadOnlyHerdrInvocation and other clicks assertSafeHerdrInvocation; both
 * still refuse send/keys.
 */
import type { HerdrPermissionDecision } from '../../shared/task-stages/task-stages-types'
import {
  isHerdrTerminalId,
  type HerdrCommandSettings,
  type HerdrInvocation
} from './herdr-commands'

export type { HerdrPermissionDecision }

export const HERDR_REPLY_MAX_CHARS = 2000
/** hc send may wait for the program to settle before pasting; longer than the 5 s poll timeout. */
export const HERDR_INPUT_TIMEOUT_MS = 15_000

export const HERDR_PERMISSION_DECISIONS: readonly HerdrPermissionDecision[] = [
  'allow',
  'allow-session',
  'deny'
]

export const HERDR_INPUT_LOCAL_ONLY_ERROR =
  'reply from Borca is only supported when Herdr runs locally (herdr.commandPrefix is set)'

export function isHerdrPermissionDecision(value: unknown): value is HerdrPermissionDecision {
  return (
    typeof value === 'string' && (HERDR_PERMISSION_DECISIONS as readonly string[]).includes(value)
  )
}

/**
 * Claude Code permission dialogs are numbered menus ("1. Yes", "2. Yes, allow … during this
 * session" / "Yes, and don't ask again …", "3. No"); a digit picks that option and Esc cancels,
 * which denies. Keep the mapping here so a different dialog layout is a one-line change.
 */
export function permissionDecisionKeys(decision: HerdrPermissionDecision): string[] {
  switch (decision) {
    case 'allow':
      return ['1']
    case 'allow-session':
      return ['2']
    case 'deny':
      return ['esc']
  }
}

const ALLOWED_KEYS = new Set(HERDR_PERMISSION_DECISIONS.flatMap(permissionDecisionKeys))

/** "2" only means "always" when option 2 is a Yes; on a two-option dialog it would be "No". */
const SECOND_OPTION_IS_YES = /^\s*❯?\s*2\.\s*Yes/im

export function screenOffersPermissionDecision(
  screenTail: string,
  decision: HerdrPermissionDecision
): boolean {
  return decision !== 'allow-session' || SECOND_OPTION_IS_YES.test(screenTail)
}

// Why: C0/C1 controls, DEL and the Unicode line separators could add Enters or escape sequences.
// oxlint-disable-next-line no-control-regex -- matching control characters is the point.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/

/** Returns the trimmed text to send, or an error saying why it is refused. */
export function validateHerdrReplyText(
  value: unknown
): { ok: true; text: string } | { ok: false; error: string } {
  if (typeof value !== 'string') {
    return { ok: false, error: 'reply must be text' }
  }
  const text = value.trim()
  if (text === '') {
    return { ok: false, error: 'reply is empty' }
  }
  if (text.length > HERDR_REPLY_MAX_CHARS) {
    return { ok: false, error: `reply is longer than ${HERDR_REPLY_MAX_CHARS} characters` }
  }
  if (CONTROL_CHARACTERS.test(text)) {
    return { ok: false, error: 'reply must be a single line without control characters' }
  }
  // Why: hc's help documents no `--` end-of-options marker for send, so a leading dash could be
  // parsed as an option (e.g. --force). Refuse it instead of relying on undocumented parsing.
  if (text.startsWith('-')) {
    return { ok: false, error: 'reply cannot start with "-"' }
  }
  return { ok: true, text }
}

function assertLocal(settings: HerdrCommandSettings): void {
  // Why: ssh re-joins argv and the remote shell re-parses it, so free text could inject commands.
  if (settings.commandPrefix.length > 0) {
    throw new Error(HERDR_INPUT_LOCAL_ONLY_ERROR)
  }
}

function assertTerminal(terminal: string): void {
  if (!isHerdrTerminalId(terminal)) {
    throw new Error(`refusing Herdr terminal id ${JSON.stringify(terminal)}`)
  }
}

export function hcSendInvocation(
  settings: HerdrCommandSettings,
  terminal: string,
  text: string
): HerdrInvocation {
  assertLocal(settings)
  assertTerminal(terminal)
  const valid = validateHerdrReplyText(text)
  if (!valid.ok) {
    throw new Error(valid.error)
  }
  // Text is one argv element for execFile; no shell ever sees it.
  return { command: settings.hc, args: ['send', terminal, valid.text] }
}

export function hcPermissionKeysInvocation(
  settings: HerdrCommandSettings,
  terminal: string,
  decision: HerdrPermissionDecision
): HerdrInvocation {
  assertLocal(settings)
  assertTerminal(terminal)
  if (!isHerdrPermissionDecision(decision)) {
    throw new Error(`refusing permission decision ${JSON.stringify(decision)}`)
  }
  return { command: settings.hc, args: ['keys', terminal, ...permissionDecisionKeys(decision)] }
}

/** Last check before spawning an input command: exactly the two shapes above, locally. */
export function assertHerdrInputInvocation(
  settings: HerdrCommandSettings,
  invocation: HerdrInvocation
): void {
  const { command, args } = invocation
  const [verb, terminal, payload, ...rest] = args
  const shapeOk =
    settings.commandPrefix.length === 0 &&
    command === settings.hc &&
    args.length === 3 &&
    rest.length === 0 &&
    isHerdrTerminalId(terminal ?? '') &&
    ((verb === 'send' && validateHerdrReplyText(payload).ok && payload === payload?.trim()) ||
      (verb === 'keys' && ALLOWED_KEYS.has(payload ?? '')))
  if (!shapeOk || args.includes('--force')) {
    throw new Error(`refusing Herdr input command: ${[command, verb, terminal].join(' ')}`)
  }
}

/** Generous: surrounding whitespace is trimmed before the reply length check. */
const MAX_REPLY_PAYLOAD = HERDR_REPLY_MAX_CHARS * 2

/** IPC shape check for taskStages:sendHerdrInput; the service validates text and terminal. */
export function parseSendHerdrInputArgs(
  terminal: unknown,
  text: unknown,
  options: unknown
): { terminal: string; text: string; submit: boolean } | { error: string } {
  if (typeof terminal !== 'string' || terminal === '' || terminal.length > 130) {
    return { error: 'invalid terminal id' }
  }
  if (typeof text !== 'string' || text.length > MAX_REPLY_PAYLOAD) {
    return { error: 'invalid reply text' }
  }
  if (options !== undefined && (options === null || typeof options !== 'object')) {
    return { error: 'invalid send options' }
  }
  const submit = (options as { submit?: unknown } | undefined)?.submit
  if (submit !== undefined && typeof submit !== 'boolean') {
    return { error: 'invalid send options' }
  }
  return { terminal, text, submit: submit ?? true }
}
