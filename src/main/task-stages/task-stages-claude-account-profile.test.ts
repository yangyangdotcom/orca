import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  routeTaskStagesClaudeAccount,
  setTaskStagesProfileDir,
  type TaskStagesClaudeSpawnInput
} from './task-stages-claude-account-spawn'
import { taskStagesConfigPath } from './task-stages-config'
import { TaskStagesService } from './task-stages-service'

const ZHY = '/accounts/zhy'
const PERSONAL = '/accounts/personal'
const roots: string[] = []
const services: TaskStagesService[] = []

beforeEach(() => setTaskStagesProfileDir(null))
afterEach(async () => {
  setTaskStagesProfileDir(null)
  for (const service of services.splice(0)) {
    service.stop()
  }
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function writeConfig(root: string, account: 'zhy' | 'personal'): Promise<void> {
  const path = taskStagesConfigPath(root)
  await writeFile(
    path,
    JSON.stringify({
      enabled: true,
      claudeAccounts: {
        zhy: { label: 'zhy', configDir: ZHY },
        personal: { label: 'personal', configDir: PERSONAL }
      },
      projectClaudeAccount: { '/work/mayou': account }
    })
  )
  // Keep mtime identical so only a profile change can invalidate the cache.
  await utimes(path, 1_700_000_000, 1_700_000_000)
}

async function profile(account: 'zhy' | 'personal'): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'task-stages-profile-'))
  roots.push(root)
  await writeConfig(root, account)
  return root
}

function input(): TaskStagesClaudeSpawnInput {
  return {
    env: { PATH: '/bin' },
    worktreeId: undefined,
    cwd: '/work/mayou',
    store: undefined,
    projectEnv: {},
    settings: undefined,
    localHostShell: true
  }
}

describe('registered task-stages profile', () => {
  it('routes default spawns using the registered profile and clears the cache when it changes', async () => {
    const first = await profile('zhy')
    const second = await profile('personal')

    const unset = input()
    expect(await routeTaskStagesClaudeAccount(unset)).toBeNull()
    expect(unset.env).toEqual({ PATH: '/bin' })

    setTaskStagesProfileDir(first)
    const a = input()
    expect((await routeTaskStagesClaudeAccount(a))?.key).toBe('zhy')
    expect(a.env.CLAUDE_CONFIG_DIR).toBe(ZHY)

    await writeConfig(first, 'personal')
    setTaskStagesProfileDir(first)
    expect((await routeTaskStagesClaudeAccount(input()))?.key).toBe('zhy')

    setTaskStagesProfileDir(second)
    const b = input()
    expect((await routeTaskStagesClaudeAccount(b))?.key).toBe('personal')
    expect(b.env.CLAUDE_CONFIG_DIR).toBe(PERSONAL)

    setTaskStagesProfileDir(first)
    expect((await routeTaskStagesClaudeAccount(input()))?.key).toBe('personal')

    await writeConfig(first, 'zhy')
    expect((await routeTaskStagesClaudeAccount(input()))?.key).toBe('personal')

    setTaskStagesProfileDir(null)
    const cleared = input()
    expect(await routeTaskStagesClaudeAccount(cleared)).toBeNull()
    expect(cleared.env).toEqual({ PATH: '/bin' })

    setTaskStagesProfileDir(first)
    expect((await routeTaskStagesClaudeAccount(input()))?.key).toBe('zhy')
  })

  it('registers the service profile on construction and keeps it when polling stops', async () => {
    const root = await profile('personal')
    const service = new TaskStagesService({
      profileDir: root,
      broadcast: () => {},
      writeFile: () => {}
    })
    services.push(service)

    expect((await routeTaskStagesClaudeAccount(input()))?.key).toBe('personal')
    service.stop()
    expect((await routeTaskStagesClaudeAccount(input()))?.key).toBe('personal')
  })
})
