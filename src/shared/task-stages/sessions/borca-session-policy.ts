import {
  accountPathsEqual,
  normalizeAccountPath,
  type TaskStagesClaudeAccount
} from '../task-stages-claude-account'

/**
 * Launch checks for Borca-managed sessions (spec 4.2; docs/borca-terminals-pilot.md). Pure: the
 * main process resolves symlinks and checks that folders exist, then asks these functions. Every
 * check fails closed with a reason the bot can read; none of them ever falls back to a default.
 */

export type SessionPolicyRefusal = {
  ok: false
  /** Stable code for the API ("forbidden" family). */
  code: 'machine-not-allowed' | 'cwd-not-allowed' | 'account-refused' | 'model-not-allowed'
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
  if (!roots.some((root) => pathInsideRoot(realCwd, root))) {
    return {
      ok: false,
      code: 'cwd-not-allowed',
      message: `${realCwd} is outside project ${project}'s folders on ${machine}`
    }
  }
  return null
}

export type ResolvedSessionAccount = { key: string; label: string; configDir: string }

/**
 * The Claude account a new session of this project must run under. Refused when the project names
 * none, names one that is not in claudeAccounts, or names one outside its allowedAccounts. The
 * caller then checks the folder exists; a missing folder is refused as well, never replaced.
 */
export function resolveSessionAccount(
  project: string,
  policy: SessionPolicyProject,
  accounts: Readonly<Record<string, TaskStagesClaudeAccount>>
): ResolvedSessionAccount | SessionPolicyRefusal {
  const key = policy.claudeAccount
  if (!key) {
    return {
      ok: false,
      code: 'account-refused',
      message: `project ${project} has no Claude account (sessions.projects.${project}.claudeAccount); refusing to start`
    }
  }
  if (!policy.allowedAccounts.includes(key)) {
    return {
      ok: false,
      code: 'account-refused',
      message: `Claude account ${key} is not allowed for project ${project}`
    }
  }
  const account = accounts[key]
  if (!account) {
    return {
      ok: false,
      code: 'account-refused',
      message: `Claude account ${key} is not defined in claudeAccounts; refusing to start`
    }
  }
  return { key, label: account.label, configDir: account.configDir }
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
