import { describe, expect, it, vi } from 'vitest'

const route = vi.hoisted(() =>
  vi.fn(async (input: { env: Record<string, string>; localHostShell: boolean }) => {
    if (input.localHostShell) {
      input.env.CLAUDE_CONFIG_DIR = 'C:/Users/User/.claude-zhy'
    }
    return null
  })
)
vi.mock('../../../task-stages/task-stages-claude-account-spawn', () => ({
  routeTaskStagesClaudeAccount: route
}))

import { assemblePtySpawnLaunchOptions } from './spawn-options-assembly'

const assemble = (overrides: Partial<Parameters<typeof assemblePtySpawnLaunchOptions>[0]> = {}) =>
  assemblePtySpawnLaunchOptions({
    args: { cols: 80, rows: 24, worktreeId: 'repo::/dl/mayou' },
    env: { KEEP: '1' },
    envToDelete: [],
    launchCommand: undefined,
    cwd: '/dl/mayou',
    isDaemonHostSpawn: true,
    preAdoptedStablePane: false,
    isNewSession: true,
    codexRuntime: 'host',
    expectedWslDistro: null,
    requestedAgentTeamsPath: undefined,
    selectedCodexHomePath: null,
    shellOverride: undefined,
    paneKey: null,
    sessionId: undefined,
    spawnIntent: undefined,
    store: undefined,
    claudeAuth: null,
    ...overrides
  })

describe('Borca Claude account hook in the spawn assembly', () => {
  it('passes the workspace to the router and launches with the env it sets', async () => {
    route.mockClear()
    const { env, spawnOptions } = await assemble()
    expect(route).toHaveBeenCalledOnce()
    expect(route.mock.calls[0][0]).toMatchObject({
      worktreeId: 'repo::/dl/mayou',
      cwd: '/dl/mayou',
      localHostShell: true
    })
    expect(env).toMatchObject({ KEEP: '1', CLAUDE_CONFIG_DIR: 'C:/Users/User/.claude-zhy' })
    expect(spawnOptions.env?.CLAUDE_CONFIG_DIR).toBe('C:/Users/User/.claude-zhy')
  })

  it('marks SSH and WSL spawns as not local, so nothing is routed', async () => {
    route.mockClear()
    const ssh = await assemble({ args: { cols: 80, rows: 24, connectionId: 'ssh-1' } })
    const wsl = await assemble({ codexRuntime: 'wsl', expectedWslDistro: 'Ubuntu' })
    expect(route.mock.calls.map((call) => call[0].localHostShell)).toEqual([false, false])
    expect(ssh.env?.CLAUDE_CONFIG_DIR).toBeUndefined()
    expect(wsl.env?.CLAUDE_CONFIG_DIR).toBeUndefined()
  })
})
