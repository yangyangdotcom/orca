import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { asPlainRecord } from '#shared/validation/plain-record'
import {
  FIXTURE_NOW,
  FIXTURE_PROJECTS,
  fixtureRegistry
} from '#shared/task-stages/task-store/task-store.test-fixture'
import { TaskStore } from './task-store'
import { TaskStoreApiServer } from './task-store-api-server'
import {
  adminTokenPath,
  botTokenPath,
  loadTaskStoreTokens,
  type TokenTable
} from './task-store-tokens'

let root: string
let server: TaskStoreApiServer
let base: string
let tokens: TokenTable

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'borca-task-api-'))
  let clock = FIXTURE_NOW
  const store = new TaskStore({
    root,
    seedRegistries: () => FIXTURE_PROJECTS.map(fixtureRegistry),
    now: () => (clock += 1000)
  })
  await store.open()
  tokens = await loadTaskStoreTokens(root, store.registries())
  server = new TaskStoreApiServer({ store, tokens: () => tokens })
  const [bound] = await server.listen(['127.0.0.1'], 0)
  base = `http://127.0.0.1:${bound!.port}`
})

afterEach(async () => {
  await server.close()
  await rm(root, { recursive: true, force: true })
})

async function tokenOf(bot: string): Promise<string> {
  return (
    await readFile(bot === 'admin' ? adminTokenPath(root) : botTokenPath(root, bot), 'utf8')
  ).trim()
}

async function api(
  who: string | null,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      ...(who ? { Authorization: `Bearer ${await tokenOf(who)}` } : {}),
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...headers
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {})
  })
  return { status: res.status, json: asPlainRecord(await res.json()) ?? {} }
}

const errorCode = (r: { json: Record<string, unknown> }) => asPlainRecord(r.json.error)?.code

/** A list field of a reply, each entry's `field` as a string. */
function pluck(value: unknown, field: string): string[] {
  return (Array.isArray(value) ? value : []).map((entry) => String(asPlainRecord(entry)?.[field]))
}

