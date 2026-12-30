import { describe, expect, it } from 'vitest'
import {
  accountPathsEqual,
  applyClaudeAccountEnv,
  matchingClaudeAccountKeys,
  normalizeAccountPath,
  orcaOwnsClaudeConfigDir,
  parseClaudeAccounts,
  parseProjectClaudeAccount,
  parseProjectClaudeAccountUpdate,
  resolveClaudeAccount,
  updateProjectClaudeAccount,
  type TaskStagesClaudeAccountConfig
} from './task-stages-claude-account'

const accounts = {
  zhy: { label: 'zhy', configDir: 'C:/Users/User/.claude-zhy' },
  duricor: { label: 'Duricor', configDir: 'C:/Users/User/.claude-duricor' },
  personal: { label: 'personal', configDir: 'C:/Users/User/.claude-personal' }
}

function config(projectClaudeAccount: Record<string, string>): TaskStagesClaudeAccountConfig {
  return { claudeAccounts: accounts, projectClaudeAccount }
}

describe('parseClaudeAccounts', () => {
  it('keeps well-formed accounts and drops invalid entries', () => {
    expect(
      parseClaudeAccounts({
        zhy: { label: 'zhy', configDir: 'C:/Users/User/.claude-zhy' },
        win: { label: 'Win', configDir: 'C:\\Users\\User\\.claude-win' },
        unc: { configDir: '\\\\nas\\claude' },
        posix: { label: '  ', configDir: '/home/ben/.claude-p' },
        tilde: { label: 'x', configDir: '~/.claude-x' },
        relative: { label: 'x', configDir: '.claude-x' },
        empty: { label: 'x', configDir: '' },
        notObject: 'C:/x',
        'bad key!': { label: 'x', configDir: 'C:/x' },
        numberDir: { label: 'x', configDir: 3 }
      })
    ).toEqual({
      zhy: { label: 'zhy', configDir: 'C:/Users/User/.claude-zhy' },
      win: { label: 'Win', configDir: 'C:\\Users\\User\\.claude-win' },
      unc: { label: 'unc', configDir: '\\\\nas\\claude' },
      posix: { label: 'posix', configDir: '/home/ben/.claude-p' }
    })
  })
  it('returns {} for garbage', () => {
    expect(parseClaudeAccounts(null)).toEqual({})
    expect(parseClaudeAccounts(['zhy'])).toEqual({})
    expect(parseClaudeAccounts('zhy')).toEqual({})
  })
})

describe('parseProjectClaudeAccount', () => {
  it('keeps string mappings to well-formed account keys', () => {
    expect(
      parseProjectClaudeAccount({
        'C:/DL/mayou': 'zhy',
        mayou: 'duricor',
        blank: '',
        num: 3,
        ' ': 'zhy',
        typo: 'not a key'
      })
    ).toEqual({ 'C:/DL/mayou': 'zhy', mayou: 'duricor' })
    expect(parseProjectClaudeAccount(undefined)).toEqual({})
  })
})

describe('path normalization', () => {
  it('normalizes separators and trailing slashes', () => {
    expect(normalizeAccountPath('C:\\DL\\mayou\\')).toBe('C:/DL/mayou')
    expect(normalizeAccountPath('/home/ben//dl/')).toBe('/home/ben/dl')
    expect(normalizeAccountPath('\\\\nas\\share\\')).toBe('//nas/share')
    expect(normalizeAccountPath('/')).toBe('/')
  })
  it('is case-insensitive only for Windows-style paths', () => {
    expect(accountPathsEqual('C:\\Users\\User\\DL\\Mayou', 'c:/users/user/dl/mayou/')).toBe(true)
    expect(accountPathsEqual('/home/ben/DL', '/home/ben/dl')).toBe(false)
    expect(accountPathsEqual('/home/ben/dl/', '/home/ben/dl')).toBe(true)
    expect(accountPathsEqual('C:/DL/mayou', 'C:/DL/mayou-client')).toBe(false)
  })
})

