import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import { normalizeTaskStagesConfig } from '../task-stages-config'
import { TaskStoreController, TASK_STORE_API_FILE, TASK_STORE_DIR } from './task-store-controller'
import {
  DEFAULT_TASK_STORE_CONFIG,
  normalizeTaskStoreConfig,
  type TaskStoreConfig
} from './task-store-config'
import { taskStoreSyncInput } from './task-store-sync'

let profileDir: string
let controller: TaskStoreController
let changes: number

beforeEach(async () => {
  profileDir = await mkdtemp(join(tmpdir(), 'borca-task-ctl-'))
  changes = 0
  controller = new TaskStoreController({
    profileDir,
    log: () => {},
    onChange: () => (changes += 1),
    interfaces: () => ({}),
    now: () => FIXTURE_NOW
  })
})

afterEach(async () => {
  await controller.stop()
  await rm(profileDir, { recursive: true, force: true })
})

const on = (over: Partial<TaskStoreConfig> = {}): TaskStoreConfig => ({
  ...DEFAULT_TASK_STORE_CONFIG,
  enabled: true,
  // Port 0: the OS picks a free port (the config parser itself only allows 1024–65535).
  api: { enabled: true, port: 0, tailscale: false },
  ...over
})

const sync = (config: TaskStoreConfig | null) =>
  controller.sync(config ? { config, bots: fixtureBots(), importOptions: () => ({}) } : null)

async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false
  )
}

describe('task store config', () => {
  it('is off by default and keeps a task-stages.json without "taskStore" unchanged', () => {
    expect(normalizeTaskStagesConfig({ enabled: true }).taskStore).toEqual(
      DEFAULT_TASK_STORE_CONFIG
    )
    expect(DEFAULT_TASK_STORE_CONFIG.enabled).toBe(false)
    expect(
      normalizeTaskStoreConfig({ enabled: true, dir: 'relative/path', api: { port: 80 } })
    ).toEqual({
      enabled: true,
      dir: null,
      api: { enabled: true, port: 6791, tailscale: false },
      satellites: {},
      central: null
    })
  })

  it('reads satellites (central) and central (satellite); bad entries are dropped', () => {
    expect(
      normalizeTaskStoreConfig({
        enabled: true,
        satellites: {
          'Mac-Mini': { projects: ['zhy', 'Bad Project', 'zhy'] },
          macbook: { projects: ['duricor', 'ditlo', 'whippets'] },
          empty: { projects: [] }
        },
        central: { url: 'http://100.64.0.10:6791/', tokenFile: '/Users/x/.borca/m.token' }
      })
    ).toMatchObject({
      satellites: {
        'mac-mini': { projects: ['zhy'] },
        macbook: { projects: ['duricor', 'ditlo', 'whippets'] }
      },
      central: {
        url: 'http://100.64.0.10:6791',
        tokenFile: '/Users/x/.borca/m.token',
        pollSeconds: 5
      }
    })
    for (const central of [
      { url: 'http://100.64.0.10', tokenFile: '/a/b' },
      { url: 'http://100.64.0.10:6791/v1', tokenFile: '/a/b' },
      { url: 'ftp://100.64.0.10:6791', tokenFile: '/a/b' },
      { url: 'http://100.64.0.10:6791', tokenFile: 'relative.token' }
    ]) {
      expect(normalizeTaskStoreConfig({ enabled: true, central }).central).toBeNull()
    }
  })

  it('gives the controller nothing while task-stages itself is off', () => {
    expect(
      taskStoreSyncInput(normalizeTaskStagesConfig({ taskStore: { enabled: true } }), () => null)
    ).toBeNull()
    const input = taskStoreSyncInput(
      normalizeTaskStagesConfig({ enabled: true, taskStore: { enabled: true } }),
      () => null,
      () => 'DESKTOP-DR4BFHS'
    )
    expect(input?.config?.enabled).toBe(true)
    expect(input?.bots.localMachine).toBe('desktop')
  })
})

describe('TaskStoreController', () => {
  it('does nothing while disabled: no folder, no port, no board data', async () => {
    await sync({ ...DEFAULT_TASK_STORE_CONFIG })
    await sync(null)
    expect(controller.boardData()).toBeUndefined()
    expect(await exists(join(profileDir, TASK_STORE_DIR))).toBe(false)
    expect(changes).toBe(0)
  })

  it('opens the store in the profile, writes tokens and api.json, and closes again', async () => {
    await sync(on())
    const root = join(profileDir, TASK_STORE_DIR)
    expect(await exists(join(root, 'tokens', 'admin.token'))).toBe(true)
    expect(await exists(join(root, 'tokens', 'bots', 'mayou.token'))).toBe(true)
    const api = JSON.parse(await readFile(join(root, TASK_STORE_API_FILE), 'utf8'))
    expect(api.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
    expect(controller.boardData()!.projects.map((p) => [p.project, p.status])).toEqual([
      ['zhy', 'ok'],
      ['duricor', 'ok'],
      ['ditlo', 'ok'],
      ['whippets', 'ok']
    ])
    const token = (await readFile(join(root, 'tokens', 'bots', 'mayou.token'), 'utf8')).trim()
    const res = await fetch(`${api.url}/v1/whoami`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(res.status).toBe(200)
    expect(changes).toBeGreaterThan(0)
    await sync({ ...on(), enabled: false })
    expect(controller.boardData()).toBeUndefined()
    expect(await exists(join(root, TASK_STORE_API_FILE))).toBe(false)
    await expect(fetch(`${api.url}/v1/whoami`)).rejects.toThrow()
  })

  it('uses taskStore.dir when given and can run without the API', async () => {
    const dir = join(profileDir, 'elsewhere')
    await sync(on({ dir, api: { enabled: false, port: 0, tailscale: false } }))
    expect(await exists(join(dir, 'projects', 'zhy', 'registry.json'))).toBe(true)
    expect(await exists(join(dir, TASK_STORE_API_FILE))).toBe(false)
  })

  it('logs and stays on loopback when Tailscale is asked for but absent', async () => {
    const log = vi.fn()
    const c = new TaskStoreController({
      profileDir,
      log,
      onChange: () => {},
      interfaces: () => ({})
    })
    await c.sync({
      config: on({ api: { enabled: true, port: 0, tailscale: true } }),
      bots: fixtureBots(),
      importOptions: () => ({})
    })
    expect(log.mock.calls.map((call) => String(call[0])).join('\n')).toMatch(
      /Tailscale listener skipped/
    )
    await c.stop()
  })
})
