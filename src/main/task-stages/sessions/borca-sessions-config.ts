import { isAbsolute } from 'node:path'
import {
  isAbsoluteConfigDir,
  isClaudeAccountKey
} from '#shared/task-stages/task-stages-claude-account'
import type { SessionAccount } from '#shared/task-stages/sessions/borca-session-policy'
import { normalizeMachineName } from '#shared/task-stages/task-stages-bots'
import { asPlainRecord } from '#shared/validation/plain-record'

/**
 * task-stages.json "sessions" (docs/borca-terminals-pilot.md): Claude sessions that Borca starts in
 * its own terminals for a bot, instead of the bot opening a Herdr tab. Off by default, and even
 * when on, every bot keeps the Herdr backend unless it is listed with "borca". Nothing here is
 * read by the Herdr poll, the phone board or the Herdr/wmux hooks.
 */

/** Where a new session of a bot starts. "orca" is accepted as another name for "borca". */
export type BorcaSessionBackend = 'borca' | 'herdr'

export type BorcaSessionsProjectPolicy = {
  /** Machines (Herdr names) this project's sessions may run on, e.g. ["desktop", "mac-mini"]. */
  machines: string[]
  /** Machine → absolute folders a session's cwd must be inside (existing folders only). */
  roots: Record<string, string[]>
  /** claudeAccounts key every session of this project runs under; null = refuse to start. */
  claudeAccount: string | null
  /** claudeAccounts keys this project may use; defaults to [claudeAccount]. */
  allowedAccounts: string[]
  /** Allowed --model values; empty = no --model accepted (Claude's own default is used). */
  models: string[]
}

export type BorcaPingRoute = {
  url: string
  /** File holding the shared HMAC secret (only the path is in config; never the secret). */
  secretFile: string
  /** Signature header name; the Herdr hook's default is X-Zhy-Signature. */
  header: string
}

export type BorcaPingsConfig = {
  /** Off by default: no ping leaves Borca until this is true and the project has a route. */
  enabled: boolean
  /** The `host` field of the payload, e.g. "win-pc-dr4bfhs" like the Herdr hook; null = hostname. */
  host: string | null
  /** Project id → webhook route. A project without a route gets no pings (never another's). */
  routes: Record<string, BorcaPingRoute>
  /** Write the signed request to <store>/projects/<p>/pings-dryrun.jsonl instead of POSTing. */
  dryRun: boolean
}

export type BorcaSessionsConfig = {
  enabled: boolean
  /**
   * task-stages.json claudeAccounts as Borca sessions read them: a folder, or `"default": true`
   * for the default ~/.claude (cswap) login, plus the optional `projects` it may serve and the
   * `email` Borca checks before each start. Routing (projectClaudeAccount) ignores the extras.
   */
  accounts: Record<string, SessionAccount>
  /** Backend of a bot with no entry in `bots`. Herdr unless Ben changes it. */
  defaultBackend: BorcaSessionBackend
  /** Bot id → backend for its new sessions (the pilot: { "mayou": "borca" }). */
  bots: Record<string, BorcaSessionBackend>
  /** This computer's machine name for the checks; null = bots.localMachine / host name. */
  machine: string | null
  projects: Record<string, BorcaSessionsProjectPolicy>
  pings: BorcaPingsConfig
  /** A bot send is refused this long after someone typed into the terminal (ms). */
  userInputGuardMs: number
  /** Agent state older than this without a hook update counts as stale for send (ms). */
  staleStateMs: number
}

export const DEFAULT_BORCA_SESSIONS_CONFIG: BorcaSessionsConfig = {
  enabled: false,
  accounts: {},
  defaultBackend: 'herdr',
  bots: {},
  machine: null,
  projects: {},
  pings: { enabled: false, host: null, routes: {}, dryRun: false },
  userInputGuardMs: 15_000,
  staleStateMs: 6 * 60 * 60 * 1000
}

const BOT_ID = /^[a-z0-9][a-z0-9_.-]{0,63}$/
const PROJECT_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:[\]-]{0,63}$/
const HEADER = /^[A-Za-z0-9-]{1,64}$/

function record(value: unknown): Record<string, unknown> {
  return asPlainRecord(value) ?? {}
}

export function parseBorcaSessionBackend(value: unknown): BorcaSessionBackend | null {
  if (typeof value !== 'string') {
    return null
  }
  const v = value.trim().toLowerCase()
  return v === 'borca' || v === 'orca' ? 'borca' : v === 'herdr' ? 'herdr' : null
}

/** Absolute paths on either OS ("C:/…", "C:\…", UNC, or POSIX "/…"). */
function absoluteFolder(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null
  }
  const v = value.trim()
  return v !== '' && v.length <= 1024 && (isAbsoluteConfigDir(v) || isAbsolute(v)) ? v : null
}

function stringList(value: unknown, test: (v: string) => boolean, max = 50): string[] {
  if (!Array.isArray(value)) {
    return []
  }
  const out: string[] = []
  for (const entry of value.slice(0, max)) {
    if (typeof entry === 'string' && test(entry.trim()) && !out.includes(entry.trim())) {
      out.push(entry.trim())
    }
  }
  return out
}

