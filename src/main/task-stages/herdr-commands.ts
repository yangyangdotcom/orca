/**
 * Every assumption about Herdr lives here: binary names, how a remote desktop is reached,
 * terminal addressing and JSON shapes. Listed in docs/task-stages.md under
 * "Herdr assumptions to verify against real data".
 */

/** Bare names resolve on PATH; absolute paths are used as-is (e.g. the Windows install paths). */
export const DEFAULT_HERDR_APP_COMMAND = 'herdr-app'
export const DEFAULT_HC_COMMAND = 'hc'
/** Lines of history above the screen passed to `hc read --lines`; only the tail is matched. */
export const DEFAULT_HC_READ_LINES = 25
export const HERDR_COMMAND_TIMEOUT_MS = 5_000

export type HerdrCommandSettings = {
  herdrApp: string
  hc: string
  /** e.g. ["ssh", "desktop"]: the Herdr argv is appended, so ssh runs it on the desktop. */
  commandPrefix: string[]
}

export type HerdrInvocation = { command: string; args: string[] }

/** `t7`, a name, or `machine/t7` (hc help). Kept to a safe charset because ssh re-joins argv. */
const TERMINAL_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(\/[A-Za-z0-9][A-Za-z0-9._-]{0,63})?$/

export function isHerdrTerminalId(value: string): boolean {
  return TERMINAL_ID.test(value)
}

export const isValidHerdrTerminalId = isHerdrTerminalId

function withPrefix(
  settings: HerdrCommandSettings,
  binary: string,
  args: string[]
): HerdrInvocation {
  const [head, ...rest] = settings.commandPrefix
  return head ? { command: head, args: [...rest, binary, ...args] } : { command: binary, args }
}

/** Read-only by construction: these three builders are the only way the bridge calls Herdr. */
export function herdrAppLsInvocation(settings: HerdrCommandSettings): HerdrInvocation {
  return withPrefix(settings, settings.herdrApp, ['ls'])
}

export function hcGetInvocation(settings: HerdrCommandSettings, terminal: string): HerdrInvocation {
  assertTerminalId(terminal)
  return withPrefix(settings, settings.hc, ['get', terminal, '--json'])
}

export function hcReadInvocation(
  settings: HerdrCommandSettings,
  terminal: string,
  lines: number
): HerdrInvocation {
  assertTerminalId(terminal)
  const n = Math.max(0, Math.min(200, Math.floor(lines)))
  return withPrefix(settings, settings.hc, ['read', terminal, '--lines', String(n)])
}

/**
 * Borca live board: the one long-running read. Mesh-wide (this machine and every connected one),
 * one JSON document per line; see herdr-events.ts.
 */
export function hcEventsInvocation(settings: HerdrCommandSettings): HerdrInvocation {
  return withPrefix(settings, settings.hc, ['events', '--json'])
}

/**
 * User-triggered only (never from polling): moves Herdr's focus to the pane showing `terminal`.
 * Changes which pane is focused but types nothing into any terminal.
 */
export function herdrFocusTerminalInvocation(
  settings: HerdrCommandSettings,
  terminal: string
): HerdrInvocation {
  assertTerminalId(terminal)
  return withPrefix(settings, settings.herdrApp, ['do', 'pane.focus', '--terminal', terminal])
}

/** User-triggered only: `herdr-app` with no arguments brings the desktop window to the front. */
export function herdrRaiseWindowInvocation(settings: HerdrCommandSettings): HerdrInvocation {
  return withPrefix(settings, settings.herdrApp, [])
}

function assertTerminalId(terminal: string): void {
  if (!isHerdrTerminalId(terminal)) {
    throw new Error(`refusing Herdr terminal id ${JSON.stringify(terminal)}`)
  }
}

function prefixMatches(settings: HerdrCommandSettings, invocation: HerdrInvocation): boolean {
  const full = [invocation.command, ...invocation.args]
  return settings.commandPrefix.every((part, index) => full[index] === part)
}

function readOnlyArgv(settings: HerdrCommandSettings, argv: string[]): boolean {
  const [binary, verb, terminal, ...rest] = argv
  const isLs = binary === settings.herdrApp && verb === 'ls' && argv.length === 2
  const isGet =
    binary === settings.hc &&
    verb === 'get' &&
    isHerdrTerminalId(terminal ?? '') &&
    rest.length === 1 &&
    rest[0] === '--json'
  const isRead =
    binary === settings.hc &&
    verb === 'read' &&
    isHerdrTerminalId(terminal ?? '') &&
    rest.length === 2 &&
    rest[0] === '--lines' &&
    /^\d+$/.test(rest[1]!)
  // Subscribes to fact changes; prints, never changes anything (herdr-events.ts).
  const isEvents =
    binary === settings.hc && verb === 'events' && argv.length === 3 && argv[2] === '--json'
  return isLs || isGet || isRead || isEvents
}