describe('resolveClaudeAccount', () => {
  it('prefers exact path over space over project name', () => {
    const c = config({
      'C:/DL/mayou': 'zhy',
      mayou: 'duricor',
      Mayou: 'personal',
      game: 'personal'
    })
    expect(
      resolveClaudeAccount({ repoPath: 'C:\\DL\\Mayou', space: 'mayou', projectName: 'game' }, c)
    ).toMatchObject({ key: 'zhy', via: 'path', matchedKey: 'C:/DL/mayou' })
    expect(
      resolveClaudeAccount(
        { repoPath: 'C:/DL/other', space: ['x', 'mayou'], projectName: 'game' },
        c
      )
    ).toMatchObject({ key: 'duricor', via: 'space' })
    expect(
      resolveClaudeAccount({ repoPath: 'C:/DL/other', space: [], projectName: 'GAME' }, c)
    ).toMatchObject({ key: 'personal', via: 'project', configDir: accounts.personal.configDir })
  })
  it('prefers the worktree folder over its repo root', () => {
    const c = config({ 'C:/DL/mayou': 'zhy', 'C:/DL/mayou-wt/brade': 'duricor' })
    expect(
      resolveClaudeAccount({ repoPath: 'C:/DL/mayou', worktreePath: 'C:/DL/mayou-wt/brade' }, c)
        ?.key
    ).toBe('duricor')
    expect(
      resolveClaudeAccount({ repoPath: 'C:/DL/mayou', worktreePath: 'C:/DL/mayou-wt/other' }, c)
        ?.key
    ).toBe('zhy')
  })
  it('does not match a path key against names, nor a parent folder', () => {
    const c = config({ 'C:/DL': 'zhy', mayou: 'duricor' })
    expect(resolveClaudeAccount({ repoPath: 'C:/DL/mayou' }, c)).toBeNull()
    expect(resolveClaudeAccount({ projectName: 'C:/DL' }, c)).toBeNull()
  })
  it('returns null for an unknown account key instead of falling through', () => {
    const c = config({ 'C:/DL/mayou': 'gone', mayou: 'zhy' })
    expect(resolveClaudeAccount({ repoPath: 'C:/DL/mayou', space: 'mayou' }, c)).toBeNull()
  })
  it('returns null when nothing is mapped', () => {
    expect(resolveClaudeAccount({ repoPath: 'C:/DL/mayou', space: 'mayou' }, config({}))).toBeNull()
    expect(resolveClaudeAccount({}, config({ mayou: 'zhy' }))).toBeNull()
  })
  it('lists every matching key, most specific first', () => {
    expect(
      matchingClaudeAccountKeys(
        { repoPath: 'C:/DL/mayou', space: 'mayou', projectName: 'mayou' },
        { mayou: 'duricor', 'c:\\dl\\mayou': 'zhy', other: 'zhy' }
      )
    ).toEqual([
      { key: 'c:\\dl\\mayou', via: 'path' },
      { key: 'mayou', via: 'space' }
    ])
  })
})

describe('applyClaudeAccountEnv', () => {
  it('sets CLAUDE_CONFIG_DIR on a new object without mutating the input', () => {
    const env = { PATH: '/bin', CLAUDE_CONFIG_DIR: '/home/ben/.claude' }
    const next = applyClaudeAccountEnv(env, accounts.zhy)
    expect(next).not.toBe(env)
    expect(next).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: accounts.zhy.configDir })
    expect(env).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: '/home/ben/.claude' })
  })
  it('returns the env unchanged when unmapped, keeping an inherited CLAUDE_CONFIG_DIR', () => {
    const inherited = { CLAUDE_CONFIG_DIR: 'C:/Users/User/.claude-cswap', PATH: 'x' }
    expect(applyClaudeAccountEnv(inherited, null)).toBe(inherited)
    expect(inherited.CLAUDE_CONFIG_DIR).toBe('C:/Users/User/.claude-cswap')
    const none: Record<string, string> = { PATH: 'x' }
    const out = applyClaudeAccountEnv(none, null)
    expect(out).toBe(none)
    expect('CLAUDE_CONFIG_DIR' in out).toBe(false)
  })
  it('drops other spellings of the name on Windows only', () => {
    const env = { Claude_Config_Dir: 'C:/old', PATH: 'x' }
    expect(applyClaudeAccountEnv(env, accounts.zhy, { caseInsensitiveKeys: true })).toEqual({
      PATH: 'x',
      CLAUDE_CONFIG_DIR: accounts.zhy.configDir
    })
    expect(applyClaudeAccountEnv(env, accounts.zhy)).toEqual({
      Claude_Config_Dir: 'C:/old',
      PATH: 'x',
      CLAUDE_CONFIG_DIR: accounts.zhy.configDir
    })
  })
})

