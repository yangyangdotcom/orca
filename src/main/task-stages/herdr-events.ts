import { spawn } from 'node:child_process'
import { StringDecoder } from 'node:string_decoder'
import {
  assertReadOnlyHerdrInvocation,
  hcEventsInvocation,
  isHerdrTerminalId,
  type HerdrCommandSettings,
  type HerdrInvocation
} from './herdr-commands'

/**
 * Borca live board: one supervised `hc events --json` child (mesh-wide: this machine and every
 * connected one). Each fact change asks the service for a quick re-poll; the interval poll keeps
 * running underneath, so a dead stream only makes the board slower, never wrong.
 */

/** Herdr sends a heartbeat every 15 s; three missed in a row means the stream is dead. */
export const HERDR_EVENTS_SILENCE_MS = 45_000
export const HERDR_EVENTS_WATCHDOG_MS = 5_000
export const HERDR_EVENTS_BACKOFF_MIN_MS = 1_000
export const HERDR_EVENTS_BACKOFF_MAX_MS = 60_000
/** A stream that ran this long and printed something counts as healthy: backoff starts over. */
export const HERDR_EVENTS_HEALTHY_MS = 60_000
/** One line longer than this is not a Herdr fact; it is dropped and treated as a change. */
const MAX_LINE_CHARS = 1024 * 1024

/** Fact kinds that never change what the board shows. Unknown kinds re-poll (safe default). */
const IGNORED_KINDS = new Set(['keep', 'size', 'doc', 'labels', 'heartbeat'])

export type HerdrEventLine =
  | { kind: 'ignore' }
  | { kind: 'heartbeat' }
  | { kind: 'snapshot' }
  | { kind: 'missed' }
  | { kind: 'change'; event: string; terminal: string | null }
  | { kind: 'unknown' }

type Raw = Record<string, unknown>
const rec = (v: unknown): Raw | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null
const firstString = (...values: unknown[]): string | null => {
  for (const v of values) {
    if (typeof v === 'string' && v.trim() !== '') {
      return v.trim()
    }
  }
  return null
}

/** The terminal address ("t25", "mac-mini/t16") wherever an event reasonably carries it. */
function eventTerminal(payload: Raw): string | null {
  const terminal = rec(payload.terminal)
  const candidate = firstString(
    payload.address,
    typeof payload.terminal === 'string' ? payload.terminal : null,
    terminal?.address,
    terminal?.terminal,
    terminal?.id,
    payload.terminal_id,
    payload.terminalId,
    payload.id
  )
  return candidate && isHerdrTerminalId(candidate) ? candidate : null
}

/** True when the line must make the board re-read Herdr. */
export function herdrEventNeedsPoll(line: HerdrEventLine): boolean {
  return line.kind !== 'ignore' && line.kind !== 'heartbeat'
}

/**
 * Classifies one line of `hc events --json`. Only the snapshot and heartbeat shapes were seen
 * on real data, so event lines are read defensively: JSON-RPC notifications (method + params)
 * and plain objects with a kind/type field. Anything else asks for a re-poll.
 */