/** The one user-triggered, non-polling shape: `herdr-app do pane.focus --terminal <id>`. */
function isFocusArgv(settings: HerdrCommandSettings, argv: string[]): boolean {
  return (
    argv.length === 5 &&
    argv[0] === settings.herdrApp &&
    argv[1] === 'do' &&
    argv[2] === 'pane.focus' &&
    argv[3] === '--terminal' &&
    isHerdrTerminalId(argv[4] ?? '')
  )
}

/** Last line of defence before spawning: the bridge must never type into or change Herdr. */
export function assertReadOnlyHerdrInvocation(
  settings: HerdrCommandSettings,
  invocation: HerdrInvocation
): void {
  const argv = [invocation.command, ...invocation.args].slice(settings.commandPrefix.length)
  if (
    !prefixMatches(settings, invocation) ||
    !readOnlyArgv(settings, argv) ||
    argv.includes('send') ||
    argv.includes('--force')
  ) {
    throw new Error(`refusing non-read-only Herdr command: ${argv.join(' ')}`)
  }
}

/**
 * Allowlist for user-clicked actions: the read-only commands plus focusing a pane and raising
 * the window. Anything that sends keys, runs, or kills is refused. Polling keeps using
 * assertReadOnlyHerdrInvocation.
 */
export function assertSafeHerdrInvocation(
  settings: HerdrCommandSettings,
  invocation: HerdrInvocation
): void {
  const argv = [invocation.command, ...invocation.args].slice(settings.commandPrefix.length)
  const isRaise = argv.length === 1 && argv[0] === settings.herdrApp
  const forbidden = ['send', 'keys', 'run', 'kill', '--force']
  if (
    !prefixMatches(settings, invocation) ||
    !(readOnlyArgv(settings, argv) || isFocusArgv(settings, argv) || isRaise) ||
    argv.slice(1).some((a) => forbidden.includes(a))
  ) {
    throw new Error(`refusing unsafe Herdr command: ${argv.join(' ')}`)
  }
}

// ---- JSON shapes (modeled on herdr-app 0.1.21 / herdr-core samples) ----

export type HerdrTerminal = {
  space: string
  tab: string
  terminal: string
  app: string | null
  status: string | null
  /** True when `ls` had neither an `app` nor a `status` key (legacy data); never skipped. */
  legacyLs?: true
  /** Herdr machine this terminal's space lives on; null = this computer. */
  machine: string | null
  /** True only when `ls` itself marks the space/machine unreachable (never inferred here). */
  unreachable?: boolean
}

export type HerdrTerminalDetail = {
  cwd: string | null
  state: string | null
  statusMs: number | null
  live: boolean
  /** `status.msg`: what the agent says it is doing right now; null when absent. */
  statusMsg?: string | null
  /** `turn`: how many turns the agent has taken; null when absent. */
  turn?: number | null
}

type Raw = Record<string, unknown>
const rec = (v: unknown): Raw | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null
const optStr = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)

/** Stdout may hold several concatenated JSON documents; return each one that parses. */
export function parseJsonDocuments(text: string): unknown[] {
  try {
    return [JSON.parse(text)]
  } catch {
    // Fall through to a brace-depth split.
  }
  const docs: unknown[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (inString) {
      escaped = !escaped && ch === '\\'
      if (ch === '"' && !escaped) {
        inString = false
      }
      if (ch !== '\\') {
        escaped = false
      }
      continue
    }
    if (ch === '"') {
      inString = true
    } else if (ch === '{' || ch === '[') {
      if (depth === 0) {
        start = i
      }
      depth += 1
    } else if ((ch === '}' || ch === ']') && depth > 0) {
      depth -= 1
      if (depth === 0 && start !== -1) {
        try {
          docs.push(JSON.parse(text.slice(start, i + 1)))
        } catch {
          // Skip a malformed document.
        }
        start = -1
      }
    }
  }
  return docs
}

/** Returns null when no document has a `spaces` array, so callers can tell shape drift from "no tabs". */
export function findHerdrSpaces(docs: readonly unknown[]): unknown[] | null {
  for (const doc of docs) {
    const spaces = rec(doc)?.spaces
    if (Array.isArray(spaces)) {
      return spaces
    }
  }
  return null
}

