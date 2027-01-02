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
import {
  parseCloseTaskInput,
  parseCreateTaskInput,
  parseUpdateTaskInput
} from '#shared/task-stages/task-store/task-store-input'
import type { StoreIdentity } from '#shared/task-stages/task-store/task-store-types'
import { machineTokenPath } from './task-store-tokens'
import { PR_STATUS_FILE } from './task-store-pr-poller'
import type { GhRunner } from './task-store-pr-status-gh'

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
      normalizeTaskStoreConfig({
        enabled: true,
        dir: 'relative/path',
        api: { port: 80 }
      })
    ).toEqual({
      enabled: true,
      dir: null,
      api: { enabled: true, port: 6791, tailscale: false },
      satellites: {},
      central: null,
      centralError: null,
      prStatus: { enabled: true, intervalSeconds: 150 }
    })
  })

  it('reads taskStore.prStatus: on by default, interval clamped to 60–3600, invalid → 150', () => {
    const pr = (prStatus: unknown) => normalizeTaskStoreConfig({ enabled: true, prStatus }).prStatus
    expect(pr(undefined)).toEqual({ enabled: true, intervalSeconds: 150 })
    expect(pr({ enabled: false })).toEqual({ enabled: false, intervalSeconds: 150 })
    expect(pr({ enabled: 'no' })).toEqual({ enabled: true, intervalSeconds: 150 })
    expect(pr({ intervalSeconds: 300 }).intervalSeconds).toBe(300)
    expect(pr({ intervalSeconds: 10 }).intervalSeconds).toBe(60)
    expect(pr({ intervalSeconds: 99_999 }).intervalSeconds).toBe(3600)
    expect(pr({ intervalSeconds: 90.6 }).intervalSeconds).toBe(91)
    for (const bad of ['300', null, Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      expect(pr({ intervalSeconds: bad }).intervalSeconds).toBe(150)
    }
    expect(pr('on')).toEqual({ enabled: true, intervalSeconds: 150 })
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
        central: {
          url: 'http://100.64.0.10:6791/',
          tokenFile: '/Users/x/.borca/m.token'
        }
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

  it('treats a present but invalid taskStore.central as an error, never as standalone', () => {
    for (const central of [undefined, null]) {
      expect(normalizeTaskStoreConfig({ enabled: true, central })).toMatchObject({
        central: null,
        centralError: null
      })
    }
    const invalid: [unknown, RegExp][] = [
      [{ tokenFile: '/a/b' }, /central\.url/],
      [{ url: 'http://<central Tailscale IPv4>:6791', tokenFile: '/a/b' }, /placeholder/],
      [{ url: 'http://100.64.0.10', tokenFile: '/a/b' }, /central\.url/],
      [{ url: 'ftp://100.64.0.10:6791', tokenFile: '/a/b' }, /central\.url/],
      [{ url: 'http://100.64.0.10:6791', tokenFile: 'relative.token' }, /tokenFile/],
      [{ url: 'http://100.64.0.10:6791' }, /tokenFile/],
      [{ url: 6791, tokenFile: '/a/b' }, /central\.url/],
      ['http://100.64.0.10:6791', /must be an object/],
      [[], /must be an object/],
      [true, /must be an object/],
      [{}, /central\.url/]
    ]
    for (const [central, message] of invalid) {
      const config = normalizeTaskStoreConfig({ enabled: true, central })
      expect(config.central).toBeNull()
      expect(config.centralError).toMatch(message)
    }
  })

  it('gives the controller nothing while task-stages itself is off', () => {
    expect(
      taskStoreSyncInput(normalizeTaskStagesConfig({ taskStore: { enabled: true } }), () => null)
    ).toBeNull()
    const input = taskStoreSyncInput(
      normalizeTaskStagesConfig({
        enabled: true,
        taskStore: { enabled: true }
      }),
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

  it('fails closed on an invalid taskStore.central: no store, no link, anything running closed', async () => {
    const log = vi.fn()
    const c = new TaskStoreController({
      profileDir,
      log,
      onChange: () => {},
      interfaces: () => ({}),
      now: () => FIXTURE_NOW,
      fetch: (() => Promise.reject(new Error('offline'))) as typeof fetch
    })
    const run = (config: TaskStoreConfig) =>
      c.sync({
        config,
        bots: fixtureBots(),
        importOptions: () => ({}),
        machine: 'mac-mini'
      })
    // Only the parsed central fields: on() keeps port 0 for the test.
    const withCentral = (central: unknown) => {
      const parsed = normalizeTaskStoreConfig({ enabled: true, central })
      return on({ central: parsed.central, centralError: parsed.centralError })
    }
    const broken = withCentral({ tokenFile: '/a/b' })
    const broken2 = withCentral({
      url: 'http://<central Tailscale IPv4>:6791',
      tokenFile: '/a/b'
    })
    const root = join(profileDir, TASK_STORE_DIR)
    const idle = async () => {
      expect(c.store).toBeNull()
      expect(c.centralLink).toBeNull()
      expect(c.sessionStore).toBeNull()
      expect(c.boardData()).toBeUndefined()
      expect(await exists(join(root, TASK_STORE_API_FILE))).toBe(false)
    }
    const errors = () =>
      log.mock.calls.map((call) => String(call[0])).filter((m) => /ERROR/.test(m))

    // Fresh start with a broken block: nothing is created at all.
    await run(broken)
    await idle()
    expect(await exists(root)).toBe(false)
    await run(broken)
    expect(errors()).toHaveLength(1)
    expect(errors()[0]).toMatch(/taskStore\.central\.url.*no central link/i)

    // A standalone store that gets a broken central block is closed, not kept.
    await run(on())
    const api = JSON.parse(await readFile(join(root, TASK_STORE_API_FILE), 'utf8'))
    expect(c.store).not.toBeNull()
    await run(broken2)
    await idle()
    await expect(fetch(`${api.url}/v1/whoami`)).rejects.toThrow()
    expect(errors()).toHaveLength(2)
    expect(errors()[1]).toMatch(/placeholder/)

    // A running satellite whose block breaks is stopped too.
    await run(
      on({
        central: {
          url: 'http://127.0.0.1:9',
          tokenFile: join(profileDir, 'm.token'),
          pollSeconds: 5
        }
      })
    )
    expect(c.centralLink).not.toBeNull()
    await run(broken)
    await idle()
    expect(errors()).toHaveLength(3)

    // Only removing the key (or null) returns to a standalone store.
    await run(on({ central: null, centralError: null }))
    expect(c.store).not.toBeNull()
    await c.stop()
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

describe('PR status', () => {
  const ADMIN: StoreIdentity = { kind: 'admin' }
  const OPEN_PR = 'https://github.com/org/app/pull/1'
  const RECENT_PR = 'https://github.com/org/app/pull/2'
  const OLD_PR = 'https://github.com/org/app/pull/3'
  const DITLO_PR = 'https://github.com/org/ditlo/pull/4'
  const DAY = 24 * 3_600_000
  let clock: number
  let ghCalls: string[]
  const gh: GhRunner = async (args) => {
    ghCalls.push(args[2]!)
    return {
      ok: true,
      stdout: JSON.stringify({
        number: Number(args[2]!.split('/').pop()),
        state: 'MERGED',
        isDraft: false,
        mergedAt: '2027-01-02T11:07:27Z',
        reviewDecision: '',
        statusCheckRollup: []
      })
    }
  }
  const controllers: TaskStoreController[] = []
  const make = (over: Partial<ConstructorParameters<typeof TaskStoreController>[0]> = {}) => {
    const c = new TaskStoreController({
      profileDir,
      log: () => {},
      onChange: () => (changes += 1),
      interfaces: () => ({}),
      now: () => clock,
      ghRunner: gh,
      // Rounds are driven by the test.
      prFirstRoundMs: 3_600_000,
      ...over
    })
    controllers.push(c)
    return c
  }
  const task = async (c: TaskStoreController, key: string, pr: string, project = 'zhy') => {
    const owner = project === 'zhy' ? 'mayou' : project
    const created = await c.store!.create(
      ADMIN,
      parseCreateTaskInput({ key, title: key, project, ownerBot: owner })
    )
    await c.store!.update(ADMIN, created.task.id, parseUpdateTaskInput({ addPrs: [pr] }))
    return created.task.id
  }

  beforeEach(() => {
    clock = FIXTURE_NOW
    ghCalls = []
  })
  afterEach(async () => {
    for (const c of controllers.splice(0)) {
      await c.stop()
    }
  })

  it("central: polls open and recently closed tasks' PRs and the board carries their status", async () => {
    const c = make()
    await c.sync({ config: on(), bots: fixtureBots(), importOptions: () => ({}) })
    clock = FIXTURE_NOW - 10 * DAY
    const old = await task(c, 'old', OLD_PR)
    await c.store!.close(ADMIN, old, parseCloseTaskInput({}, 'done'))
    clock = FIXTURE_NOW - 2 * DAY
    const recent = await task(c, 'recent', RECENT_PR)
    await c.store!.close(ADMIN, recent, parseCloseTaskInput({}, 'done'))
    clock = FIXTURE_NOW
    const open = await task(c, 'open', OPEN_PR)
    await task(c, 'again', OPEN_PR)

    expect(c.prPoller).not.toBeNull()
    expect(c.boardData()!.prStatus).toEqual({})
    const before = changes
    await c.prPoller!.round()
    expect(ghCalls.sort()).toEqual([OPEN_PR, RECENT_PR])
    expect(changes).toBeGreaterThan(before)
    const board = c.boardData()!
    expect(Object.keys(board.prStatus!).sort()).toEqual([OPEN_PR, RECENT_PR])
    expect(board.prStatus![OPEN_PR]).toMatchObject({ ok: true, state: 'merged', number: 1 })
    const root = join(profileDir, TASK_STORE_DIR)
    const cache = JSON.parse(await readFile(join(root, PR_STATUS_FILE), 'utf8'))
    expect(Object.keys(cache.statuses).sort()).toEqual([OPEN_PR, RECENT_PR])

    // Unlinked from both tasks: gone from the board at once, before the next round.
    for (const id of [open, 'ZHY-4']) {
      await c.store!.update(ADMIN, id, parseUpdateTaskInput({ removePrs: [OPEN_PR] }))
    }
    expect(Object.keys(c.boardData()!.prStatus!)).toEqual([RECENT_PR])

    // A restart shows the cached status before gh is asked again.
    await c.sync(null)
    expect(c.prPoller).toBeNull()
    ghCalls = []
    const again = make()
    await again.sync({ config: on(), bots: fixtureBots(), importOptions: () => ({}) })
    await vi.waitFor(() => expect(again.boardData()!.prStatus![RECENT_PR]).toBeDefined())
    expect(ghCalls).toEqual([])
  })

  it('off: no poller, no prStatus on the board, gh never run; interval changes restart it', async () => {
    const c = make()
    const config = (enabled: boolean, intervalSeconds = 150) =>
      c.sync({
        config: on({ prStatus: { enabled, intervalSeconds } }),
        bots: fixtureBots(),
        importOptions: () => ({})
      })
    await config(false)
    await task(c, 'open', OPEN_PR)
    expect(c.prPoller).toBeNull()
    expect(c.boardData()).not.toHaveProperty('prStatus')
    await config(true)
    const first = c.prPoller
    expect(first).not.toBeNull()
    await config(true)
    expect(c.prPoller).toBe(first)
    await config(true, 600)
    expect(c.prPoller).not.toBe(first)
    await config(false)
    expect(c.prPoller).toBeNull()
    expect(c.boardData()).not.toHaveProperty('prStatus')
    // A stopped poller's round does nothing.
    await first!.round()
    expect(ghCalls).toEqual([])
  })

  it("a satellite never polls; its board and mirror carry the central store's PRs in its scope", async () => {
    const central = make()
    await central.sync({
      config: on({ satellites: { macbook: { projects: ['ditlo'] } } }),
      bots: fixtureBots(),
      importOptions: () => ({})
    })
    await task(central, 'zhy-open', OPEN_PR)
    await task(central, 'ditlo-open', DITLO_PR, 'ditlo')
    await central.prPoller!.round()
    expect(Object.keys(central.boardData()!.prStatus!).sort()).toEqual([OPEN_PR, DITLO_PR])

    const root = join(profileDir, TASK_STORE_DIR)
    const api = JSON.parse(await readFile(join(root, TASK_STORE_API_FILE), 'utf8'))
    const satCalls: string[] = []
    const satDir = join(profileDir, 'macbook-borca')
    const satellite = make({
      profileDir: join(profileDir, 'macbook'),
      ghRunner: async (args) => {
        satCalls.push(args.join(' '))
        return { ok: false, kind: 'missing', code: null, stderr: '' }
      },
      prFirstRoundMs: 0
    })
    await satellite.sync({
      config: on({
        dir: satDir,
        central: { url: api.url, tokenFile: machineTokenPath(root, 'macbook'), pollSeconds: 0 }
      }),
      bots: fixtureBots(),
      importOptions: () => ({}),
      machine: 'macbook'
    })
    expect(await satellite.centralLink!.refresh()).toBe(true)
    expect(satellite.prPoller).toBeNull()
    const board = satellite.boardData()!
    expect(board.projects.map((p) => p.project)).toEqual(['ditlo'])
    expect(Object.keys(board.prStatus!)).toEqual([DITLO_PR])
    expect(board.prStatus![DITLO_PR]).toMatchObject({ ok: true, state: 'merged', number: 4 })
    const saved = JSON.parse(await readFile(join(satDir, 'central-mirror.json'), 'utf8'))
    expect(Object.keys(saved.mirror.prStatus)).toEqual([DITLO_PR])
    await new Promise((r) => setTimeout(r, 0))
    expect(satCalls).toEqual([])

    // The central store with PR status off sends none; the satellite's board then has none.
    await central.sync({
      config: on({
        satellites: { macbook: { projects: ['ditlo'] } },
        prStatus: { enabled: false, intervalSeconds: 150 }
      }),
      bots: fixtureBots(),
      importOptions: () => ({})
    })
    expect(await satellite.centralLink!.refresh()).toBe(true)
    expect(satellite.boardData()).not.toHaveProperty('prStatus')
  })
})
