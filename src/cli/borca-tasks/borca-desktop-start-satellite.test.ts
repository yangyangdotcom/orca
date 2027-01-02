import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asPlainRecord } from '#shared/validation/plain-record'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import { normalizeTaskStagesConfig } from '../../main/task-stages/task-stages-config'
import {
  TaskStoreController,
  TASK_STORE_DIR
} from '../../main/task-stages/task-store/task-store-controller'
import { normalizeTaskStoreConfig } from '../../main/task-stages/task-store/task-store-config'
import { machineTokenPath } from '../../main/task-stages/task-store/task-store-tokens'
import { BorcaSessionRuntime } from '../../main/task-stages/sessions/borca-session-runtime'
import { runtimeConfigOf } from '../../main/task-stages/sessions/borca-session-runtime-config'
import { FakePort } from '../../main/task-stages/sessions/borca-terminal-port.test-support'
import {
  registerBorcaDesktopHandlers,
  type BorcaIpcRegistrar
} from '../../main/task-stages/sessions/borca-desktop-ipc'
import type { SessionRuntimeConfig } from '../../main/task-stages/sessions/borca-session-types'

/**
 * ▶ Start session on a satellite's desktop board (docs/borca-terminals-pilot.md, "Desktop
 * buttons"), through real code in one process: the central store (task API, machine routes) and
 * a mac-mini satellite (central link, session runtime), with the desktop handlers registered on
 * the satellite as task-stages-ipc.ts does. Ben starts for @zhy Vision: the central store reserves
 * the record exactly as for the CLI and records Ben as admin@mac-mini; a new task's title is made
 * into a task by the central store through the machine token. Only terminals are fakes.
 */

let tmp: string
let centralPort: number
let central: TaskStoreController
let centralRuntime: BorcaSessionRuntime
let satellite: TaskStoreController
let satRuntime: BorcaSessionRuntime
let satTerminals: FakePort
let centralTerminals: FakePort
let satConfig: SessionRuntimeConfig
let miniDl: string
let handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>
let machineToken: string

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const address = s.address()
      const port = typeof address === 'object' && address ? address.port : 0
      s.close(() => resolve(port))
    })
  })
}

const call = async (channel: string, ...args: unknown[]): Promise<Record<string, unknown>> =>
  asPlainRecord(await handlers.get(`taskStages:${channel}`)!({}, ...args)) ?? {}

const KEY = 'ben-desktop-5b0c2d4e-0000-4000-8000-000000000001'
const TASK_KEY = 'ben-desktop-5b0c2d4e-0000-4000-8000-0000000000aa'

/** Starts (or restarts, after central.stop()) the central store's API on centralPort. */
const syncCentral = () =>
  central.sync({
    config: {
      ...normalizeTaskStoreConfig({
        enabled: true,
        satellites: { 'mac-mini': { projects: ['zhy'] } }
      }),
      api: { enabled: true, port: centralPort, tailscale: false }
    },
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'desktop'
  })

