import type {
  HerdrInputResult,
  HerdrPermissionDecision,
  HerdrSendInputOptions,
  SessionState
} from '../../shared/task-stages/task-stages-types'
import { compilePermissionPatterns, type CommandRunner } from './herdr-bridge'
import {
  assertSafeHerdrInvocation,
  hcReadInvocation,
  HERDR_COMMAND_TIMEOUT_MS,
  isHerdrTerminalId,
  type HerdrCommandSettings
} from './herdr-commands'
import {
  assertHerdrInputInvocation,
  hcPermissionKeysInvocation,
  hcSendInvocation,
  HERDR_INPUT_LOCAL_ONLY_ERROR,
  HERDR_INPUT_TIMEOUT_MS,
  isHerdrPermissionDecision,
  screenOffersPermissionDecision,
  validateHerdrReplyText
} from './herdr-input-commands'
import { screenShowsPermissionPrompt, screenTail } from './herdr-permission-screen'
import type { TaskStagesConfig } from './task-stages-config'

/** What the user-clicked input actions need from TaskStagesService. */
export type HerdrInputDeps = {
  /** Null when the feature or the bridge is off (reloads the config first). */
  settings: () => Promise<HerdrCommandSettings | null>
  herdrConfig: () => TaskStagesConfig['herdr']
  /** State of a terminal in the latest successful poll; undefined = not a known tab. */
  knownState: (terminal: string) => SessionState | undefined
  run: CommandRunner
  /** Called after typing succeeded, so the state pill catches up soon. */
  afterInput: () => void
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 300)
}

/** hc exit codes (hc manual): 9 blocked, 10 status_mismatch, 11 finished. */
export function herdrInputErrorMessage(error: unknown): string {
  switch ((error as { code?: unknown } | null)?.code) {
    case 9:
      return 'the tab is waiting on a dialog: answer it first'
    case 10:
      return 'the tab changed status before the text was typed'
    case 11:
      return 'the tab has finished'
    default:
      return errorMessage(error)
  }
}

/**
 * Gate shared by both actions: feature and bridge on, Herdr local, and the terminal seen in the
 * latest successful poll, so the renderer cannot aim at an arbitrary terminal.
 */
async function inputTarget(
  deps: HerdrInputDeps,
  terminal: unknown
): Promise<
  { ok: true; settings: HerdrCommandSettings; state: SessionState } | { ok: false; error: string }
> {
  if (typeof terminal !== 'string' || !isHerdrTerminalId(terminal)) {
    return { ok: false, error: 'invalid terminal id' }
  }
  const settings = await deps.settings()
  if (!settings) {
    return { ok: false, error: 'Herdr bridge is disabled' }
  }
  if (settings.commandPrefix.length > 0) {
    return { ok: false, error: HERDR_INPUT_LOCAL_ONLY_ERROR }
  }
  const state = deps.knownState(terminal)
  if (state === undefined) {
    return { ok: false, error: 'not a Herdr tab from the latest poll' }
  }
  return { ok: true, settings, state }
}

/** Pastes one line into a known tab and presses Enter (`hc send`, never --force). */
export async function sendHerdrInput(
  deps: HerdrInputDeps,
  terminal: string,
  text: string,
  options: HerdrSendInputOptions = {}
): Promise<HerdrInputResult> {
  if (options.submit === false) {
    return { ok: false, error: 'unsubmitted input is not supported' }
  }
  const valid = validateHerdrReplyText(text)
  if (!valid.ok) {
    return { ok: false, error: valid.error }
  }
  try {
    const target = await inputTarget(deps, terminal)
    if (!target.ok) {
      return target
    }
    const invocation = hcSendInvocation(target.settings, terminal, valid.text)
    assertHerdrInputInvocation(target.settings, invocation)
    await deps.run(invocation, HERDR_INPUT_TIMEOUT_MS)
    deps.afterInput()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: herdrInputErrorMessage(error) }
  }
}

/**
 * Answers a permission dialog with `hc keys`. Only for a tab whose last polled state is
 * `permission` and whose screen, read again right now, still shows the dialog.
 */
export async function respondHerdrPermission(
  deps: HerdrInputDeps,
  terminal: string,
  decision: HerdrPermissionDecision
): Promise<HerdrInputResult> {
  if (!isHerdrPermissionDecision(decision)) {
    return { ok: false, error: 'invalid permission decision' }
  }
  try {
    const target = await inputTarget(deps, terminal)
    if (!target.ok) {
      return target
    }
    if (target.state !== 'permission') {
      return { ok: false, error: 'the tab is not waiting for permission' }
    }
    const { settings } = target
    const herdr = deps.herdrConfig()
    const read = hcReadInvocation(settings, terminal, herdr.screenLines)
    assertSafeHerdrInvocation(settings, read)
    const screen = await deps.run(read, HERDR_COMMAND_TIMEOUT_MS)
    if (!screenShowsPermissionPrompt(screen, compilePermissionPatterns(herdr.permissionPatterns))) {
      return { ok: false, error: 'the permission prompt is no longer showing' }
    }
    if (!screenOffersPermissionDecision(screenTail(screen), decision)) {
      return { ok: false, error: 'this prompt has no "Yes, don\'t ask again" option' }
    }
    const keys = hcPermissionKeysInvocation(settings, terminal, decision)
    assertHerdrInputInvocation(settings, keys)
    await deps.run(keys, HERDR_INPUT_TIMEOUT_MS)
    deps.afterInput()
    return { ok: true }
  } catch (error) {
    return { ok: false, error: herdrInputErrorMessage(error) }
  }
}
