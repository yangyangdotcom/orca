import {
  PortNotStartedError,
  type BorcaTerminalPort,
  type PortCreateInput,
  type PortRow
} from './borca-terminal-port'

/** Test support only: a stand-in for Orca's terminal runtime. Terminals are records; rows and
 *  screens are set by the test. */

export const IDLE_SCREEN = '⏺ Fixture done.\n╭────────╮\n│ >      │\n╰────────╯'

export function fakeRow(at: number): PortRow {
  return {
    state: 'done',
    updatedAt: at,
    restoredUnconfirmed: false,
    question: false,
    usageLimit: false,
    failed: false,
    claudeSessionId: 'c0ffee00-0000-4000-8000-00000000000a',
    toolName: null,
    lastMessage: 'Fixture turn finished.',
    stateStartedAt: at,
    agentEnded: false,
    sessionBoundary: false
  }
}

export class FakePort implements BorcaTerminalPort {
  down: string | null = null
  orcaAccount = false
  creates: PortCreateInput[] = []
  sends: { handle: string; text: string }[] = []
  closes: string[] = []
  rows = new Map<string, PortRow>()
  screens = new Map<string, string>()
  drafts = new Map<string, string>()
  inputs = new Map<string, number>()
  typed = new Map<string, { count: number; at: number }>()
  /** Texts whose paste was written, Enter or not. `sends` holds the ones Enter was written for. */
  pastes: { handle: string; text: string }[] = []
  live = new Set<string>()
  /** 'unknown': create throws a plain error (a terminal may exist); 'not-started': certain none. */
  failCreate: false | 'unknown' | 'not-started' = false
  /** Runs inside send() right before beforeWrite (a state change racing the write). */
  raceBeforeWrite: (() => void) | null = null
  /** Runs inside send() after the paste, before the check ahead of Enter. */
  raceBeforeEnter: (() => void) | null = null
  /** Runs inside send() after the first check, before the paste could fail. */
  beforePaste: (() => void) | null = null
  /** Throws inside send() after the first check, before the paste (Orca's own guards refusing). */
  failBeforePaste: string | null = null
  /** Throws inside send() after Enter was written (Orca not seeing Claude take the prompt). */
  failAfterEnter: string | null = null
  private rowListeners = new Set<(paneKey: string) => void>()
  private exitListeners = new Map<string, () => void>()
  private n = 0

  constructor(private readonly now: () => number) {}

  unavailableReason(): string | null {
    return this.down
  }
  orcaClaudeAccountSelected(): boolean {
    return this.orcaAccount
  }
  orcaHostConfigDir: string | null = null
  orcaHostClaudeConfigDir(): string | null {
    return this.orcaHostConfigDir
  }
  async create(input: PortCreateInput) {
    if (this.failCreate === 'not-started') {
      throw new PortNotStartedError('the Orca terminal runtime is not running in this process')
    }
    if (this.failCreate === 'unknown') {
      throw new Error('pty spawn failed')
    }
    this.creates.push(input)
    this.n += 1
    const handle = `term_${this.n}`
    this.live.add(handle)
    return {
      handle,
      paneKey: `pane_${this.n}`,
      ptyId: `pty_${this.n}`,
      promptDelivery: 'none' as const
    }
  }
  livePty(handle: string) {
    const n = handle.replace('term_', '')
    return this.live.has(handle) ? { ptyId: `pty_${n}`, paneKey: `pane_${n}` } : null
  }
  async readScreen(handle: string) {
    const n = handle.replace('term_', '')
    return {
      text: this.screens.get(`pane_${n}`) ?? IDLE_SCREEN,
      draft: this.drafts.get(handle) ?? null
    }
  }
  agentRow(paneKey: string) {
    return this.rows.get(paneKey) ?? null
  }
  lastInputAt(ptyId: string) {
    return this.inputs.get(ptyId) ?? null
  }
  typedInput(ptyId: string) {
    return this.typed.get(ptyId) ?? { count: 0, at: null }
  }
  /** Typed input as Orca records it, before the bytes reach the PTY. */
  type(ptyId: string, at = this.now()): void {
    this.inputs.set(ptyId, at)
    this.typed.set(ptyId, { count: this.typedInput(ptyId).count + 1, at })
  }
  /** Like Orca's writer for Claude: check, paste, check again, Enter. */
  async send(handle: string, text: string, beforeWrite: () => void) {
    const ptyId = handle.replace('term_', 'pty_')
    this.raceBeforeWrite?.()
    beforeWrite()
    this.beforePaste?.()
    if (this.failBeforePaste) {
      throw new Error(this.failBeforePaste)
    }
    this.type(ptyId)
    this.pastes.push({ handle, text })
    this.drafts.set(handle, text)
    this.raceBeforeEnter?.()
    beforeWrite()
    this.type(ptyId)
    this.drafts.delete(handle)
    this.sends.push({ handle, text })
    if (this.failAfterEnter) {
      throw new Error(this.failAfterEnter)
    }
  }
  async close(handle: string) {
    this.closes.push(handle)
    this.live.delete(handle)
  }
  async focus() {
    return true
  }
  onAgentRowChange(listener: (paneKey: string) => void) {
    this.rowListeners.add(listener)
    return () => this.rowListeners.delete(listener)
  }
  onPtyExit(ptyId: string, listener: () => void) {
    this.exitListeners.set(ptyId, listener)
    return () => this.exitListeners.delete(ptyId)
  }
  setRow(paneKey: string, row: Partial<PortRow>): void {
    this.rows.set(paneKey, { ...fakeRow(this.now()), ...row })
    for (const l of this.rowListeners) {
      l(paneKey)
    }
  }
  exit(n: number): void {
    this.live.delete(`term_${n}`)
    this.exitListeners.get(`pty_${n}`)?.()
  }
}