describe('task API', () => {
  it('writes one 0600 token file per bot plus the admin token', async () => {
    expect(tokens.size).toBe(14)
    if (process.platform !== 'win32') {
      expect((await stat(botTokenPath(root, 'mayou'))).mode & 0o777).toBe(0o600)
      expect((await stat(adminTokenPath(root))).mode & 0o777).toBe(0o600)
    }
    expect((await api('mayou', 'GET', '/v1/whoami')).json.identity).toEqual({
      kind: 'bot',
      bot: 'mayou',
      project: 'zhy',
      lead: false
    })
    expect((await api('zhy', 'GET', '/v1/whoami')).json.identity).toMatchObject({ lead: true })
  })

  it('requires a valid Bearer token and refuses browsers and a mismatched --as', async () => {
    expect((await api(null, 'GET', '/v1/tasks')).status).toBe(401)
    const bad = await fetch(`${base}/v1/tasks`, {
      headers: { Authorization: `Bearer ${'x'.repeat(43)}` }
    })
    expect(bad.status).toBe(401)
    const browser = await api('mayou', 'GET', '/v1/tasks', undefined, {
      Origin: 'http://evil.example'
    })
    expect(browser.status).toBe(403)
    const wrongAs = await api('mayou', 'GET', '/v1/tasks', undefined, { 'X-Borca-As': 'lele' })
    expect(wrongAs.status).toBe(403)
    expect(
      (await api('mayou', 'GET', '/v1/tasks', undefined, { 'X-Borca-As': 'mayou' })).status
    ).toBe(200)
  })

  it('creates idempotently, then updates, closes and reopens with documented codes', async () => {
    const body = {
      key: 'mayou-20270101-brade',
      title: 'Align brade results',
      description: '中文 "quotes"'
    }
    const first = await api('mayou', 'POST', '/v1/tasks', body)
    expect(first.status).toBe(201)
    expect(first.json).toMatchObject({
      ok: true,
      created: true,
      task: { id: 'ZHY-1', ownerBot: 'mayou' }
    })
    const again = await api('mayou', 'POST', '/v1/tasks', body)
    expect(again.status).toBe(200)
    expect(again.json).toMatchObject({ created: false, task: { id: 'ZHY-1' } })
    const upd = await api('mayou', 'PATCH', '/v1/tasks/ZHY-1', {
      stage: 'review',
      note: 'ready',
      ifRevision: 1
    })
    expect(upd.json).toMatchObject({ task: { stage: 'review', revision: 2 } })
    const stale = await api('mayou', 'PATCH', '/v1/tasks/ZHY-1', { stage: 'build', ifRevision: 1 })
    expect(stale.status).toBe(409)
    expect(stale.json.error).toMatchObject({ code: 'revision-conflict', revision: 2 })
    expect(
      (await api('mayou', 'POST', '/v1/tasks/ZHY-1/close', { summary: 'done' })).json
    ).toMatchObject({
      task: { state: 'done' }
    })
    expect(errorCode(await api('mayou', 'POST', '/v1/tasks/ZHY-1/cancel', {}))).toBe(
      'invalid-state'
    )
    expect((await api('mayou', 'POST', '/v1/tasks/ZHY-1/reopen', {})).json).toMatchObject({
      task: { state: 'open' }
    })
    const events = await api('mayou', 'GET', '/v1/tasks/ZHY-1/events')
    expect(pluck(events.json.events, 'type')).toEqual(['created', 'updated', 'closed', 'reopened'])
  })

  it('answers 400 for bad input and unknown fields, 413 for oversize bodies', async () => {
    expect(errorCode(await api('mayou', 'POST', '/v1/tasks', { title: 'x' }))).toBe('invalid')
    expect(errorCode(await api('mayou', 'POST', '/v1/tasks', '{bad json'))).toBe('invalid')
    expect(
      (await api('mayou', 'POST', '/v1/tasks', { key: 'k', title: 't', stgae: 1 })).status
    ).toBe(400)
    const huge = await api('mayou', 'POST', '/v1/tasks', {
      key: 'k',
      title: 't',
      description: 'x'.repeat(1_100_000)
    })
    expect(huge.status).toBe(413)
    const plain = await fetch(`${base}/v1/tasks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await tokenOf('mayou')}`, 'Content-Type': 'text/plain' },
      body: '{}'
    })
    expect(plain.status).toBe(400)
  })

  it('scopes tokens: own tasks for a bot, the project for the lead, and 404 across projects', async () => {
    await api('mayou', 'POST', '/v1/tasks', { key: 'a', title: 'mayou task' })
    await api('lele', 'POST', '/v1/tasks', { key: 'b', title: 'lele task' })
    await api('ditlo', 'POST', '/v1/tasks', { key: 'c', title: 'ditlo task' })
    const titles = async (who: string, q = '') =>
      pluck((await api(who, 'GET', `/v1/tasks?state=all${q}`)).json.tasks, 'title')
    expect(await titles('mayou')).toEqual(['mayou task'])
    expect(await titles('zhy')).toEqual(['mayou task', 'lele task'])
    expect(await titles('ditlo')).toEqual(['ditlo task'])
    expect((await api('lele', 'GET', '/v1/tasks/ZHY-1')).status).toBe(404)
    expect((await api('ditlo', 'GET', '/v1/tasks/ZHY-1')).status).toBe(404)
    expect((await api('zhy', 'GET', '/v1/tasks/DIT-1')).status).toBe(404)
    expect((await api('zhy', 'PATCH', '/v1/tasks/DIT-1', { note: 'x' })).status).toBe(404)
    expect((await api('zhy', 'GET', '/v1/tasks?project=ditlo')).status).toBe(404)
    // A not-found body names nothing of the other project.
    const miss = await api('zhy', 'GET', '/v1/tasks/DIT-1')
    expect(JSON.stringify(miss.json)).not.toContain('ditlo task')
    expect(
      (await api('mayou', 'POST', '/v1/tasks', { key: 'z', title: 't', project: 'ditlo' })).status
    ).toBe(403)
    expect(
      (await api('zhy', 'POST', '/v1/tasks', { key: 'z', title: 't', ownerBot: 'lele' })).status
    ).toBe(201)
  })

  it("links and unlinks Herdr tabs within the bot's spaces only", async () => {
    await api('mayou', 'POST', '/v1/tasks', { key: 'a', title: 't' })
    const ok = await api('mayou', 'POST', '/v1/tasks/ZHY-1/links', {
      machine: 'desktop',
      space: 'mayou',
      terminal: 't3w',
      role: 'client'
    })
    expect(ok.json).toMatchObject({
      task: { links: [{ machine: 'desktop', terminal: 't3w', role: 'client' }] }
    })
    const other = await api('mayou', 'POST', '/v1/tasks/ZHY-1/links', {
      machine: 'macbook',
      space: 'ditlo',
      terminal: 't1'
    })
    expect(other.status).toBe(403)
    const un = await api('mayou', 'POST', '/v1/tasks/ZHY-1/unlink', { terminal: 'desktop/t3w' })
    expect(un.json).toMatchObject({ task: { links: [] } })
    expect((await api('mayou', 'POST', '/v1/tasks/ZHY-1/unlink', { terminal: 't3w' })).status).toBe(
      404
    )
  })

  it('lets only the admin token import, with dry run writing nothing', async () => {
    const exp = {
      project: 'zhy',
      workspace: 'ws-fixture',
      issues: [
        {
          id: 'i1',
          identifier: 'ZHY-40',
          title: 'Imported',
          state: { name: 'Todo', type: 'unstarted' }
        }
      ]
    }
    expect((await api('zhy', 'POST', '/v1/import?dryRun=1', { export: exp })).status).toBe(403)
    const dry = await api('admin', 'POST', '/v1/import?dryRun=1', { export: exp })
    expect(dry.json.report).toMatchObject({
      dryRun: true,
      total: 1,
      open: 1,
      create: 1,
      highestKey: 'ZHY-40'
    })
    expect((await api('zhy', 'GET', '/v1/tasks')).json.tasks).toEqual([])
    const real = await api('admin', 'POST', '/v1/import', { export: exp })
    expect(real.json.report).toMatchObject({ dryRun: false, create: 1, nextNumber: 41 })
    expect(pluck((await api('zhy', 'GET', '/v1/tasks')).json.tasks, 'id')).toEqual(['ZHY-40'])
    expect((await api('zhy', 'POST', '/v1/tasks', { key: 'n', title: 'new' })).json).toMatchObject({
      task: { id: 'ZHY-41' }
    })
  })

  it('answers 404 for unknown routes and methods', async () => {
    expect((await api('mayou', 'GET', '/v1/nope')).status).toBe(404)
    expect((await api('mayou', 'POST', '/v1/tasks/ZHY-1/events', {})).status).toBe(404)
  })
})
