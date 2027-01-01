import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { runBorcaTaskCli } from './borca-task-cli'
import { neverReachedBorca, sessionWriteOf } from './borca-task-client'

let work: string
let calls: { method: string; url: string; body: unknown }[]
let reply: (url: string, body: unknown) => { status: number; json: unknown }

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), 'borca-session-cli-'))
  calls = []
  reply = () => ({ status: 200, json: { ok: true } })
})

afterEach(async () => {
  await rm(work, { recursive: true, force: true })
})

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double with only the members the code under test calls.
const fakeFetch = (async (url: string, init: RequestInit) => {
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  calls.push({ method: String(init.method), url, body })
  const r = reply(url, body)
  return new Response(JSON.stringify(r.json), { status: r.status })
}) as unknown as typeof fetch

// oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double with only the members the code under test calls.
const refusedFetch = (async () => {
  throw new TypeError('fetch failed: ECONNREFUSED')
}) as unknown as typeof fetch

/** What Node's fetch throws: TypeError('fetch failed') with the socket error as its cause. */
function netError(code: string): Error {
  return new TypeError('fetch failed', {
    cause: Object.assign(new Error(`socket: ${code}`), { code })
  })
}

function throwingFetch(error: () => unknown): typeof fetch {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double with only the members the code under test calls.
  return (async (url: string, init: RequestInit) => {
    calls.push({
      method: String(init.method),
      url,
      body: init.body ? JSON.parse(String(init.body)) : undefined
    })
    throw error()
  }) as unknown as typeof fetch
}

const timedOut = () => new DOMException('The operation was aborted due to timeout', 'TimeoutError')

async function cli(args: string[], fetchImpl: typeof fetch = fakeFetch) {
  let out = ''
  let err = ''
  const code = await runBorcaTaskCli(
    ['session', ...args, '--as', 'mayou', '--url', 'http://127.0.0.1:6791'],
    work,
    {
      env: { BORCA_TASK_TOKEN: 'fixture-token' },
      stdout: (t) => (out += t),
      stderr: (t) => (err += t),
      readStdin: () => '',
      fetch: fetchImpl
    }
  )
  return { code, out, err }
}

const SESSION = {
  id: 'ZHY-241-s1',
  status: 'running',
  title: 'ZHY-241-mayou-brade-client',
  role: 'client',
  machine: 'desktop',
  live: { state: 'idle', activity: null }
}