describe('orcaOwnsClaudeConfigDir', () => {
  it('is true for any explicit Orca choice', () => {
    expect(orcaOwnsClaudeConfigDir({ selectedOrcaAccountId: 'acc-1', env: {} })).toBe(true)
    expect(
      orcaOwnsClaudeConfigDir({
        selectedOrcaAccountId: null,
        env: { ORCA_CLAUDE_INJECTED_CONFIG_DIR: '/data/claude-profiles/a' }
      })
    ).toBe(true)
    expect(
      orcaOwnsClaudeConfigDir({
        selectedOrcaAccountId: null,
        env: {},
        projectEnv: { CLAUDE_CONFIG_DIR: 'C:/x' }
      })
    ).toBe(true)
    expect(
      orcaOwnsClaudeConfigDir({
        selectedOrcaAccountId: null,
        env: {},
        claudeDefaultEnv: { CLAUDE_CONFIG_DIR: 'C:/x' }
      })
    ).toBe(true)
  })
  it('is false on System default, even with an inherited CLAUDE_CONFIG_DIR', () => {
    expect(
      orcaOwnsClaudeConfigDir({
        selectedOrcaAccountId: null,
        env: { CLAUDE_CONFIG_DIR: 'C:/Users/User/.claude', ORCA_CLAUDE_INJECTED_CONFIG_DIR: '' },
        projectEnv: { OTHER: '1' },
        claudeDefaultEnv: {}
      })
    ).toBe(false)
  })
})

describe('picker updates', () => {
  it('sets, removes and clears keys without mutating the input', () => {
    const mapping = { 'C:/DL/mayou': 'zhy', mayou: 'duricor', other: 'zhy' }
    expect(
      updateProjectClaudeAccount(mapping, { key: 'C:/DL/mayou', account: 'personal' })
    ).toEqual({ 'C:/DL/mayou': 'personal', mayou: 'duricor', other: 'zhy' })
    expect(
      updateProjectClaudeAccount(mapping, {
        key: 'C:/DL/mayou',
        account: null,
        clear: ['mayou']
      })
    ).toEqual({ other: 'zhy' })
    expect(mapping).toEqual({ 'C:/DL/mayou': 'zhy', mayou: 'duricor', other: 'zhy' })
  })
  it('validates IPC updates', () => {
    expect(parseProjectClaudeAccountUpdate({ key: 'C:/DL/mayou', account: 'zhy' })).toEqual({
      key: 'C:/DL/mayou',
      account: 'zhy',
      clear: []
    })
    expect(
      parseProjectClaudeAccountUpdate({ key: 'mayou', account: null, clear: ['C:/DL/mayou'] })
    ).toEqual({ key: 'mayou', account: null, clear: ['C:/DL/mayou'] })
    expect(parseProjectClaudeAccountUpdate({ key: '', account: 'zhy' })).toBeNull()
    expect(parseProjectClaudeAccountUpdate({ key: 'x', account: 'bad key' })).toBeNull()
    expect(parseProjectClaudeAccountUpdate({ key: 'x', account: undefined })).toBeNull()
    expect(parseProjectClaudeAccountUpdate({ key: 'x', account: null, clear: [3] })).toBeNull()
    expect(
      parseProjectClaudeAccountUpdate({ key: 'x', account: null, clear: Array(21).fill('k') })
    ).toBeNull()
    expect(parseProjectClaudeAccountUpdate('x')).toBeNull()
  })
})
