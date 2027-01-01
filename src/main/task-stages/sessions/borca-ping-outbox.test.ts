import { createHmac } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  fixtureRegistry,
  FIXTURE_NOW
} from '#shared/task-stages/task-store/task-store.test-fixture'
import type { StoreSession, StoreTask } from '#shared/task-stages/task-store/task-store-types'
import { BorcaPingOutbox, DRYRUN_FILE, OUTBOX_FILE, spaceNameOf } from './borca-ping-outbox'
import { normalizeBorcaSessionsConfig, type BorcaPingsConfig } from './borca-sessions-config'
import type { PingRequest } from './borca-session-runtime'

let root: string
let secretFile: string
let clock: number
let posts: { url: string; headers: Record<string, string>; body: string }[]
let status: number

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'borca-pings-'))
  secretFile = join(root, 'zhy-ping.secret')
  await writeFile(secretFile, 'fixture-secret\n')
  clock = FIXTURE_NOW
  posts = []
  status = 200
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

function pingsConfig(over: Record<string, unknown> = {}): BorcaPingsConfig {
  return normalizeBorcaSessionsConfig({
    pings: {
      enabled: true,
      host: 'win-pc-dr4bfhs',
      routes: { zhy: { url: 'https://example.invalid/zhy-ping', secretFile } },
      ...over
    }
  }).pings
}

function outbox(config: BorcaPingsConfig): BorcaPingOutbox {
  return new BorcaPingOutbox({
    root: () => root,
    config: () => config,
    registry: (p) => fixtureRegistry(p),
    localMachine: () => 'desktop',
    now: () => clock,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double with only the members the code under test calls.
    fetch: (async (url: string, init: RequestInit) => {
      posts.push({ url, headers: init.headers as Record<string, string>, body: String(init.body) })
      return new Response('{}', { status })
    }) as unknown as typeof fetch
  })
}

const SESSION: StoreSession = {
  id: 'ZHY-241-s1',
  backend: 'borca',
  machine: 'desktop',
  title: 'ZHY-241-mayou-brade-client',
  role: 'client',
  bot: 'mayou',
  cwd: 'C:/Users/User/Documents/DL/fixture-repo',
  model: null,
  account: 'zhy',
  key: 'k',
  terminal: 'term_1',
  claudeSessionId: null,
  status: 'running',
  startedAt: '2027-01-02T03:00:00.000Z',
  closedAt: null,
  closeReason: null,
  by: 'bot:mayou'
}

function request(project = 'zhy'): PingRequest {
  return {
    project,
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the outbox reads only task.id.
    task: { id: 'ZHY-241' } as StoreTask,
    session: SESSION,
    reason: 'turn-finished',
    notification: '',
    lastMessage: 'Fixture done',
    claudeSessionId: 'c0ffee',
    at: clock,
    eventKey: 'k1'
  }
}

describe('BorcaPingOutbox', () => {
  it('sends nothing while pings are off, or for a project without its own route', async () => {
    await outbox(pingsConfig({ enabled: false })).enqueue(request())
    await outbox(pingsConfig()).enqueue(request('duricor'))
    expect(posts).toEqual([])
  })

  it('posts the Herdr-hook body, signed with the route secret, to that project only', async () => {
    await outbox(pingsConfig()).enqueue(request())
    expect(posts).toHaveLength(1)
    const post = posts[0]!
    expect(post.url).toBe('https://example.invalid/zhy-ping')
    const body = JSON.parse(post.body) as Record<string, string>
    expect(body).toMatchObject({
      event: 'stopped',
      mux: 'borca',
      wmux_workspace_name: 'mayou',
      herdr_tab: 'ZHY-241-mayou-brade-client',
      host: 'win-pc-dr4bfhs',
      borca_project: 'zhy',
      borca_task: 'ZHY-241',
      borca_bot: 'mayou'
    })
    const header = post.headers['X-Zhy-Signature']!
    const t = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header)!
    const expected = createHmac('sha256', 'fixture-secret')
      .update(`${t[1]}.${post.body}`)
      .digest('hex')
    expect(t[2]).toBe(expected)
    // The secret itself never lands in the outbox or the body.
    expect(post.body).not.toContain('fixture-secret')
  })

  it('keeps a failed ping in the outbox file and delivers it after a restart', async () => {
    status = 502
    const first = outbox(pingsConfig())
    await first.enqueue(request())
    first.dispose()
    const saved = JSON.parse(await readFile(join(root, 'projects', 'zhy', OUTBOX_FILE), 'utf8'))
    expect(saved.pending).toHaveLength(1)
    expect(saved.pending[0]).toMatchObject({ attempts: 1, lastError: 'HTTP 502' })
    expect(JSON.stringify(saved)).not.toContain('fixture-secret')
    status = 200
    clock += 60_000
    const second = outbox(pingsConfig())
    await second.resume(['zhy'])
    second.dispose()
    expect(posts).toHaveLength(2)
    expect(posts[1]!.body).toBe(posts[0]!.body)
    expect(second.pending('zhy')).toHaveLength(0)
  })

  it('writes signed requests to a file instead of posting in dry-run mode', async () => {
    await outbox(pingsConfig({ dryRun: true })).enqueue(request())
    expect(posts).toEqual([])
    const line = JSON.parse(
      (await readFile(join(root, 'projects', 'zhy', DRYRUN_FILE), 'utf8')).trim()
    )
    expect(line).toMatchObject({
      url: 'https://example.invalid/zhy-ping',
      header: 'X-Zhy-Signature'
    })
    expect(line.headerValue).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/)
  })

  it('uses the bot space on this machine as the routing name', () => {
    expect(spaceNameOf(fixtureRegistry('zhy'), 'mayou', 'desktop')).toBe('mayou')
    expect(spaceNameOf(fixtureRegistry('zhy'), 'vision', 'desktop')).toBe('majsoul')
    expect(spaceNameOf(null, 'mayou', 'desktop')).toBe('mayou')
  })
})
