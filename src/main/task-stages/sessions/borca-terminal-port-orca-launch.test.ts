import { afterEach, describe, expect, it, vi } from 'vitest'
import { FLOATING_TERMINAL_WORKTREE_ID } from '#shared/workspace/identity/floating-workspace-id'
import { RuntimeAccountController } from '../../runtime/agent-session/environment/runtime-account-controller'
import { setupLayoutOwnerRuntime } from '../../runtime/terminal/layout/orca-runtime-layout-owner-start-fixture'
import type { TerminalCreateOptions } from '../../runtime/terminal/launch/terminal-create-options'
import { createOrcaTerminalPort } from './borca-terminal-port-orca'
import type { PortCreateInput } from './borca-terminal-port'

/**
 * Borca's real `create()` through Orca's real terminal create: launch scope, the agent launch planner
 * (resolveAgentTerminalCreateOptions, with its caller-supplied-launch guard) and the host account env
 * merge (prepareHostAgentTerminalLaunch) all run; only the PTY spawn is faked. borca.11 sent `env` with
 * `startupAgent: 'claude'` and every start on Windows failed there; the fake port never reached it.
 */

const CWD = 'C:/Users/User/Documents/DL/borca-pilot-smoke'
const ACCOUNT_DIR = 'C:/Users/User/.claude-mayou'
const ENV = {
  CLAUDE_CONFIG_DIR: ACCOUNT_DIR,
  BORCA_PROJECT: 'zhy',
  BORCA_TASK: 'ZHY-94',
  BORCA_SESSION: 'ZHY-94-s1',
  BORCA_BOT: 'mayou'
}
// As borca-session-runtime.ts builds it.
const ENV_TO_DELETE = [
  'HC_TERMINAL_ID',
  'WMUX_PTY_ID',
  'WMUX_WORKSPACE_ID',
  'WMUX_WORKSPACE_NAME',
  'WMUX_SURFACE_ID',
  'GH_TOKEN',
  'GITHUB_TOKEN'
]
const CHINESE = '请先读 README.md，然后在 notes.md 里写下你的计划。'
// A --prompt-file prompt: many lines, Chinese, well past any typed-line budget (≈ 40 KB).
const LONG_PROMPT = Array.from({ length: 400 }, (_, i) => `第 ${i + 1} 步：${CHINESE}`).join('\n')

const realPlatform = process.platform
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

afterEach(() => {
  setPlatform(realPlatform)
  vi.restoreAllMocks()
})

type SpawnArgs = {
  command?: string
  env?: Record<string, string>
  envToDelete?: string[]
  cwd?: string
}

function startBorca(settings: Record<string, unknown> = {}) {
  const { runtime, spawn, store } = setupLayoutOwnerRuntime()
  Object.assign(store, { getSettings: () => settings })
  // The floating workspace Borca files its terminals under, at the session's folder.
  Object.assign(runtime.parts.catalog, {
    resolveTerminalWorkspaceLaunchScope: vi.fn(async () => ({
      id: FLOATING_TERMINAL_WORKTREE_ID,
      path: CWD,
      connectionId: null,
      repo: null,
      folderWorkspace: null
    }))
  })
  const launches = runtime.parts.launches
  const createTerminal = vi.spyOn(launches, 'createTerminal')
  const followup = vi
    .spyOn(runtime.parts.startupPrompts, 'deliverStartupFollowup')
    .mockResolvedValue(undefined as never)
  const port = createOrcaTerminalPort({
    runtime: () => runtime,
    agentRows: { getStatusSnapshotForPane: () => [], subscribeEnrichedStatus: () => () => {} }
  })
  const create = (input: Partial<PortCreateInput> = {}) =>
    port.create({
      cwd: CWD,
      title: 'ZHY-94-s1 smoke',
      env: { ...ENV },
      envToDelete: [...ENV_TO_DELETE],
      model: 'opus',
      prompt: null,
      ...input
    })
  const spawned = (): SpawnArgs[] => spawn.mock.calls.map(([args]) => args as SpawnArgs)
  const sentOptions = (): TerminalCreateOptions => {
    const call = createTerminal.mock.calls.at(-1)
    if (!call) {
      throw new Error('Borca never asked Orca for a terminal')
    }
    return call[1]!
  }
  return { runtime, create, spawned, sentOptions, followup }
}

