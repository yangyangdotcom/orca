import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import { BUNDLED_BOT_AVATAR_IMAGES } from '#shared/task-stages/task-stages-bot-avatar-images'
import { botAvatarColors } from '#shared/task-stages/task-stages-bot-avatar-core'
import type { TaskStagesSnapshot } from '#shared/task-stages/task-stages-types'
import { asPlainRecord } from '#shared/validation/plain-record'
import { runBorcaTaskCli } from './borca-task-cli'
import { normalizeTaskStagesConfig } from '../../main/task-stages/task-stages-config'
import {
  TaskStoreController,
  TASK_STORE_DIR,
  type TaskStoreSyncInput
} from '../../main/task-stages/task-store/task-store-controller'
import { normalizeTaskStoreConfig } from '../../main/task-stages/task-store/task-store-config'
import { machineTokenPath } from '../../main/task-stages/task-store/task-store-tokens'
import { BorcaSessionRuntime } from '../../main/task-stages/sessions/borca-session-runtime'
import { runtimeConfigOf } from '../../main/task-stages/sessions/borca-session-runtime-config'
import { FakePort } from '../../main/task-stages/sessions/borca-terminal-port.test-support'
import { withTaskStore } from '../../main/task-stages/task-store/task-store-sync'
import { WebBoardModel } from '../../main/task-stages/web-board/web-board-model'
import { baseSnapshot } from '../../renderer/src/task-stages/bots-board-fixtures'
import { buildDesktopBotBoard } from '../../renderer/src/task-stages/bots-board-model'
import { storeBoardCards } from '../../renderer/src/task-stages/store-board-cards'

/**
 * Adding a bot with no code change (docs/borca-task-store.md, "Adding a bot"), through real code:
 * a running central store (DR4BFHS) with a MacBook satellite, and nothing in either machine's
 * `bots` config about Paratant. `orca borca-task admin add-bot` writes the store's files; the
 * next config reload (unchanged config) loads the project and the bot's token; the boards of
 * both machines give @Paratant a project button and a lane with its PA badge. Pasting the printed
 * snippets (the satellite's project list on DR4BFHS, the session policy on the MacBook) then lets
 * it run sessions on the MacBook. Fake terminals only.
 */

const GROK_ID = '2b015486-52ab-4d43-9986-25b1920c76bc'

let tmp: string
let clock: number
let centralPort: number
let centralRoot: string
let central: TaskStoreController
let centralRuntime: BorcaSessionRuntime
let satellite: TaskStoreController
let satRuntime: BorcaSessionRuntime
let satDir: string
let machineToken: string
let docs: string
let satellites: Record<string, { projects: string[] }>
let satSessions: Record<string, unknown>

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const a = s.address()
      s.close(() => resolve(typeof a === 'object' && a ? a.port : 0))
    })
  })
}

