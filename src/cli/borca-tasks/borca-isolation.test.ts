import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { FIXTURE_NOW, fixtureBots } from '#shared/task-stages/task-store/task-store.test-fixture'
import { asPlainRecord } from '#shared/validation/plain-record'
import { runBorcaTaskCli } from './borca-task-cli'
import { normalizeTaskStagesConfig } from '../../main/task-stages/task-stages-config'
import {
  TaskStoreController,
  TASK_STORE_DIR
} from '../../main/task-stages/task-store/task-store-controller'
import { normalizeTaskStoreConfig } from '../../main/task-stages/task-store/task-store-config'
import {
  adminTokenPath,
  botTokenPath,
  machineTokenPath
} from '../../main/task-stages/task-store/task-store-tokens'
import { BorcaSessionRuntime } from '../../main/task-stages/sessions/borca-session-runtime'
import { runtimeConfigOf } from '../../main/task-stages/sessions/borca-session-runtime-config'
import { FakePort } from '../../main/task-stages/sessions/borca-terminal-port.test-support'

/**
 * Project isolation across bots and machines (spec 4.2, docs/borca-rollout.md "Isolation"):
 * fixture tasks in all four projects on the central store, a MacBook satellite serving Duricor,
 * Ditlo and Whippets, and every bot token probed through the real CLI and HTTP API. Fictional
 * data only. Account refusals per machine: borca-session-accounts-launch.test.ts; machine token
 * scopes and the mac-mini satellite: borca-remote-store.test.ts.
 */

let tmp: string
let centralPort: number
let central: TaskStoreController
let satellite: TaskStoreController
let satRuntime: BorcaSessionRuntime
let satTerminals: FakePort
let centralRuntime: BorcaSessionRuntime
let token: (bot: string) => string
const ids: Record<string, string> = {}

const BOTS: Record<string, string[]> = {
  zhy: ['zhy', 'mayou', 'lele', 'vision'],
  duricor: ['duricor'],
  ditlo: ['ditlo'],
  whippets: ['whippets']
}

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer()
    s.listen(0, '127.0.0.1', () => {
      const a = s.address()
      s.close(() => resolve(typeof a === 'object' && a ? a.port : 0))
    })
  })
}

async function cli(bot: string, args: string[], url?: string) {
  let out = ''
  let err = ''
  const code = await runBorcaTaskCli(
    [
      ...args,
      '--as',
      bot,
      '--json',
      '--url',
      url ?? `http://127.0.0.1:${centralPort}`,
      '--token-file',
      token(bot)
    ],
    tmp,
    { env: {}, stdout: (t) => (out += t), stderr: (t) => (err += t), readStdin: () => '' }
  )
  let parsed: unknown = null
  try {
    parsed = JSON.parse(out)
  } catch {
    parsed = null
  }
  return { code, out: parsed, text: out + err }
}

async function satUrl(): Promise<string> {
  return JSON.parse(await readFile(join(tmp, 'macbook-borca', 'api.json'), 'utf8')).url as string
}

beforeAll(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'borca-isolation-'))
  centralPort = await freePort()
  central = new TaskStoreController({
    profileDir: join(tmp, 'central'),
    log: () => {},
    onChange: () => {},
    interfaces: () => ({}),
    now: () => FIXTURE_NOW,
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
    port: () => new FakePort(() => FIXTURE_NOW),
    now: () => FIXTURE_NOW,
    pollMs: 0
  })
  await central.sync({
    config: {
      ...normalizeTaskStoreConfig({
        enabled: true,
        satellites: { macbook: { projects: ['duricor', 'ditlo', 'whippets'] } }
      }),
      api: { enabled: true, port: centralPort, tailscale: false }
    },
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'desktop'
  })
  const root = join(tmp, 'central', TASK_STORE_DIR)
  token = (bot) => (bot === 'admin' ? adminTokenPath(root) : botTokenPath(root, bot))
  for (const [project, bots] of Object.entries(BOTS)) {
    for (const bot of bots) {
      const r = await cli(bot, [
        'start',
        '--title',
        `${project}-${bot}-secret-title`,
        '--key',
        `k-${bot}`
      ])
      expect(r.code, r.text).toBe(0)
      ids[bot] = String(asPlainRecord(r.out)?.id)
    }
  }
  // The MacBook satellite, with its real folders as temp dirs.
  const docs = join(tmp, 'Documents')
  for (const dir of ['duricor-wpt', 'ditlo-web', 'whippets-app']) {
    await mkdir(join(docs, dir), { recursive: true })
  }
  await mkdir(join(tmp, '.claude-duricor'))
  await mkdir(join(tmp, 'macbook-borca'), { recursive: true })
  const machineToken = join(tmp, 'macbook.machine.token')
  await copyFile(machineTokenPath(root, 'macbook'), machineToken)
  satTerminals = new FakePort(() => FIXTURE_NOW)
  const satConfig = runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      claudeAccounts: {
        duricor: { configDir: join(tmp, '.claude-duricor'), projects: ['duricor'] }
      },
      sessions: {
        enabled: true,
        machine: 'macbook',
        bots: { duricor: 'borca', ditlo: 'borca', whippets: 'borca', vision: 'borca' },
        projects: {
          duricor: {
            machines: ['macbook'],
            roots: { macbook: [join(docs, 'duricor*')] },
            claudeAccount: 'duricor'
          }
        }
      }
    })
  )
  satRuntime = new BorcaSessionRuntime({
    store: () => satellite.sessionStore,
    config: () => satConfig,
    port: () => satTerminals,
    now: () => FIXTURE_NOW,
    pollMs: 0
  })
  satellite = new TaskStoreController({
    profileDir: join(tmp, 'macbook'),
    log: () => {},
    onChange: () => {},
    now: () => FIXTURE_NOW,
    sessions: () => satRuntime,
    sessionLive: (id) => satRuntime.live(id),
    localLive: () => satRuntime.trackedLive()
  })
  await satellite.sync({
    config: {
      ...normalizeTaskStoreConfig({ enabled: true, dir: join(tmp, 'macbook-borca') }),
      api: { enabled: true, port: 0, tailscale: false },
      central: { url: `http://127.0.0.1:${centralPort}`, tokenFile: machineToken, pollSeconds: 0 }
    },
    bots: fixtureBots(),
    importOptions: () => ({}),
    machine: 'macbook'
  })
  expect(await satellite.centralLink!.refresh()).toBe(true)
})