describe.each(['linux', 'win32'] as const)(
  "Borca's session start through Orca on %s",
  (platform) => {
    it('starts claude with the model, the account env and the deletions', async () => {
      setPlatform(platform)
      const { create, spawned, sentOptions, followup } = startBorca()

      const created = await create()

      expect(sentOptions()).not.toHaveProperty('env')
      expect(sentOptions()).toMatchObject({ startupAgent: 'claude', accountEnv: ENV })
      expect(created.ptyId).toBe('pty-1')
      expect(created.promptDelivery).toBe('none')
      expect(followup).not.toHaveBeenCalled()
      const [spawn] = spawned()
      expect(spawned()).toHaveLength(1)
      expect(spawn!.command).toMatch(/^claude /)
      expect(spawn!.command).toMatch(/["']--model["'] ["']opus["']/)
      expect(spawn!.env).toMatchObject(ENV)
      expect(spawn!.envToDelete).toEqual(expect.arrayContaining(ENV_TO_DELETE))
      for (const key of ENV_TO_DELETE) {
        expect(spawn!.env).not.toHaveProperty(key)
      }
      expect(spawn!.cwd).toBe(CWD)
    })

    it("keeps Borca's account over the Claude account selected in Orca", async () => {
      setPlatform(platform)
      vi.spyOn(RuntimeAccountController.prototype, 'hostLaunchEnvFor').mockReturnValue({
        CLAUDE_CONFIG_DIR: 'C:/Users/User/.orca-selected-claude'
      })
      const { create, spawned } = startBorca()

      await create()

      expect(spawned()[0]!.env?.CLAUDE_CONFIG_DIR).toBe(ACCOUNT_DIR)
    })

    it('carries a short Chinese prompt and a long one on the launch line, verbatim', async () => {
      setPlatform(platform)
      for (const prompt of [CHINESE, LONG_PROMPT]) {
        const { create, spawned, followup } = startBorca()

        const created = await create({ prompt })

        expect(created.promptDelivery).toBe('launch-line')
        expect(followup).not.toHaveBeenCalled()
        const command = spawned()[0]!.command!
        expect(command).toMatch(/^claude /)
        // POSIX shells quote the text as is; PowerShell writes each newline as `n.
        const onLine = platform === 'win32' ? prompt.replaceAll('\n', '`n') : prompt
        expect(command).toContain(onLine)
      }
    })

    it('refuses the options borca.11 sent (env with startupAgent) in Orca, before any spawn', async () => {
      setPlatform(platform)
      const { runtime, create, spawned, sentOptions } = startBorca()
      await create({ prompt: CHINESE })
      const options = sentOptions()

      await expect(
        runtime.parts.launches.createTerminal(`id:${FLOATING_TERMINAL_WORKTREE_ID}`, {
          ...options,
          env: options.accountEnv
        })
      ).rejects.toThrow('startupAgent claude cannot combine with a caller-supplied launch.')
      expect(spawned()).toHaveLength(1)
    })
  }
)

it('hands a prompt the launch line cannot carry (cmd.exe, multi-line) to Orca follow-up delivery', async () => {
  setPlatform('win32')
  const { create, spawned, followup } = startBorca({ terminalWindowsShell: 'cmd.exe' })

  const created = await create({ prompt: LONG_PROMPT })

  expect(created.promptDelivery).toBe('follow-up')
  const command = spawned()[0]!.command!
  expect(command).toMatch(/^claude /)
  expect(command).toMatch(/"--model" "opus"/)
  expect(command).not.toContain(CHINESE)
  expect(spawned()[0]!.env).toMatchObject(ENV)
  expect(followup).toHaveBeenCalledTimes(1)
  expect(followup.mock.calls[0]![0]).toBe(created.handle)
  expect(followup.mock.calls[0]![1]).toEqual({ agent: 'claude', prompt: LONG_PROMPT })
})