/** Assumed (no sample marks it yet): a space carries one of these when its machine is down. */
function spaceMarkedUnreachable(space: Raw): boolean {
  const status = optStr(space.status)?.toLowerCase()
  return (
    space.unreachable === true ||
    space.offline === true ||
    space.reachable === false ||
    space.online === false ||
    status === 'unreachable' ||
    status === 'offline' ||
    status === 'disconnected'
  )
}

/**
 * `herdr-app ls`: { spaces: [{ name, machine, tabs: [{ name, terminals: [{ terminal, status, app }] }] }] }.
 * machine filter: null = any machine, "" = this computer only (machine null), else that machine.
 */
export function parseHerdrAppLs(
  json: unknown,
  spaces: string[],
  machine: string | null = null
): HerdrTerminal[] {
  const rawSpaces = findHerdrSpaces([json]) ?? []
  const wanted = new Set(spaces.map((s) => s.toLowerCase()))
  const out: HerdrTerminal[] = []
  for (const rawSpace of rawSpaces) {
    const space = rec(rawSpace)
    const name = optStr(space?.name)
    if (!space || !name || (wanted.size > 0 && !wanted.has(name.toLowerCase()))) {
      continue
    }
    const spaceMachine = optStr(space.machine)
    if (machine !== null && (spaceMachine ?? '') !== machine) {
      continue
    }
    const unreachable = spaceMarkedUnreachable(space)
    for (const rawTab of Array.isArray(space.tabs) ? space.tabs : []) {
      const tab = rec(rawTab)
      if (!tab) {
        continue
      }
      const ownTabName = optStr(tab.name)
      for (const rawTerminal of Array.isArray(tab.terminals) ? tab.terminals : []) {
        const terminal = rec(rawTerminal)
        const id = optStr(terminal?.terminal)
        if (!terminal || !id || !isHerdrTerminalId(id)) {
          continue
        }
        // Herdr names tabs "1", "2"... and keeps the real session name on the terminal.
        const terminalName = optStr(terminal.name)
        const tabName =
          (!ownTabName || /^\d+$/.test(ownTabName)) && terminalName ? terminalName : ownTabName
        if (!tabName) {
          continue
        }
        out.push({
          space: name,
          tab: tabName,
          terminal: id,
          app: optStr(terminal.app),
          status: optStr(terminal.status),
          ...(!('app' in terminal) && !('status' in terminal) ? { legacyLs: true as const } : {}),
          machine: spaceMachine,
          ...(unreachable ? { unreachable: true } : {})
        })
      }
    }
  }
  return out
}

const PLAIN_SHELLS = new Set(['pwsh', 'powershell', 'cmd', 'sh', 'bash', 'zsh', 'fish'])

/**
 * A plain shell with no agent activity in `ls` has nothing for hc get / hc read to find.
 * Legacy data without app/status keys, an unreachable-marked space, and named task tabs
 * (anything but a numeric / space-named tab) are always polled.
 */
export function isIdlePlainShell(t: HerdrTerminal): boolean {
  if (t.legacyLs || t.unreachable) {
    return false
  }
  const app = (t.app ?? '').toLowerCase().replace(/\.exe$/, '')
  const status = (t.status ?? '').toLowerCase()
  if ((app !== '' && !PLAIN_SHELLS.has(app)) || (status !== '' && status !== 'idle')) {
    return false
  }
  const tab = t.tab.trim().toLowerCase()
  return tab === '' || /^\d+$/.test(tab) || tab === t.space.trim().toLowerCase()
}

/**
 * `hc get <t> --json`: { cwd, state: live|finished, status: { app, state, msg }, status_ms, turn,
 * foreground: { cwd } }.
 */
export function parseHcGet(json: unknown): HerdrTerminalDetail {
  const raw = rec(json) ?? {}
  const foreground = rec(raw.foreground)
  const status = rec(raw.status)
  const statusMs = raw.status_ms
  return {
    // The foreground program's cwd is where Claude runs; the terminal cwd is where the shell began.
    cwd: optStr(foreground?.cwd) ?? optStr(raw.cwd),
    state: optStr(status?.state),
    statusMs: typeof statusMs === 'number' && Number.isFinite(statusMs) ? statusMs : null,
    live: raw.state === 'live',
    statusMsg: optStr(status?.msg)?.trim().slice(0, 300) || null,
    turn: parseHerdrTurn(raw.turn)
  }
}

/** `turn` is a count; an object form ({ n } / { count } / { index }) is accepted defensively. */
export function parseHerdrTurn(value: unknown): number | null {
  const obj = rec(value)
  const n = obj ? (obj.n ?? obj.count ?? obj.index ?? obj.number) : value
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.floor(n) : null
}
