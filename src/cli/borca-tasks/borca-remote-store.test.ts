import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import { asPlainRecord } from '#shared/validation/plain-record'
import { runBorcaTaskCli } from './borca-task-cli'
import { normalizeTaskStagesConfig } from '../../main/task-stages/task-stages-config'
import {
  TaskStoreController,
  TASK_STORE_DIR
} from '../../main/task-stages/task-store/task-store-controller'
import {
  normalizeTaskStoreConfig,
  type TaskStoreConfig
} from '../../main/task-stages/task-store/task-store-config'
import { botTokenPath, machineTokenPath } from '../../main/task-stages/task-store/task-store-tokens'
import { BorcaSessionRuntime } from '../../main/task-stages/sessions/borca-session-runtime'
import { runtimeConfigOf } from '../../main/task-stages/sessions/borca-session-runtime-config'
import { FakePort } from '../../main/task-stages/sessions/borca-terminal-port.test-support'
import { REPORT_FRESH_MS } from '../../main/task-stages/remote/remote-live'
import { PENDING_FILE } from '../../main/task-stages/remote/central-link'

/**
 * The remote store through real code, in one process: the central Borca (task store, task API on
 * a real port, machine routes, its own session runtime) and a satellite Borca (central link,
 * local task API on a real port, session runtime), driven by the bots' real CLI over HTTP. Only
 * the terminals are fakes (FakePort), one per machine.
 */

let tmp: string
let clock: number
let centralPort: number
let central: TaskStoreController
let centralRuntime: BorcaSessionRuntime
let centralTerminals: FakePort
let satellite: TaskStoreController
let satRuntime: BorcaSessionRuntime
let satTerminals: FakePort
let satDir: string
let dl: { desktop: string; mini: string }
let tokens: {
  vision: string
  zhy: string
  mayou: string
  ditlo: string
  machine: string
  macbook: string
}
/** Fails a satellite request to this path after sending it (a reply lost on the way back). */
let loseReplyOf: string | null = null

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

function centralStoreConfig(): TaskStoreConfig {
  return {
    ...normalizeTaskStoreConfig({
      enabled: true,
      satellites: {
        'mac-mini': { projects: ['zhy'] },
        macbook: { projects: ['duricor', 'ditlo', 'whippets'] }
      }
    }),
    api: { enabled: true, port: centralPort, tailscale: false }
  }
}

async function startCentral(): Promise<void> {
  const profile = join(tmp, 'central-profile')
  central = new TaskStoreController({
    profileDir: profile,
    log: () => {},
    onChange: () => {},
    interfaces: () => ({}),
    now: () => clock,
    sessions: () => centralRuntime,
    sessionLive: (id) => centralRuntime.live(id)
  })
  await central.sync({
    config: centralStoreConfig(),
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'desktop'
  })
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'borca-remote-'))
  clock = FIXTURE_NOW
  centralPort = await freePort()
  dl = { desktop: join(tmp, 'desktop-DL'), mini: join(tmp, 'mini-DL') }
  for (const dir of [
    join(dl.desktop, 'mayou_apk'),
    join(dl.mini, 'cloud_poker_ai-majsoul-brade'),
    join(tmp, '.claude-zhy-desktop'),
    join(tmp, '.claude-zhy-mini')
  ]) {
    await mkdir(dir, { recursive: true })
  }
  centralTerminals = new FakePort(() => clock)
  const centralConfig = runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      claudeAccounts: { zhy: { configDir: join(tmp, '.claude-zhy-desktop'), projects: ['zhy'] } },
      sessions: {
        enabled: true,
        machine: 'desktop',
        bots: { mayou: 'borca' },
        projects: {
          zhy: {
            machines: ['desktop', 'mac-mini'],
            roots: { desktop: [dl.desktop] },
            claudeAccount: 'zhy'
          }
        }
      }
    })
  )
  centralRuntime = new BorcaSessionRuntime({
    store: () => central.sessionStore,
    remoteLive: (id) => central.remoteLiveOf(id),
    config: () => centralConfig,
    port: () => centralTerminals,
    now: () => clock,
    pollMs: 0
  })
  await startCentral()
  const centralRoot = join(tmp, 'central-profile', TASK_STORE_DIR)
  satDir = join(tmp, 'mini-borca')
  await mkdir(join(satDir, 'tokens'), { recursive: true })
  tokens = {
    vision: join(satDir, 'tokens', 'vision.token'),
    zhy: join(satDir, 'tokens', 'zhy.token'),
    mayou: botTokenPath(centralRoot, 'mayou'),
    ditlo: botTokenPath(centralRoot, 'ditlo'),
    machine: join(satDir, 'mac-mini.machine.token'),
    macbook: machineTokenPath(centralRoot, 'macbook')
  }
  await copyFile(botTokenPath(centralRoot, 'vision'), tokens.vision)
  await copyFile(botTokenPath(centralRoot, 'zhy'), tokens.zhy)
  await copyFile(machineTokenPath(centralRoot, 'mac-mini'), tokens.machine)

  satTerminals = new FakePort(() => clock)
  const satConfig = runtimeConfigOf(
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
            roots: { 'mac-mini': [dl.mini] },
            claudeAccount: 'zhy'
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
    now: () => clock,
    pollMs: 0
  })
  satellite = new TaskStoreController({
    profileDir: join(tmp, 'mini-profile'),
    log: () => {},
    onChange: () => {},
    now: () => clock,
    sessions: () => satRuntime,
    sessionLive: (id) => satRuntime.live(id),
    localLive: () => satRuntime.trackedLive(),
    onSatelliteSynced: () => void satRuntime.sync(),
    fetch: async (input, init) => {
      const response = await fetch(input, init)
      if (loseReplyOf && String(input).includes(loseReplyOf)) {
        throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' })
      }
      return response
    }
  })
  await satellite.sync({
    config: {
      ...normalizeTaskStoreConfig({ enabled: true, dir: satDir }),
      api: { enabled: true, port: 0, tailscale: false },
      central: { url: `http://127.0.0.1:${centralPort}`, tokenFile: tokens.machine, pollSeconds: 0 }
    },
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'mac-mini'
  })
  expect(await satellite.centralLink!.refresh()).toBe(true)
})

