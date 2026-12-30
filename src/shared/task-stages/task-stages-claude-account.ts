import { CLAUDE_INJECTED_CONFIG_DIR_ENV } from '../agent-accounts/claude/claude-profile-routing'

/**
 * Per-project Claude account routing for terminals Borca itself spawns (task-stages.json).
 * Pure: no fs, no process. The only effect anywhere is CLAUDE_CONFIG_DIR on a spawned child's env.
 */

export type TaskStagesClaudeAccount = { label: string; configDir: string }

export type TaskStagesClaudeAccountConfig = {
  /** Account key → label and Claude config folder, e.g. "zhy" → C:/Users/User/.claude-zhy. */
  claudeAccounts: Record<string, TaskStagesClaudeAccount>
  /** Repo/worktree path, Herdr space or project name → account key. Unset = Default. */
  projectClaudeAccount: Record<string, string>
}

export type ClaudeAccountTarget = {
  /** Orca repo root of the terminal's workspace. */
  repoPath?: string | null
  /** The workspace/worktree folder (or the terminal's cwd). */
  worktreePath?: string | null
  /** Herdr space(s) the paths belong to, e.g. "mayou". */
  space?: string | readonly string[] | null
  /** Orca project/repo display name. */
  projectName?: string | null
}

export type ClaudeAccountMatchTier = 'path' | 'space' | 'project'

export type ResolvedClaudeAccount = {
  key: string
  label: string
  configDir: string
  /** The projectClaudeAccount key that matched, and which tier it matched on. */
  matchedKey: string
  via: ClaudeAccountMatchTier
}

const ACCOUNT_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const MAX_MAPPING_KEY_LENGTH = 4096
const MAX_LABEL_LENGTH = 80

export function isClaudeAccountKey(value: unknown): value is string {
  return typeof value === 'string' && ACCOUNT_KEY.test(value)
}

/** Windows drive (C:\ or C:/), UNC (\\host), or POSIX absolute. "~" is refused: env does not expand it. */
export function isAbsoluteConfigDir(value: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value) || value.startsWith('/')
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

/** Keeps only well-formed accounts: a safe key and an absolute configDir; label defaults to the key. */
export function parseClaudeAccounts(value: unknown): Record<string, TaskStagesClaudeAccount> {
  const raw = asRecord(value)
  if (!raw) {
    return {}
  }
  const out: Record<string, TaskStagesClaudeAccount> = {}
  for (const [key, entry] of Object.entries(raw)) {
    const record = asRecord(entry)
    const configDir = typeof record?.configDir === 'string' ? record.configDir.trim() : ''
    if (!isClaudeAccountKey(key) || !configDir || !isAbsoluteConfigDir(configDir)) {
      continue
    }
    const label =
      typeof record?.label === 'string' && record.label.trim() !== ''
        ? record.label.trim().slice(0, MAX_LABEL_LENGTH)
        : key
    out[key] = { label, configDir }
  }
  return out
}

/** Keeps string → account-key entries; unknown account keys are kept so they resolve to null, not to another tier. */
export function parseProjectClaudeAccount(value: unknown): Record<string, string> {
  const raw = asRecord(value)
  if (!raw) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(raw).filter(
      (entry): entry is [string, string] =>
        entry[0].trim() !== '' &&
        entry[0].length <= MAX_MAPPING_KEY_LENGTH &&
        isClaudeAccountKey(entry[1])
    )
  )
}

/** A mapping key naming a folder rather than a space or project. */
export function isPathMappingKey(key: string): boolean {
  return /[\\/]/.test(key) || /^[A-Za-z]:/.test(key)
}

function isWindowsStylePath(path: string): boolean {
  return /^[A-Za-z]:/.test(path) || path.includes('\\')
}

/** Forward slashes, no duplicate or trailing separators; UNC "//" kept. */
export function normalizeAccountPath(path: string): string {
  const slashed = path.trim().replace(/\\/g, '/')
  const unc = slashed.startsWith('//')
  const collapsed = slashed.replace(/\/{2,}/g, '/').replace(/\/+$/, '')
  const body = collapsed === '' && slashed.startsWith('/') ? '/' : collapsed
  return unc ? `/${body}` : body
}

/** Exact folder match; case-insensitive when either side is a Windows path. */
export function accountPathsEqual(a: string, b: string): boolean {
  const na = normalizeAccountPath(a)
  const nb = normalizeAccountPath(b)
  if (na === nb) {
    return true
  }
  return (isWindowsStylePath(a) || isWindowsStylePath(b)) && na.toLowerCase() === nb.toLowerCase()
}

function namesEqual(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase()
}

function listOf(value: string | readonly string[] | null | undefined): string[] {
  if (!value) {
    return []
  }
  return (typeof value === 'string' ? [value] : [...value]).filter((v) => v.trim() !== '')
}