function parseProjectPolicy(value: unknown): BorcaSessionsProjectPolicy {
  const raw = record(value)
  const machines = stringList(raw.machines, (m) => normalizeMachineName(m) !== null).map((m) =>
    normalizeMachineName(m)!
  )
  const roots: Record<string, string[]> = {}
  for (const [machine, list] of Object.entries(record(raw.roots))) {
    const name = normalizeMachineName(machine)
    if (!name || !Array.isArray(list)) {
      continue
    }
    // A root may end in `name*` (folders of that parent starting with name, see the policy).
    const folders = list.flatMap((f) => absoluteFolder(f) ?? [])
    if (folders.length > 0) {
      roots[name] = folders.slice(0, 50)
    }
  }
  const account = isClaudeAccountKey(raw.claudeAccount) ? raw.claudeAccount : null
  const allowed = stringList(raw.allowedAccounts, isClaudeAccountKey)
  return {
    machines,
    roots,
    claudeAccount: account,
    allowedAccounts: allowed.length > 0 ? allowed : account ? [account] : [],
    models: stringList(raw.models, (m) => MODEL.test(m))
  }
}

function parsePings(value: unknown): BorcaPingsConfig {
  const raw = record(value)
  const routes: Record<string, BorcaPingRoute> = {}
  for (const [project, entry] of Object.entries(record(raw.routes))) {
    const r = record(entry)
    const url = typeof r.url === 'string' ? r.url.trim() : ''
    const secretFile = absoluteFolder(r.secretFile)
    if (!PROJECT_ID.test(project) || !/^https?:\/\/[^\s]+$/i.test(url) || !secretFile) {
      continue
    }
    const header = typeof r.header === 'string' && HEADER.test(r.header) ? r.header : null
    routes[project] = { url, secretFile, header: header ?? 'X-Zhy-Signature' }
  }
  const host = typeof raw.host === 'string' && raw.host.trim() !== '' ? raw.host.trim() : null
  return {
    enabled: raw.enabled === true,
    host: host ? host.slice(0, 100) : null,
    routes,
    dryRun: raw.dryRun === true
  }
}

function intInRange(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? Math.round(value)
    : fallback
}

const EMAIL = /^[^\s@]{1,128}@[^\s@]{1,253}$/

/**
 * claudeAccounts entries for sessions. An entry needs an absolute `configDir`, or
 * `"default": true` (never both): the default login, which cswap may switch, so it also needs
 * `email` to be checked before a start. Bad entries are dropped, so their projects refuse.
 */
export function parseSessionAccounts(value: unknown): Record<string, SessionAccount> {
  const out: Record<string, SessionAccount> = {}
  for (const [key, entry] of Object.entries(record(value))) {
    const r = record(entry)
    if (!isClaudeAccountKey(key)) {
      continue
    }
    const dir = typeof r.configDir === 'string' ? r.configDir.trim() : ''
    const useDefault = r.default === true
    if (useDefault === (dir !== '') || (dir !== '' && !isAbsoluteConfigDir(dir))) {
      continue
    }
    const email =
      typeof r.email === 'string' && EMAIL.test(r.email.trim())
        ? r.email.trim().toLowerCase()
        : null
    if (useDefault && !email) {
      continue
    }
    const projects = Array.isArray(r.projects)
      ? stringList(r.projects, (p) => PROJECT_ID.test(p))
      : null
    const label =
      typeof r.label === 'string' && r.label.trim() !== '' ? r.label.trim().slice(0, 80) : key
    out[key] = { key, label, configDir: useDefault ? null : dir, projects, email }
  }
  return out
}

export function normalizeBorcaSessionsConfig(
  value: unknown,
  claudeAccounts?: unknown
): BorcaSessionsConfig {
  const raw = record(value)
  const d = DEFAULT_BORCA_SESSIONS_CONFIG
  const bots: Record<string, BorcaSessionBackend> = {}
  for (const [bot, backend] of Object.entries(record(raw.bots))) {
    const parsed = parseBorcaSessionBackend(backend)
    if (BOT_ID.test(bot.toLowerCase()) && parsed) {
      bots[bot.toLowerCase()] = parsed
    }
  }
  const projects: Record<string, BorcaSessionsProjectPolicy> = {}
  for (const [project, policy] of Object.entries(record(raw.projects))) {
    if (PROJECT_ID.test(project)) {
      projects[project] = parseProjectPolicy(policy)
    }
  }
  return {
    enabled: raw.enabled === true,
    accounts: parseSessionAccounts(claudeAccounts),
    defaultBackend: parseBorcaSessionBackend(raw.defaultBackend) ?? d.defaultBackend,
    bots,
    machine: normalizeMachineName(raw.machine),
    projects,
    pings: parsePings(raw.pings),
    userInputGuardMs: intInRange(raw.userInputGuardMs, 0, 10 * 60_000, d.userInputGuardMs),
    staleStateMs: intInRange(raw.staleStateMs, 60_000, 7 * 24 * 3_600_000, d.staleStateMs)
  }
}

/** Backend for a bot's next session: the per-bot entry, else the default (Herdr unless set). */
export function backendForBot(config: BorcaSessionsConfig, bot: string): BorcaSessionBackend {
  return config.bots[bot.toLowerCase()] ?? config.defaultBackend
}
