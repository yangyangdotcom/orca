import { describe, expect, it } from 'vitest'
import {
  decideClose,
  decideSend,
  liveStateOf,
  screenSignals,
  waitSatisfied,
  type GateAgentRow,
  type GateFacts
} from './borca-session-gate'

const NOW = Date.UTC(2027, 0, 2, 3, 0, 0)

const IDLE_SCREEN = [
  '⏺ Done. The brade results now match.',
  '',
  '╭──────────────────────────────────────╮',
  '│ >                                    │',
  '╰──────────────────────────────────────╯',
  '  ? for shortcuts'
].join('\n')

function row(over: Partial<GateAgentRow> = {}): GateAgentRow {
  return {
    state: 'done',
    updatedAt: NOW - 5_000,
    restoredUnconfirmed: false,
    question: false,
    usageLimit: false,
    failed: false,
    ...over
  }
}

function facts(over: Partial<GateFacts> = {}): GateFacts {
  return {
    closed: false,
    ptyExited: false,
    starting: false,
    row: row(),
    screen: IDLE_SCREEN,
    now: NOW,
    staleStateMs: 6 * 3_600_000,
    pendingSendSince: null,
    lastUserInputAt: null,
    userInputGuardMs: 15_000,
    unsentText: false,
    agentExited: false,
    ...over
  }
}

function reason(f: GateFacts): string {
  const d = decideSend(f)
  return d.ok ? 'ok' : d.reason
}

describe('decideSend (send only if idle)', () => {
  it('sends when Claude finished its turn and nothing else is going on', () => {
    expect(decideSend(facts())).toEqual({ ok: true, state: 'idle' })
  })

  it('refuses while Claude is working', () => {
    expect(reason(facts({ row: row({ state: 'working' }) }))).toBe('working')
  })

  it('refuses on a permission prompt, from the hook or from the screen alone', () => {
    expect(reason(facts({ row: row({ state: 'waiting' }) }))).toBe('permission')
    const screen = `${IDLE_SCREEN}\n Bash command\n   rm -rf build\n Do you want to proceed?\n ❯ 1. Yes\n   2. No`
    expect(reason(facts({ screen }))).toBe('permission')
  })

  it('refuses on an AskUserQuestion menu', () => {
    expect(reason(facts({ row: row({ state: 'waiting', question: true }) }))).toBe('question')
    const screen =
      'Which branch?\n❯ 1. main\n  2. dev\nEnter to select · ↑/↓ to navigate · Esc to cancel'
    expect(reason(facts({ screen }))).toBe('question')
  })

  it('refuses on a usage-limit stop and on the usage-limit dialog', () => {
    expect(reason(facts({ row: row({ usageLimit: true }) }))).toBe('usage-limit')
    const screen = `${IDLE_SCREEN}\n5-hour limit reached ∙ resets 2am\n/rate-limit-options`
    expect(reason(facts({ screen }))).toBe('usage-limit')
  })

  it('refuses on a login or account-switch screen', () => {
    const screen = 'OAuth token has expired. Please run /login'
    expect(reason(facts({ screen }))).toBe('account')
  })

  it('refuses when Claude exited and a plain shell prompt is left', () => {
    expect(reason(facts({ screen: 'Bye!\nPS C:\\Users\\User\\Documents\\DL\\mayou>' }))).toBe(
      'shell'
    )
    expect(reason(facts({ screen: 'user@mac-mini ~/DL % ' }))).toBe('shell')
    expect(reason(facts({ agentExited: true }))).toBe('shell')
  })

  it('refuses when the terminal exited or the session is closed', () => {
    expect(reason(facts({ ptyExited: true }))).toBe('exited')
    expect(reason(facts({ closed: true }))).toBe('closed')
  })

  it('refuses an unknown state (no agent row) and a session still starting', () => {
    expect(reason(facts({ row: null }))).toBe('unknown')
    expect(reason(facts({ row: null, starting: true }))).toBe('starting')
  })

  it('refuses a stale state: restored after a restart, or too old', () => {
    expect(reason(facts({ row: row({ restoredUnconfirmed: true }) }))).toBe('stale')
    expect(reason(facts({ row: row({ updatedAt: NOW - 7 * 3_600_000 }) }))).toBe('stale')
  })

  it('refuses a second send until the first one was picked up', () => {
    expect(reason(facts({ pendingSendSince: NOW - 2_000 }))).toBe('pending-send')
  })

  it('refuses right after a person typed, and when the input box holds unsent text', () => {
    expect(reason(facts({ lastUserInputAt: NOW - 3_000 }))).toBe('user-input')
    expect(reason(facts({ lastUserInputAt: NOW - 60_000 }))).toBe('ok')
    expect(reason(facts({ unsentText: true }))).toBe('unsent-text')
  })

  it('refuses after an errored turn', () => {
    expect(reason(facts({ row: row({ failed: true }) }))).toBe('error')
    expect(
      reason(facts({ screen: `${IDLE_SCREEN}\nAPI Error: The response stopped arriving` }))
    ).toBe('error')
  })
})

describe('liveStateOf, decideClose and waitSatisfied', () => {
  it('reports the same states the gate uses', () => {
    expect(liveStateOf(facts())).toBe('idle')
    expect(liveStateOf(facts({ row: row({ state: 'working' }) }))).toBe('working')
    expect(liveStateOf(facts({ ptyExited: true }))).toBe('exited')
  })

  it('closes an idle or exited session and refuses a working one', () => {
    expect(decideClose(facts()).ok).toBe(true)
    expect(decideClose(facts({ ptyExited: true }))).toEqual({ ok: true, state: 'exited' })
    expect(decideClose(facts({ row: row({ state: 'working' }) })).ok).toBe(false)
    // A person typing does not block a close (it closes nothing they typed into).
    expect(decideClose(facts({ lastUserInputAt: NOW - 1_000 })).ok).toBe(true)
  })

  it('waits until the session is neither working nor starting', () => {
    expect(waitSatisfied('working')).toBe(false)
    expect(waitSatisfied('starting')).toBe(false)
    for (const s of ['idle', 'permission', 'question', 'usage-limit', 'shell', 'exited'] as const) {
      expect(waitSatisfied(s)).toBe(true)
    }
  })

  it("does not read Claude's own boxed prompt as a shell prompt", () => {
    expect(screenSignals(IDLE_SCREEN).shell).toBe(false)
  })
})
