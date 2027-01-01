import type { BorcaTerminalPort, PortRow } from './borca-terminal-port'
import type { Track } from './borca-session-tracker'

export type SendGuardReads = {
  row: () => PortRow | null
  lastInputAt: () => number | null
  typedInput: () => { count: number; at: number | null } | null
}

/**
 * Borca's check inside Orca's prompt writer. Orca calls it before every write of one send: before
 * the paste, again before Enter (Claude gets them as two writes on every platform; only OMP joins
 * them), and before any re-paste or extra Enter. So the count of writes between two calls is at
 * most one, and each is recorded as driving input before it reaches the PTY.
 *
 * - The first call is strict: the agent row and the last input time must be what the gate saw.
 * - Later calls still compare the row (a dialog, a question, a new turn or Claude's end moves it),
 *   but allow one typed input since the previous call, Borca's own write, as long as it is the
 *   newest input. More typed input, or a click after it, is someone else's: Enter is not pressed.
 *
 * Not told apart: a click between the first call and the paste. Orca's own dialog guards
 * (`onPermission: 'refuse'`) run before Enter as well.
 */
export class BorcaSendGuard {
  /** Calls so far; a call after the first one means Orca wrote the paste. */
  checks = 0
  /** Calls that let a write go ahead. */
  passed = 0
  /** Why the last refused call refused. */
  refusal: string | null = null
  private input: number | null
  private typed: number | null = null

  /** A guard on the track's pane and PTY, against the row the gate decided on. */
  static forTrack(port: BorcaTerminalPort, track: Track, gateRow: PortRow): BorcaSendGuard {
    const lastInputAt = () => (track.ptyRef ? port.lastInputAt(track.ptyRef) : null)
    return new BorcaSendGuard(gateRow, lastInputAt(), {
      row: () => (track.paneKey ? port.agentRow(track.paneKey) : null),
      lastInputAt,
      typedInput: () => (track.ptyRef ? port.typedInput(track.ptyRef) : null)
    })
  }

  constructor(
    private readonly gateRow: PortRow,
    inputAtGate: number | null,
    private readonly reads: SendGuardReads
  ) {
    this.input = inputAtGate
  }

  /** null: the write may go ahead; otherwise why not. */
  check(): string | null {
    this.checks += 1
    this.refusal = this.judge(this.checks === 1)
    if (this.refusal === null) {
      this.input = this.reads.lastInputAt()
      this.typed = this.reads.typedInput()?.count ?? null
      this.passed += 1
    }
    return this.refusal
  }

  /**
   * What a send that failed had written. Orca records each write as input before it reaches the
   * PTY and calls the guard before each one, so a call after the first comes after the paste, and
   * input after the last passed call is the write that call let through.
   */
  outcome(): 'nothing' | 'maybe-typed' | 'typed' | 'entered' {
    const wrote = this.inputSinceLastPass()
    if (this.passed >= 2 && this.passed === this.checks && wrote) {
      return 'entered'
    }
    if (this.checks >= 2) {
      return 'typed'
    }
    return this.passed === 1 && wrote ? 'maybe-typed' : 'nothing'
  }

  private judge(first: boolean): string | null {
    const now = this.reads.row()
    const was = this.gateRow
    if (
      !now ||
      now.state !== was.state ||
      now.stateStartedAt !== was.stateStartedAt ||
      now.updatedAt !== was.updatedAt ||
      now.question !== was.question ||
      now.agentEnded !== was.agentEnded
    ) {
      return first
        ? 'state changed right before the write'
        : "Claude's state changed after the text was typed"
    }
    const input = this.reads.lastInputAt()
    const typed = this.reads.typedInput()
    if (first) {
      if (input !== this.input) {
        return 'input arrived right before the write'
      }
    } else {
      const more = typed === null || this.typed === null ? null : typed.count - this.typed
      const newestIsTyped = typed !== null && input === typed.at
      if (
        more === null ||
        more < 0 ||
        more > 1 ||
        (more === 0 && input !== this.input) ||
        (more === 1 && !newestIsTyped)
      ) {
        return 'someone typed or clicked in the terminal after the text was typed'
      }
    }
    return null
  }

  /** After the last passed call: did any input reach the PTY (Borca's write, or anyone's)? */
  private inputSinceLastPass(): boolean {
    return (
      this.reads.lastInputAt() !== this.input ||
      this.typed === null ||
      this.reads.typedInput()?.count !== this.typed
    )
  }
}
