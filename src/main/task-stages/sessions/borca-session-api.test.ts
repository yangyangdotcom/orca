import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asPlainRecord } from '#shared/validation/plain-record'
import { parseCreateTaskInput } from '#shared/task-stages/task-store/task-store-input'
import {
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  botOf,
  fixtureRegistry
} from '#shared/task-stages/task-store/task-store.test-fixture'
import { DEFAULT_TASK_STAGES_CONFIG, normalizeTaskStagesConfig } from '../task-stages-config'
import { TaskStore } from '../task-store/task-store'
import { TaskStoreApiServer } from '../task-store/task-store-api-server'
import { botTokenPath, adminTokenPath, loadTaskStoreTokens } from '../task-store/task-store-tokens'
import { BorcaSessionRuntime, type SessionRuntimeConfig } from './borca-session-runtime'
import { FakePort } from './borca-terminal-port.test-support'
import { runtimeConfigOf } from './borca-session-runtime-config'

let root: string
let dl: string
let server: TaskStoreApiServer
let base: string
let port: FakePort
let runtime: BorcaSessionRuntime
let sessionsOn: boolean
let config: SessionRuntimeConfig

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'borca-session-api-'))
  dl = join(root, 'DL')
  await mkdir(join(dl, 'fixture-repo'), { recursive: true })
  await mkdir(join(root, '.claude-zhy'))
  const clock = FIXTURE_NOW
  const store = new TaskStore({
    root: join(root, 'store'),
    seedRegistries: () => FIXTURE_PROJECTS.map(fixtureRegistry),
    now: () => clock
  })
  await store.open()
  await store.create(
    botOf('zhy', 'mayou'),
    parseCreateTaskInput({ key: 't1', title: 'Align brade' })
  )
  const tokens = await loadTaskStoreTokens(join(root, 'store'), store.registries())
  config = runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      claudeAccounts: { zhy: { label: 'zhy', configDir: join(root, '.claude-zhy') } },
      sessions: {
        enabled: true,
        bots: { mayou: 'borca' },
        machine: 'desktop',
        projects: {
          zhy: { machines: ['desktop', 'mac-mini'], roots: { desktop: [dl] }, claudeAccount: 'zhy' }
        }
      }
    })
  )
  port = new FakePort(() => clock)
  runtime = new BorcaSessionRuntime({
    store: () => store,
    config: () => config,
    port: () => port,
    now: () => clock,
    pollMs: 0
  })
  sessionsOn = true
  server = new TaskStoreApiServer({
    store,
    tokens: () => tokens,
    sessions: () => (sessionsOn ? runtime : null)
  })
  const [bound] = await server.listen(['127.0.0.1'], 0)
  base = `http://127.0.0.1:${bound!.port}`
})

afterEach(async () => {
  runtime.dispose()
  await server.close()
  await rm(root, { recursive: true, force: true })
})

async function token(who: string): Promise<string> {
  const dir = join(root, 'store')
  return (
    await readFile(who === 'admin' ? adminTokenPath(dir) : botTokenPath(dir, who), 'utf8')
  ).trim()
}

