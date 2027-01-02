import { join } from 'node:path'
import { errorMessage } from '#shared/errors/error-message'
import {
  parseGitHubPrUrl,
  parseStorePrStatusMap,
  type StorePrStatus,
  type StorePrStatusMap,
  type StorePrUnavailable
} from '#shared/task-stages/task-store/task-store-pr-status'
import type { StoreTask } from '#shared/task-stages/task-store/task-store-types'
import { asPlainRecord } from '#shared/validation/plain-record'
import { fetchPrStatus, type GhRunner } from './task-store-pr-status-gh'
import { readJsonFile, writeJsonAtomic } from './task-store-files'

/**
 * Keeps the status of the PRs linked on store tasks (docs/borca-task-store.md, "PR status").
 * Central store only: satellites get it in their mirror and never run gh.
 *
 * - A round every intervalSeconds, at most PR_CONCURRENCY gh calls at once, never two rounds at
 *   the same time. URLs no longer linked leave the map.
 * - A PR that failed (error, no-access, gh-auth) is retried after interval × 2^k, capped at
 *   PR_BACKOFF_CAP_MS; a success resets it. gh missing or not logged in stops every call (machine
 *   wide) with the same backoff until a probe works again. A non-GitHub URL never runs gh.
 * - Logs only when a condition changes, never per poll.
 * - The map is saved in <store>/pr-status.json when it changes, and loaded on start, so the
 *   board shows the last known status right after a restart.
 */

export const PR_STATUS_FILE = 'pr-status.json'
export const PR_CONCURRENCY = 3
export const PR_BACKOFF_CAP_MS = 30 * 60_000
/** The first round waits a little after start: the cache is shown meanwhile. */
export const PR_FIRST_ROUND_MS = 10_000
/** At most this many PRs are asked about (in project and task order). */
const PR_MAX_URLS = 500
/** A round that finishes a moment early still counts a backoff as over. */
const DUE_SLACK_MS = 1_000

export type PrStatusConfig = { enabled: boolean; intervalSeconds: number }

export type PrTimers = {
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (handle: unknown) => void
}

export type PrStatusPollerDeps = {
  /** The store folder; the cache file goes here. */
  dir: string
  /** The PR URLs linked on open (and recently closed) tasks right now. */
  urls: () => string[]
  run: GhRunner
  /** A status changed (not just its checkedAt): republish the board. */
  onChange: () => void
  log: (message: string) => void
  intervalSeconds: number
  now?: () => number
  timers?: PrTimers
  /** Delay of the first round (default PR_FIRST_ROUND_MS). */
  firstRoundMs?: number
}

/**
 * PR URLs whose status the board shows: every PR of an open task, plus those of tasks closed at
 * or after `since` (epoch ms). Deduplicated, in the order given.
 */
export function linkedPrUrls(tasks: Iterable<StoreTask>, since: number): string[] {
  const out = new Set<string>()
  for (const task of tasks) {
    const closed = task.closedAt ? Date.parse(task.closedAt) : Number.NaN
    if (task.state === 'open' || (Number.isFinite(closed) && closed >= since)) {
      for (const pr of task.prs) {
        out.add(pr.url)
      }
    }
  }
  return [...out]
}

type MachineWide = Extract<StorePrUnavailable, 'gh-missing' | 'gh-auth'>

const MACHINE_TEXT: Record<MachineWide, string> = {
  'gh-missing': 'gh is not installed (not on PATH)',
  'gh-auth': 'gh is not logged in (run gh auth login on this machine)'
}

const isMachineWide = (reason: StorePrUnavailable): reason is MachineWide =>
  reason === 'gh-missing' || reason === 'gh-auth'

/** The fields the board shows; checkedAt alone is not a change. */
function significant(status: StorePrStatus | undefined): string {
  if (!status) {
    return ''
  }
  const { checkedAt: _checkedAt, ...rest } = status
  return JSON.stringify(rest)
}

const defaultTimers: PrTimers = {
  setTimeout: (fn, ms) => {
    const handle = setTimeout(fn, ms)
    handle.unref?.()
    return handle
  },
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
}

export class PrStatusPoller {
  private map: StorePrStatusMap = {}
  /** Per URL: failed fetches in a row and when to try again. */
  private backoff = new Map<string, { failures: number; nextAt: number }>()
  /** gh missing or not logged in: no per-URL calls until nextAt. */
  private machine: { reason: MachineWide; failures: number; nextAt: number } | null = null
  private timer: unknown = null
  private running: Promise<void> | null = null
  private stopped = false
  private readonly timers: PrTimers