const allTasks = () => central.store!.list({ kind: 'admin' }, { project: 'zhy', state: 'all' })

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'borca-desktop-start-sat-'))
  centralPort = await freePort()
  miniDl = join(tmp, 'mini-DL')
  for (const dir of [
    join(miniDl, 'cloud_poker_ai-majsoul-brade'),
    join(miniDl, 'queji'),
    join(tmp, '.claude-zhy-mini'),
    join(tmp, 'elsewhere')
  ]) {
    await mkdir(dir, { recursive: true })
  }
  centralTerminals = new FakePort(() => FIXTURE_NOW)
  const centralConfig = runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      sessions: { enabled: true, machine: 'desktop', projects: {} }
    })
  )
  centralRuntime = new BorcaSessionRuntime({
    store: () => central.sessionStore,
    remoteLive: (id) => central.remoteLiveOf(id),
    config: () => centralConfig,
    port: () => centralTerminals,
    now: () => FIXTURE_NOW,
    pollMs: 0
  })
  central = new TaskStoreController({
    profileDir: join(tmp, 'central-profile'),
    log: () => {},
    onChange: () => {},
    interfaces: () => ({}),
    now: () => FIXTURE_NOW,
    sessions: () => centralRuntime,
    sessionLive: (id) => centralRuntime.live(id)
  })
  await syncCentral()
  const centralRoot = join(tmp, 'central-profile', TASK_STORE_DIR)
  const satDir = join(tmp, 'mini-borca')
  await mkdir(satDir, { recursive: true })
  machineToken = join(satDir, 'mac-mini.machine.token')
  await copyFile(machineTokenPath(centralRoot, 'mac-mini'), machineToken)
  satTerminals = new FakePort(() => FIXTURE_NOW)
  satConfig = runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      claudeAccounts: { zhy: { configDir: join(tmp, '.claude-zhy-mini'), projects: ['zhy'] } },
      sessions: {
        enabled: true,
        machine: 'mac-mini',
        bots: { zhy: 'borca', vision: 'borca' },
        projects: {
          zhy: {
            machines: ['desktop', 'mac-mini'],
            roots: { 'mac-mini': [miniDl] },
            claudeAccount: 'zhy',
            models: ['opus', 'fable']
          }
        }
      }
    })
  )
  satRuntime = new BorcaSessionRuntime({
    store: () => satellite.sessionStore,
    remoteLive: (id) => satellite.remoteLiveOf(id),
    config: () => satConfig,
    port: () => satTerminals,
    now: () => FIXTURE_NOW,
    pollMs: 0
  })
  satellite = new TaskStoreController({
    profileDir: join(tmp, 'mini-profile'),
    log: () => {},
    onChange: () => {},
    now: () => FIXTURE_NOW,
    sessions: () => satRuntime,
    sessionLive: (id) => satRuntime.live(id),
    localLive: () => satRuntime.trackedLive()
  })
  await satellite.sync({
    config: {
      ...normalizeTaskStoreConfig({ enabled: true, dir: satDir }),
      api: { enabled: true, port: 0, tailscale: false },
      central: { url: `http://127.0.0.1:${centralPort}`, tokenFile: machineToken, pollSeconds: 0 }
    },
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'mac-mini'
  })
  // A task of @zhy Vision's, made on the central store (as Ben or the bot would).
  await central.store!.create(
    { kind: 'admin' },
    {
      key: 'fixture-vision-task',
      title: 'Majsoul brade',
      description: '',
      ownerBot: 'vision',
      stage: 'build',
      pinned: false,
      project: 'zhy'
    }
  )
  expect(await satellite.centralLink!.refresh()).toBe(true)
  handlers = new Map()
  const ipc: BorcaIpcRegistrar = { handle: (channel, fn) => void handlers.set(channel, fn) }
  // As task-stages-ipc.ts wires it on a satellite: no local store, the central link's records.
  registerBorcaDesktopHandlers(ipc, {
    store: () => satellite.store,
    sessions: () => satRuntime,
    sessionStore: () => satellite.sessionStore,
    sessionConfig: () => satConfig
  })
})

afterEach(async () => {
  centralRuntime.dispose()
  satRuntime.dispose()
  await satellite.stop()
  await central.stop()
  await rm(tmp, { recursive: true, force: true })
})

const startArgs = (overrides: Record<string, unknown> = {}) => ({
  project: 'zhy',
  bot: 'vision',
  task: { id: 'ZHY-1' },
  cwd: join(miniDl, 'cloud_poker_ai-majsoul-brade'),
  model: 'opus',
  role: 'ben',
  trustFolder: false,
  key: KEY,
  ...overrides
})