/** Every projectClaudeAccount key that applies to the target, most specific first. */
export function matchingClaudeAccountKeys(
  target: ClaudeAccountTarget,
  mapping: Record<string, string>
): { key: string; via: ClaudeAccountMatchTier }[] {
  const entries = Object.keys(mapping)
  const pathKeys = entries.filter(isPathMappingKey)
  const nameKeys = entries.filter((key) => !isPathMappingKey(key))
  const out: { key: string; via: ClaudeAccountMatchTier }[] = []
  const push = (key: string | undefined, via: ClaudeAccountMatchTier): void => {
    if (key !== undefined && !out.some((o) => o.key === key)) {
      out.push({ key, via })
    }
  }
  // Why: a worktree folder is more specific than its repo root, so its own mapping wins.
  for (const path of [target.worktreePath, target.repoPath]) {
    if (path) {
      push(
        pathKeys.find((key) => accountPathsEqual(key, path)),
        'path'
      )
    }
  }
  for (const space of listOf(target.space)) {
    push(
      nameKeys.find((key) => namesEqual(key, space)),
      'space'
    )
  }
  for (const name of listOf(target.projectName)) {
    push(
      nameKeys.find((key) => namesEqual(key, name)),
      'project'
    )
  }
  return out
}

/**
 * Precedence: exact path (worktree, then repo root), then Herdr space, then project name.
 * The first matching mapping decides: an unknown account key gives null rather than falling
 * through to another tier's account, so a typo never runs Claude under an unintended login.
 */
export function resolveClaudeAccount(
  target: ClaudeAccountTarget,
  config: TaskStagesClaudeAccountConfig
): ResolvedClaudeAccount | null {
  const first = matchingClaudeAccountKeys(target, config.projectClaudeAccount)[0]
  if (!first) {
    return null
  }
  const key = config.projectClaudeAccount[first.key]
  const account = key !== undefined ? config.claudeAccounts[key] : undefined
  if (!key || !account) {
    return null
  }
  return {
    key,
    label: account.label,
    configDir: account.configDir,
    matchedKey: first.key,
    via: first.via
  }
}

/**
 * New env with CLAUDE_CONFIG_DIR = account.configDir; with no account, the same env object back
 * (inherited CLAUDE_CONFIG_DIR untouched, never deleted). The input is never mutated.
 */
export function applyClaudeAccountEnv<Env extends Record<string, string | undefined>>(
  env: Env,
  account: Pick<TaskStagesClaudeAccount, 'configDir'> | null,
  options?: { caseInsensitiveKeys?: boolean }
): Env {
  if (!account) {
    return env
  }
  const next: Record<string, string | undefined> = { ...env }
  if (options?.caseInsensitiveKeys) {
    // Windows env names are case-insensitive: drop a "Claude_Config_Dir" spelling the child would also see.
    for (const key of Object.keys(next)) {
      if (key !== 'CLAUDE_CONFIG_DIR' && key.toUpperCase() === 'CLAUDE_CONFIG_DIR') {
        delete next[key]
      }
    }
  }
  next.CLAUDE_CONFIG_DIR = account.configDir
  return next as Env
}

function hasValue(env: Record<string, string | undefined> | undefined, name: string): boolean {
  if (!env) {
    return false
  }
  return Object.entries(env).some(
    ([key, value]) => key.toUpperCase() === name && typeof value === 'string' && value !== ''
  )
}

/**
 * Orca's own explicit Claude selection for this launch, which Borca never overrides: a managed
 * account selected in Orca settings, a CLAUDE_CONFIG_DIR Orca already injected for this pane,
 * the project's Orca env, or Orca's per-agent default env for Claude.
 */
export function orcaOwnsClaudeConfigDir(args: {
  selectedOrcaAccountId: string | null | undefined
  env: Record<string, string | undefined> | undefined
  projectEnv?: Record<string, string> | undefined
  claudeDefaultEnv?: Record<string, string> | undefined
}): boolean {
  return (
    Boolean(args.selectedOrcaAccountId) ||
    hasValue(args.env, CLAUDE_INJECTED_CONFIG_DIR_ENV) ||
    hasValue(args.projectEnv, 'CLAUDE_CONFIG_DIR') ||
    hasValue(args.claudeDefaultEnv, 'CLAUDE_CONFIG_DIR')
  )
}

/**
 * The projectClaudeAccount after a picker change: drops `clear` keys, then sets (or, with
 * account null, removes) `key`. Returns a new object.
 */
export function updateProjectClaudeAccount(
  mapping: Record<string, string>,
  update: { key: string; account: string | null; clear?: readonly string[] }
): Record<string, string> {
  const next = { ...mapping }
  for (const key of update.clear ?? []) {
    delete next[key]
  }
  if (update.account) {
    next[update.key] = update.account
  } else {
    delete next[update.key]
  }
  return next
}

const MAX_CLEAR_KEYS = 20

/** IPC shape check for a picker change; null when malformed. */
export function parseProjectClaudeAccountUpdate(
  value: unknown
): { key: string; account: string | null; clear: string[] } | null {
  const raw = asRecord(value)
  if (!raw) {
    return null
  }
  const validKey = (key: unknown): key is string =>
    typeof key === 'string' && key.trim() !== '' && key.length <= MAX_MAPPING_KEY_LENGTH
  const { key, account, clear } = raw
  if (!validKey(key) || !(account === null || isClaudeAccountKey(account))) {
    return null
  }
  if (clear !== undefined && !(Array.isArray(clear) && clear.length <= MAX_CLEAR_KEYS)) {
    return null
  }
  const clearKeys = (clear ?? []) as unknown[]
  if (!clearKeys.every(validKey)) {
    return null
  }
  return { key, account, clear: clearKeys }
}