  constructor(private readonly deps: PrStatusPollerDeps) {
    this.timers = deps.timers ?? defaultTimers
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private get intervalMs(): number {
    return this.deps.intervalSeconds * 1000
  }

  private delay(failures: number): number {
    return Math.min(this.intervalMs * 2 ** failures, PR_BACKOFF_CAP_MS)
  }

  /** Loads the cache file, then schedules the first round. */
  async start(): Promise<void> {
    try {
      const saved = asPlainRecord(await readJsonFile(join(this.deps.dir, PR_STATUS_FILE)))
      if (!this.stopped && saved) {
        this.map = parseStorePrStatusMap(saved.statuses)
        if (Object.keys(this.map).length > 0) {
          this.deps.onChange()
        }
      }
    } catch (error) {
      this.deps.log(`task-store: PR status cache not readable: ${errorMessage(error)}`)
    }
    this.schedule(this.deps.firstRoundMs ?? PR_FIRST_ROUND_MS)
  }

  private schedule(ms: number): void {
    if (this.stopped) {
      return
    }
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer)
    }
    this.timer = this.timers.setTimeout(() => {
      this.timer = null
      void this.round().finally(() => this.schedule(this.intervalMs))
    }, ms)
  }

  /** The current statuses (the board keeps only the URLs it links). */
  statuses(): StorePrStatusMap {
    return this.map
  }

  /** Machine-wide condition, for tests and the log. */
  get condition(): MachineWide | null {
    return this.machine?.reason ?? null
  }

  stop(): void {
    this.stopped = true
    if (this.timer !== null) {
      this.timers.clearTimeout(this.timer)
      this.timer = null
    }
  }

  /** One round now (joins the one running). */
  round(): Promise<void> {
    if (this.stopped) {
      return Promise.resolve()
    }
    this.running ??= this.roundNow().finally(() => {
      this.running = null
    })
    return this.running
  }

  private listed(): string[] {
    const seen = new Set<string>()
    for (const url of this.deps.urls()) {
      if (typeof url === 'string' && url.length > 0 && !seen.has(url)) {
        seen.add(url)
        if (seen.size >= PR_MAX_URLS) {
          break
        }
      }
    }
    return [...seen]
  }

  private async roundNow(): Promise<void> {
    const urls = this.listed()
    const next: StorePrStatusMap = {}
    let changed = false
    const listed = new Set(urls)
    for (const url of Object.keys(this.map)) {
      if (!listed.has(url)) {
        changed = true
      }
    }
    for (const url of this.backoff.keys()) {
      if (!listed.has(url)) {
        this.backoff.delete(url)
      }
    }
    let shown = false
    const set = (url: string, status: StorePrStatus): void => {
      if (significant(this.map[url]) !== significant(status)) {
        shown = true
      }
      next[url] = status
    }
    const due: string[] = []
    const now = this.now()
    for (const url of urls) {
      const current = this.map[url]
      if (current) {
        next[url] = current
      }
      if (!parseGitHubPrUrl(url)) {
        if (!current || current.ok || current.reason !== 'not-github') {
          set(url, await fetchPrStatus(url, this.deps.run, () => now))
        }
        continue
      }
      const b = this.backoff.get(url)
      if (!b || b.nextAt <= now + DUE_SLACK_MS) {
        due.push(url)
      }
    }

    if (this.machine && this.machine.nextAt > now + DUE_SLACK_MS) {
      due.length = 0
    }
    const { results, blocked } = await this.fetchAll(due)
    if (this.stopped) {
      return
    }
    const at = this.now()
    for (const [url, status] of results) {
      if (status.ok) {
        this.backoff.delete(url)
        set(url, status)
        continue
      }
      if (isMachineWide(status.reason)) {
        continue
      }
      const failures = (this.backoff.get(url)?.failures ?? 0) + 1
      this.backoff.set(url, { failures, nextAt: at + this.delay(failures) })
      // A passing hiccup keeps the last known status; a PR gh cannot see shows why.
      const previous = this.map[url]
      if (status.reason === 'error' && previous?.ok) {
        continue
      }
      set(url, status)
    }
    this.afterMachineCheck(blocked, due.length > 0 && results.size > 0, at)
    if (this.machine) {
      // PRs never fetched show why; known statuses stay (the last one gh gave).
      for (const url of urls) {
        const current = next[url]
        if (
          parseGitHubPrUrl(url) &&
          (!current || (!current.ok && current.reason !== 'no-access'))
        ) {
          set(url, {
            url,
            number: parseGitHubPrUrl(url)!.number,
            checkedAt: current?.checkedAt ?? 0,
            ok: false,
            reason: this.machine.reason
          })
        }
      }
    }
    if (shown) {
      changed = true
    }
    this.map = next
    if (changed) {
      await writeJsonAtomic(join(this.deps.dir, PR_STATUS_FILE), {
        schemaVersion: 1,
        savedAt: at,
        statuses: next
      }).catch((error: unknown) =>
        this.deps.log(`task-store: PR status cache not saved: ${errorMessage(error)}`)
      )
    }
    if (shown && !this.stopped) {
      this.deps.onChange()
    }
  }

  /**
   * gh calls, PR_CONCURRENCY at a time. A machine-wide failure stops starting new ones. While gh
   * was known to be missing or logged out, one probe goes alone first.
   */
  private async fetchAll(
    urls: string[]
  ): Promise<{ results: Map<string, StorePrStatus>; blocked: MachineWide | null }> {
    const results = new Map<string, StorePrStatus>()
    let blocked: MachineWide | null = null
    let index = 0
    const one = async (url: string): Promise<void> => {
      const status = await fetchPrStatus(url, this.deps.run, () => this.now())
      if (this.stopped) {
        return
      }
      results.set(url, status)
      if (!status.ok && isMachineWide(status.reason)) {
        blocked ??= status.reason
      }
    }
    if (this.machine !== null && urls.length > 0) {
      await one(urls[index++]!)
    }
    const worker = async (): Promise<void> => {
      while (blocked === null && !this.stopped && index < urls.length) {
        await one(urls[index++]!)
      }
    }
    const workers = Math.min(PR_CONCURRENCY, urls.length - index)
    await Promise.all(Array.from({ length: Math.max(0, workers) }, worker))
    return { results, blocked }
  }

  private afterMachineCheck(blocked: MachineWide | null, asked: boolean, at: number): void {
    if (blocked) {
      const failures =
        this.machine && this.machine.reason === blocked ? this.machine.failures + 1 : 1
      if (this.machine?.reason !== blocked) {
        this.deps.log(`task-store: PR status off: ${MACHINE_TEXT[blocked]}; retrying with backoff`)
      }
      this.machine = { reason: blocked, failures, nextAt: at + this.delay(failures) }
      return
    }
    if (this.machine && asked) {
      this.deps.log('task-store: PR status on again: gh answers')
      this.machine = null
    }
  }
}
