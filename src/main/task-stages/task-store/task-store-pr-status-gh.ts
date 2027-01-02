import { execFile } from 'node:child_process'
import {
  parseGitHubPrUrl,
  prNumberOf,
  type StorePrChecks,
  type StorePrReview,
  type StorePrState,
  type StorePrStatus,
  type StorePrUnavailable
} from '#shared/task-stages/task-store/task-store-pr-status'
import { asPlainRecord } from '#shared/validation/plain-record'

/**
 * Asks the machine's own `gh` CLI, read-only and as it is logged in, for one PR's status
 * (docs/borca-task-store.md, "PR status"). No shell; gh is resolved from PATH (libuv finds gh.exe
 * on Windows). Borca never reads, stores or passes a GitHub token: gh uses its own login.
 */

export const GH_PR_FIELDS = 'number,state,isDraft,mergedAt,reviewDecision,statusCheckRollup'
export const GH_TIMEOUT_MS = 20_000
const GH_MAX_OUTPUT = 4 * 1024 * 1024

export type GhRunResult =
  | { ok: true; stdout: string }
  | {
      ok: false
      /** missing: gh is not on PATH; timeout: killed after the timeout; exit: gh failed. */
      kind: 'missing' | 'timeout' | 'exit'
      code: number | null
      stderr: string
    }

/** Runs gh with these arguments; injectable for tests. Never throws. */
export type GhRunner = (args: readonly string[]) => Promise<GhRunResult>

/** The real runner: `gh` from PATH (tests may pass another command and a short timeout). */
export function createGhRunner(options: { command?: string; timeoutMs?: number } = {}): GhRunner {
  const command = options.command ?? 'gh'
  const timeout = options.timeoutMs ?? GH_TIMEOUT_MS
  return (args) => runGh(command, args, timeout)
}

const runGh = (command: string, args: readonly string[], timeout: number): Promise<GhRunResult> =>
  new Promise((resolve) => {
    execFile(
      command,
      [...args],
      {
        windowsHide: true,
        timeout,
        maxBuffer: GH_MAX_OUTPUT,
        encoding: 'utf8',
        // Inherit gh's own login and settings; only quiet it down. Nothing secret is added.
        env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1', GH_NO_UPDATE_NOTIFIER: '1' }
      },
      (error, stdout, stderr) => {
        if (!error) {
          resolve({ ok: true, stdout: String(stdout) })
          return
        }
        const e = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null }
        const text = String(stderr ?? '')
        if (e.code === 'ENOENT') {
          resolve({ ok: false, kind: 'missing', code: null, stderr: text })
        } else if (e.killed || (e.signal && typeof e.code !== 'number')) {
          resolve({ ok: false, kind: 'timeout', code: null, stderr: text })
        } else {
          resolve({
            ok: false,
            kind: 'exit',
            code: typeof e.code === 'number' ? e.code : null,
            stderr: text || e.message
          })
        }
      }
    )
  })

export const defaultGhRunner: GhRunner = createGhRunner()

const AUTH = [
  /gh auth login/i,
  /not logged in/i,
  /not logged into/i,
  /HTTP 401/i,
  /Bad credentials/i
]
const NO_ACCESS = [
  /Could not resolve to a PullRequest/i,
  /Could not resolve to a Repository/i,
  /HTTP 404/i,
  /HTTP 403/i,
  /not found/i,
  /Resource not accessible/i
]

/** Why a failed gh run gave no status. gh exits 4 when it needs a login. */
export function ghFailureReason(result: Extract<GhRunResult, { ok: false }>): StorePrUnavailable {
  if (result.kind === 'missing') {
    return 'gh-missing'
  }
  if (result.kind === 'timeout') {
    return 'error'
  }
  if (result.code === 4 || AUTH.some((re) => re.test(result.stderr))) {
    return 'gh-auth'
  }
  if (NO_ACCESS.some((re) => re.test(result.stderr))) {
    return 'no-access'
  }
  return 'error'
}

const CHECK_FAILED = new Set([
  'FAILURE',
  'TIMED_OUT',
  'CANCELLED',
  'ACTION_REQUIRED',
  'STARTUP_FAILURE',
  'ERROR'
])

/**
 * CheckRuns ({status, conclusion}) and commit StatusContexts ({state}) → one CI summary: any
 * failure fails; else anything unfinished is pending; else passing. No checks = none.
 */
