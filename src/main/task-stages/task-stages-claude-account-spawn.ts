import { stat } from 'node:fs/promises'
import type { GlobalSettings } from '../../shared/settings/global-settings-types'
import {
  accountPathsEqual,
  applyClaudeAccountEnv,
  normalizeAccountPath,
  orcaOwnsClaudeConfigDir,
  resolveClaudeAccount,
  type ClaudeAccountTarget,
  type ResolvedClaudeAccount
} from '../../shared/task-stages/task-stages-claude-account'
import { getRepoIdFromWorktreeId } from '../../shared/worktree/id'
import { getSelectedClaudeAccountIdForTarget } from '../claude-accounts/selection/runtime-selection'
import {
  DEFAULT_TASK_STAGES_CONFIG,
  loadTaskStagesConfig,
  taskStagesConfigPath,
  type TaskStagesConfig
} from './task-stages-config'

/** What the PTY spawn assembly knows when it builds a new terminal's env. */
export type TaskStagesClaudeSpawnInput = {
  /** The launch env; CLAUDE_CONFIG_DIR is set on it in place only when routed. */
  env: Record<string, string>
  worktreeId: string | undefined
  cwd: string | undefined
  store: unknown
  /** Orca Project Settings variables for this workspace. */
  projectEnv: Record<string, string>
  settings: GlobalSettings | undefined
  /** False for SSH, WSL and remote runtimes: a Windows configDir means nothing there. */
  localHostShell: boolean
}

export type TaskStagesClaudeSpawnDeps = {
  profileDir: () => Promise<string | null>
  loadConfig: (profileDir: string) => Promise<TaskStagesConfig>
  platform: NodeJS.Platform
  warn: (message: string) => void
}

// Startup registers the active profile here so PTY routing stays plain Node (no Electron imports).
let activeProfileDir: string | null = null
let cached: { path: string; mtimeMs: number | null; config: TaskStagesConfig } | null = null

/** Re-read task-stages.json only when its mtime changes; a spawn pays one stat. */
async function loadConfigCached(profileDir: string): Promise<TaskStagesConfig> {
  const path = taskStagesConfigPath(profileDir)
  let mtimeMs: number | null = null
  try {
    mtimeMs = (await stat(path)).mtimeMs
  } catch {
    mtimeMs = null
  }
  if (cached && cached.path === path && cached.mtimeMs === mtimeMs) {
    return cached.config
  }
  const config =
    mtimeMs === null ? DEFAULT_TASK_STAGES_CONFIG : await loadTaskStagesConfig(profileDir)
  cached = { path, mtimeMs, config }
  return config
}

/** Called after Borca writes task-stages.json so the next spawn sees the change. */
export function invalidateTaskStagesClaudeAccountCache(): void {
  cached = null
}

/** Set by each host's startup before it spawns terminals, and by TaskStagesService. */
export function setTaskStagesProfileDir(profileDir: string | null): void {
  if (activeProfileDir !== profileDir) {
    activeProfileDir = profileDir
    invalidateTaskStagesClaudeAccountCache()
  }
}

const DEFAULT_DEPS: TaskStagesClaudeSpawnDeps = {
  profileDir: async () => activeProfileDir,
  loadConfig: loadConfigCached,
  platform: process.platform,
  warn: (message) => console.warn(message)
}

function pathIsInside(child: string, parent: string): boolean {
  if (accountPathsEqual(child, parent)) {
    return true
  }
  const windows = /^[A-Za-z]:|\\/.test(child) || /^[A-Za-z]:|\\/.test(parent)
  const fold = (path: string): string => {
    const normalized = normalizeAccountPath(path)
    return windows ? normalized.toLowerCase() : normalized
  }
  const p = fold(parent)
  return p !== '' && p !== '/' && fold(child).startsWith(`${p}/`)
}

/** "mayou/brade" → "mayou"; null for a machine-qualified key ("mac-mini:mayou"), whose folder is on another computer. */
function localSpaceOfKey(key: string): string | null {
  if (key.includes(':')) {
    return null
  }
  return key.split('/')[0]?.trim() || null
}

