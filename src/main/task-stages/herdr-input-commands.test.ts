import { describe, expect, it } from 'vitest'
import {
  assertReadOnlyHerdrInvocation,
  assertSafeHerdrInvocation,
  type HerdrInvocation
} from './herdr-commands'
import {
  assertHerdrInputInvocation,
  hcPermissionKeysInvocation,
  hcSendInvocation,
  HERDR_INPUT_LOCAL_ONLY_ERROR,
  HERDR_REPLY_MAX_CHARS,
  isHerdrPermissionDecision,
  parseSendHerdrInputArgs,
  permissionDecisionKeys,
  screenOffersPermissionDecision,
  validateHerdrReplyText
} from './herdr-input-commands'

const settings = { herdrApp: 'herdr-app', hc: 'hc', commandPrefix: [] as string[] }
const custom = { herdrApp: '/opt/herdr-app', hc: 'C:/hc/hc.exe', commandPrefix: [] as string[] }
const prefixed = { ...settings, commandPrefix: ['ssh', 'desktop'] }

describe('validateHerdrReplyText', () => {
  it('trims and accepts ordinary single-line text, including inner dashes and unicode', () => {
    expect(validateHerdrReplyText('  continue  ')).toEqual({ ok: true, text: 'continue' })
    expect(validateHerdrReplyText('use --dry-run first; then "push" & go 继续')).toEqual({
      ok: true,
      text: 'use --dry-run first; then "push" & go 继续'
    })
    expect(validateHerdrReplyText('x'.repeat(HERDR_REPLY_MAX_CHARS)).ok).toBe(true)
  })

  it('refuses empty, non-string and over-long text', () => {
    for (const bad of ['', '   ', 42, null, undefined, {}, 'x'.repeat(HERDR_REPLY_MAX_CHARS + 1)]) {
      expect(validateHerdrReplyText(bad).ok).toBe(false)
    }
  })

  it('refuses control characters that could add Enters or escape sequences', () => {
    for (const bad of [
      'yes\nrm -rf /',
      'a\rb',
      'a\tb',
      'a\u001b[2Jb',
      'a\u0000b',
      'a\u0003b',
      'a\u007fb',
      'a\u009bb',
      'a\u2028b',
      'a\u2029b'
    ]) {
      expect(validateHerdrReplyText(bad)).toMatchObject({ ok: false })
    }
  })

  it('refuses a leading dash so the text can never be parsed as an hc option', () => {
    for (const bad of ['--force', '-h', '-', '  --if idle']) {
      expect(validateHerdrReplyText(bad)).toMatchObject({ ok: false })
    }
  })
})

describe('permission keys', () => {
  it('maps decisions to Claude Code menu keys', () => {
    expect(permissionDecisionKeys('allow')).toEqual(['1'])
    expect(permissionDecisionKeys('allow-session')).toEqual(['2'])
    expect(permissionDecisionKeys('deny')).toEqual(['esc'])
  })

  it('recognises only the three decisions', () => {
    expect(isHerdrPermissionDecision('allow')).toBe(true)
    for (const bad of ['yes', 'ALLOW', '', 1, null, 'always']) {
      expect(isHerdrPermissionDecision(bad)).toBe(false)
    }
  })

  it('offers "always" only when option 2 is a Yes', () => {
    const three = "Do you want to proceed?\n❯ 1. Yes\n  2. Yes, and don't ask again\n  3. No"
    const two = 'Do you want to proceed?\n❯ 1. Yes\n  2. No'
    expect(screenOffersPermissionDecision(three, 'allow-session')).toBe(true)
    expect(screenOffersPermissionDecision(two, 'allow-session')).toBe(false)
    expect(screenOffersPermissionDecision(two, 'allow')).toBe(true)
    expect(screenOffersPermissionDecision(two, 'deny')).toBe(true)
  })
})

describe('input command builders', () => {
  it('builds hc send with the text as one argv element', () => {
    expect(hcSendInvocation(settings, 'mac-mini/t6', ' please continue; echo $HOME ')).toEqual({
      command: 'hc',
      args: ['send', 'mac-mini/t6', 'please continue; echo $HOME']
    })
    expect(hcSendInvocation(custom, 't1', 'go')).toEqual({
      command: 'C:/hc/hc.exe',
      args: ['send', 't1', 'go']
    })
  })

  it('builds hc keys for each decision', () => {
    expect(hcPermissionKeysInvocation(settings, 't3', 'allow')).toEqual({
      command: 'hc',
      args: ['keys', 't3', '1']
    })
    expect(hcPermissionKeysInvocation(settings, 't3', 'allow-session').args).toEqual([
      'keys',
      't3',
      '2'
    ])
    expect(hcPermissionKeysInvocation(settings, 't3', 'deny').args).toEqual(['keys', 't3', 'esc'])
  })

  it('refuses bad terminals, bad text and bad decisions', () => {
    expect(() => hcSendInvocation(settings, 't1; rm', 'hi')).toThrow()
    expect(() => hcSendInvocation(settings, '--force', 'hi')).toThrow()
    expect(() => hcSendInvocation(settings, 't1', 'a\nb')).toThrow()
    expect(() => hcSendInvocation(settings, 't1', '--force')).toThrow()
    expect(() =>
      hcPermissionKeysInvocation(settings, 't1', 'enter' as unknown as 'allow')
    ).toThrow()
  })

  it('refuses every input command when a command prefix (ssh) is set', () => {
    expect(() => hcSendInvocation(prefixed, 't1', 'hi')).toThrow(HERDR_INPUT_LOCAL_ONLY_ERROR)
    expect(() => hcPermissionKeysInvocation(prefixed, 't1', 'allow')).toThrow(
      HERDR_INPUT_LOCAL_ONLY_ERROR
    )
  })
})

