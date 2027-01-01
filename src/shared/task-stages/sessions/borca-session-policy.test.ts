import { describe, expect, it } from 'vitest'
import {
  checkSessionCwd,
  checkSessionMachine,
  checkSessionModel,
  pathInsideRoot,
  resolveSessionAccount,
  sessionSlug,
  sessionTitle,
  type SessionPolicyProject
} from './borca-session-policy'

const ZHY: SessionPolicyProject = {
  machines: ['desktop', 'mac-mini'],
  roots: { desktop: ['C:/Users/User/Documents/DL'] },
  claudeAccount: 'zhy',
  allowedAccounts: ['zhy'],
  models: ['opus', 'claude-fable-5-2']
}

const ACCOUNTS = {
  zhy: { label: 'zhy', configDir: 'C:/Users/User/.claude-zhy' },
  personal: { label: 'personal', configDir: 'C:/Users/User/.claude-personal' }
}

describe('pathInsideRoot', () => {
  it('accepts the root and folders inside it, any separators, Windows case-insensitive', () => {
    expect(pathInsideRoot('C:/Users/User/Documents/DL', 'C:/Users/User/Documents/DL')).toBe(true)
    expect(
      pathInsideRoot('c:\\users\\user\\documents\\dl\\mayou_apk', 'C:/Users/User/Documents/DL/')
    ).toBe(true)
    expect(pathInsideRoot('/Users/ben/DL/majsoul', '/Users/ben/DL')).toBe(true)
  })

  it('refuses siblings that only share a prefix, parents, and ".." tricks', () => {
    expect(pathInsideRoot('C:/Users/User/Documents/DL2', 'C:/Users/User/Documents/DL')).toBe(false)
    expect(pathInsideRoot('C:/Users/User/Documents', 'C:/Users/User/Documents/DL')).toBe(false)
    expect(
      pathInsideRoot('C:/Users/User/Documents/DL/../../AppData', 'C:/Users/User/Documents/DL')
    ).toBe(false)
    // POSIX paths stay case-sensitive.
    expect(pathInsideRoot('/users/ben/dl/x', '/Users/ben/DL')).toBe(false)
  })
})

describe('session launch checks', () => {
  it('allows only the project machines; an unknown machine is refused', () => {
    expect(checkSessionMachine('zhy', ZHY, 'desktop')).toBeNull()
    expect(checkSessionMachine('zhy', ZHY, 'macbook')?.code).toBe('machine-not-allowed')
    expect(checkSessionMachine('zhy', ZHY, null)?.code).toBe('machine-not-allowed')
  })

  it('needs a cwd inside the roots of that machine', () => {
    const roots = ['C:/Users/User/Documents/DL']
    expect(
      checkSessionCwd(
        'zhy',
        ZHY,
        'desktop',
        'C:/Users/User/Documents/DL/jx-mayou-own-platform',
        roots
      )
    ).toBeNull()
    expect(checkSessionCwd('zhy', ZHY, 'desktop', 'C:/Users/User/Desktop', roots)?.code).toBe(
      'cwd-not-allowed'
    )
    expect(checkSessionCwd('zhy', ZHY, 'mac-mini', '/Users/ben/DL', [])?.code).toBe(
      'cwd-not-allowed'
    )
  })

  it("uses the project's own Claude account and never falls back", () => {
    expect(resolveSessionAccount('zhy', ZHY, ACCOUNTS)).toEqual({
      key: 'zhy',
      label: 'zhy',
      configDir: 'C:/Users/User/.claude-zhy'
    })
    const none = { ...ZHY, claudeAccount: null, allowedAccounts: [] }
    expect(resolveSessionAccount('zhy', none, ACCOUNTS)).toMatchObject({ code: 'account-refused' })
    const notAllowed = { ...ZHY, claudeAccount: 'personal' }
    expect(resolveSessionAccount('zhy', notAllowed, ACCOUNTS)).toMatchObject({
      code: 'account-refused'
    })
    expect(resolveSessionAccount('zhy', ZHY, { personal: ACCOUNTS.personal })).toMatchObject({
      code: 'account-refused'
    })
  })

  it('accepts only listed models', () => {
    expect(checkSessionModel('zhy', ZHY, null)).toBeNull()
    expect(checkSessionModel('zhy', ZHY, 'opus')).toBeNull()
    expect(checkSessionModel('zhy', ZHY, 'haiku')?.code).toBe('model-not-allowed')
  })

  it('names terminals <task>-<bot>-<slug>-<role>', () => {
    expect(sessionSlug('Align brade results')).toBe('align-brade-results')
    expect(sessionSlug('对齐结果')).toBe('')
    expect(sessionTitle('ZHY-241', 'mayou', 'brade', 'client')).toBe('ZHY-241-mayou-brade-client')
    expect(sessionTitle('ZHY-241', 'mayou', '', 'review')).toBe('ZHY-241-mayou-task-review')
  })
})
