import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StorePrStatus } from '#shared/task-stages/task-store/task-store-pr-status'
import {
  PR_BACKOFF_CAP_MS,
  PR_CONCURRENCY,
  PR_STATUS_FILE,
  PrStatusPoller,
  type PrTimers
} from './task-store-pr-poller'
import type { GhRunner, GhRunResult } from './task-store-pr-status-gh'

const T0 = Date.parse('2027-01-02T12:00:00Z')
const INTERVAL = 150
const A = 'https://github.com/org/app/pull/1'
const B = 'https://github.com/org/app/pull/2'
const C = 'https://github.com/org/lib/pull/3'
const GITLAB = 'https://gitlab.com/org/app/-/merge_requests/4'

const ok = (state = 'OPEN', extra: Record<string, unknown> = {}): GhRunResult => ({
  ok: true,
  stdout: JSON.stringify({
    number: 1,
    state,
    isDraft: false,
    mergedAt: '0001-01-01T00:00:00Z',
    reviewDecision: '',
    statusCheckRollup: [],
    ...extra
  })
})
const fail = (
  kind: 'missing' | 'exit' | 'timeout',
  code: number | null,
  stderr = ''
): GhRunResult => ({
  ok: false,
  kind,
  code,
  stderr
})
const MISSING = fail('missing', null)
const AUTH = fail('exit', 4, 'To get started with GitHub CLI, please run:  gh auth login')
const NO_ACCESS = fail('exit', 1, 'GraphQL: Could not resolve to a Repository with the name x')
const NETWORK = fail('exit', 1, 'error connecting to api.github.com')

let dir: string
let clock: number
let urls: string[]
let answers: Map<string, GhRunResult>
let calls: string[]
let changes: number
let logs: string[]
let run: GhRunner

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'borca-pr-poller-'))
  clock = T0
  urls = [A, B]
  answers = new Map()
  calls = []
  changes = 0
  logs = []
  run = async (args) => {
    const url = args[2]!
    calls.push(url)
    return answers.get(url) ?? answers.get('*') ?? ok()
  }
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

/** Manual timers: nothing fires on its own. */
function manualTimers(): PrTimers & { pending: { fn: () => void; ms: number }[] } {
  const pending: { fn: () => void; ms: number }[] = []
  return {
    pending,
    setTimeout: (fn, ms) => {
      const t = { fn, ms }
      pending.push(t)
      return t
    },
    clearTimeout: (handle) => {
      const i = pending.indexOf(handle as (typeof pending)[number])
      if (i !== -1) {
        pending.splice(i, 1)
      }
    }
  }
}

function poller(over: Partial<ConstructorParameters<typeof PrStatusPoller>[0]> = {}) {
  return new PrStatusPoller({
    dir,
    urls: () => urls,
    run: (args) => run(args),
    onChange: () => (changes += 1),
    log: (m) => logs.push(m),
    intervalSeconds: INTERVAL,
    now: () => clock,
    timers: manualTimers(),
    ...over
  })
}

const advance = (seconds: number) => {
  clock += seconds * 1000
}

async function cacheFile(): Promise<{
  schemaVersion: number
  savedAt: number
  statuses: Record<string, StorePrStatus>
}> {
  return JSON.parse(await readFile(join(dir, PR_STATUS_FILE), 'utf8'))
}