describe('assertHerdrInputInvocation', () => {
  it('accepts exactly the built shapes', () => {
    for (const inv of [
      hcSendInvocation(settings, 't1', 'continue'),
      hcPermissionKeysInvocation(settings, 'mac-mini/t6', 'allow'),
      hcPermissionKeysInvocation(settings, 't1', 'allow-session'),
      hcPermissionKeysInvocation(settings, 't1', 'deny')
    ]) {
      expect(() => assertHerdrInputInvocation(settings, inv)).not.toThrow()
    }
  })

  it('refuses anything else', () => {
    const bad: HerdrInvocation[] = [
      { command: 'hc', args: ['send', 't1', 'hi', '--force'] },
      { command: 'hc', args: ['send', '--force', 't1', 'hi'] },
      { command: 'hc', args: ['send', 't1', '--force'] },
      { command: 'hc', args: ['send', 't1', 'a\nb'] },
      { command: 'hc', args: ['send', 't1', ' untrimmed'] },
      { command: 'hc', args: ['send', 't1', ''] },
      { command: 'hc', args: ['send', 't1'] },
      { command: 'hc', args: ['send', 't1;rm', 'hi'] },
      { command: 'hc', args: ['keys', 't1', 'enter'] },
      { command: 'hc', args: ['keys', 't1', 'ctrl+c'] },
      { command: 'hc', args: ['keys', 't1', '1', 'enter'] },
      { command: 'hc', args: ['keys', 't1', '3'] },
      { command: 'hc', args: ['read', 't1', '--lines', '25'] },
      { command: 'hc', args: ['run', 'rm', '-rf'] },
      { command: 'hc', args: ['kill', 't1', 'x'] },
      { command: 'herdr-app', args: ['send', 't1', 'hi'] },
      { command: 'other', args: ['keys', 't1', '1'] }
    ]
    for (const inv of bad) {
      expect(() => assertHerdrInputInvocation(settings, inv)).toThrow()
    }
  })

  it('refuses input over a command prefix even when the inner argv is well formed', () => {
    expect(() =>
      assertHerdrInputInvocation(prefixed, {
        command: 'ssh',
        args: ['desktop', 'hc', 'send', 't1', 'hi']
      })
    ).toThrow()
    expect(() =>
      assertHerdrInputInvocation(prefixed, { command: 'hc', args: ['send', 't1', 'hi'] })
    ).toThrow()
  })

  it('leaves the polling and click guards refusing send and keys', () => {
    for (const inv of [
      hcSendInvocation(settings, 't1', 'continue'),
      hcPermissionKeysInvocation(settings, 't1', 'allow'),
      hcPermissionKeysInvocation(settings, 't1', 'deny')
    ]) {
      expect(() => assertReadOnlyHerdrInvocation(settings, inv)).toThrow()
      expect(() => assertSafeHerdrInvocation(settings, inv)).toThrow()
    }
  })
})

describe('parseSendHerdrInputArgs', () => {
  it('defaults submit to true and passes the text through for the service to validate', () => {
    expect(parseSendHerdrInputArgs('t1', ' hi ', undefined)).toEqual({
      terminal: 't1',
      text: ' hi ',
      submit: true
    })
    expect(parseSendHerdrInputArgs('t1', 'hi', { submit: false })).toMatchObject({ submit: false })
  })

  it('refuses wrong types and oversized payloads', () => {
    for (const [terminal, text, options] of [
      [42, 'hi', undefined],
      ['', 'hi', undefined],
      ['t'.repeat(131), 'hi', undefined],
      ['t1', 7, undefined],
      ['t1', 'x'.repeat(HERDR_REPLY_MAX_CHARS * 2 + 1), undefined],
      ['t1', 'hi', null],
      ['t1', 'hi', 'yes'],
      ['t1', 'hi', { submit: 'no' }]
    ] as [unknown, unknown, unknown][]) {
      expect(parseSendHerdrInputArgs(terminal, text, options)).toHaveProperty('error')
    }
  })
})
