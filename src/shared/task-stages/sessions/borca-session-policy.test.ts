import { describe, expect, it } from 'vitest'
import {
  checkSessionCwd,
  checkSessionMachine,
  checkSessionModel,
  pathInsideRoot,
  pathMatchesRoot,
  resolveSessionAccount,
  strictlyInsideRoots,
  sessionSlug,
  sessionTitle,
  type SessionAccount,
  type SessionPolicyProject
} from './borca-session-policy'

const ZHY: SessionPolicyProject = {
  machines: ['desktop', 'mac-mini'],
  roots: { desktop: ['C:/Users/User/Documents/DL'] },
  claudeAccount: 'zhy',
  allowedAccounts: ['zhy'],
  models: ['opus', 'claude-fable-5-2']
}

const account = (key: string, configDir: string | null, over: Partial<SessionAccount> = {}) => ({
  key,
  label: key,
  configDir,
  projects: null,
  email: null,
  ...over
})

const ACCOUNTS = {
  zhy: account('zhy', 'C:/Users/User/.claude-zhy'),
  personal: account('personal', 'C:/Users/User/.claude-personal')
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

describe('pattern roots (name*)', () => {
  const DURICOR = '/Users/bnai/Documents/duricor*'
  it('allows folders of the parent starting with the name, and what is inside them', () => {
    expect(pathMatchesRoot('/Users/bnai/Documents/duricor', DURICOR)).toBe(true)
    expect(pathMatchesRoot('/Users/bnai/Documents/duricor-wpt/app', DURICOR)).toBe(true)
    expect(pathMatchesRoot('/Users/bnai/Documents/ditlo-web', DURICOR)).toBe(false)
    expect(pathMatchesRoot('/Users/bnai/Documents', DURICOR)).toBe(false)
    expect(pathMatchesRoot('/Users/bnai/Documents/x/duricor', DURICOR)).toBe(false)
    // POSIX names stay case-sensitive; Windows ones do not.
    expect(pathMatchesRoot('/Users/bnai/Documents/Duricor', DURICOR)).toBe(false)
    expect(pathMatchesRoot('c:\\users\\user\\dl\\Mayou_apk', 'C:/Users/User/DL/mayou*')).toBe(true)
    // A "*" anywhere else is not a pattern and allows nothing.
    expect(pathMatchesRoot('/Users/bnai/Documents/a', '/Users/bnai/*/a')).toBe(false)
  })

  it('never lets trust reach a root itself', () => {
    const roots = ['C:/Users/User/Documents/DL', '/Users/bnai/Documents/ditlo*']
    expect(strictlyInsideRoots('C:/Users/User/Documents/DL', roots)).toBe(false)
    expect(strictlyInsideRoots('C:/Users/User/Documents/DL/mayou', roots)).toBe(true)
    expect(strictlyInsideRoots('/Users/bnai/Documents/ditlo-web', roots)).toBe(true)
    expect(strictlyInsideRoots('/Users/bnai/Documents', roots)).toBe(false)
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
    expect(resolveSessionAccount('zhy', ZHY, ACCOUNTS)).toEqual(ACCOUNTS.zhy)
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

  it('refuses cross-account launches: an account that serves other projects, or shares a folder', () => {
    const MAC = {
      duricor: account('duricor', '/Users/bnai/.claude-duricor', { projects: ['duricor'] }),
      personal: account('personal', null, {
        projects: ['ditlo', 'whippets'],
        email: 'personal@example.invalid'
      })
    }
    const policy = (claudeAccount: string, allowed = [claudeAccount]): SessionPolicyProject => ({
      ...ZHY,
      claudeAccount,
      allowedAccounts: allowed
    })
    expect(resolveSessionAccount('duricor', policy('duricor'), MAC)).toEqual(MAC.duricor)
    expect(resolveSessionAccount('ditlo', policy('personal'), MAC)).toEqual(MAC.personal)
    expect(resolveSessionAccount('whippets', policy('personal'), MAC)).toEqual(MAC.personal)
    // A Duricor task on the personal account, a Ditlo/Whippets task on the Duricor account.
    for (const [project, key] of [
      ['duricor', 'personal'],
      ['ditlo', 'duricor'],
      ['whippets', 'duricor']
    ] as const) {
      const refused = resolveSessionAccount(project, policy(key), MAC)
      expect(refused).toMatchObject({ code: 'account-refused' })
      expect('message' in refused && refused.message).toContain(`not ${project}`)
    }
    // Two names for one folder (or two default logins) would hide a cross-account launch.
    const twin = { ...MAC, alias: account('alias', '/Users/bnai/.claude-duricor/') }
    expect(resolveSessionAccount('duricor', policy('duricor'), twin)).toMatchObject({
      code: 'account-refused',
      message: expect.stringContaining('same folder')
    })
    const twoDefaults = {
      ...MAC,
      other: account('other', null, { email: 'other@example.invalid' })
    }
    expect(resolveSessionAccount('ditlo', policy('personal'), twoDefaults)).toMatchObject({
      message: expect.stringContaining('same default ~/.claude login')
    })
    // Windows folders compare case-insensitively.
    const win = {
      zhy: account('zhy', 'C:/Users/User/.claude-zhy'),
      z2: account('z2', 'c:\\users\\user\\.CLAUDE-ZHY')
    }
    expect(resolveSessionAccount('zhy', ZHY, win)).toMatchObject({ code: 'account-refused' })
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
