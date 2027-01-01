import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { resolveLocalClaudeTrustConfigAsync } from '../../claude/configuration/claude-folder-trust-file-async'
import type { SessionAccount } from '#shared/task-stages/sessions/borca-session-policy'
import { parseJsonWithoutByteOrderMark } from '#shared/text/byte-order-mark'
import { isPlainRecord } from '#shared/validation/plain-record'

/**
 * Where a session account's Claude login lives on this machine, and which login it is
 * (docs/borca-rollout.md, "Claude accounts"). Read-only: it reads `oauthAccount.emailAddress` from
 * the Claude config file that account uses (the same file Claude and Orca's trust writer use) and
 * nothing else; credentials are never read. Borca never runs cswap and never switches accounts.
 */

export type AccountProbe = {
  homeDir: () => string
  /** The Claude config file a Claude started with this account (null = default login) reads. */
  configFile: (configDir: string | null, cwd: string) => Promise<string>
  /** `oauthAccount.emailAddress` in that file, lower-case; null when missing or unreadable. */
  loginEmail: (configFile: string) => Promise<string | null>
}

export const DEFAULT_ACCOUNT_PROBE: AccountProbe = {
  homeDir: () => homedir(),
  configFile: async (configDir, cwd) => {
    const target = await resolveLocalClaudeTrustConfigAsync({
      workspacePath: cwd,
      env: configDir === null ? {} : { CLAUDE_CONFIG_DIR: configDir },
      claudeAuth: null,
      wslDistro: null
    })
    // Only WSL targets resolve to null; Borca sessions are local shells.
    return target?.configFile ?? join(configDir ?? homedir(), '.claude.json')
  },
  loginEmail: async (configFile) => {
    try {
      const parsed: unknown = parseJsonWithoutByteOrderMark(await readFile(configFile, 'utf8'))
      const account = isPlainRecord(parsed) ? parsed.oauthAccount : null
      const email = isPlainRecord(account) ? account.emailAddress : null
      return typeof email === 'string' && email.trim() !== '' ? email.trim().toLowerCase() : null
    } catch {
      return null
    }
  }
}

/**
 * The child's account environment. A folder account sets CLAUDE_CONFIG_DIR; the default login
 * removes any inherited CLAUDE_CONFIG_DIR instead, so Claude reads ~/.claude and ~/.claude.json.
 */
export function accountLaunchEnv(account: Pick<SessionAccount, 'configDir'>): {
  env: Record<string, string>
  envToDelete: string[]
} {
  return account.configDir === null
    ? { env: {}, envToDelete: ['CLAUDE_CONFIG_DIR'] }
    : { env: { CLAUDE_CONFIG_DIR: account.configDir }, envToDelete: [] }
}

/** Env vars every Borca session drops: Herdr/wmux ids (their ping hooks stay silent) and GitHub tokens. */
export const SESSION_ENV_TO_DELETE: readonly string[] = [
  'HC_TERMINAL_ID',
  'WMUX_PTY_ID',
  'WMUX_WORKSPACE_ID',
  'WMUX_WORKSPACE_NAME',
  'WMUX_SURFACE_ID',
  'GH_TOKEN',
  'GITHUB_TOKEN'
]