afterEach(async () => {
  loseReplyOf = null
  centralRuntime.dispose()
  satRuntime.dispose()
  await satellite.stop()
  await central.stop()
  await rm(tmp, { recursive: true, force: true })
})

async function satUrl(): Promise<string> {
  return JSON.parse(await readFile(join(satDir, 'api.json'), 'utf8')).url as string
}

/** The bots' CLI, pointed at a Borca (the satellite's local API by default). */
async function cli(
  args: string[],
  options: { url?: string; token?: string } = {}
): Promise<{
  code: number
  out: Record<string, unknown>
  err: Record<string, unknown>
  text: string
}> {
  let out = ''
  let err = ''
  const code = await runBorcaTaskCli(
    [
      ...args,
      '--json',
      '--url',
      options.url ?? (await satUrl()),
      '--token-file',
      options.token ?? tokens.vision
    ],
    tmp,
    { env: {}, stdout: (t) => (out += t), stderr: (t) => (err += t), readStdin: () => '' }
  )
  const parse = (t: string) => {
    try {
      return asPlainRecord(JSON.parse(t)) ?? {}
    } catch {
      return {}
    }
  }
  return { code, out: parse(out), err: asPlainRecord(parse(err).error) ?? {}, text: out + err }
}

const centralUrl = () => `http://127.0.0.1:${centralPort}`

async function visionTaskAndSession(
  key = 'vision-brade'
): Promise<{ task: string; session: string }> {
  const created = await cli(['start', '--as', 'vision', '--title', 'Majsoul brade', '--key', key])
  expect(created.code).toBe(0)
  const started = await cli([
    'session',
    'start',
    String(created.out.id),
    '--as',
    'vision',
    '--cwd',
    join(dl.mini, 'cloud_poker_ai-majsoul-brade'),
    '--role',
    'client',
    '--key',
    `${key}-client`
  ])
  expect(started.code, started.text).toBe(0)
  return { task: String(created.out.id), session: String(started.out.id) }
}