afterAll(async () => {
  centralRuntime.dispose()
  satRuntime.dispose()
  await satellite.stop()
  await central.stop()
  await rm(tmp, { recursive: true, force: true })
})

describe('project isolation on the central store', () => {
  it.each(Object.entries(BOTS).flatMap(([project, bots]) => bots.map((bot) => [project, bot])))(
    '%s bot @%s sees its own project only',
    async (project, bot) => {
      const lead = bot === project
      const list = await cli(bot, ['list', '--state', 'all'])
      const titles = (list.out as { title: string }[]).map((t) => t.title)
      expect(
        titles.every((t) => t.startsWith(`${project}-`)),
        titles.join()
      ).toBe(true)
      expect(titles.length).toBe(lead ? BOTS[project]!.length : 1)
      for (const [other, otherBots] of Object.entries(BOTS)) {
        for (const otherBot of otherBots) {
          const sameProject = other === project
          const visible = otherBot === bot || (sameProject && lead)
          const got = await cli(bot, ['get', ids[otherBot]!])
          expect(got.code, `${bot} get ${ids[otherBot]}`).toBe(visible ? 0 : 3)
          expect(got.text.includes('secret-title')).toBe(visible)
        }
        if (other !== project) {
          expect(
            (
              await cli(bot, [
                'start',
                '--title',
                'x',
                '--key',
                `x-${bot}-${other}`,
                '--project',
                other
              ])
            ).code
          ).toBe(5)
          expect((await cli(bot, ['session', 'list', '--project', other])).code).toBe(3)
        }
      }
    }
  )
})

describe('project isolation through the MacBook satellite', () => {
  it('mirrors Duricor, Ditlo and Whippets only: no zhy task reaches the MacBook', async () => {
    const link = satellite.centralLink!
    expect(link.projects()).toEqual(['duricor', 'ditlo', 'whippets'])
    const saved = await readFile(join(tmp, 'macbook-borca', 'central-mirror.json'), 'utf8')
    expect(saved).not.toContain('zhy-')
    expect(saved).not.toContain('ZHY-')
    expect(JSON.stringify(satellite.boardData())).not.toContain('zhy-')
  })

  it('answers each bot with its own project only; a zhy bot gets nothing and starts nothing there', async () => {
    const url = await satUrl()
    const ditlo = await cli('ditlo', ['get', ids.duricor!], url)
    expect(ditlo.code).toBe(3)
    expect((await cli('whippets', ['get', ids.ditlo!], url)).code).toBe(3)
    expect((await cli('ditlo', ['get', ids.ditlo!], url)).code).toBe(0)
    // zhy: its tasks are not mirrored here, so no session can start, list or read on the MacBook.
    const vision = await cli(
      'vision',
      [
        'session',
        'start',
        ids.vision!,
        '--cwd',
        join(tmp, 'Documents', 'ditlo-web'),
        '--role',
        'client',
        '--key',
        'v-mac'
      ],
      url
    )
    expect(vision.code, vision.text).not.toBe(0)
    const visionList = await cli('vision', ['session', 'list'], url)
    expect(visionList.code).toBe(0)
    expect(visionList.out).toEqual([])
    // Ditlo has no session policy on this fixture satellite: refused, never started elsewhere.
    const ditloStart = await cli(
      'ditlo',
      [
        'session',
        'start',
        ids.ditlo!,
        '--cwd',
        join(tmp, 'Documents', 'ditlo-web'),
        '--role',
        'client',
        '--key',
        'd-mac'
      ],
      url
    )
    expect(ditloStart.code, ditloStart.text).toBe(5)
    // Duricor may not start in a Ditlo folder.
    const cross = await cli(
      'duricor',
      [
        'session',
        'start',
        ids.duricor!,
        '--cwd',
        join(tmp, 'Documents', 'ditlo-web'),
        '--role',
        'client',
        '--key',
        'du-cross'
      ],
      url
    )
    expect(cross.code, cross.text).toBe(5)
    expect(satTerminals.creates).toHaveLength(0)
    const ok = await cli(
      'duricor',
      [
        'session',
        'start',
        ids.duricor!,
        '--cwd',
        join(tmp, 'Documents', 'duricor-wpt'),
        '--role',
        'client',
        '--key',
        'du-ok'
      ],
      url
    )
    expect(ok.code, ok.text).toBe(0)
    expect(satTerminals.creates).toHaveLength(1)
  })

  it('never accepts the admin token on a satellite, and admin stays loopback-only on the central store', async () => {
    const admin = await cli('admin', ['list', '--project', 'zhy'], await satUrl())
    expect(admin.code).toBe(5)
    const direct = await cli('admin', ['list', '--project', 'zhy'])
    expect(direct.code).toBe(0)
  })
})