describe('PrStatusPoller', () => {
  it('fetches every listed PR, dedupes, drops unlisted ones and calls onChange on changes only', async () => {
    urls = [A, B, A]
    const p = poller()
    await p.round()
    expect(calls.sort()).toEqual([A, B])
    expect(p.statuses()[A]).toMatchObject({ ok: true, state: 'open', checkedAt: T0 })
    expect(changes).toBe(1)

    // Same answers a round later: checkedAt alone is no change.
    advance(INTERVAL)
    await p.round()
    expect(changes).toBe(1)

    answers.set(A, ok('MERGED', { mergedAt: '2027-01-02T11:07:27Z' }))
    advance(INTERVAL)
    await p.round()
    expect(changes).toBe(2)
    expect(p.statuses()[A]).toMatchObject({ state: 'merged' })

    urls = [A]
    advance(INTERVAL)
    await p.round()
    expect(Object.keys(p.statuses())).toEqual([A])
  })

  it('runs at most PR_CONCURRENCY gh calls at once, and rounds never overlap', async () => {
    urls = Array.from({ length: 8 }, (_, i) => `https://github.com/org/app/pull/${i + 1}`)
    let active = 0
    let peak = 0
    const gate: (() => void)[] = []
    run = async () => {
      active += 1
      peak = Math.max(peak, active)
      await new Promise<void>((resolve) => gate.push(resolve))
      active -= 1
      return ok()
    }
    const p = poller()
    const first = p.round()
    const second = p.round()
    expect(second).toBe(first)
    while (gate.length > 0 || active > 0) {
      await new Promise((r) => setImmediate(r))
      gate.splice(0).forEach((release) => release())
    }
    await first
    expect(peak).toBe(PR_CONCURRENCY)
    expect(Object.keys(p.statuses())).toHaveLength(8)
  })

  it('never runs gh for a non-GitHub URL', async () => {
    urls = [GITLAB]
    const p = poller()
    await p.round()
    advance(INTERVAL)
    await p.round()
    expect(calls).toEqual([])
    expect(p.statuses()[GITLAB]).toMatchObject({ ok: false, reason: 'not-github', number: 4 })
    expect(changes).toBe(1)
  })

  it('backs a failing PR off exponentially, capped, and a success resets it', async () => {
    urls = [A, B]
    answers.set(A, NO_ACCESS)
    const p = poller()
    const roundsUntilAsked = async (): Promise<number> => {
      for (let n = 1; n <= 40; n += 1) {
        advance(INTERVAL)
        calls = []
        await p.round()
        if (calls.includes(A)) {
          return n
        }
      }
      return -1
    }
    await p.round()
    expect(p.statuses()[A]).toMatchObject({ ok: false, reason: 'no-access' })
    expect(calls).toContain(B)
    // interval × 2^k: asked again after 2, 4, 8 rounds … capped at 30 min (12 rounds of 150 s).
    expect(await roundsUntilAsked()).toBe(2)
    expect(await roundsUntilAsked()).toBe(4)
    expect(await roundsUntilAsked()).toBe(8)
    expect(await roundsUntilAsked()).toBe(PR_BACKOFF_CAP_MS / (INTERVAL * 1000))
    expect(await roundsUntilAsked()).toBe(12)
    answers.delete(A)
    expect(await roundsUntilAsked()).toBe(12)
    expect(p.statuses()[A]).toMatchObject({ ok: true })
    expect(await roundsUntilAsked()).toBe(1)
  })

  it('keeps the last known status through a passing error', async () => {
    const p = poller()
    await p.round()
    answers.set(A, NETWORK)
    advance(INTERVAL)
    await p.round()
    expect(p.statuses()[A]).toMatchObject({ ok: true, state: 'open' })
    expect(changes).toBe(1)
    // A PR that never had a status shows the error.
    urls = [A, C]
    answers.set(C, NETWORK)
    advance(INTERVAL * 2)
    await p.round()
    expect(p.statuses()[C]).toMatchObject({ ok: false, reason: 'error' })
  })

  it('gh missing stops every call machine-wide with capped backoff; logs once; recovers', async () => {
    urls = [A, B, C, 'https://github.com/org/app/pull/5', 'https://github.com/org/app/pull/6']
    answers.set('*', MISSING)
    const p = poller()
    await p.round()
    // The calls already started finish; no new one starts once gh is known to be missing.
    expect(calls).toHaveLength(PR_CONCURRENCY)
    expect(p.condition).toBe('gh-missing')
    expect(Object.values(p.statuses()).map((s) => !s.ok && s.reason)).toEqual(
      Array(5).fill('gh-missing')
    )
    const probes: number[] = []
    for (let n = 1; n <= 60; n += 1) {
      advance(INTERVAL)
      calls = []
      await p.round()
      if (calls.length > 0) {
        // While gh is away, one probe per try, never one call per PR.
        expect(calls).toHaveLength(1)
        probes.push(n)
      }
    }
    const gaps = probes.map((n, i) => n - (probes[i - 1] ?? 0))
    expect(gaps.slice(0, 4)).toEqual([2, 4, 8, 12])
    expect(Math.max(...gaps)).toBe(12)
    expect(logs.filter((m) => /PR status off: gh is not installed/.test(m))).toHaveLength(1)

    answers.clear()
    for (let n = 0; n < 12 && p.condition; n += 1) {
      advance(INTERVAL)
      await p.round()
    }
    expect(p.condition).toBeNull()
    expect(Object.values(p.statuses()).every((s) => s.ok)).toBe(true)
    expect(logs.filter((m) => /PR status on again/.test(m))).toHaveLength(1)
    expect(logs).toHaveLength(2)
  })

  it('gh not logged in is machine-wide too, and known statuses stay', async () => {
    const p = poller()
    await p.round()
    answers.set('*', AUTH)
    urls = [A, B, C]
    advance(INTERVAL)
    calls = []
    await p.round()
    expect(p.condition).toBe('gh-auth')
    expect(p.statuses()[A]).toMatchObject({ ok: true })
    expect(p.statuses()[C]).toMatchObject({ ok: false, reason: 'gh-auth' })
    expect(logs).toEqual([expect.stringMatching(/PR status off: gh is not logged in/)])
  })

  it('loads the cache file on start, writes it only on changes, and the timer drives rounds', async () => {
    const cached: StorePrStatus = {
      url: A,
      number: 1,
      checkedAt: T0 - 60_000,
      ok: true,
      state: 'merged',
      checks: 'none',
      review: null,
      mergedAt: T0 - 120_000
    }
    await writeFile(
      join(dir, PR_STATUS_FILE),
      JSON.stringify({
        schemaVersion: 1,
        savedAt: 123,
        statuses: { [A]: cached, junk: { url: 1 } }
      })
    )
    const timers = manualTimers()
    urls = [A]
    answers.set(A, ok('MERGED', { mergedAt: new Date(T0 - 120_000).toISOString() }))
    const p = poller({ timers, firstRoundMs: 5_000 })
    await p.start()
    expect(p.statuses()).toEqual({ [A]: cached })
    expect(changes).toBe(1)
    expect(timers.pending.map((t) => t.ms)).toEqual([5_000])

    timers.pending.shift()!.fn()
    await vi.waitFor(() => expect(timers.pending.map((t) => t.ms)).toEqual([INTERVAL * 1000]))
    expect(calls).toEqual([A])
    // Same status as the cache: no write (savedAt is still the one written above), no onChange.
    expect((await cacheFile()).savedAt).toBe(123)
    expect(changes).toBe(1)

    answers.set(A, ok('CLOSED'))
    timers.pending.shift()!.fn()
    await vi.waitFor(() => expect(timers.pending).toHaveLength(1))
    const file = await cacheFile()
    expect(file.schemaVersion).toBe(1)
    expect(file.statuses[A]).toMatchObject({ state: 'closed' })
    expect(changes).toBe(2)
    if (process.platform !== 'win32') {
      expect((await stat(join(dir, PR_STATUS_FILE))).mode & 0o777).toBe(0o600)
    }

    p.stop()
    expect(timers.pending).toHaveLength(0)
  })

  it('an unreadable cache file is logged and ignored', async () => {
    await writeFile(join(dir, PR_STATUS_FILE), '{not json')
    const p = poller()
    await p.start()
    expect(p.statuses()).toEqual({})
    expect(logs).toEqual([expect.stringMatching(/PR status cache not readable/)])
    p.stop()
  })

  it('stop() ignores a round still in flight', async () => {
    let release!: () => void
    run = () =>
      new Promise((resolve) => {
        release = () => resolve(ok('MERGED'))
      })
    urls = [A]
    const p = poller()
    const round = p.round()
    await vi.waitFor(() => expect(release).toBeTypeOf('function'))
    p.stop()
    release()
    await round
    expect(p.statuses()).toEqual({})
    expect(changes).toBe(0)
    await expect(stat(join(dir, PR_STATUS_FILE))).rejects.toThrow()
  })
})