/** DR4BFHS's config reload: same bots config (the defaults), its satellites as configured now. */
function centralInput(): TaskStoreSyncInput {
  return {
    config: {
      ...normalizeTaskStoreConfig({ enabled: true, satellites }),
      api: { enabled: true, port: centralPort, tailscale: false }
    },
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'desktop'
  }
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'borca-add-bot-board-'))
  clock = FIXTURE_NOW
  centralPort = await freePort()
  satellites = { macbook: { projects: ['duricor', 'ditlo', 'whippets'] } }
  central = new TaskStoreController({
    profileDir: join(tmp, 'central'),
    log: () => {},
    onChange: () => {},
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
  await central.sync(centralInput())
  centralRoot = join(tmp, 'central', TASK_STORE_DIR)
  satDir = join(tmp, 'macbook-borca')
  await mkdir(satDir, { recursive: true })
  machineToken = join(tmp, 'macbook.machine.token')
  await copyFile(machineTokenPath(centralRoot, 'macbook'), machineToken)
  docs = join(tmp, 'Documents')
  await mkdir(join(docs, 'paratant-app'), { recursive: true })
  await mkdir(join(tmp, '.claude-personal'))
  // The MacBook's sessions config before Paratant: Ditlo only.
  satSessions = {
    enabled: true,
    machine: 'macbook',
    bots: { ditlo: 'borca' },
    projects: {
      ditlo: {
        machines: ['macbook'],
        roots: { macbook: [join(docs, 'ditlo*')] },
        claudeAccount: 'personal'
      }
    }
  }
  const satTerminals = new FakePort(() => clock)
  satRuntime = new BorcaSessionRuntime({
    store: () => satellite.sessionStore,
    remoteLive: (id) => satellite.remoteLiveOf(id),
    config: () =>
      runtimeConfigOf(
        normalizeTaskStagesConfig({
          enabled: true,
          taskStore: { enabled: true },
          claudeAccounts: {
            personal: {
              configDir: join(tmp, '.claude-personal'),
              projects: Object.keys(asPlainRecord(satSessions.projects) ?? {})
            }
          },
          sessions: satSessions
        })
      ),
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

async function cli(
  args: string[],
  extra: string[] = []
): Promise<{ code: number; out: Record<string, unknown>; err: string }> {
  let out = ''
  let err = ''
  const code = await runBorcaTaskCli([...args, '--json', ...extra], tmp, {
    env: {},
    stdout: (t) => (out += t),
    stderr: (t) => (err += t),
    readStdin: () => ''
  })
  let parsed: Record<string, unknown> = {}
  try {
    parsed = asPlainRecord(JSON.parse(out)) ?? {}
  } catch {
    parsed = {}
  }
  return { code, out: parsed, err }
}

async function addParatant(): Promise<Record<string, unknown>> {
  const r = await cli([
    'admin',
    'add-bot',
    '--bot',
    'paratant',
    '--name',
    '@Paratant',
    '--project',
    'paratant',
    '--prefix',
    'PAR',
    '--machine',
    'macbook',
    '--account',
    'personal',
    '--roots',
    join(docs, 'paratant*'),
    '--grokbot-id',
    GROK_ID,
    '--initials',
    'PA',
    '--avatar',
    'paratant',
    '--store-dir',
    centralRoot
  ])
  expect(r.code, r.err).toBe(0)
  return r.out
}

function desktopSnapshot(store: ReturnType<TaskStoreController['boardData']>): TaskStagesSnapshot {
  return withTaskStore({ ...baseSnapshot(), generatedAt: clock }, store)
}

describe('a bot added with admin add-bot, with no code or bots config change', () => {
  it('is picked up by the running central store on the next config reload (no restart)', async () => {
    const result = await addParatant()
    expect(central.store!.registryOf('paratant')).toBeNull()
    await central.sync(centralInput())
    expect(central.store!.registryOf('paratant')).toMatchObject({
      project: { id: 'paratant', prefix: 'PAR', leadBot: 'paratant' }
    })
    // Its token works at once: it creates PAR-1 through the task API.
    const url = `http://127.0.0.1:${centralPort}`
    const started = await cli(
      ['start', '--as', 'paratant', '--title', 'Map pins cluster at low zoom', '--key', 'par-1'],
      ['--url', url, '--token-file', String(result.tokenPath)]
    )
    expect(started.code, started.err).toBe(0)
    expect(started.out).toMatchObject({ id: 'PAR-1', project: 'paratant', ownerBot: 'paratant' })
    // It cannot see other projects (the usual bot scope).
    const foreign = await cli(
      ['list', '--as', 'paratant', '--project', 'ditlo'],
      ['--url', url, '--token-file', String(result.tokenPath)]
    )
    expect(foreign.code).toBe(3)
  })

  it('gets a project button, a lane and its PA badge on the desktop and the phone (central board)', async () => {
    const result = await addParatant()
    await central.sync(centralInput())
    await cli(
      ['start', '--as', 'paratant', '--title', 'Map pins cluster at low zoom', '--key', 'par-1'],
      ['--url', `http://127.0.0.1:${centralPort}`, '--token-file', String(result.tokenPath)]
    )
    const snapshot = desktopSnapshot(central.boardData())
    const bots = snapshot.bots!
    expect(bots.projects.map((p) => p.id)).toEqual([
      'zhy',
      'duricor',
      'ditlo',
      'whippets',
      'paratant'
    ])
    expect(bots.projects.at(-1)).toEqual({ id: 'paratant', name: 'Paratant', prefix: 'PAR' })
    expect(bots.bots.find((b) => b.id === 'paratant')).toMatchObject({
      name: '@Paratant',
      project: 'paratant',
      spaces: [{ machine: 'macbook', space: 'paratant' }],
      grokBotId: GROK_ID,
      avatar: { initials: 'PA' }
    })

    // Desktop Bots view model: the Paratant section has the @Paratant lane with PAR-1.
    const cards = storeBoardCards({ cards: [], store: snapshot.taskStore, bots }).cards
    const board = buildDesktopBotBoard({ cards, bots, hiddenKeys: new Set(), showHidden: false })
    const section = board.sections.find((s) => s.project.id === 'paratant')!
    expect(section.project.name).toBe('Paratant')
    expect(section.lanes.map((l) => l.id)).toEqual(['paratant'])
    const lane = section.lanes[0]!
    expect(lane).toMatchObject({ name: '@Paratant', state: 'idle' })
    expect(lane.current.map((c) => c.storeTask?.id)).toEqual(['PAR-1'])
    expect(lane.avatar).toMatchObject({ initials: 'PA', mark: false, foreground: '#ffffff' })
    expect(lane.avatar.image).toBe(BUNDLED_BOT_AVATAR_IMAGES.paratant)
    // Its colour is no other lane's, in any project.
    const others = [...botAvatarColors(bots.bots.filter((b) => b.id !== 'paratant')).values()]
    expect(others).not.toContain(lane.avatar.background)

    // Phone board: same section, lane and badge.
    const view = new WebBoardModel().build(snapshot, clock)
    const phone = view.bots!.sections.find((s) => s.id === 'paratant')!
    expect(phone).toMatchObject({ name: 'Paratant', store: true })
    expect(phone.lanes[0]).toMatchObject({
      id: 'paratant',
      name: '@Paratant',
      avatar: {
        initials: 'PA',
        background: lane.avatar.background,
        image: expect.stringMatching(/^\/bot-avatar\/paratant\.png\?v=/)
      }
    })
    expect(phone.lanes[0]!.visible.current).toEqual(['store:PAR-1'])
  })

  it('reaches the MacBook once the printed snippets are merged: mirror, lane and sessions', async () => {
    const result = await addParatant()
    await central.sync(centralInput())
    // Before the DR4BFHS snippet: the MacBook mirror has no Paratant.
    await satellite.centralLink!.refresh()
    expect(satellite.centralLink!.projects()).not.toContain('paratant')

    // The printed DR4BFHS snippet, merged.
    const centralSnippet = asPlainRecord(asPlainRecord(result.config)?.central)?.snippet
    satellites = asPlainRecord(asPlainRecord(centralSnippet)?.taskStore)
      ?.satellites as typeof satellites
    expect(satellites.macbook!.projects).toEqual(['paratant'])
    satellites = { macbook: { projects: ['duricor', 'ditlo', 'whippets', 'paratant'] } }
    await central.sync(centralInput())
    await satellite.centralLink!.refresh()
    expect(satellite.centralLink!.projects()).toContain('paratant')
    // The MacBook's board (mirror) has the lane, from the mirrored registry alone.
    const mirrorSnapshot = withTaskStore(
      { ...baseSnapshot(), generatedAt: clock },
      satellite.boardData()
    )
    expect(mirrorSnapshot.bots!.projects.map((p) => p.id)).toContain('paratant')
    expect(mirrorSnapshot.bots!.bots.find((b) => b.id === 'paratant')?.avatar).toMatchObject({
      initials: 'PA',
      image: 'paratant'
    })

    // The printed MacBook snippet, merged: Paratant starts its sessions in Borca there.
    const machineSnippet = asPlainRecord(
      asPlainRecord(asPlainRecord(result.config)?.machine)?.snippet
    )
    const sessions = asPlainRecord(machineSnippet?.sessions)!
    satSessions = {
      ...satSessions,
      bots: { ...asPlainRecord(satSessions.bots), ...asPlainRecord(sessions.bots) },
      projects: { ...asPlainRecord(satSessions.projects), ...asPlainRecord(sessions.projects) }
    }
    const satUrl = JSON.parse(await readFile(join(satDir, 'api.json'), 'utf8')).url as string
    const asBot = ['--url', satUrl, '--token-file', String(result.tokenPath)]
    const task = await cli(
      ['start', '--as', 'paratant', '--title', 'Friends layer', '--key', 'par-friends'],
      asBot
    )
    expect(task.code, task.err).toBe(0)
    const session = await cli(
      [
        'session',
        'start',
        String(task.out.id),
        '--as',
        'paratant',
        '--cwd',
        join(docs, 'paratant-app'),
        '--role',
        'client',
        '--key',
        'par-friends-client'
      ],
      asBot
    )
    expect(session.code, session.err).toBe(0)
    expect(session.out).toMatchObject({
      id: `${String(task.out.id)}-s1`,
      machine: 'macbook',
      account: 'personal',
      bot: 'paratant'
    })
  })
})