/**
 * Herdr spaces whose configured repo (git.repoPaths) or task worktree (herdr.taskWorktrees)
 * contains one of the paths. Deterministic from config: no live Herdr state is consulted.
 */
export function spacesForPaths(
  paths: readonly (string | null | undefined)[],
  config: Pick<TaskStagesConfig, 'git' | 'herdr'>
): string[] {
  const candidates = paths.filter((p): p is string => Boolean(p))
  const out: string[] = []
  const entries = [
    ...Object.entries(config.git.repoPaths),
    ...Object.entries(config.herdr.taskWorktrees)
  ]
  for (const [key, folder] of entries) {
    const space = localSpaceOfKey(key)
    if (space && !out.includes(space) && candidates.some((p) => pathIsInside(p, folder))) {
      out.push(space)
    }
  }
  return out
}

type RepoLookup = { getRepo: (id: string) => { path?: unknown; displayName?: unknown } | undefined }

function hasRepoLookup(store: unknown): store is RepoLookup {
  return (
    typeof store === 'object' &&
    store !== null &&
    'getRepo' in store &&
    typeof (store as { getRepo: unknown }).getRepo === 'function'
  )
}

export function claudeAccountTargetOf(
  input: Pick<TaskStagesClaudeSpawnInput, 'worktreeId' | 'cwd' | 'store'>,
  config: Pick<TaskStagesConfig, 'git' | 'herdr'>
): ClaudeAccountTarget {
  const repo =
    input.worktreeId && hasRepoLookup(input.store)
      ? input.store.getRepo(getRepoIdFromWorktreeId(input.worktreeId))
      : undefined
  const repoPath = typeof repo?.path === 'string' ? repo.path : null
  const projectName = typeof repo?.displayName === 'string' ? repo.displayName : null
  const worktreePath = input.cwd ?? null
  return {
    repoPath,
    worktreePath,
    space: spacesForPaths([worktreePath, repoPath], config),
    projectName
  }
}

/**
 * Hook for the PTY spawn assembly. Sets CLAUDE_CONFIG_DIR on a Borca-spawned local terminal
 * when task-stages is enabled, the project is mapped in task-stages.json, and Orca has not made
 * its own explicit Claude choice for this launch. Otherwise leaves env exactly as it was.
 * Never throws: routing must not keep a terminal from opening.
 */
export async function routeTaskStagesClaudeAccount(
  input: TaskStagesClaudeSpawnInput,
  deps: TaskStagesClaudeSpawnDeps = DEFAULT_DEPS
): Promise<ResolvedClaudeAccount | null> {
  try {
    if (!input.localHostShell) {
      return null
    }
    const profileDir = await deps.profileDir()
    if (!profileDir) {
      return null
    }
    const config = await deps.loadConfig(profileDir)
    if (!config.enabled || Object.keys(config.projectClaudeAccount).length === 0) {
      return null
    }
    const account = resolveClaudeAccount(claudeAccountTargetOf(input, config), config)
    if (!account) {
      return null
    }
    const settings = input.settings
    if (
      orcaOwnsClaudeConfigDir({
        selectedOrcaAccountId: settings
          ? getSelectedClaudeAccountIdForTarget(settings, { runtime: 'host' })
          : null,
        env: input.env,
        projectEnv: input.projectEnv,
        claudeDefaultEnv: settings?.agentDefaultEnv?.claude
      })
    ) {
      return null
    }
    const next = applyClaudeAccountEnv(input.env, account, {
      caseInsensitiveKeys: deps.platform === 'win32'
    })
    for (const key of Object.keys(input.env)) {
      if (!(key in next)) {
        delete input.env[key]
      }
    }
    input.env.CLAUDE_CONFIG_DIR = account.configDir
    return account
  } catch (error) {
    deps.warn(
      `[task-stages] Claude account routing skipped: ${error instanceof Error ? error.message : String(error)}`
    )
    return null
  }
}
