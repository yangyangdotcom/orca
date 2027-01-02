import { asPlainRecord } from '../../validation/plain-record'

/**
 * Status of the GitHub PRs linked on store tasks (docs/borca-task-store.md, "PR status"). Only the
 * central store fetches it, read-only through the machine's own `gh` CLI; satellites get it with
 * their mirror and never run gh. The boards show "PR #11 · merged", "PR #11 · open · CI failing",
 * or just "#11" with the reason on hover when the status is unavailable.
 */

export type StorePrState = 'open' | 'draft' | 'merged' | 'closed'
export type StorePrChecks = 'passing' | 'failing' | 'pending' | 'none'
export type StorePrReview = 'approved' | 'changes-requested' | 'review-required'

/** Why a PR's status is not shown. */
export type StorePrUnavailable =
  /** Not a https://github.com/<owner>/<repo>/pull/<n> URL. */
  | 'not-github'
  /** gh is not installed (not on PATH). */
  | 'gh-missing'
  /** gh is not logged in. */
  | 'gh-auth'
  /** gh cannot see the repo or the PR (404/403). */
  | 'no-access'
  /** Anything else (timeout, network, unreadable output); retried with backoff. */
  | 'error'

export type StorePrStatus = {
  url: string
  /** The PR number from the URL; null when the URL is not a GitHub PR. */
  number: number | null
  /** When gh was last asked (epoch ms); 0 = never (e.g. a non-GitHub URL). */
  checkedAt: number
} & (
  | {
      ok: true
      state: StorePrState
      checks: StorePrChecks
      review: StorePrReview | null
      mergedAt: number | null
    }
  | { ok: false; reason: StorePrUnavailable }
)

/** PR URL → status; only URLs linked on store tasks. */
export type StorePrStatusMap = Record<string, StorePrStatus>

