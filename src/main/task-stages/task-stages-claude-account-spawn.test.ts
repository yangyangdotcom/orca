import { describe, expect, it, vi } from 'vitest'
import {
  claudeAccountTargetOf,
  routeTaskStagesClaudeAccount,
  spacesForPaths,
  type TaskStagesClaudeSpawnDeps,
  type TaskStagesClaudeSpawnInput
} from './task-stages-claude-account-spawn'
import { normalizeTaskStagesConfig, type TaskStagesConfig } from './task-stages-config'

const ZHY = 'C:/Users/User/.claude-zhy'

function makeConfig(overrides: Record<string, unknown> = {}): TaskStagesConfig {
  return normalizeTaskStagesConfig({
    enabled: true,
    claudeAccounts: {
      zhy: { label: 'zhy', configDir: ZHY },
      duricor: { label: 'duricor', configDir: 'C:/Users/User/.claude-duricor' }
    },
    projectClaudeAccount: { 'C:/DL/mayou': 'zhy', xiaoyao: 'duricor' },
    git: { repoPaths: { xiaoyao: 'C:\\DL\\xiaoyao' } },
    ...overrides
  })
}

function deps(
  config: TaskStagesConfig,
  extra: Partial<TaskStagesClaudeSpawnDeps> = {}
): TaskStagesClaudeSpawnDeps {
  return {
    profileDir: async () => '/profile',
    loadConfig: async () => config,
    platform: 'win32',
    warn: vi.fn(),
    ...extra
  }
}

const store = {
  getRepo: (id: string) =>
    id === 'repo-mayou'
      ? { path: 'C:\\DL\\Mayou', displayName: 'mayou' }
      : id === 'repo-x'
        ? { path: 'C:/DL/xiaoyao', displayName: 'xiaoyao' }
        : id === 'repo-other'
          ? { path: 'C:/DL/other', displayName: 'other' }
          : undefined
}

function input(overrides: Partial<TaskStagesClaudeSpawnInput> = {}): TaskStagesClaudeSpawnInput {
  return {
    env: { PATH: 'C:/bin' },
    worktreeId: 'repo-mayou::C:/DL/Mayou',
    cwd: 'C:/DL/Mayou',
    store,
    projectEnv: {},
    settings: undefined,
    localHostShell: true,
    ...overrides
  }
}