describe('a satellite Borca with the central store', () => {
  it('creates tasks in the central store and runs the session on its own machine', async () => {
    const { task, session } = await visionTaskAndSession()
    expect(task).toBe('ZHY-1')
    expect(session).toBe('ZHY-1-s1')
    // The terminal started on the satellite only.
    expect(satTerminals.creates).toHaveLength(1)
    expect(centralTerminals.creates).toHaveLength(0)
    expect(satTerminals.creates[0]!.env).toMatchObject({
      CLAUDE_CONFIG_DIR: join(tmp, '.claude-zhy-mini'),
      BORCA_SESSION: 'ZHY-1-s1',
      BORCA_BOT: 'vision'
    })
    // The record is in the central store, with the machine and the terminal handle.
    const stored = central.store!.findSessionInProject('zhy', 'ZHY-1-s1')!.session
    expect(stored).toMatchObject({
      machine: 'mac-mini',
      status: 'running',
      terminal: 'term_1',
      bot: 'vision'
    })
    const events = await central.store!.events({ kind: 'admin' }, 'ZHY-1')
    expect(events.map((e) => [e.type, e.actor])).toEqual([
      ['created', 'bot:vision'],
      ['session-started', 'bot:vision'],
      ['session-updated', 'borca@mac-mini']
    ])
    // The same key again returns the recorded session, starts nothing.
    const again = await cli([
      'session',
      'start',
      task,
      '--as',
      'vision',
      '--cwd',
      join(dl.mini, 'cloud_poker_ai-majsoul-brade'),
      '--role',
      'client',
      '--key',
      'vision-brade-client'
    ])
    expect(again.out).toMatchObject({ id: 'ZHY-1-s1', reused: true })
    expect(satTerminals.creates).toHaveLength(1)
  })

  it('makes every id in the central store: desktop and satellite sessions never collide', async () => {
    const mayou = await cli(['start', '--as', 'mayou', '--title', 'Mayou fixture', '--key', 'm1'], {
      url: centralUrl(),
      token: tokens.mayou
    })
    const { task } = await visionTaskAndSession()
    expect([mayou.out.id, task]).toEqual(['ZHY-1', 'ZHY-2'])
    const desk = await cli(
      [
        'session',
        'start',
        'ZHY-1',
        '--as',
        'mayou',
        '--cwd',
        join(dl.desktop, 'mayou_apk'),
        '--role',
        'client',
        '--key',
        'm1-c'
      ],
      { url: centralUrl(), token: tokens.mayou }
    )
    expect(desk.out).toMatchObject({ id: 'ZHY-1-s1', machine: 'desktop' })
    const second = await cli([
      'session',
      'start',
      task,
      '--as',
      'vision',
      '--cwd',
      join(dl.mini, 'cloud_poker_ai-majsoul-brade'),
      '--role',
      'review',
      '--key',
      'vision-brade-review'
    ])
    expect(second.out).toMatchObject({ id: 'ZHY-2-s2', machine: 'mac-mini' })
    expect(centralTerminals.creates).toHaveLength(1)
    expect(satTerminals.creates).toHaveLength(2)
  })

  it("shows the satellite's sessions on the central board with their reported state, offline when it stops reporting", async () => {
    const { session } = await visionTaskAndSession()
    satTerminals.setRow('pane_1', { state: 'working', toolName: 'Edit', stateStartedAt: clock })
    await satRuntime.get({ kind: 'bot', bot: 'vision', project: 'zhy', lead: false }, session)
    await satellite.centralLink!.refresh()
    const card = () =>
      central
        .boardData()!
        .projects.find((p) => p.project === 'zhy')!
        .open.find((t) => t.id === 'ZHY-1')!
    expect(card().sessions![0]).toMatchObject({
      id: session,
      machine: 'mac-mini',
      live: { state: 'working', activity: 'Edit' }
    })
    expect(central.boardData()!.machines).toEqual([
      { machine: 'mac-mini', lastSeenAt: clock, sessions: 1, online: true }
    ])
    // get on the central store answers with the reported state; the bot's CLI against it works.
    const got = await cli(['session', 'get', session, '--as', 'vision'], { url: centralUrl() })
    expect(got.out).toMatchObject({ machine: 'mac-mini', live: { state: 'working' } })
    clock += REPORT_FRESH_MS + 1
    expect(card().sessions![0]!.live).toMatchObject({
      state: 'offline',
      activity: 'mac-mini offline; last working'
    })
  })

  it('refuses to drive a session from the wrong machine (exit 12), in both directions', async () => {
    const { session } = await visionTaskAndSession()
    satTerminals.setRow('pane_1', { state: 'done' })
    for (const args of [
      ['session', 'read', session],
      ['session', 'send', session, '--text', 'hi'],
      ['session', 'wait', session, '--timeout', '0'],
      ['session', 'close', session]
    ]) {
      const r = await cli([...args, '--as', 'vision'], { url: centralUrl() })
      expect(r.code, r.text).toBe(12)
      expect(r.err).toMatchObject({ code: 'wrong-machine', machine: 'mac-mini' })
    }
    expect(satTerminals.sends).toHaveLength(0)
    expect(central.store!.findSessionInProject('zhy', session)!.session.status).toBe('running')
    // A desktop session read from the satellite: exit 12 too.
    await cli(['start', '--as', 'zhy', '--owner', 'mayou', '--title', 'desk', '--key', 'd1'], {
      token: tokens.zhy
    })
    await cli(
      [
        'session',
        'start',
        'ZHY-2',
        '--as',
        'mayou',
        '--cwd',
        join(dl.desktop, 'mayou_apk'),
        '--role',
        'client',
        '--key',
        'd1-c'
      ],
      { url: centralUrl(), token: tokens.mayou }
    )
    await satellite.centralLink!.refresh()
    const r = await cli(['session', 'read', 'ZHY-2-s1', '--as', 'zhy'], { token: tokens.zhy })
    expect(r.code, r.text).toBe(12)
    expect(r.err).toMatchObject({ code: 'wrong-machine', machine: 'desktop' })
  })

  it('degrades cleanly when the central store is down: exit 11, local sessions go on, changes replay once', async () => {
    const { task, session } = await visionTaskAndSession()
    satTerminals.setRow('pane_1', { state: 'done' })
    await central.stop()
    // Task commands: exit 11, nothing recorded anywhere.
    const create = await cli(['start', '--as', 'vision', '--title', 'offline', '--key', 'off-1'])
    expect(create.code, create.text).toBe(11)
    expect(create.err).toMatchObject({ code: 'central-unreachable', recorded: false })
    expect(String(create.err.message)).toMatch(/nothing was recorded.*Do not invent a task id/)
    // A new session: exit 11, no terminal started; the message may mention Herdr (nothing runs).
    const start = await cli([
      'session',
      'start',
      task,
      '--as',
      'vision',
      '--cwd',
      join(dl.mini, 'cloud_poker_ai-majsoul-brade'),
      '--role',
      'review',
      '--key',
      'off-review'
    ])
    expect(start.code, start.text).toBe(11)
    expect(String(start.err.message)).toMatch(/Nothing was started on this machine/)
    expect(satTerminals.creates).toHaveLength(1)
    // The running session still reads and takes input (the token was checked before).
    expect((await cli(['session', 'read', session, '--as', 'vision'])).code).toBe(0)
    const sent = await cli(['session', 'send', session, '--as', 'vision', '--text', 'keep going'])
    expect(sent.code, sent.text).toBe(0)
    expect(satTerminals.sends).toEqual([{ handle: 'term_1', text: 'keep going' }])
    // The board shows the mirror, marked stale.
    expect(await satellite.centralLink!.refresh()).toBe(false)
    const board = satellite.boardData()!
    expect(board.mirror).toMatchObject({ staleSince: clock, machine: 'mac-mini' })
    expect(board.projects.map((p) => p.project)).toEqual(['zhy'])
    // The terminal exits while the store is down: the record change is queued on disk.
    satTerminals.exit(1)
    await new Promise((r) => setTimeout(r, 20))
    // The exit (and the Claude session id learned before it) wait in the queue, on disk.
    const queued = satellite.centralLink!.pendingCount
    expect(queued).toBeGreaterThanOrEqual(1)
    expect(JSON.parse(await readFile(join(satDir, PENDING_FILE), 'utf8')).items).toHaveLength(
      queued
    )
    // Back: replayed once, no duplicate task or session, the stale mark goes away.
    await startCentral()
    expect(await satellite.centralLink!.refresh()).toBe(true)
    await satellite.centralLink!.refresh()
    expect(satellite.centralLink!.pendingCount).toBe(0)
    const stored = central.store!.list({ kind: 'admin' }, { project: 'zhy', state: 'all' })
    expect(
      stored.map((t) => [t.id, (t.sessions ?? []).map((s) => [s.id, s.status, s.closeReason])])
    ).toEqual([['ZHY-1', [['ZHY-1-s1', 'closed', 'terminal exited']]]])
    expect(satellite.boardData()!.mirror!.staleSince).toBeNull()
  })

  it('marks a start whose reply was lost as failed, without starting anything', async () => {
    const created = await cli(['start', '--as', 'vision', '--title', 'Lost reply', '--key', 'lost'])
    loseReplyOf = '/v1/machine/reserve'
    const start = await cli([
      'session',
      'start',
      String(created.out.id),
      '--as',
      'vision',
      '--cwd',
      join(dl.mini, 'cloud_poker_ai-majsoul-brade'),
      '--role',
      'client',
      '--key',
      'lost-c'
    ])
    loseReplyOf = null
    expect(start.code, start.text).toBe(11)
    expect(satTerminals.creates).toHaveLength(0)
    // The reservation did reach the central store; the queued change marks it failed there.
    await satellite.centralLink!.refresh()
    const s = central.store!.findSessionInProject('zhy', 'ZHY-1-s1')!.session
    expect(s).toMatchObject({ status: 'failed', terminal: null })
    expect(s.closeReason).toMatch(/nothing was started on mac-mini/)
  })
})

