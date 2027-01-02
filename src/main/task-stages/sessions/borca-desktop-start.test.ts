import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { asPlainRecord } from '#shared/validation/plain-record'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ADMIN,
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  fixtureRegistry
} from '#shared/task-stages/task-store/task-store.test-fixture'
import type { StoreBoardData } from '#shared/task-stages/task-store/task-store-board'
import { TaskStore } from '../task-store/task-store'
import { normalizeTaskStagesConfig } from '../task-stages-config'
import { BorcaSessionRuntime } from './borca-session-runtime'
import { runtimeConfigOf } from './borca-session-runtime-config'
import type { SessionRuntimeConfig } from './borca-session-types'
import { FakePort } from './borca-terminal-port.test-support'
import { registerBorcaDesktopHandlers, type BorcaIpcRegistrar } from './borca-desktop-ipc'
import { DEFAULT_FOLDER_FS, listStartFolders, sessionStartBoard } from './borca-desktop-start'
import { dr4bfhsConfig, macbookConfig } from './borca-rollout-configs.test-support'

/**
 * ▶ Start session on the central store's desktop board (docs/borca-terminals-pilot.md, "Desktop
 * buttons"): a real store and session runtime (only terminals are fakes), the IPC handlers as
 * task-stages-ipc.ts registers them, and real folders in a temp dir.
 */

let root: string
let dl: string
let account: string
let store: TaskStore
let port: FakePort
let runtime: BorcaSessionRuntime
let config: SessionRuntimeConfig | null
let handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>
let trusted: string[]

const KEY = 'ben-desktop-1f0c2d4e-0000-4000-8000-000000000001'
const TASK_KEY = 'ben-desktop-1f0c2d4e-0000-4000-8000-0000000000a1'

function sessionsConfig(over: Record<string, unknown> = {}): SessionRuntimeConfig {
  return runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      claudeAccounts: { zhy: { configDir: account, projects: ['zhy'] } },
      sessions: {
        enabled: true,
        machine: 'desktop',
        bots: { lele: 'borca', mayou: 'borca' },
        projects: {
          zhy: {
            machines: ['desktop', 'mac-mini'],
            roots: { desktop: [dl] },
            claudeAccount: 'zhy',
            models: ['opus', 'fable']
          }
        },
        ...over
      }
    })
  )
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'borca-desktop-start-'))
  dl = join(root, 'DL')
  account = join(root, '.claude-zhy')
  for (const dir of [join(dl, 'lele-client'), join(dl, 'mayou_apk'), account]) {
    await mkdir(dir, { recursive: true })
  }
  let clock = FIXTURE_NOW
  store = new TaskStore({
    root: join(root, 'store'),
    seedRegistries: () => FIXTURE_PROJECTS.map(fixtureRegistry),
    now: () => (clock += 1000)
  })
  await store.open()
  port = new FakePort(() => clock)
  config = sessionsConfig()
  trusted = []
  runtime = new BorcaSessionRuntime({
    store: () => store,
    config: () => config ?? runtimeConfigOf(null),
    port: () => port,
    now: () => clock,
    pollMs: 0,
    trustFolder: async ({ folder }) => {
      trusted.push(folder)
      return 'granted'
    }
  })
  handlers = new Map()
  const ipc: BorcaIpcRegistrar = { handle: (channel, fn) => void handlers.set(channel, fn) }
  registerBorcaDesktopHandlers(ipc, {
    store: () => store,
    sessions: () => (config ? runtime : null),
    sessionStore: () => store,
    sessionConfig: () => config,
    homeDir: () => join(root, 'home')
  })
})

afterEach(async () => {
  runtime.dispose()
  await rm(root, { recursive: true, force: true })
})

const call = async (channel: string, ...args: unknown[]): Promise<Record<string, unknown>> =>
  asPlainRecord(await handlers.get(`taskStages:${channel}`)!({}, ...args)) ?? {}

const args = (over: Record<string, unknown> = {}) => ({
  project: 'zhy',
  bot: 'lele',
  task: { newTitle: 'Look at the lele client myself', key: TASK_KEY },
  cwd: join(dl, 'lele-client'),
  model: 'opus',
  role: 'ben',
  trustFolder: false,
  key: KEY,
  ...over
})

