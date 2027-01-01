import { accountPathsEqual, normalizeAccountPath } from '../task-stages-claude-account'

/**
 * Launch checks for Borca-managed sessions (spec 4.2; docs/borca-terminals-pilot.md). Pure: the
 * main process resolves symlinks and checks that folders exist, then asks these functions. Every
 * check fails closed with a reason the bot can read; none of them ever falls back to a default.
 */

export type SessionPolicyRefusal = {
  ok: false
  /** Stable code for the API ("forbidden" family). */
  code:
    | 'machine-not-allowed'
    | 'cwd-not-allowed'
    | 'account-refused'
    | 'model-not-allowed'
    | 'trust-not-allowed'
  message: string
}

export type SessionPolicyProject = {
  machines: readonly string[]
  roots: Readonly<Record<string, readonly string[]>>
  claudeAccount: string | null
  allowedAccounts: readonly string[]
  models: readonly string[]
}

const WINDOWS_PATH = /^[A-Za-z]:|\\/

function isWindowsPath(path: string): boolean {
  return WINDOWS_PATH.test(path)
}

/**
 * True when `child` is `parent` or inside it. Separators and trailing slashes do not matter;
 * Windows paths compare case-insensitively. ".." segments are refused outright (callers pass
 * real paths), so "C:/DL/../Windows" can never look like it is inside "C:/DL".
 */
export function pathInsideRoot(child: string, parent: string): boolean {
  const c = normalizeAccountPath(child)
  const p = normalizeAccountPath(parent)
  if (c === '' || p === '' || p === '/' || /(^|\/)\.\.?(\/|$)/.test(c)) {
    return false
  }
  if (accountPathsEqual(c, p)) {
    return true
  }
  const fold = isWindowsPath(child) || isWindowsPath(parent)
  const cc = fold ? c.toLowerCase() : c
  const pp = fold ? p.toLowerCase() : p
  return cc.startsWith(`${pp}/`)
}

/**
 * A root may end in a name prefix with `*` (`/Users/bnai/Documents/duricor*`): it then allows the
 * folders in that parent whose name starts with the prefix, and anything inside them, never the
 * parent itself. This keeps projects that share a parent folder (the MacBook's ~/Documents) apart.
 */