describe('routeTaskStagesClaudeAccount', () => {
  it('sets CLAUDE_CONFIG_DIR for a mapped repo path', async () => {
    const i = input()
    const account = await routeTaskStagesClaudeAccount(i, deps(makeConfig()))
    expect(account).toMatchObject({ key: 'zhy', via: 'path' })
    expect(i.env).toEqual({ PATH: 'C:/bin', CLAUDE_CONFIG_DIR: ZHY })
  })

  it('maps a space through git.repoPaths', async () => {
    const i = input({ worktreeId: 'repo-x::C:/DL/xiaoyao-wt/a', cwd: 'C:/DL/xiaoyao/sub' })
    expect((await routeTaskStagesClaudeAccount(i, deps(makeConfig())))?.key).toBe('duricor')
    expect(i.env.CLAUDE_CONFIG_DIR).toBe('C:/Users/User/.claude-duricor')
  })

  it('leaves an unmapped project exactly as inherited', async () => {
    const env = { PATH: 'C:/bin', CLAUDE_CONFIG_DIR: 'C:/Users/User/.claude' }
    const i = input({ env, worktreeId: 'repo-other::C:/DL/other', cwd: 'C:/DL/other' })
    expect(await routeTaskStagesClaudeAccount(i, deps(makeConfig()))).toBeNull()
    expect(i.env).toBe(env)
    expect(env).toEqual({ PATH: 'C:/bin', CLAUDE_CONFIG_DIR: 'C:/Users/User/.claude' })
  })

  it('leaves env untouched without CLAUDE_CONFIG_DIR when unmapped', async () => {
    const i = input({ worktreeId: undefined, cwd: 'C:/elsewhere' })
    expect(await routeTaskStagesClaudeAccount(i, deps(makeConfig()))).toBeNull()
    expect(i.env).toEqual({ PATH: 'C:/bin' })
  })

  it('does nothing while task-stages is disabled', async () => {
    const i = input()
    expect(await routeTaskStagesClaudeAccount(i, deps(makeConfig({ enabled: false })))).toBeNull()
    expect(i.env).toEqual({ PATH: 'C:/bin' })
  })

  it('does nothing for SSH / WSL / remote shells or without a profile', async () => {
    const remote = input({ localHostShell: false })
    expect(await routeTaskStagesClaudeAccount(remote, deps(makeConfig()))).toBeNull()
    expect(remote.env).toEqual({ PATH: 'C:/bin' })
    const noProfile = input()
    expect(
      await routeTaskStagesClaudeAccount(
        noProfile,
        deps(makeConfig(), { profileDir: async () => null })
      )
    ).toBeNull()
    expect(noProfile.env).toEqual({ PATH: 'C:/bin' })
  })

  it("never overrides Orca's own Claude account selection", async () => {
    const selected = input({
      settings: { activeClaudeManagedAccountId: 'acc-1' } as TaskStagesClaudeSpawnInput['settings']
    })
    expect(await routeTaskStagesClaudeAccount(selected, deps(makeConfig()))).toBeNull()
    expect(selected.env).toEqual({ PATH: 'C:/bin' })

    const injected = input({
      env: {
        CLAUDE_CONFIG_DIR: '/data/claude-profiles/a',
        ORCA_CLAUDE_INJECTED_CONFIG_DIR: '/data/claude-profiles/a'
      }
    })
    expect(await routeTaskStagesClaudeAccount(injected, deps(makeConfig()))).toBeNull()
    expect(injected.env.CLAUDE_CONFIG_DIR).toBe('/data/claude-profiles/a')

    const project = input({ projectEnv: { CLAUDE_CONFIG_DIR: 'C:/proj-claude' } })
    expect(await routeTaskStagesClaudeAccount(project, deps(makeConfig()))).toBeNull()
    expect(project.env).toEqual({ PATH: 'C:/bin' })
  })

  it('replaces another spelling of the name on Windows', async () => {
    const i = input({ env: { PATH: 'x', Claude_Config_Dir: 'C:/old' } })
    await routeTaskStagesClaudeAccount(i, deps(makeConfig()))
    expect(i.env).toEqual({ PATH: 'x', CLAUDE_CONFIG_DIR: ZHY })
  })

  it('never throws: a config error leaves env alone', async () => {
    const warn = vi.fn()
    const i = input()
    const result = await routeTaskStagesClaudeAccount(
      i,
      deps(makeConfig(), {
        loadConfig: async () => {
          throw new Error('boom')
        },
        warn
      })
    )
    expect(result).toBeNull()
    expect(i.env).toEqual({ PATH: 'C:/bin' })
    expect(warn).toHaveBeenCalledOnce()
  })
})

describe('claudeAccountTargetOf / spacesForPaths', () => {
  it('reads repo path and name from the store and the cwd as worktree path', () => {
    expect(
      claudeAccountTargetOf(
        { worktreeId: 'repo-mayou::C:/DL/Mayou', cwd: 'C:/DL/Mayou-wt/b', store },
        makeConfig()
      )
    ).toEqual({
      repoPath: 'C:\\DL\\Mayou',
      worktreePath: 'C:/DL/Mayou-wt/b',
      space: [],
      projectName: 'mayou'
    })
    expect(
      claudeAccountTargetOf({ worktreeId: 'x', cwd: undefined, store: {} }, makeConfig())
    ).toEqual({
      repoPath: null,
      worktreePath: null,
      space: [],
      projectName: null
    })
  })
  it('derives spaces from repoPaths and taskWorktrees keys', () => {
    const config = makeConfig({
      git: { repoPaths: { mayou: 'C:/DL/mayou', 'mac-mini:xiaoyao/brade': 'C:/DL/xy-brade' } },
      herdr: { taskWorktrees: { 'lele/client': 'C:/DL/lele-wt/client' } }
    })
    expect(spacesForPaths(['c:\\dl\\mayou\\src'], config)).toEqual(['mayou'])
    // Machine-qualified keys name folders on another computer.
    expect(spacesForPaths(['C:/DL/xy-brade'], config)).toEqual([])
    expect(spacesForPaths([null, 'C:/DL/lele-wt/client'], config)).toEqual(['lele'])
    expect(spacesForPaths(['C:/DL/mayou-client'], config)).toEqual([])
  })
})
