import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import type { StoreBoardData } from '#shared/task-stages/task-store/task-store-board'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import { asPlainRecord } from '#shared/validation/plain-record'
import { runBorcaTaskCli } from './borca-task-cli'
import { normalizeTaskStagesConfig } from '../../main/task-stages/task-stages-config'
import {
  TaskStoreController,
  TASK_STORE_DIR
} from '../../main/task-stages/task-store/task-store-controller'
import { normalizeTaskStoreConfig } from '../../main/task-stages/task-store/task-store-config'
import { botTokenPath, machineTokenPath } from '../../main/task-stages/task-store/task-store-tokens'
import { BorcaSessionRuntime } from '../../main/task-stages/sessions/borca-session-runtime'
import { runtimeConfigOf } from '../../main/task-stages/sessions/borca-session-runtime-config'
import { FakePort } from '../../main/task-stages/sessions/borca-terminal-port.test-support'
import { REPORT_FRESH_MS } from '../../main/task-stages/remote/remote-live'
import { withTaskStore } from '../../main/task-stages/task-store/task-store-sync'
import { WebBoardModel } from '../../main/task-stages/web-board/web-board-model'
import { WEB_BOARD_CLIENT_JS } from '../../main/task-stages/web-board/web-board-client'
import { baseSnapshot } from '../../renderer/src/task-stages/bots-board-fixtures'
import { buildDesktopBotBoard } from '../../renderer/src/task-stages/bots-board-model'
import { storeBoardCards } from '../../renderer/src/task-stages/store-board-cards'
import { ditloTrustSnapshot } from '../../renderer/src/task-stages/bots-board-remote-fixtures'

/**
 * The 2 Jan 2027 rollout bug, through real code: the MacBook satellite started DIT-56-s1 for
 * @ditlo and it sat on Claude's folder-trust prompt, yet the DR4BFHS board showed the task at the
 * bottom of an Idle @Ditlo lane with the session "unknown", and "macbook ● 0 session(s)".
 *
 * Cause: a satellite's live report changed the central store's board data without publishing it.
 * The central Borca republishes its snapshot only on a Herdr change, a store write or a local
 * session change, so the board kept the snapshot from the session's record write, taken before the
 * MacBook's first report about it.
 *
 * Here: a real central store (task API, machine routes) and a real MacBook satellite (central
 * link, local task API, session runtime) in one process, driven by @ditlo's CLI over HTTP, with a
 * fake terminal showing the trust prompt. The board the central Borca *published* (what
 * task-stages-ipc.ts broadcasts on onChange) then goes through the desktop Bots view model and the
 * phone board; TaskStageBotsBoard.satellite-trust.test.tsx renders the desktop view itself.
 */

let tmp: string
let clock: number
let centralPort: number
let central: TaskStoreController
let centralRuntime: BorcaSessionRuntime
let satellite: TaskStoreController
let satRuntime: BorcaSessionRuntime
let satTerminals: FakePort
let satDir: string
let ditloToken: string
let docs: string
/** What the central Borca published, in order (task-stages-ipc.ts: onChange → publish). */
let published: StoreBoardData[]