describe('▶ Start session on DR4BFHS (the central store), as Ben', () => {
  it('from a lane: creates the task for that bot, starts <task>-s1, records Ben as admin@desktop, reveals the tab', async () => {
    const focus = vi.spyOn(port, 'focus')
    const res = await call('borcaStartSession', args())
    expect(res).toEqual({
      ok: true,
      task: 'ZHY-1',
      session: 'ZHY-1-s1',
      title: 'ZHY-1-lele-look-at-the-lele-client-ben',
      reused: false,
      focused: true
    })
    expect(store.get(ADMIN, 'ZHY-1')).toMatchObject({
      ownerBot: 'lele',
      createdBy: 'admin@desktop',
      title: 'Look at the lele client myself'
    })
    const session = store.findSessionInProject('zhy', 'ZHY-1-s1')!.session
    expect(session).toMatchObject({
      by: 'admin@desktop',
      bot: 'lele',
      role: 'ben',
      key: KEY,
      model: 'opus',
      account: 'zhy',
      machine: 'desktop',
      status: 'running'
    })
    expect(port.creates).toHaveLength(1)
    expect(port.creates[0]).toMatchObject({
      cwd: join(dl, 'lele-client'),
      model: 'opus',
      prompt: null,
      env: { CLAUDE_CONFIG_DIR: account, BORCA_BOT: 'lele', BORCA_SESSION: 'ZHY-1-s1' }
    })
    expect(focus).toHaveBeenCalledWith('term_1')
    const events = await store.events(ADMIN, 'ZHY-1')
    expect(events.map((e) => [e.type, e.actor])).toEqual([
      // Ben at DR4BFHS's desktop board; plain `admin` would be his admin token (CLI, task API).
      ['created', 'admin@desktop'],
      ['session-started', 'admin@desktop'],
      ['session-updated', 'borca']
    ])
  })

  it('is idempotent: the same keys again create no second task and no second terminal', async () => {
    await call('borcaStartSession', args())
    const again = await call('borcaStartSession', args())
    expect(again).toMatchObject({ ok: true, task: 'ZHY-1', session: 'ZHY-1-s1', reused: true })
    expect(store.list(ADMIN, { project: 'zhy', state: 'all' })).toHaveLength(1)
    expect(port.creates).toHaveLength(1)
    // A new start key on the same task is a second session.
    const second = await call(
      'borcaStartSession',
      args({ task: { id: 'ZHY-1' }, key: 'ben-desktop-1f0c2d4e-0000-4000-8000-000000000002' })
    )
    expect(second).toMatchObject({ ok: true, session: 'ZHY-1-s2', reused: false })
  })

  it("from a card: that task; refuses another bot's task", async () => {
    await call('borcaStartSession', args())
    const other = await call('borcaStartSession', args({ bot: 'mayou', task: { id: 'ZHY-1' } }))
    expect(other).toMatchObject({ ok: false, kind: 'invalid' })
    expect(String(other.error)).toMatch(/not a task of @mayou/)
  })

  it('pre-trusts only the chosen folder when asked, and never a root', async () => {
    const res = await call('borcaStartSession', args({ trustFolder: true }))
    expect(res).toMatchObject({ ok: true })
    expect(trusted).toEqual([join(dl, 'lele-client')])
    expect(store.findSessionInProject('zhy', 'ZHY-1-s1')!.session.folderTrust).toMatchObject({
      folder: join(dl, 'lele-client'),
      account: 'zhy',
      by: 'admin@desktop'
    })
    const rootTrust = await call(
      'borcaStartSession',
      args({
        task: { id: 'ZHY-1' },
        cwd: dl,
        trustFolder: true,
        key: 'ben-desktop-1f0c2d4e-0000-4000-8000-000000000003'
      })
    )
    expect(rootTrust).toMatchObject({ ok: false, kind: 'trust-not-allowed', keepKey: true })
    expect(trusted).toHaveLength(1)
  })

  it('surfaces account-refused and not-a-root clearly; a new task that was created is named', async () => {
    await rm(account, { recursive: true })
    const refused = await call('borcaStartSession', args())
    expect(refused).toMatchObject({
      ok: false,
      kind: 'account-refused',
      createdTask: 'ZHY-1',
      keepKey: true
    })
    expect(String(refused.error)).toMatch(/Claude account folder for zhy does not exist/)
    await mkdir(account)
    const outside = await call(
      'borcaStartSession',
      args({ task: { id: 'ZHY-1' }, cwd: join(root, 'store') })
    )
    expect(outside).toMatchObject({ ok: false, kind: 'cwd-not-allowed' })
    expect(store.get(ADMIN, 'ZHY-1').sessions ?? []).toHaveLength(0)
    expect(port.creates).toHaveLength(0)
  })

  it('answers sessions-off while sessions are off, and a Herdr bot gets use-herdr', async () => {
    config = null
    expect(await call('borcaStartSession', args())).toMatchObject({
      ok: false,
      kind: 'sessions-off'
    })
    expect(await call('borcaStartOptions', 'zhy')).toMatchObject({ ok: false })
    config = sessionsConfig({ bots: { mayou: 'borca' } })
    const herdr = await call('borcaStartSession', args())
    expect(herdr).toMatchObject({ ok: false, kind: 'use-herdr' })
    expect(port.creates).toHaveLength(0)
  })

  it('keeps the key after an unknown outcome; a failed record then asks for a new key', async () => {
    const create = vi.spyOn(port, 'create')
    port.failCreate = 'unknown'
    const unknown = await call('borcaStartSession', args())
    expect(unknown).toMatchObject({ ok: false, kind: 'outcome-unknown', keepKey: true })
    port.failCreate = false
    const again = await call('borcaStartSession', args())
    expect(again).toMatchObject({ ok: false, kind: 'failed-before', keepKey: false })
    expect(String(again.error)).toMatch(/ZHY-1-s1 was already started with this key and is failed/)
    // The retry asked Orca for nothing: one create call in all.
    expect(create).toHaveBeenCalledTimes(1)
  })

  it('refuses bad arguments before anything is done', async () => {
    for (const bad of [
      args({ key: 'my-own-key' }),
      args({ role: 'Ben' }),
      args({ cwd: '' }),
      args({ task: { newTitle: 'two\nlines', key: TASK_KEY } }),
      args({ task: { id: 'not a task' } })
    ]) {
      expect(await call('borcaStartSession', bad)).toMatchObject({ ok: false, kind: 'invalid' })
    }
    expect(store.list(ADMIN, { project: 'zhy', state: 'all' })).toHaveLength(0)
  })
})