describe('▶ Start session on a satellite (mac-mini)', () => {
  it('lists only the folders inside the project roots on this machine', async () => {
    const options = await call('borcaStartOptions', 'zhy')
    expect(options).toMatchObject({ ok: true, machine: 'mac-mini', models: ['opus', 'fable'] })
    const listed: unknown[] = Array.isArray(options.folders) ? options.folders : []
    const folders = listed.map((f) => {
      const r = asPlainRecord(f) ?? {}
      return [r.path, r.trustable]
    })
    expect(folders).toEqual([
      [miniDl, false],
      [join(miniDl, 'cloud_poker_ai-majsoul-brade'), true],
      [join(miniDl, 'queji'), true]
    ])
  })

  it('reserves through the central store exactly like the CLI, and records Ben as admin@mac-mini', async () => {
    const focus = vi.spyOn(satTerminals, 'focus')
    const res = await call('borcaStartSession', startArgs())
    expect(res).toMatchObject({
      ok: true,
      task: 'ZHY-1',
      session: 'ZHY-1-s1',
      title: 'ZHY-1-vision-majsoul-brade-ben',
      reused: false,
      focused: true
    })
    // The terminal runs here, on the project's account; the new tab is revealed.
    expect(satTerminals.creates).toHaveLength(1)
    expect(centralTerminals.creates).toHaveLength(0)
    expect(satTerminals.creates[0]!).toMatchObject({
      model: 'opus',
      env: {
        CLAUDE_CONFIG_DIR: join(tmp, '.claude-zhy-mini'),
        BORCA_SESSION: 'ZHY-1-s1',
        BORCA_BOT: 'vision'
      }
    })
    expect(focus).toHaveBeenCalledWith('term_1')
    // The central store made the id, recorded the machine and Ben.
    const stored = central.store!.findSessionInProject('zhy', 'ZHY-1-s1')!.session
    expect(stored).toMatchObject({
      machine: 'mac-mini',
      status: 'running',
      bot: 'vision',
      role: 'ben',
      key: KEY,
      by: 'admin@mac-mini'
    })
    const events = await central.store!.events({ kind: 'admin' }, 'ZHY-1')
    expect(events.map((e) => [e.type, e.actor])).toEqual([
      ['created', 'admin'],
      ['session-started', 'admin@mac-mini'],
      ['session-updated', 'borca@mac-mini']
    ])
    // The same key again (a double click, a retry) returns the same session and starts nothing.
    expect(await call('borcaStartSession', startArgs())).toMatchObject({
      ok: true,
      session: 'ZHY-1-s1',
      reused: true
    })
    expect(satTerminals.creates).toHaveLength(1)
  })

  it('records the folder trust as Ben on this machine', async () => {
    const trusted: string[] = []
    const runtime = new BorcaSessionRuntime({
      store: () => satellite.sessionStore,
      config: () => satConfig,
      port: () => satTerminals,
      now: () => FIXTURE_NOW,
      pollMs: 0,
      trustFolder: async ({ folder }) => {
        trusted.push(folder)
        return 'granted'
      }
    })
    const local = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    registerBorcaDesktopHandlers(
      { handle: (channel, fn) => void local.set(channel, fn) },
      {
        store: () => null,
        sessions: () => runtime,
        sessionStore: () => satellite.sessionStore,
        sessionConfig: () => satConfig
      }
    )
    const res =
      asPlainRecord(
        await local.get('taskStages:borcaStartSession')!({}, startArgs({ trustFolder: true }))
      ) ?? {}
    expect(res, JSON.stringify(res)).toMatchObject({ ok: true, session: 'ZHY-1-s1' })
    expect(trusted).toEqual([join(miniDl, 'cloud_poker_ai-majsoul-brade')])
    const stored = central.store!.findSessionInProject('zhy', 'ZHY-1-s1')!.session
    expect(stored.folderTrust).toMatchObject({ outcome: 'granted', by: 'admin@mac-mini' })
    runtime.dispose()
  })

  it("creates a new task through the central store, owned by the lane's bot, recorded as Ben", async () => {
    const res = await call(
      'borcaStartSession',
      startArgs({ task: { newTitle: 'From the mini', key: TASK_KEY } })
    )
    expect(res, JSON.stringify(res)).toMatchObject({
      ok: true,
      task: 'ZHY-2',
      session: 'ZHY-2-s1',
      reused: false
    })
    // The central store made the id and holds the task; Ben at the mac-mini made it.
    expect(central.store!.get({ kind: 'admin' }, 'ZHY-2')).toMatchObject({
      project: 'zhy',
      ownerBot: 'vision',
      title: 'From the mini',
      stage: 'plan',
      createdBy: 'admin@mac-mini'
    })
    expect(central.store!.findSessionInProject('zhy', 'ZHY-2-s1')!.session).toMatchObject({
      machine: 'mac-mini',
      bot: 'vision',
      by: 'admin@mac-mini'
    })
    const events = await central.store!.events({ kind: 'admin' }, 'ZHY-2')
    expect(events.map((e) => [e.type, e.actor])).toEqual([
      ['created', 'admin@mac-mini'],
      ['session-started', 'admin@mac-mini'],
      ['session-updated', 'borca@mac-mini']
    ])
    expect(events[0]!.idempotencyKey).toBe(TASK_KEY)
    // The satellite's mirror has it at once, and the terminal runs here.
    expect(satellite.centralLink!.state('zhy')!.file.tasks.map((t) => t.id)).toContain('ZHY-2')
    expect(satTerminals.creates).toHaveLength(1)
    expect(centralTerminals.creates).toHaveLength(0)
    // The same keys again: no second task, no second terminal.
    expect(
      await call(
        'borcaStartSession',
        startArgs({ task: { newTitle: 'From the mini', key: TASK_KEY } })
      )
    ).toMatchObject({ ok: true, task: 'ZHY-2', session: 'ZHY-2-s1', reused: true })
    expect(allTasks()).toHaveLength(2)
    expect(satTerminals.creates).toHaveLength(1)
  })

  it('a start that fails after the task was made: a retry with the same task key makes no second task', async () => {
    const first = await call(
      'borcaStartSession',
      startArgs({ task: { newTitle: 'From the mini', key: TASK_KEY }, cwd: join(tmp, 'elsewhere') })
    )
    expect(first).toMatchObject({ ok: false, kind: 'cwd-not-allowed', createdTask: 'ZHY-2' })
    const retry = await call(
      'borcaStartSession',
      startArgs({
        task: { newTitle: 'From the mini', key: TASK_KEY },
        key: 'ben-desktop-5b0c2d4e-0000-4000-8000-000000000002'
      })
    )
    expect(retry).toMatchObject({ ok: true, task: 'ZHY-2', session: 'ZHY-2-s1' })
    expect(allTasks().map((t) => t.id)).toEqual(['ZHY-1', 'ZHY-2'])
  })

  it('creates nothing when DR4BFHS is away (exit 11), and one task once it is back', async () => {
    await central.stop()
    const res = await call(
      'borcaStartSession',
      startArgs({ task: { newTitle: 'From the mini', key: TASK_KEY } })
    )
    expect(res).toMatchObject({ ok: false, kind: 'central-unreachable', keepKey: true })
    expect(res.createdTask).toBeUndefined()
    expect(String(res.error)).toMatch(/No task was created here/)
    expect(satTerminals.creates).toHaveLength(0)
    // Nothing was queued to be made later either: the store is back with only its own task.
    await syncCentral()
    expect(await satellite.centralLink!.refresh()).toBe(true)
    expect(allTasks().map((t) => t.id)).toEqual(['ZHY-1'])
    // Start again with the form's keys: one task, one session.
    expect(
      await call(
        'borcaStartSession',
        startArgs({ task: { newTitle: 'From the mini', key: TASK_KEY } })
      )
    ).toMatchObject({ ok: true, task: 'ZHY-2', session: 'ZHY-2-s1' })
    expect(allTasks().map((t) => t.id)).toEqual(['ZHY-1', 'ZHY-2'])
  })

  it('refuses a new task for a bot that is not in the project', async () => {
    const res = await call(
      'borcaStartSession',
      startArgs({ bot: 'ditlo', task: { newTitle: 'Not ours', key: TASK_KEY } })
    )
    expect(res).toMatchObject({ ok: false, kind: 'invalid' })
    expect(allTasks()).toHaveLength(1)
  })

  it('keeps the machine route to projects the machine serves, bots of that project, Ben as admin@<machine>', async () => {
    const token = (await readFile(machineToken, 'utf8')).trim()
    const create = (body: Record<string, unknown>, auth = `Bearer ${token}`) =>
      fetch(`http://127.0.0.1:${centralPort}/v1/machine/create`, {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      })
    const ok = { project: 'zhy', ownerBot: 'vision', title: 'Probe', key: 'ben-desktop-probe' }
    // A project the mac-mini does not serve (ditlo runs on the MacBook).
    expect((await create({ ...ok, project: 'ditlo', ownerBot: 'ditlo' })).status).toBe(404)
    // A bot of another project.
    expect((await create({ ...ok, ownerBot: 'ditlo' })).status).toBe(403)
    // Only the desktop form's fields: no actor, stage or description of the satellite's choosing.
    for (const extra of [
      { by: 'admin' },
      { stage: 'done' },
      { description: 'x' },
      { pinned: true }
    ]) {
      expect((await create({ ...ok, ...extra })).status, JSON.stringify(extra)).toBe(400)
    }
    expect((await create({ ...ok, project: undefined })).status).toBe(400)
    // Not a machine token (a bot's or Ben's token is never accepted here).
    expect((await create(ok, 'Bearer not-a-machine-token')).status).toBe(401)
    expect(allTasks()).toHaveLength(1)
    // A key already used for another bot's task is a conflict, not that task.
    const made = await create(ok)
    expect(made.status).toBe(201)
    expect((await create(ok)).status).toBe(200)
    expect((await create({ ...ok, ownerBot: 'zhy' })).status).toBe(409)
    expect(allTasks().map((t) => [t.id, t.ownerBot, t.createdBy])).toEqual([
      ['ZHY-1', 'vision', 'admin'],
      ['ZHY-2', 'vision', 'admin@mac-mini']
    ])
  })

  it('answers central-unreachable (exit 11) and starts nothing when DR4BFHS is away', async () => {
    await central.stop()
    const res = await call('borcaStartSession', startArgs())
    expect(res).toMatchObject({ ok: false, kind: 'central-unreachable', keepKey: true })
    expect(String(res.error)).toMatch(/Nothing was started on this machine/)
    expect(satTerminals.creates).toHaveLength(0)
  })

  it('refuses a folder outside the roots (not-a-root) before anything is recorded', async () => {
    const res = await call('borcaStartSession', startArgs({ cwd: join(tmp, 'elsewhere') }))
    expect(res).toMatchObject({ ok: false, kind: 'cwd-not-allowed' })
    expect(central.store!.findSessionInProject('zhy', 'ZHY-1-s1')).toBeNull()
    expect(satTerminals.creates).toHaveLength(0)
  })

  it('lets a machine token vouch for Ben on its own machine only', async () => {
    const token = (await readFile(machineToken, 'utf8')).trim()
    const reserve = (by: string) =>
      fetch(`http://127.0.0.1:${centralPort}/v1/machine/reserve`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Borca-As': 'vision',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          task: 'ZHY-1',
          key: 'ben-desktop-forged',
          title: 'ZHY-1-vision-x-ben',
          role: 'ben',
          bot: 'vision',
          cwd: miniDl,
          model: null,
          account: 'zhy',
          by
        })
      })
    for (const forged of ['admin', 'admin@desktop', 'bot:zhy']) {
      const reply = await reserve(forged)
      expect(reply.status, forged).toBe(400)
    }
    expect(central.store!.findSessionInProject('zhy', 'ZHY-1-s1')).toBeNull()
  })
})