export function classifyHerdrEventLine(text: string): HerdrEventLine {
  const trimmed = text.trim()
  if (trimmed === '') {
    return { kind: 'ignore' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return { kind: 'unknown' }
  }
  const obj = rec(parsed)
  if (!obj) {
    return { kind: 'unknown' }
  }
  const method = typeof obj.method === 'string' ? obj.method.toLowerCase() : null
  const params = rec(obj.params)
  if (method === 'heartbeat') {
    return { kind: 'heartbeat' }
  }
  if (method === 'missed') {
    return { kind: 'missed' }
  }
  if (
    method === 'snapshot' ||
    Array.isArray(obj.terminals) ||
    (method === null && Array.isArray(params?.terminals))
  ) {
    return { kind: 'snapshot' }
  }
  let payload: Raw | null = method === 'event' ? params : (params ?? obj)
  const nested = rec(payload?.event)
  if (nested) {
    payload = nested
  }
  const kind = payload
    ? firstString(payload.kind, payload.type, payload.event, payload.fact, payload.change)
    : null
  if (!kind || !payload) {
    return { kind: 'unknown' }
  }
  const event = kind.toLowerCase()
  if (event === 'missed') {
    return { kind: 'missed' }
  }
  if (IGNORED_KINDS.has(event)) {
    return event === 'heartbeat' ? { kind: 'heartbeat' } : { kind: 'ignore' }
  }
  return { kind: 'change', event, terminal: eventTerminal(payload) }
}

/** The parts of a ChildProcess the supervisor uses (a fake in tests). */
export type HerdrEventChild = {
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  kill: (signal?: NodeJS.Signals) => boolean
  once(event: 'exit', listener: (code: number | null, signal: string | null) => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
}

export type SpawnHerdrEvents = (invocation: HerdrInvocation) => HerdrEventChild

export const defaultSpawnHerdrEvents: SpawnHerdrEvents = (invocation) =>
  // Not detached: the stream belongs to Borca and must end with it (stop() kills it on quit).
  spawn(invocation.command, invocation.args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true
  })

export type HerdrEventStreamDeps = {
  /** A line says something on the board may have changed. */
  onChange: (line: HerdrEventLine) => void
  spawn?: SpawnHerdrEvents
  log?: (message: string) => void
  now?: () => number
}

export class HerdrEventStream {
  private settings: HerdrCommandSettings | null = null
  private key: string | null = null
  private child: HerdrEventChild | null = null
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private watchdog: ReturnType<typeof setInterval> | null = null
  private failures = 0
  private startedAt = 0
  private lastLineAt = 0
  private sawLine = false
  private stderrTail = ''

  constructor(private readonly deps: HerdrEventStreamDeps) {}

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  /** True while a child is running (not while waiting to restart). */
  get running(): boolean {
    return this.child !== null
  }

  /** Consecutive failed starts, for the backoff; 0 after a healthy run. */
  get failureCount(): number {
    return this.failures
  }

  /** Starts, restarts (hc path or prefix changed) or, with null, stops the stream. */
  configure(settings: HerdrCommandSettings | null): void {
    const key = settings ? JSON.stringify(hcEventsInvocation(settings)) : null
    if (key === this.key) {
      return
    }
    this.key = key
    this.settings = settings
    this.teardown()
    this.failures = 0
    if (settings) {
      this.launch()
    }
  }

  stop(): void {
    this.configure(null)
  }

  private teardown(): void {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (this.watchdog) {
      clearInterval(this.watchdog)
      this.watchdog = null
    }
    const child = this.child
    this.child = null
    if (child) {
      try {
        child.kill()
      } catch {
        // Already gone.
      }
    }
  }

  private launch(): void {
    this.restartTimer = null
    const settings = this.settings
    if (!settings) {
      return
    }
    const invocation = hcEventsInvocation(settings)
    let child: HerdrEventChild
    try {
      assertReadOnlyHerdrInvocation(settings, invocation)
      child = (this.deps.spawn ?? defaultSpawnHerdrEvents)(invocation)
    } catch (error) {
      this.scheduleRestart(`could not start: ${String(error)}`)
      return
    }
    this.child = child
    this.startedAt = this.now()
    this.lastLineAt = this.startedAt
    this.sawLine = false
    this.stderrTail = ''
    const decoder = new StringDecoder('utf8')
    let buffer = ''
    child.stdout?.on('data', (chunk: Buffer | string) => {
      if (child !== this.child) {
        return
      }
      buffer += typeof chunk === 'string' ? chunk : decoder.write(chunk)
      let newline = buffer.indexOf('\n')
      while (newline !== -1) {
        this.handleLine(buffer.slice(0, newline))
        buffer = buffer.slice(newline + 1)
        newline = buffer.indexOf('\n')
      }
      if (buffer.length > MAX_LINE_CHARS) {
        buffer = ''
        this.lastLineAt = this.now()
        this.deps.onChange({ kind: 'unknown' })
      }
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      this.stderrTail = `${this.stderrTail}${String(chunk)}`.slice(-300)
    })
    child.once('error', (error) => this.handleExit(child, `error: ${error.message}`))
    child.once('exit', (code, signal) =>
      this.handleExit(child, signal ? `signal ${signal}` : `exit code ${String(code)}`)
    )
    this.watchdog = setInterval(() => {
      if (child === this.child && this.now() - this.lastLineAt > HERDR_EVENTS_SILENCE_MS) {
        this.handleExit(child, `no line for ${Math.round(HERDR_EVENTS_SILENCE_MS / 1000)} s`)
      }
    }, HERDR_EVENTS_WATCHDOG_MS)
  }

  private handleLine(line: string): void {
    this.lastLineAt = this.now()
    this.sawLine = true
    const event = classifyHerdrEventLine(line)
    if (herdrEventNeedsPoll(event)) {
      this.deps.onChange(event)
    }
  }

  private handleExit(child: HerdrEventChild, why: string): void {
    if (child !== this.child) {
      return
    }
    const healthy = this.sawLine && this.now() - this.startedAt >= HERDR_EVENTS_HEALTHY_MS
    this.teardown()
    if (healthy) {
      this.failures = 0
    }
    const stderr = this.stderrTail.trim().split('\n').at(-1)
    this.scheduleRestart(stderr ? `${why}: ${stderr}` : why)
  }

  private scheduleRestart(why: string): void {
    if (!this.settings) {
      return
    }
    const delay = Math.min(
      HERDR_EVENTS_BACKOFF_MIN_MS * 2 ** this.failures,
      HERDR_EVENTS_BACKOFF_MAX_MS
    )
    this.failures += 1
    this.deps.log?.(
      `task-stages: hc events stopped (${why}); polling continues, retrying in ${Math.round(delay / 1000)} s`
    )
    this.restartTimer = setTimeout(() => this.launch(), delay)
  }
}