async function api(who: string, method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${await token(who)}`,
      'X-Borca-As': who,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {})
  })
  const json = asPlainRecord(await res.json()) ?? {}
  return { status: res.status, json, error: asPlainRecord(json.error) ?? {} }
}

const START = () => ({ key: 'c1', role: 'client', cwd: join(dl, 'fixture-repo'), slug: 'brade' })

describe('session routes of the task API', () => {
  it('starts (201), repeats the key (200) and lists for the owning bot', async () => {
    const a = await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', START())
    expect(a.status).toBe(201)
    expect(asPlainRecord(a.json.session)).toMatchObject({
      id: 'ZHY-1-s1',
      backend: 'borca',
      title: 'ZHY-1-mayou-brade-client'
    })
    const b = await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', START())
    expect(b.status).toBe(200)
    expect(b.json.reused).toBe(true)
    const list = await api('mayou', 'GET', '/v1/sessions')
    expect(Array.isArray(list.json.sessions) ? list.json.sessions.length : -1).toBe(1)
    const backend = await api('mayou', 'GET', '/v1/backend')
    expect(backend.json).toMatchObject({ bot: 'mayou', backend: 'borca' })
    expect((await api('lele', 'GET', '/v1/backend')).json).toMatchObject({ backend: 'herdr' })
  })

  it('keeps other projects and other bots out (404), and refuses unknown fields (400)', async () => {
    await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', START())
    expect((await api('mayou', 'GET', '/v1/sessions/zhy-1-S1')).status).toBe(200)
    expect((await api('ditlo', 'GET', '/v1/sessions/ZHY-1-s1')).status).toBe(404)
    expect((await api('lele', 'GET', '/v1/sessions/ZHY-1-s1')).status).toBe(404)
    expect((await api('duricor', 'GET', '/v1/sessions')).json.sessions).toEqual([])
    expect((await api('ditlo', 'POST', '/v1/tasks/ZHY-1/sessions', START())).status).toBe(404)
    const typo = await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', { ...START(), force: true })
    expect(typo.status).toBe(400)
    expect((await api('lele', 'GET', '/v1/backend?bot=mayou')).status).toBe(403)
    expect((await api('admin', 'GET', '/v1/sessions')).status).toBe(400)
    expect((await api('admin', 'GET', '/v1/sessions?project=zhy')).status).toBe(200)
  })

  it('answers a refused send with 409 refused and its reason; a Herdr bot with 409 use-herdr', async () => {
    await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', START())
    port.setRow('pane_1', { state: 'working' })
    const send = await api('mayou', 'POST', '/v1/sessions/ZHY-1-s1/send', { text: 'hi' })
    expect(send.status).toBe(409)
    expect(send.error).toMatchObject({ code: 'refused', reason: 'working', state: 'working' })
    expect(port.sends).toEqual([])
    expect(
      (await api('mayou', 'POST', '/v1/sessions/ZHY-1-s1/send', { text: 'hi', if: 'always' }))
        .status
    ).toBe(400)
    config = { ...config, sessions: { ...config.sessions, bots: {} } }
    const herdr = await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', { ...START(), key: 'c2' })
    expect(herdr.status).toBe(409)
    expect(herdr.error.code).toBe('use-herdr')
  })

  it('answers 503 with the Herdr hint while sessions are off, and for an account refusal 403', async () => {
    sessionsOn = false
    const off = await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', START())
    expect(off.status).toBe(503)
    expect(String(off.error.message)).toContain('Herdr')
    expect((await api('mayou', 'GET', '/v1/backend')).json).toMatchObject({
      backend: 'herdr',
      sessionsEnabled: false
    })
    sessionsOn = true
    config = { ...config, claudeAccounts: {} }
    const refused = await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', START())
    expect(refused.status).toBe(403)
    expect(refused.error).toMatchObject({ code: 'forbidden', reason: 'account-refused' })
  })

  it('reads, waits and closes through the API', async () => {
    await api('mayou', 'POST', '/v1/tasks/ZHY-1/sessions', START())
    port.setRow('pane_1', { state: 'done' })
    port.screens.set('pane_1', 'one\ntwo\nthree')
    const read = await api('mayou', 'GET', '/v1/sessions/ZHY-1-s1/read?lines=2')
    expect(read.json).toMatchObject({ output: 'two\nthree' })
    const wait = await api('mayou', 'POST', '/v1/sessions/ZHY-1-s1/wait', {
      until: 'idle-or-blocked',
      timeoutMs: 100
    })
    expect(wait.json).toMatchObject({ reached: true, state: 'idle' })
    const close = await api('mayou', 'POST', '/v1/sessions/ZHY-1-s1/close', {})
    expect(asPlainRecord(close.json.session)?.status).toBe('closed')
  })
})

describe('config defaults (fallback unchanged)', () => {
  it('leaves sessions off, Herdr for everyone and pings off by default', () => {
    expect(DEFAULT_TASK_STAGES_CONFIG.sessions).toMatchObject({
      enabled: false,
      defaultBackend: 'herdr',
      bots: {},
      pings: { enabled: false }
    })
    const c = runtimeConfigOf(
      normalizeTaskStagesConfig({ enabled: true, taskStore: { enabled: true } })
    )
    expect(c.sessions.enabled).toBe(false)
    // sessions.enabled without the task store is still off.
    const noStore = runtimeConfigOf(
      normalizeTaskStagesConfig({ enabled: true, sessions: { enabled: true } })
    )
    expect(noStore.enabled).toBe(false)
  })

  it('drops bad entries and accepts "orca" as a name for the Borca backend', () => {
    const c = normalizeTaskStagesConfig({
      sessions: {
        enabled: true,
        bots: { Mayou: 'orca', lele: 'tmux' },
        projects: {
          zhy: { machines: ['desktop', 'Bad Name'], roots: { desktop: ['relative/dir', 'C:/DL'] } }
        },
        pings: {
          enabled: true,
          routes: {
            zhy: { url: 'ftp://x', secretFile: 'C:/s' },
            ditlo: { url: 'https://x', secretFile: 'rel' }
          }
        }
      }
    }).sessions
    expect(c.bots).toEqual({ mayou: 'borca' })
    expect(c.projects.zhy).toMatchObject({
      machines: ['desktop'],
      roots: { desktop: ['C:/DL'] },
      claudeAccount: null
    })
    expect(c.pings.routes).toEqual({})
  })
})