const TRUST_SCREEN = [
  'bnai@MacBook-Pro-2 ditlo % claude --dangerously-skip-permissions --model opus',
  ' Trust this folder?',
  ' /Users/bnai/Documents/ditlo',
  ' Files here can run code without asking. Learn more',
  ' ❯ No, exit',
  '   Yes, I trust this folder',
  ' enter to confirm · esc to cancel'
].join('\n')

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const a = s.address()
      s.close(() => resolve(typeof a === 'object' && a ? a.port : 0))
    })
  })
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'borca-satellite-board-'))
  clock = FIXTURE_NOW
  published = []
  centralPort = await freePort()
  central = new TaskStoreController({
    profileDir: join(tmp, 'central'),
    log: () => {},
    onChange: () => {
      const data = central.boardData()
      if (data) {
        published.push(structuredClone(data))
      }
    },
    interfaces: () => ({}),
    now: () => clock,
    sessions: () => centralRuntime,
    sessionLive: (id) => centralRuntime.live(id)
  })
  const centralConfig = runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      sessions: { enabled: true, machine: 'desktop' }
    })
  )
  centralRuntime = new BorcaSessionRuntime({
    store: () => central.sessionStore,
    remoteLive: (id) => central.remoteLiveOf(id),
    config: () => centralConfig,
    port: () => new FakePort(() => clock),
    now: () => clock,
    pollMs: 0
  })
  await central.sync({
    config: {
      ...normalizeTaskStoreConfig({
        enabled: true,
        satellites: {
          'mac-mini': { projects: ['zhy'] },
          macbook: { projects: ['duricor', 'ditlo', 'whippets'] }
        }
      }),
      api: { enabled: true, port: centralPort, tailscale: false }
    },
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'desktop'
  })
  const root = join(tmp, 'central', TASK_STORE_DIR)
  ditloToken = join(tmp, 'ditlo.token')
  await copyFile(botTokenPath(root, 'ditlo'), ditloToken)
  satDir = join(tmp, 'macbook-borca')
  await mkdir(satDir, { recursive: true })
  const machineToken = join(tmp, 'macbook.machine.token')
  await copyFile(machineTokenPath(root, 'macbook'), machineToken)
  docs = join(tmp, 'Documents')
  await mkdir(join(docs, 'ditlo'), { recursive: true })
  await mkdir(join(tmp, '.claude-personal'))
  satTerminals = new FakePort(() => clock)
  const satConfig = runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      claudeAccounts: {
        personal: { configDir: join(tmp, '.claude-personal'), projects: ['ditlo', 'whippets'] }
      },
      sessions: {
        enabled: true,
        machine: 'macbook',
        bots: { ditlo: 'borca', whippets: 'borca' },
        projects: {
          ditlo: {
            machines: ['macbook'],
            roots: { macbook: [join(docs, 'ditlo*')] },
            claudeAccount: 'personal',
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
    now: () => clock,
    pollMs: 0
  })
  satellite = new TaskStoreController({
    profileDir: join(tmp, 'macbook'),
    log: () => {},
    onChange: () => {},
    now: () => clock,
    sessions: () => satRuntime,
    sessionLive: (id) => satRuntime.live(id),
    localLive: () => satRuntime.trackedLive(),
    onSatelliteSynced: () => void satRuntime.sync()
  })
  await satellite.sync({
    config: {
      ...normalizeTaskStoreConfig({ enabled: true, dir: satDir }),
      api: { enabled: true, port: 0, tailscale: false },
      central: { url: `http://127.0.0.1:${centralPort}`, tokenFile: machineToken, pollSeconds: 0 }
    },
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'macbook'
  })
  expect(await satellite.centralLink!.refresh()).toBe(true)
})

afterEach(async () => {
  centralRuntime.dispose()
  satRuntime.dispose()
  await satellite.stop()
  await central.stop()
  await rm(tmp, { recursive: true, force: true })
})

/** @ditlo's CLI against the MacBook's own Borca, as the bot runs it (no --url to DR4BFHS). */
async function ditlo(args: string[]): Promise<{ code: number; out: Record<string, unknown> }> {
  const url = JSON.parse(await readFile(join(satDir, 'api.json'), 'utf8')).url as string
  let out = ''
  const code = await runBorcaTaskCli(
    [...args, '--as', 'ditlo', '--json', '--url', url, '--token-file', ditloToken],
    tmp,
    { env: {}, stdout: (t) => (out += t), stderr: () => {}, readStdin: () => '' }
  )
  let parsed: Record<string, unknown> = {}
  try {
    parsed = asPlainRecord(JSON.parse(out)) ?? {}
  } catch {
    parsed = {}
  }
  return { code, out: parsed }
}

/** Older Ditlo tasks first, then the smoke task whose session ends up on the trust prompt. */
async function trustBlockedSession(): Promise<{ task: string; session: string }> {
  for (const [i, title] of ['Import your data', 'Set up your teams'].entries()) {
    expect((await ditlo(['start', '--title', title, '--key', `ditlo-old-${i}`])).code).toBe(0)
  }
  clock += 2_000
  const task = await ditlo([
    'start',
    '--title',
    'ditlo-borca13-smoke',
    '--key',
    'ditlo-20270102-borca13-smoke'
  ])
  expect(task.code).toBe(0)
  const started = await ditlo([
    'session',
    'start',
    String(task.out.id),
    '--cwd',
    join(docs, 'ditlo'),
    '--model',
    'opus',
    '--role',
    'client',
    '--key',
    'ditlo-20270102-borca13-smoke'
  ])
  expect(started.code).toBe(0)
  expect(started.out).toMatchObject({ machine: 'macbook', account: 'personal' })
  // Claude shows the trust dialog; the MacBook's own `session get` sees it.
  clock += 1_000
  satTerminals.screens.set('pane_1', TRUST_SCREEN)
  const got = await ditlo(['session', 'get', String(started.out.id)])
  expect(got.out).toMatchObject({ live: { state: 'trust' }, blocked: { reason: 'trust' } })
  return { task: String(task.out.id), session: String(started.out.id) }
}

/** The snapshot the DR4BFHS windows get: the unchanged Herdr part plus the published store. */
function centralSnapshot(store: StoreBoardData): TaskStagesSnapshot {
  return withTaskStore({ ...baseSnapshot(), generatedAt: clock }, store)
}

