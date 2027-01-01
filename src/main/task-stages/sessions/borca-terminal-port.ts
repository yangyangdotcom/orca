import type { GateAgentRow } from '#shared/task-stages/sessions/borca-session-gate'

/**
 * What the session runtime needs from Orca's terminal runtime (docs/borca-terminals-pilot.md,
 * "Spike"). One small interface so the adapter's rules are tested against a fake, and only
 * borca-terminal-port-orca.ts touches Orca's own runtime parts.
 */

/**
 * Thrown by `create` only when it is certain that no terminal exists (it failed before asking
 * Orca for one). Any other error from `create` may have left a terminal behind.
 */
export class PortNotStartedError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'PortNotStartedError'
  }
}

export type PortCreateInput = {
  /** An existing folder (already resolved and checked). */
  cwd: string
  title: string
  /** Set only on this child: CLAUDE_CONFIG_DIR plus BORCA_PROJECT/TASK/SESSION/BOT. */
  env: Record<string, string>
  /** Removed from the child's inherited env (Herdr/wmux ids, GitHub tokens). */
  envToDelete: string[]
  model: string | null
  prompt: string | null
}

export type PortCreated = {
  handle: string
  paneKey: string | null
  ptyId: string | null
  /** The initial prompt rode the launch command or was handed to Orca's follow-up delivery. */
  promptDelivery: 'none' | 'launch-line' | 'follow-up'
}

export type PortScreen = {
  /** Plain text of the last rendered rows. */
  text: string
  /** Text sitting in Claude's input box that nobody sent (Orca's composer reader). */
  draft: string | null
}

export type PortRow = GateAgentRow & {
  /** Claude's session id, when the hook reported it. */
  claudeSessionId: string | null
  toolName: string | null
  lastMessage: string | null
  /** When the row's state began (ms). */
  stateStartedAt: number
  /** Orca says the agent process ended (the shell remains). */
  agentEnded: boolean
  /** A `done` that is a session boundary (start/resume/clear), not a finished turn. */
  sessionBoundary: boolean
}

export type BorcaTerminalPort = {
  /** null = usable; otherwise why the Orca backend cannot start anything right now. */
  unavailableReason(): string | null
  /** An Orca-managed Claude account is selected in Orca's settings (it would own the account). */
  orcaClaudeAccountSelected(): boolean
  /** CLAUDE_CONFIG_DIR that Orca's host account env would merge into a Claude launch, if any. */
  orcaHostClaudeConfigDir(): string | null
  /** Throws PortNotStartedError when nothing was created; any other error: outcome unknown. */
  create(input: PortCreateInput): Promise<PortCreated>
  /** The live PTY of a handle; null once the terminal is gone. */
  livePty(handle: string): { ptyId: string; paneKey: string | null } | null
  readScreen(handle: string, lines: number): Promise<PortScreen>
  /** Claude's row for the pane (the newest one), or null when Orca has none. */
  agentRow(paneKey: string): PortRow | null
  /** Last time anyone drove input into the PTY (ms), including Borca's own writes. */
  lastInputAt(ptyId: string): number | null
  /** Typed (not pointer) input to the PTY's current process, Borca's own included: how many, and
   *  the last one's time (ms); null when it cannot be read. */
  typedInput(ptyId: string): { count: number; at: number | null } | null
  /**
   * Types text and presses Enter. `beforeWrite` runs inside Orca's writer right before each write
   * (the paste, then Enter, and any re-paste or extra Enter); throwing there cancels that write.
   */
  send(handle: string, text: string, beforeWrite: () => void): Promise<void>
  close(handle: string): Promise<void>
  focus(handle: string): Promise<boolean>
  /** Fires when any agent row changes; the runtime re-reads the panes it manages. */
  onAgentRowChange(listener: (paneKey: string) => void): () => void
  onPtyExit(ptyId: string, listener: () => void): () => void
}