describe('orca borca-task session', () => {
  it('starts a session from a UTF-8 prompt file and prints one line', async () => {
    await writeFile(join(work, 'prompt.md'), '﻿请对齐 brade 结果\n', 'utf8')
    reply = () => ({ status: 201, json: { ok: true, reused: false, session: SESSION } })
    const r = await cli([
      'start',
      'ZHY-241',
      '--cwd',
      'C:/Users/User/Documents/DL/fixture-repo',
      '--role',
      'client',
      '--prompt-file',
      'prompt.md',
      '--model',
      'opus',
      '--key',
      'brade-client-1'
    ])
    expect(r.code).toBe(0)
    expect(r.out).toContain(
      'started ZHY-241-s1 [idle] running ZHY-241-mayou-brade-client (client) desktop · Borca'
    )
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: 'http://127.0.0.1:6791/v1/tasks/ZHY-241/sessions',
      body: {
        key: 'brade-client-1',
        role: 'client',
        cwd: 'C:/Users/User/Documents/DL/fixture-repo',
        model: 'opus',
        prompt: '请对齐 brade 结果\n'
      }
    })
  })

  it('exits 7 on a refused send, with the reason in the JSON error', async () => {
    await writeFile(join(work, 'reply.md'), 'next step', 'utf8')
    reply = () => ({
      status: 409,
      json: {
        ok: false,
        error: {
          code: 'refused',
          message: 'refused (permission): …',
          reason: 'permission',
          state: 'permission'
        }
      }
    })
    const r = await cli(['send', 'ZHY-241-s1', '--text-file', 'reply.md', '--json'])
    expect(r.code).toBe(7)
    expect(JSON.parse(r.err)).toMatchObject({
      ok: false,
      error: { code: 'refused', reason: 'permission', exitCode: 7 }
    })
    expect(calls[0]?.body).toEqual({ text: 'next step', if: 'idle' })
    expect((await cli(['send', 'ZHY-241-s1', '--text', 'x', '--if', 'force'])).code).toBe(2)
  })

  it('exits 8 when the bot uses Herdr and 6 when Borca is unreachable', async () => {
    reply = () => ({
      status: 409,
      json: { ok: false, error: { code: 'use-herdr', message: '@lele uses Herdr' } }
    })
    const start = ['start', 'ZHY-1', '--cwd', 'C:/DL/x', '--role', 'client', '--key', 'k']
    expect((await cli(start)).code).toBe(8)
    const down = await cli(start, refusedFetch)
    expect(down.code).toBe(6)
    expect(down.err).toContain('Herdr')
  })

  it('keeps the Herdr fallback (exit 6) only when no connection was made', async () => {
    const start = ['start', 'ZHY-1', '--cwd', 'C:/DL/x', '--role', 'client', '--key', 'k']
    for (const error of [
      () => netError('ECONNREFUSED'),
      () =>
        new TypeError('fetch failed', {
          cause: Object.assign(new AggregateError([netError('ECONNREFUSED')], 'connect failed'), {
            code: 'ECONNREFUSED'
          })
        })
    ]) {
      const res = await cli(start, throwingFetch(error))
      expect(res.code).toBe(6)
      expect(res.err).toContain('keep using Herdr directly')
    }
  })

  it('exits 10 without a Herdr hint when a start may have reached Borca', async () => {
    const start = [
      'start',
      'ZHY-1',
      '--cwd',
      'C:/DL/x',
      '--role',
      'client',
      '--key',
      'k1',
      '--json'
    ]
    for (const error of [
      timedOut,
      () => netError('ECONNRESET'),
      () => netError('UND_ERR_SOCKET'),
      () => new Error('boom')
    ]) {
      const res = await cli(start, throwingFetch(error))
      expect(res.code).toBe(10)
      const err = JSON.parse(res.err).error
      expect(err).toMatchObject({ code: 'outcome-unknown', exitCode: 10, operation: 'start' })
      expect(err.message).toContain('Do NOT open a Herdr tab')
      expect(err.message).toContain('--key k1')
      expect(err.message).toContain('session list --task ZHY-1 --all')
      expect(err.message).not.toContain('keep using Herdr')
      expect(err.message).not.toContain('Nothing was')
    }
  })

  it('exits 10 on an unreadable reply after a success status', async () => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a test double with only the members the code under test calls.
    const garbled = (async () => new Response('<html>', { status: 200 })) as unknown as typeof fetch
    const start = await cli(
      ['start', 'ZHY-1', '--cwd', 'C:/DL/x', '--role', 'client', '--key', 'k'],
      garbled
    )
    expect(start.code).toBe(10)
    expect((await cli(['send', 'ZHY-241-s1', '--text', 'x'], garbled)).code).toBe(10)
    // Reads keep their old exit code.
    expect((await cli(['list'], garbled)).code).toBe(1)
  })

  it('exits 10 on an ambiguous send or close, telling the bot to read or get first', async () => {
    const send = await cli(['send', 'ZHY-241-s1', '--text', 'x'], throwingFetch(timedOut))
    expect(send.code).toBe(10)
    expect(send.err).toContain('session read ZHY-241-s1')
    expect(send.err).toContain('Do not send it again')
    const close = await cli(
      ['close', 'ZHY-241-s1'],
      throwingFetch(() => netError('ECONNRESET'))
    )
    expect(close.code).toBe(10)
    expect(close.err).toContain('session get ZHY-241-s1')
    // Sends that never connected still fall back.
    expect((await cli(['send', 'ZHY-241-s1', '--text', 'x'], refusedFetch)).code).toBe(6)
  })

  it('keeps exit 6 for reads and wait when the request times out', async () => {
    expect((await cli(['list'], throwingFetch(timedOut))).code).toBe(6)
    expect((await cli(['read', 'ZHY-241-s1'], throwingFetch(timedOut))).code).toBe(6)
    expect(
      (await cli(['wait', 'ZHY-241-s1', '--timeout', '1'], throwingFetch(timedOut))).code
    ).toBe(6)
  })

  it('maps an outcome-unknown API error to exit 10', async () => {
    reply = () => ({
      status: 500,
      json: { ok: false, error: { code: 'outcome-unknown', message: 'may be running' } }
    })
    expect(
      (await cli(['start', 'ZHY-1', '--cwd', 'C:/DL/x', '--role', 'client', '--key', 'k'])).code
    ).toBe(10)
  })

  it('classifies fetch errors and session writes', () => {
    expect(neverReachedBorca(netError('ECONNREFUSED'))).toBe(true)
    expect(neverReachedBorca(netError('ENOTFOUND'))).toBe(true)
    expect(neverReachedBorca(netError('ECONNRESET'))).toBe(false)
    expect(neverReachedBorca(timedOut())).toBe(false)
    expect(neverReachedBorca(new TypeError('fetch failed'))).toBe(false)
    expect(sessionWriteOf('POST', '/v1/tasks/ZHY-1/sessions', { key: 'a' })).toEqual({
      kind: 'start',
      task: 'ZHY-1',
      key: 'a'
    })
    expect(sessionWriteOf('POST', '/v1/sessions/ZHY-1-s1/send')).toEqual({
      kind: 'send',
      session: 'ZHY-1-s1'
    })
    expect(sessionWriteOf('POST', '/v1/sessions/ZHY-1-s1/close')).toEqual({
      kind: 'close',
      session: 'ZHY-1-s1'
    })
    expect(sessionWriteOf('POST', '/v1/sessions/ZHY-1-s1/wait')).toBeNull()
    expect(sessionWriteOf('GET', '/v1/sessions')).toBeNull()
    expect(sessionWriteOf('POST', '/v1/tasks')).toBeNull()
  })

  it('waits in slices and exits 9 on timeout, 0 once idle-or-blocked', async () => {
    reply = () => ({
      status: 200,
      json: { ok: true, session: 'ZHY-241-s1', reached: false, state: 'working' }
    })
    const timeout = await cli(['wait', 'ZHY-241-s1', '--timeout', '0'])
    expect(timeout.code).toBe(9)
    expect(timeout.err).toContain('still working')
    let n = 0
    reply = () => ({
      status: 200,
      json: {
        ok: true,
        session: 'ZHY-241-s1',
        reached: (n += 1) > 1,
        state: n > 1 ? 'permission' : 'working'
      }
    })
    const done = await cli(['wait', 'ZHY-241-s1', '--until', 'idle-or-blocked', '--timeout', '60'])
    expect(done.code).toBe(0)
    expect(done.out.trim()).toBe('ZHY-241-s1 is permission')
    expect(calls.at(-1)?.body).toEqual({ until: 'idle-or-blocked', timeoutMs: expect.any(Number) })
  })

  it('reads, lists, closes and shows the backend', async () => {
    reply = (url) =>
      url.includes('/read')
        ? { status: 200, json: { ok: true, output: 'last line' } }
        : url.includes('/close')
          ? { status: 200, json: { ok: true, session: { ...SESSION, status: 'closed' } } }
          : url.includes('/backend')
            ? {
                status: 200,
                json: { ok: true, bot: 'mayou', backend: 'borca', sessionsEnabled: true }
              }
            : { status: 200, json: { ok: true, sessions: [SESSION] } }
    expect((await cli(['read', 'ZHY-241-s1', '--lines', '20'])).out.trim()).toBe('last line')
    expect(calls.at(-1)?.url).toContain('/v1/sessions/ZHY-241-s1/read?lines=20')
    await cli(['get', 'zhy-241-S1'])
    expect(calls.at(-1)?.url).toBe('http://127.0.0.1:6791/v1/sessions/ZHY-241-s1')
    expect((await cli(['list', '--task', 'ZHY-241', '--all'])).out).toContain('ZHY-241-s1 [idle]')
    expect(calls.at(-1)?.url).toContain('task=ZHY-241&all=1')
    expect((await cli(['close', 'ZHY-241-s1'])).out).toContain('closed ZHY-241-s1')
    expect((await cli(['backend'])).out.trim()).toBe('@mayou new sessions: borca')
  })

  it('checks arguments before calling Borca', async () => {
    expect((await cli(['start', 'ZHY-1', '--role', 'client', '--key', 'k'])).code).toBe(2)
    expect((await cli(['send', 'not-a-session', '--text', 'x'])).code).toBe(2)
    expect((await cli(['explode'])).code).toBe(2)
    expect(calls).toEqual([])
    const help = await cli(['--help'])
    expect(help.code).toBe(0)
    expect(help.out).toContain('session <command>')
  })
})