describe('a satellite session on the trust prompt, on the central board', () => {
  it('publishes the satellite report: accurate machine count and the live trust state', async () => {
    const { session } = await trustBlockedSession()
    // Before the MacBook reports the new session: the record is there, its state not yet.
    const beforeReport = published.at(-1)!
    expect(beforeReport.machines).toEqual([
      { machine: 'macbook', lastSeenAt: FIXTURE_NOW, sessions: 0, online: true }
    ])
    const count = published.length

    // The MacBook's next poll reports the session. Nothing else changes on DR4BFHS (no Herdr
    // change, no store write), and still the board is published again.
    expect(await satellite.centralLink!.refresh()).toBe(true)
    expect(published.length).toBeGreaterThan(count)
    const board = published.at(-1)!
    expect(board.machines).toEqual([
      { machine: 'macbook', lastSeenAt: clock, sessions: 1, online: true }
    ])
    const card = board.projects.find((p) => p.project === 'ditlo')!.open.find((t) => t.sessions)!
    expect(card.sessions).toEqual([
      expect.objectContaining({
        id: session,
        machine: 'macbook',
        bot: 'ditlo',
        status: 'running',
        live: expect.objectContaining({ state: 'trust' })
      })
    ])

    // The same report again changes nothing: no extra publish every poll.
    const settled = published.length
    expect(await satellite.centralLink!.refresh()).toBe(true)
    expect(published.length).toBe(settled)

    // The MacBook goes silent: offline, never idle.
    clock += REPORT_FRESH_MS + 1
    expect(central.boardData()!.machines).toEqual([
      { machine: 'macbook', lastSeenAt: clock - REPORT_FRESH_MS - 1, sessions: 1, online: false }
    ])
  })

  it('puts the card on top of a Needs-you @Ditlo lane with a "Trust folder?" badge (desktop)', async () => {
    const { task, session } = await trustBlockedSession()
    await satellite.centralLink!.refresh()
    const snapshot = centralSnapshot(published.at(-1)!)
    const bots = snapshot.bots!

    const cards = storeBoardCards({ cards: [], store: snapshot.taskStore, bots }).cards
    const board = buildDesktopBotBoard({ cards, bots, hiddenKeys: new Set(), showHidden: false })
    const lane = board.sections
      .find((s) => s.project.id === 'ditlo')!
      .lanes.find((l) => l.id === 'ditlo')!
    expect(lane.state).toBe('needs-you')
    expect(lane.needsYouCount).toBe(1)
    expect(lane.current.map((c) => c.key)).toEqual([`store:${task}`])
    expect(lane.current[0]!.flag).toEqual({ kind: 'permission', trust: true })
    expect(lane.current[0]!.tabs[0]).toMatchObject({
      terminal: `borca:${session}`,
      state: 'permission',
      borca: { session, state: 'trust', machine: 'macbook' }
    })
    expect(lane.others.map((c) => c.storeTask?.title)).toEqual([
      'Import your data',
      'Set up your teams'
    ])

    // TaskStageBotsBoard.satellite-trust.test.tsx renders the real Bots view from
    // ditloTrustSnapshot(); that fixture carries what this real path publishes.
    const fixture = ditloTrustSnapshot().taskStore!
    const fixtureSession = fixture.projects
      .find((p) => p.project === 'ditlo')!
      .open.find((t) => t.sessions)!.sessions![0]!
    const realSession = lane.current[0]!.storeTask!.sessions![0]!
    for (const key of ['backend', 'role', 'machine', 'bot', 'status'] as const) {
      expect(fixtureSession[key]).toBe(realSession[key])
    }
    expect(fixtureSession.live.state).toBe(realSession.live.state)
    const strip = (m: { machine: string; sessions: number; online?: boolean }) => ({
      machine: m.machine,
      sessions: m.sessions,
      online: m.online
    })
    expect(fixture.machines!.filter((m) => m.machine === 'macbook').map(strip)).toEqual(
      snapshot.taskStore!.machines!.map(strip)
    )
  })

  it('shows the same lane and badge on the phone board', async () => {
    const { task, session } = await trustBlockedSession()
    await satellite.centralLink!.refresh()
    const view = new WebBoardModel().build(centralSnapshot(published.at(-1)!), clock)
    const section = view.bots!.sections.find((s) => s.id === 'ditlo')!
    const lane = section.lanes.find((l) => l.id === 'ditlo')!
    expect(lane.state).toBe('needs-you')
    expect(section.needsYou).toBe(1)
    expect(lane.visible.current).toEqual([`store:${task}`])
    const card = view.cards.find((c) => c.key === `store:${task}`)!
    expect(card.flag).toEqual({ kind: 'permission', trust: true })
    expect(card.attention).toBe(true)
    expect(card.stateWord).toBe('trust')
    expect(card.store!.sessions).toEqual([
      expect.objectContaining({ id: session, machine: 'macbook', state: 'trust' })
    ])
    // The page labels that flag "Trust folder?" (same words as the desktop badge).
    expect(WEB_BOARD_CLIENT_JS).toContain("flag.trust ? 'Trust folder?' : 'Needs permission'")
    expect(WEB_BOARD_CLIENT_JS).toContain('sinceSpan(card.state, card.since, card.stateWord)')
  })
})
