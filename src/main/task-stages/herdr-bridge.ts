import type { SessionState } from '../../shared/task-stages/task-stages-types'
import {
  assertReadOnlyHerdrInvocation,
  findHerdrSpaces,
  hcGetInvocation,
  hcReadInvocation,
  herdrAppLsInvocation,
  isIdlePlainShell,
  HERDR_COMMAND_TIMEOUT_MS,
  parseHcGet,
  parseHerdrAppLs,
  parseJsonDocuments,
  type HerdrCommandSettings,
  type HerdrInvocation,
  type HerdrTerminal,
  type HerdrTerminalDetail
} from './herdr-commands'
import {
  screenActivityHash,
  screenLastMessage,
  screenShowsPermissionPrompt,
  DEFAULT_PERMISSION_SCREEN_PATTERNS
} from './herdr-permission-screen'
import type { TaskStagesConfig } from './task-stages-config'

export { parseHcGet, parseHerdrAppLs }
export type { HerdrTerminal, HerdrTerminalDetail }

export type CommandRunner = (invocation: HerdrInvocation, timeoutMs: number) => Promise<string>

export type HerdrSessionRead = HerdrTerminal &
  HerdrTerminalDetail & {
    permission: boolean
    lastMessage?: string
    screenHash?: string
    /** `ls` marked its machine unreachable, or every `hc get` on that machine failed. */
    unreachable?: boolean
  }

/** Key of this computer in HerdrReadResult.machines (its Herdr machine is null). */
export const LOCAL_MACHINE_KEY = ''

export type HerdrReadOptions = {
  /** Working terminals' screens are read only when this says so (stall detection is slow-paced). */
  readWorkingScreen?: (terminal: string) => boolean
}

export type HerdrReadResult = {
  online: boolean
  /** Herdr answered but its JSON did not have the expected shape. */
  shapeMismatch: boolean
  terminals: HerdrSessionRead[]
  /**
   * Reachability per machine seen in the read (LOCAL_MACHINE_KEY = this computer). A machine is
   * unreachable when `ls` marks it so, or when every one of its terminals failed `hc get`.
   * One unreachable machine never turns `online` off or drops other machines' terminals.
   */
  machines: Record<string, boolean>
}

const DETAIL_CONCURRENCY = 4

/**
 * Herdr statuses: idle, working, done, blocked, error (hc manual). blocked = a person is
 * needed, so it is the permission flag. error keeps counting as working so it turns into a
 * stall after the threshold instead of looking finished.
 */
export function herdrStateToSessionState(
  state: string | null,
  permissionOnScreen: boolean
): SessionState {
  if (state === 'blocked' || permissionOnScreen) {
    return 'permission'
  }
  switch (state) {
    case 'working':
    case 'error':
      return 'working'
    case 'done':
      return 'done'
    case 'idle':
      return 'idle'
    default:
      return 'unknown'
  }
}

/** A polled terminal's session state; a finished terminal is exited. */
export function herdrReadSessionState(read: HerdrSessionRead): SessionState {
  return read.live ? herdrStateToSessionState(read.state, read.permission) : 'exited'
}

export const defaultCommandRunner: CommandRunner = defaultRunner

async function defaultRunner(invocation: HerdrInvocation, timeoutMs: number): Promise<string> {
  const { commandExecFileAsync } =
    await import('../git/command-runner/process-capture/command-exec-file')
  const { stdout } = await commandExecFileAsync(invocation.command, invocation.args, {
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
    encoding: 'utf8'
  })
  return stdout
}

/** herdr.permissionPatterns as regexes; an empty list uses the built-in Claude Code patterns. */
export function compilePermissionPatterns(sources: string[]): readonly RegExp[] {
  return sources.length > 0
    ? sources.map((source) => new RegExp(source, 'im'))
    : DEFAULT_PERMISSION_SCREEN_PATTERNS
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = []
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      out[index] = await fn(items[index]!)
    }
  })
  await Promise.all(workers)
  return out
}