describe('the form lists: folders inside the roots on this machine', () => {
  it('offers the root and its folders, the root not trustable', async () => {
    await mkdir(join(dl, '.git'))
    await writeFile(join(dl, 'notes.txt'), 'x')
    const options = await call('borcaStartOptions', 'zhy')
    expect(options).toEqual({
      ok: true,
      machine: 'desktop',
      models: ['opus', 'fable'],
      account: 'zhy',
      folders: [
        { path: dl, trustable: false },
        { path: join(dl, 'lele-client'), trustable: true },
        { path: join(dl, 'mayou_apk'), trustable: true }
      ]
    })
  })

  it("keeps to the name* prefix rule: only that project's folders of a shared parent", async () => {
    const docs = join(root, 'Documents')
    for (const dir of ['duricor-wpt', 'duricor2', 'ditlo-web', '.duricor-hidden', 'Duricor-caps']) {
      await mkdir(join(docs, dir), { recursive: true })
    }
    await writeFile(join(docs, 'duricor.txt'), 'x')
    const folders = await listStartFolders({
      project: 'duricor',
      roots: [`${docs}/duricor*`],
      machine: 'macbook',
      fs: DEFAULT_FOLDER_FS,
      home: join(root, 'home')
    })
    expect(folders).toEqual([
      { path: join(docs, 'duricor-wpt'), trustable: true },
      { path: join(docs, 'duricor2'), trustable: true }
    ])
  })

  it('never offers a home folder for trust, nor a missing root', async () => {
    const home = join(root, 'home')
    await mkdir(join(home, 'proj'), { recursive: true })
    const folders = await listStartFolders({
      project: 'zhy',
      roots: [home, join(root, 'missing')],
      machine: 'desktop',
      fs: DEFAULT_FOLDER_FS,
      home
    })
    expect(folders).toEqual([
      { path: home, trustable: false },
      { path: join(home, 'proj'), trustable: true }
    ])
  })
})

describe('where sessions start (the board data)', () => {
  const data = (projects: string[]): StoreBoardData => ({
    projects: projects.map((project) => ({
      project,
      name: project,
      status: 'ok' as const,
      leadBot: project,
      bots: fixtureRegistry(project).bots.map((b) => b.id),
      open: [],
      history: []
    }))
  })

  it('DR4BFHS: zhy starts here; the MacBook projects start from the MacBook', () => {
    const full = normalizeTaskStagesConfig(dr4bfhsConfig())
    const board = sessionStartBoard(full, runtimeConfigOf(full), data([...FIXTURE_PROJECTS]))!
    expect(board.machine).toBe('desktop')
    expect(board.satellite).toBe(false)
    expect(board.projects.zhy).toMatchObject({ status: 'here', models: ['opus', 'fable'] })
    // @zhy and @zhy Vision run on the mac-mini: Herdr on DR4BFHS.
    expect(board.projects.zhy).toMatchObject({ herdrBots: ['zhy', 'vision'] })
    for (const p of ['duricor', 'ditlo', 'whippets']) {
      expect(board.projects[p]).toEqual({ status: 'elsewhere', machines: ['macbook'] })
    }
  })

  it('MacBook: its four projects start here; nothing while sessions are off', () => {
    const full = normalizeTaskStagesConfig(macbookConfig())
    const mirror: StoreBoardData = {
      ...data(['duricor', 'ditlo', 'whippets']),
      mirror: {
        central: 'x',
        machine: 'macbook',
        syncedAt: null,
        staleSince: null,
        pending: 0,
        error: null
      }
    }
    const board = sessionStartBoard(full, runtimeConfigOf(full), mirror)!
    expect(board.satellite).toBe(true)
    for (const p of ['duricor', 'ditlo', 'whippets']) {
      expect(board.projects[p]).toMatchObject({ status: 'here', models: ['opus', 'fable'] })
      // The lane bot itself is in sessions.bots on the MacBook.
      expect(board.projects[p]).not.toMatchObject({ herdrBots: expect.arrayContaining([p]) })
    }
    const off = normalizeTaskStagesConfig({ ...macbookConfig(), sessions: { enabled: false } })
    expect(sessionStartBoard(off, runtimeConfigOf(off), mirror)).toBeUndefined()
  })
})
