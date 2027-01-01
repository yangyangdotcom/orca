import { describe, expect, it } from 'vitest'
import {
  blockedReasonOf,
  decideClose,
  decideSend,
  liveStateOf,
  screenSignals,
  waitSatisfied,
  type GateFacts
} from './borca-session-gate'
import { sessionStateOfBorca } from './borca-session-tabs'

/**
 * Claude's folder-trust prompt as Borca read it from a real Borca terminal on DESKTOP-DR4BFHS
 * (borca.12 smoke, `session read ZHY-95-s1 --lines 40`, Claude Code 2.1.358). Borca reported it as
 * `permission`; it is its own blocked state now, which only Ben answers.
 */
const SMOKE_TRUST_SCREEN = [
  '────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────',
  ' Trust this folder?',
  ' C:\\Users\\User\\Documents\\DL\\borca-pilot-smoke',
  ' Files here can run code without asking. Learn more',
  ' ❯ No, exit',
  '   Yes, I trust this folder',
  ' enter to confirm · esc to cancel',
  ''
].join('\n')

/** The same session's screen once Claude runs (smoke `read-s2`, trimmed). */
const SMOKE_RUNNING_SCREEN = [
  ' ▐▛███▛█   Claude Code v2.1.358',
  '▝▜██████▀  Opus 5.6 with medium effort · Claude Ultra',
  ' ▝▝   ▝▝   ~\\Documents\\DL\\jx-mayou\\borca-pilot-smoke',
  '╭──────────────────────────────────────────────╮',
  '│ >                                            │',
  '╰──────────────────────────────────────────────╯',
  '  ⏵⏵ bypass permissions on (shift+tab to cycle)'
].join('\n')

/** An older Claude build's wording of the same dialog. */
const OLDER_TRUST_SCREEN = [
  ' Do you trust the files in this folder?',
  ' /Users/bnai/Documents/ditlo-web',
  ' ❯ 1. Yes, proceed',
  '   2. No, exit',
  ' Enter to confirm · Esc to exit'
].join('\n')

const NOW = Date.UTC(2027, 0, 1, 12, 0, 0)

function facts(over: Partial<GateFacts>): GateFacts {
  return {
    closed: false,
    ptyExited: false,
    starting: true,
    row: null,
    screen: SMOKE_TRUST_SCREEN,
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

describe('the folder-trust prompt', () => {
  it('is seen on the real smoke screen, and not on the running screen', () => {
    expect(screenSignals(SMOKE_TRUST_SCREEN).trust).toBe(true)
    expect(screenSignals(OLDER_TRUST_SCREEN).trust).toBe(true)
    expect(screenSignals(SMOKE_RUNNING_SCREEN).trust).toBe(false)
  })

  it('is its own state, not permission — with no hook row, while starting, and with a waiting row', () => {
    expect(liveStateOf(facts({}))).toBe('trust')
    expect(liveStateOf(facts({ starting: false }))).toBe('trust')
    const waiting = {
      state: 'waiting' as const,
      updatedAt: NOW,
      restoredUnconfirmed: false,
      question: false,
      usageLimit: false,
      failed: false
    }
    expect(liveStateOf(facts({ row: waiting }))).toBe('trust')
    expect(liveStateOf(facts({ screen: OLDER_TRUST_SCREEN }))).toBe('trust')
  })

  it('refuses send and close with reason trust; wait stops on it as blocked', () => {
    const send = decideSend(facts({}))
    expect(send).toMatchObject({ ok: false, reason: 'trust', state: 'trust' })
    expect(!send.ok && send.message).toMatch(/Ben answers it/)
    expect(decideClose(facts({}))).toMatchObject({ ok: false, reason: 'trust' })
    expect(waitSatisfied('trust')).toBe(true)
    expect(blockedReasonOf('trust')).toMatchObject({ reason: 'trust' })
    expect(blockedReasonOf('permission')).toBeNull()
  })

  it('flags the board card like a prompt (needs you)', () => {
    expect(sessionStateOfBorca('trust')).toBe('permission')
    expect(sessionStateOfBorca('offline')).toBe('unknown')
  })

  it('does not hide a shell prompt or an exit behind it', () => {
    expect(liveStateOf(facts({ ptyExited: true }))).toBe('exited')
    expect(liveStateOf(facts({ agentExited: true }))).toBe('shell')
  })

  it('goes away once the dialog scrolled out of the last screen rows', () => {
    const later = `${SMOKE_TRUST_SCREEN}\n${Array.from({ length: 14 }, (_, i) => `line ${i}`).join('\n')}\n${SMOKE_RUNNING_SCREEN}`
    expect(screenSignals(later).trust).toBe(false)
  })
})