export function rollupChecks(value: unknown): StorePrChecks {
  if (!Array.isArray(value) || value.length === 0) {
    return 'none'
  }
  let pending = false
  let counted = 0
  for (const entry of value) {
    const item = asPlainRecord(entry)
    if (!item) {
      continue
    }
    const upper = (v: unknown): string => (typeof v === 'string' ? v.toUpperCase() : '')
    const isContext =
      item.__typename === 'StatusContext' ||
      (item.__typename === undefined && 'state' in item && !('status' in item))
    if (isContext) {
      const state = upper(item.state)
      counted += 1
      if (state === 'FAILURE' || state === 'ERROR') {
        return 'failing'
      }
      if (state === 'PENDING' || state === 'EXPECTED' || state === '') {
        pending = true
      }
      continue
    }
    counted += 1
    const conclusion = upper(item.conclusion)
    if (CHECK_FAILED.has(conclusion)) {
      return 'failing'
    }
    if (upper(item.status) !== 'COMPLETED') {
      pending = true
    }
  }
  if (counted === 0) {
    return 'none'
  }
  return pending ? 'pending' : 'passing'
}

function stateOf(state: unknown, isDraft: unknown): StorePrState | null {
  switch (typeof state === 'string' ? state.toUpperCase() : '') {
    case 'MERGED':
      return 'merged'
    case 'CLOSED':
      return 'closed'
    case 'OPEN':
      return isDraft === true ? 'draft' : 'open'
    default:
      return null
  }
}

function reviewOf(value: unknown): StorePrReview | null {
  switch (typeof value === 'string' ? value.toUpperCase() : '') {
    case 'APPROVED':
      return 'approved'
    case 'CHANGES_REQUESTED':
      return 'changes-requested'
    case 'REVIEW_REQUIRED':
      return 'review-required'
    default:
      return null
  }
}

/** gh prints the zero time (0001-01-01T00:00:00Z) for a PR that was never merged. */
function mergedAtOf(value: unknown): number | null {
  if (typeof value !== 'string' || value === '') {
    return null
  }
  const at = Date.parse(value)
  return Number.isFinite(at) && at > 0 ? at : null
}

/** `gh pr view --json …` output → status; unreadable output is an `error`. */
export function parseGhPrView(url: string, stdout: string, checkedAt: number): StorePrStatus {
  const fallbackNumber = prNumberOf(url)
  let raw: Record<string, unknown> | null = null
  try {
    raw = asPlainRecord(JSON.parse(stdout))
  } catch {
    raw = null
  }
  const state = raw ? stateOf(raw.state, raw.isDraft) : null
  if (!raw || !state) {
    return { url, number: fallbackNumber, checkedAt, ok: false, reason: 'error' }
  }
  const number =
    typeof raw.number === 'number' && Number.isInteger(raw.number) && raw.number > 0
      ? raw.number
      : fallbackNumber
  return {
    url,
    number,
    checkedAt,
    ok: true,
    state,
    checks: rollupChecks(raw.statusCheckRollup),
    review: reviewOf(raw.reviewDecision),
    mergedAt: mergedAtOf(raw.mergedAt)
  }
}

/**
 * One PR's status. A URL that is not https://github.com/<owner>/<repo>/pull/<n> is `not-github`
 * and gh is not run. gh gets the canonical URL built from the parsed parts, never the raw text.
 */
export async function fetchPrStatus(
  url: string,
  run: GhRunner,
  now: () => number = Date.now
): Promise<StorePrStatus> {
  const gh = parseGitHubPrUrl(url)
  if (!gh) {
    return { url, number: prNumberOf(url), checkedAt: 0, ok: false, reason: 'not-github' }
  }
  const canonical = `https://github.com/${gh.owner}/${gh.repo}/pull/${gh.number}`
  let result: GhRunResult
  try {
    result = await run(['pr', 'view', canonical, '--json', GH_PR_FIELDS])
  } catch {
    result = { ok: false, kind: 'exit', code: null, stderr: '' }
  }
  if (!result.ok) {
    return { url, number: gh.number, checkedAt: now(), ok: false, reason: ghFailureReason(result) }
  }
  return parseGhPrView(url, result.stdout, now())
}