describe('remote token scopes', () => {
  async function raw(token: string, method: string, path: string, body?: unknown, as?: string) {
    const res = await fetch(`${centralUrl()}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${(await readFile(token, 'utf8')).trim()}`,
        ...(as ? { 'X-Borca-As': as } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {})
    })
    return { status: res.status, json: asPlainRecord(await res.json()) ?? {} }
  }

  it('keeps each machine to its own projects and sessions, and keeps machine tokens off bot routes', async () => {
    const { task } = await visionTaskAndSession()
    // The MacBook's token sees no zhy data and cannot act on zhy tasks.
    const mirror = await raw(tokens.macbook, 'GET', '/v1/machine/mirror')
    expect(
      (mirror.json.projects as { registry: { project: { id: string } } }[]).map(
        (p) => p.registry.project.id
      )
    ).toEqual(['duricor', 'ditlo', 'whippets'])
    expect(JSON.stringify(mirror.json)).not.toContain('Majsoul')
    expect(
      (await raw(tokens.macbook, 'GET', `/v1/machine/tasks/${task}`, undefined, 'vision')).status
    ).toBe(403)
    expect(
      (
        await raw(tokens.macbook, 'POST', '/v1/machine/patch', {
          project: 'zhy',
          session: 'ZHY-1-s1',
          patch: { status: 'closed' }
        })
      ).status
    ).toBe(404)
    // mac-mini cannot touch a desktop session.
    await cli(['start', '--as', 'mayou', '--title', 'desk', '--key', 'desk'], {
      url: centralUrl(),
      token: tokens.mayou
    })
    await cli(
      [
        'session',
        'start',
        'ZHY-2',
        '--as',
        'mayou',
        '--cwd',
        join(dl.desktop, 'mayou_apk'),
        '--role',
        'client',
        '--key',
        'desk-c'
      ],
      { url: centralUrl(), token: tokens.mayou }
    )
    expect(
      (
        await raw(tokens.machine, 'POST', '/v1/machine/patch', {
          project: 'zhy',
          session: 'ZHY-2-s1',
          patch: { status: 'closed' }
        })
      ).status
    ).toBe(404)
    expect(central.store!.findSessionInProject('zhy', 'ZHY-2-s1')!.session.status).toBe('running')
    // Reports for sessions of other machines or projects are ignored.
    const live = await raw(tokens.machine, 'POST', '/v1/machine/live', {
      sessions: [
        { id: 'ZHY-2-s1', project: 'zhy', live: { state: 'idle' } },
        { id: 'DIT-1-s1', project: 'ditlo', live: { state: 'idle' } }
      ]
    })
    expect(live.json).toMatchObject({ accepted: 0 })
    // Machine tokens are not bot tokens, bot tokens are not machine tokens.
    expect((await raw(tokens.machine, 'GET', '/v1/tasks')).status).toBe(401)
    expect((await raw(tokens.vision, 'GET', '/v1/machine/mirror')).status).toBe(401)
    // A satellite vouches only for bots of its own projects.
    expect(
      (await raw(tokens.machine, 'GET', `/v1/machine/tasks/${task}`, undefined, 'ditlo')).status
    ).toBe(403)
    // A Ditlo token through the mac-mini satellite reaches no zhy task.
    const ditlo = await cli(['get', task, '--as', 'ditlo'], { token: tokens.ditlo })
    expect(ditlo.code).toBe(3)
  })
})