const GITHUB_PR =
  /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d{1,9})(?:[/?#].*)?$/

/** "https://github.com/org/repo/pull/11" → { owner, repo, number }; null for anything else. */
export function parseGitHubPrUrl(
  url: string
): { owner: string; repo: string; number: number } | null {
  const match = GITHUB_PR.exec(url.trim())
  if (!match) {
    return null
  }
  const number = Number(match[3])
  return number > 0 ? { owner: match[1]!, repo: match[2]!, number } : null
}

/** The number shown on a chip: from the URL; a trailing number for other hosts; else null. */
export function prNumberOf(url: string): number | null {
  const gh = parseGitHubPrUrl(url)
  if (gh) {
    return gh.number
  }
  const tail = /\/(?:pull|pulls|merge_requests|pr)\/(\d{1,9})(?:[/?#].*)?$/.exec(url)
  return tail ? Number(tail[1]) : null
}

/** Colour family of a chip: merged purple, open green, failing red, draft gray, closed muted red. */
export type PrChipKind = 'merged' | 'open' | 'failing' | 'pending' | 'draft' | 'closed' | 'unknown'

export type PrChip = {
  url: string
  /** "PR #11 · merged", "PR #11 · open · CI failing", "#11" (status unavailable), "PR" (no number). */
  label: string
  kind: PrChipKind
  /** Tooltip: what the status means, or why it is not shown. */
  title: string
}

const UNAVAILABLE_TEXT: Record<StorePrUnavailable, string> = {
  'not-github': 'PR status unavailable: not a GitHub pull request link',
  'gh-missing': 'PR status unavailable: gh is not installed on the central store machine',
  'gh-auth': 'PR status unavailable: gh is not logged in on the central store machine',
  'no-access': 'PR status unavailable: gh cannot see this repo',
  error: 'PR status unavailable: gh could not be asked right now (will retry)'
}

const CHECKS_TEXT: Record<StorePrChecks, string | null> = {
  passing: 'CI passing',
  failing: 'CI failing',
  pending: 'CI running',
  none: null
}

const REVIEW_TEXT: Record<StorePrReview, string> = {
  approved: 'approved',
  'changes-requested': 'changes requested',
  'review-required': 'review required'
}

/**
 * What a board chip shows for one linked PR. No status yet (not fetched, or a board without PR
 * status such as an old mirror): "#11" and the reason on hover, like before PR status existed.
 */
export function prChip(url: string, status: StorePrStatus | undefined): PrChip {
  const number = status?.number ?? prNumberOf(url)
  const short = number !== null ? `#${number}` : 'PR'
  if (!status) {
    return {
      url,
      label: short,
      kind: 'unknown',
      title: parseGitHubPrUrl(url)
        ? `${url}\nPR status not known yet`
        : `${url}\n${UNAVAILABLE_TEXT['not-github']}`
    }
  }
  if (!status.ok) {
    return {
      url,
      label: short,
      kind: 'unknown',
      title: `${url}\n${UNAVAILABLE_TEXT[status.reason]}`
    }
  }
  const parts = [number !== null ? `PR #${number}` : 'PR', status.state]
  let kind: PrChipKind = status.state
  if (status.state === 'open' || status.state === 'draft') {
    const checks = CHECKS_TEXT[status.checks]
    if (status.state === 'open' && checks) {
      parts.push(checks)
    }
    if (status.state === 'open') {
      kind =
        status.checks === 'failing' ? 'failing' : status.checks === 'pending' ? 'pending' : 'open'
    }
  }
  const detail = [
    checks(status),
    status.review ? `review: ${REVIEW_TEXT[status.review]}` : null,
    status.mergedAt
      ? `merged ${new Date(status.mergedAt).toISOString().slice(0, 16).replace('T', ' ')} UTC`
      : null
  ].filter((x): x is string => x !== null)
  return {
    url,
    label: parts.join(' · '),
    kind,
    title: [url, ...detail].join('\n')
  }
}

function checks(status: { checks: StorePrChecks }): string | null {
  return status.checks === 'none' ? 'no CI checks' : CHECKS_TEXT[status.checks]
}

const STATES: readonly StorePrState[] = ['open', 'draft', 'merged', 'closed']
const CHECKS: readonly StorePrChecks[] = ['passing', 'failing', 'pending', 'none']
const REVIEWS: readonly StorePrReview[] = ['approved', 'changes-requested', 'review-required']
const REASONS: readonly StorePrUnavailable[] = [
  'not-github',
  'gh-missing',
  'gh-auth',
  'no-access',
  'error'
]
const MAX_ENTRIES = 2_000

function oneOf<T extends string>(list: readonly T[], value: unknown): T | null {
  return typeof value === 'string' && (list as readonly string[]).includes(value)
    ? (value as T)
    : null
}

const time = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null

/** One entry from a mirror or the cache file; null when it is not a valid status. */
export function parseStorePrStatus(value: unknown): StorePrStatus | null {
  const raw = asPlainRecord(value)
  if (!raw || typeof raw.url !== 'string' || raw.url.length === 0 || raw.url.length > 2_000) {
    return null
  }
  if (!/^https?:\/\//i.test(raw.url)) {
    return null
  }
  const number =
    typeof raw.number === 'number' && Number.isInteger(raw.number) && raw.number > 0
      ? raw.number
      : null
  const checkedAt = time(raw.checkedAt) ?? 0
  if (raw.ok === true) {
    const state = oneOf(STATES, raw.state)
    const checksValue = oneOf(CHECKS, raw.checks)
    if (!state || !checksValue) {
      return null
    }
    return {
      url: raw.url,
      number,
      checkedAt,
      ok: true,
      state,
      checks: checksValue,
      review: oneOf(REVIEWS, raw.review),
      mergedAt: time(raw.mergedAt)
    }
  }
  if (raw.ok === false) {
    const reason = oneOf(REASONS, raw.reason)
    return reason ? { url: raw.url, number, checkedAt, ok: false, reason } : null
  }
  return null
}

/** A whole map (mirror payload, cache file); invalid entries are dropped, never thrown on. */
export function parseStorePrStatusMap(value: unknown): StorePrStatusMap {
  const out: StorePrStatusMap = {}
  const raw = asPlainRecord(value)
  if (!raw) {
    return out
  }
  let count = 0
  for (const [url, entry] of Object.entries(raw)) {
    if (count >= MAX_ENTRIES) {
      break
    }
    const parsed = parseStorePrStatus(entry)
    if (parsed && parsed.url === url) {
      out[url] = parsed
      count += 1
    }
  }
  return out
}
