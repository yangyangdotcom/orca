import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCreateTaskInput } from '#shared/task-stages/task-store/task-store-input'
import {
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  botOf,
  fixtureRegistry
} from '#shared/task-stages/task-store/task-store.test-fixture'
import { TaskStoreError } from '#shared/task-stages/task-store/task-store-types'
import { toClaudeTrustKey } from '../../claude/configuration/claude-folder-trust-file'
import { normalizeTaskStagesConfig } from '../task-stages-config'
import { TaskStore } from '../task-store/task-store'
import { BorcaSessionRuntime, type StartSessionInput } from './borca-session-runtime'
import { runtimeConfigOf } from './borca-session-runtime-config'
import { FakePort } from './borca-terminal-port.test-support'

/**
 * `session start --trust-folder` through Orca's real Claude trust writer and the real account
 * probe, on real files: only the cwd the bot passed, only in the project's account config.
 */

let root: string
let home: string
let dl: string
let zhyDir: string
let otherDir: string
let store: TaskStore
let port: FakePort
let runtime: BorcaSessionRuntime
const mayou = botOf('zhy', 'mayou')

const OTHER_CONFIG = {
  numStartups: 7,
  projects: { '/elsewhere': { hasTrustDialogAccepted: true } }
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'borca-trust-folder-'))
  home = join(root, 'home')
  dl = join(root, 'DL')
  zhyDir = join(root, '.claude-zhy')
  otherDir = join(root, '.claude-other')
  for (const dir of [home, join(dl, 'mayou_apk'), zhyDir, otherDir]) {
    await mkdir(dir, { recursive: true })
  }
  await writeFile(
    join(zhyDir, '.claude.json'),
    JSON.stringify({ numStartups: 3, hasCompletedOnboarding: true, projects: {} })
  )
  await writeFile(join(otherDir, '.claude.json'), JSON.stringify(OTHER_CONFIG))
  await writeFile(join(home, '.claude.json'), JSON.stringify(OTHER_CONFIG))
  vi.stubEnv('HOME', home)
  vi.stubEnv('USERPROFILE', home)
  store = new TaskStore({
    root: join(root, 'store'),
    seedRegistries: () => FIXTURE_PROJECTS.map(fixtureRegistry),
    now: () => FIXTURE_NOW
  })
  await store.open()
  await store.create(mayou, parseCreateTaskInput({ key: 't1', title: 'Trust fixture' }))
  port = new FakePort(() => FIXTURE_NOW)
  const config = runtimeConfigOf(
    normalizeTaskStagesConfig({
      enabled: true,
      taskStore: { enabled: true },
      claudeAccounts: {
        zhy: { configDir: zhyDir, projects: ['zhy'] },
        other: { configDir: otherDir, projects: ['ditlo'] }
      },
      sessions: {
        enabled: true,
        machine: 'desktop',
        bots: { mayou: 'borca' },
        projects: {
          zhy: { machines: ['desktop'], roots: { desktop: [dl] }, claudeAccount: 'zhy' }
        }
      }
    })
  )
  runtime = new BorcaSessionRuntime({
    store: () => store,
    config: () => config,
    port: () => port,
    now: () => FIXTURE_NOW,
    pollMs: 0
  })
})

afterEach(async () => {
  runtime.dispose()
  vi.unstubAllEnvs()
  await rm(root, { recursive: true, force: true })
})

function start(over: Partial<StartSessionInput> = {}): StartSessionInput {
  return {
    key: 'trust-1',
    role: 'client',
    cwd: join(dl, 'mayou_apk'),
    model: null,
    prompt: null,
    slug: null,
    machine: null,
    backend: null,
    trustFolder: true,
    ...over
  }
}

async function json(path: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(path, 'utf8')) as Record<string, unknown>
}

describe('session start --trust-folder', () => {
  it("trusts exactly the cwd in the project account's Claude config, and records it", async () => {
    const cwd = join(dl, 'mayou_apk')
    const { session, warning } = await runtime.start(mayou, 'ZHY-1', start())
    expect(warning).toBeUndefined()
    const written = await json(join(zhyDir, '.claude.json'))
    expect(written).toMatchObject({ numStartups: 3, hasCompletedOnboarding: true })
    expect(written.projects).toEqual({
      [toClaudeTrustKey(cwd, 'posix')]: { hasTrustDialogAccepted: true }
    })
    // Another account's config and the default ~/.claude.json are untouched.
    expect(await json(join(otherDir, '.claude.json'))).toEqual(OTHER_CONFIG)
    expect(await json(join(home, '.claude.json'))).toEqual(OTHER_CONFIG)
    expect(session.folderTrust).toMatchObject({
      folder: cwd,
      account: 'zhy',
      configFile: join(zhyDir, '.claude.json'),
      outcome: 'granted',
      by: 'bot:mayou'
    })
    const events = await store.events(mayou, 'ZHY-1')
    expect(events.map((e) => e.type)).toEqual([
      'created',
      'session-started',
      'session-updated',
      'session-updated'
    ])
    expect(events[2]!.detail).toMatchObject({ folderTrust: { folder: cwd, outcome: 'granted' } })
    // The trust write happens before the terminal starts.
    expect(port.creates).toHaveLength(1)
  })

  it('is not done without the flag', async () => {
    await runtime.start(mayou, 'ZHY-1', start({ trustFolder: false }))
    expect((await json(join(zhyDir, '.claude.json'))).projects).toEqual({})
  })

  it('refuses a root itself and a folder outside the roots, before recording or starting', async () => {
    for (const cwd of [dl, home]) {
      const error = await runtime
        .start(mayou, 'ZHY-1', start({ cwd, key: `k-${cwd.length}` }))
        .catch((e: unknown) => e)
      expect(error).toBeInstanceOf(TaskStoreError)
      expect((error as TaskStoreError).extra.reason).toMatch(/trust-not-allowed|cwd-not-allowed/)
    }
    expect(port.creates).toHaveLength(0)
    expect((await json(join(zhyDir, '.claude.json'))).projects).toEqual({})
    expect(runtime.list(mayou, { all: true })).toHaveLength(0)
  })

  it('still starts, with a warning, when the write does not take', async () => {
    await writeFile(join(zhyDir, '.claude.json'), '{ not json')
    const { session, warning } = await runtime.start(mayou, 'ZHY-1', start())
    expect(session.status).toBe('running')
    expect(warning).toMatch(/--trust-folder did not take \(unreadable\)/)
    expect(session.folderTrust?.outcome).toBe('unreadable')
    expect(await readFile(join(zhyDir, '.claude.json'), 'utf8')).toBe('{ not json')
  })
})