export function splitRootPattern(root: string): { parent: string; prefix: string } | null {
  const n = normalizeAccountPath(root)
  const match = /^(.*)\/([^/*]+)\*$/.exec(n)
  return match && match[1] ? { parent: match[1], prefix: match[2]! } : null
}

/** `child` is inside `root`: a folder root, or a `parent/prefix*` pattern root (see above). */
export function pathMatchesRoot(child: string, root: string): boolean {
  const pattern = splitRootPattern(root)
  if (!pattern) {
    return !root.includes('*') && pathInsideRoot(child, root)
  }
  if (!pathInsideRoot(child, pattern.parent) || accountPathsEqual(child, pattern.parent)) {
    return false
  }
  const fold = isWindowsPath(child) || isWindowsPath(root)
  const rest = normalizeAccountPath(child).slice(normalizeAccountPath(pattern.parent).length + 1)
  const first = rest.split('/')[0] ?? ''
  return fold
    ? first.toLowerCase().startsWith(pattern.prefix.toLowerCase())
    : first.startsWith(pattern.prefix)
}

/**
 * True when trusting `folder` would not also trust a root itself (Claude extends folder trust to
 * every descendant): it must sit strictly inside a folder root, or be or sit in a folder matched
 * by a pattern root.
 */
export function strictlyInsideRoots(folder: string, roots: readonly string[]): boolean {
  return roots.some((root) =>
    splitRootPattern(root)
      ? pathMatchesRoot(folder, root)
      : pathInsideRoot(folder, root) && !accountPathsEqual(folder, root)
  )
}

export function checkSessionMachine(
  project: string,
  policy: SessionPolicyProject,
  machine: string | null
): SessionPolicyRefusal | null {
  if (!machine) {
    return {
      ok: false,
      code: 'machine-not-allowed',
      message:
        "this computer's machine name is unknown; set sessions.machine or bots.localMachine in task-stages.json"
    }
  }
  if (!policy.machines.includes(machine)) {
    return {
      ok: false,
      code: 'machine-not-allowed',
      message: `project ${project} may not run sessions on ${machine} (allowed: ${policy.machines.join(', ') || 'none'})`
    }
  }
  return null
}

/** `realCwd` must already be the resolved (symlink-free) path of an existing folder. */
export function checkSessionCwd(
  project: string,
  policy: SessionPolicyProject,
  machine: string,
  realCwd: string,
  realRoots: readonly string[]
): SessionPolicyRefusal | null {
  const roots = realRoots.length > 0 ? realRoots : (policy.roots[machine] ?? [])
  if (roots.length === 0) {
    return {
      ok: false,
      code: 'cwd-not-allowed',
      message: `project ${project} has no allowed folders on ${machine} (sessions.projects.${project}.roots)`
    }
  }
  if (!roots.some((root) => pathMatchesRoot(realCwd, root))) {
    return {
      ok: false,
      code: 'cwd-not-allowed',
      message: `${realCwd} is outside project ${project}'s folders on ${machine}`
    }
  }
  return null
}

/**
 * A claudeAccounts entry as Borca sessions use it (docs/borca-rollout.md, "Claude accounts").
 * `configDir` null is the default ~/.claude login that cswap switches: no CLAUDE_CONFIG_DIR is
 * set and Borca checks `email` against that login before every start.
 */
export type SessionAccount = {
  key: string
  label: string
  configDir: string | null
  /** Projects this account may serve; null = any project that names it. */
  projects: readonly string[] | null
  /** The login Borca expects in this account's Claude config; required for the default login. */
  email: string | null
}

export type ResolvedSessionAccount = SessionAccount

function sameFolder(a: SessionAccount, b: SessionAccount): boolean {
  return a.configDir === null || b.configDir === null
    ? a.configDir === b.configDir
    : accountPathsEqual(a.configDir, b.configDir)
}

/**
 * The Claude account a new session of this project must run under. Refused when the project names
 * none, names one that is not defined or not in its allowedAccounts, names one that serves other
 * projects only (a Duricor task on the personal account), or names one whose folder another
 * account also uses (two names for one login would hide a cross-account launch). The caller then
 * checks the folder exists and the login matches `email`; nothing here ever falls back.
 */
export function resolveSessionAccount(
  project: string,
  policy: SessionPolicyProject,
  accounts: Readonly<Record<string, SessionAccount>>
): ResolvedSessionAccount | SessionPolicyRefusal {
  const refuse = (message: string): SessionPolicyRefusal => ({
    ok: false,
    code: 'account-refused',
    message
  })
  const key = policy.claudeAccount
  if (!key) {
    return refuse(
      `project ${project} has no Claude account (sessions.projects.${project}.claudeAccount); refusing to start`
    )
  }
  if (!policy.allowedAccounts.includes(key)) {
    return refuse(`Claude account ${key} is not allowed for project ${project}`)
  }
  const account = accounts[key]
  if (!account) {
    return refuse(
      `Claude account ${key} is not defined in claudeAccounts (a folder, or "default": true with "email"); refusing to start`
    )
  }
  if (account.projects && !account.projects.includes(project)) {
    return refuse(
      `Claude account ${key} serves ${account.projects.join(', ') || 'no project'}, not ${project}; refusing to start`
    )
  }
  const shared = Object.values(accounts).find((a) => a.key !== key && sameFolder(a, account))
  if (shared) {
    return refuse(
      `Claude accounts ${key} and ${shared.key} use the same ${account.configDir === null ? 'default ~/.claude login' : 'folder'}; give each account its own folder; refusing to start`
    )
  }
  return account
}

export function checkSessionModel(
  project: string,
  policy: SessionPolicyProject,
  model: string | null
): SessionPolicyRefusal | null {
  if (model === null || policy.models.includes(model)) {
    return null
  }
  return {
    ok: false,
    code: 'model-not-allowed',
    message: `model ${model} is not allowed for project ${project} (allowed: ${policy.models.join(', ') || 'none; omit --model'})`
  }
}

/** "Align brade results" → "align-brade-results" (ASCII only, ≤ 24 chars); "" when nothing is left. */
export function sessionSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/g, '')
}

/** Terminal title `<task-id>-<bot>-<slug>-<role>` (spec 1.2), e.g. ZHY-241-mayou-brade-client. */
export function sessionTitle(taskId: string, bot: string, slug: string, role: string): string {
  const parts = [taskId, bot, slug || 'task', role].filter((p) => p !== '')
  return parts.join('-').slice(0, 120)
}