export async function readHerdrSessions(
  config: TaskStagesConfig,
  run: CommandRunner = defaultRunner,
  options: HerdrReadOptions = {}
): Promise<HerdrReadResult> {
  const herdr = config.herdr
  const settings: HerdrCommandSettings = {
    herdrApp: herdr.herdrApp,
    hc: herdr.hc,
    commandPrefix: herdr.commandPrefix
  }
  const exec = (invocation: HerdrInvocation): Promise<string> => {
    assertReadOnlyHerdrInvocation(settings, invocation)
    return run(invocation, HERDR_COMMAND_TIMEOUT_MS)
  }

  let lsText: string
  try {
    lsText = await exec(herdrAppLsInvocation(settings))
  } catch {
    return { online: false, shapeMismatch: false, terminals: [], machines: {} }
  }
  const docs = parseJsonDocuments(lsText)
  const spacesDoc = docs.find((doc) => findHerdrSpaces([doc]) !== null)
  if (spacesDoc === undefined) {
    return { online: false, shapeMismatch: true, terminals: [], machines: {} }
  }
  const listed = parseHerdrAppLs(spacesDoc, herdr.spaces, herdr.machine)
  const patterns = compilePermissionPatterns(herdr.permissionPatterns)

  const read = await mapLimit(listed, DETAIL_CONCURRENCY, async (terminal) => {
    let getFailed = false
    // Plain idle shells are not polled; they are neither a failed call nor proof of reachability.
    const skipped = isIdlePlainShell(terminal)
    let detail: HerdrTerminalDetail = {
      cwd: null,
      state: terminal.status,
      statusMs: null,
      live: true
    }
    try {
      if (skipped) {
        throw new Error('plain shell skipped')
      }
      if (terminal.unreachable) {
        // ls already says the machine is down; skip hc so it does not burn the 5 s timeout per terminal.
        throw new Error('machine unreachable')
      }
      const got = parseHcGet(
        parseJsonDocuments(await exec(hcGetInvocation(settings, terminal.terminal)))[0]
      )
      detail = { ...got, state: got.state ?? terminal.status }
    } catch {
      // Keep the ls status; a single unreachable terminal must not drop the task.
      getFailed = !skipped
    }
    let permission = false
    let lastMessage: string | undefined
    let screenHash: string | undefined
    const working = detail.state === 'working'
    if (
      !skipped &&
      !terminal.unreachable &&
      !getFailed &&
      detail.live &&
      (!working || options.readWorkingScreen?.(terminal.terminal))
    ) {
      try {
        const screen = await exec(hcReadInvocation(settings, terminal.terminal, herdr.screenLines))
        screenHash = screenActivityHash(screen)
        if (!working) {
          permission = screenShowsPermissionPrompt(screen, patterns)
          lastMessage = screenLastMessage(screen)
        }
      } catch {
        // Screen text only refines the flag; missing it is not an error.
      }
    }
    return { terminal, detail, permission, lastMessage, screenHash, getFailed, skipped }
  })
  const machineOf = (t: HerdrTerminal): string => t.machine ?? LOCAL_MACHINE_KEY
  const machines: Record<string, boolean> = {}
  for (const machine of new Set(read.map((r) => machineOf(r.terminal)))) {
    // Skipped shells never count as failures; with only skipped shells, only an ls marker says down.
    const here = read.filter((r) => machineOf(r.terminal) === machine)
    const polled = here.filter((r) => !r.skipped)
    machines[machine] = !(polled.length > 0 ? polled : here).every(
      (r) => r.terminal.unreachable === true || r.getFailed
    )
  }
  const terminals: HerdrSessionRead[] = read.map((r) => ({
    ...r.terminal,
    ...r.detail,
    permission: r.permission,
    lastMessage: r.lastMessage,
    screenHash: r.screenHash,
    ...(machines[machineOf(r.terminal)] === false ? { unreachable: true } : {})
  }))
  return { online: true, shapeMismatch: false, terminals, machines }
}
