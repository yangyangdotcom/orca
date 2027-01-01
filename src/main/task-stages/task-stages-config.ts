import { readFile } from 'node:fs/promises'
import { hostname } from 'node:os'
import { join } from 'node:path'
import {
  DEFAULT_ROLE_SUFFIXES,
  type RoleSuffixes
} from '../../shared/task-stages/task-stages-roles'
import {
  DEFAULT_HIDE_FINISHED_AFTER_HOURS,
  type TaskStage,
  type TaskStagesBoardOptions,
  type TaskStagesLinearTarget
} from '../../shared/task-stages/task-stages-types'
import { parseLinearTargets } from '../../shared/task-stages/task-stages-linear-targets'
import {
  parseClaudeAccounts,
  parseProjectClaudeAccount,
  type TaskStagesClaudeAccount
} from '../../shared/task-stages/task-stages-claude-account'
import {
  DEFAULT_BOTS_CONFIG,
  parseBotsConfig,
  resolveTaskStagesBots,
  type TaskStagesBots,
  type TaskStagesBotsConfig
} from '../../shared/task-stages/task-stages-bots'
import {
  DEFAULT_HC_COMMAND,
  DEFAULT_HC_READ_LINES,
  DEFAULT_HERDR_APP_COMMAND
} from './herdr-commands'
import {
  DEFAULT_WEB_BOARD_CONFIG,
  normalizeWebBoardConfig,
  type TaskStagesWebBoardConfig
} from './web-board/web-board-config'
import {
  DEFAULT_TASK_STORE_CONFIG,
  normalizeTaskStoreConfig,
  type TaskStoreConfig
} from './task-store/task-store-config'
import {
  DEFAULT_BORCA_SESSIONS_CONFIG,
  normalizeBorcaSessionsConfig,
  type BorcaSessionsConfig
} from './sessions/borca-sessions-config'

export const TASK_STAGES_CONFIG_FILE = 'task-stages.json'

export type TaskStagesHerdrConfig = {
  enabled: boolean
  herdrApp: string
  hc: string
  /** Wrapper argv put before every Herdr command, e.g. ["ssh", "desktop"]; empty runs locally. */
  commandPrefix: string[]
  /** Only spaces on this Herdr machine; null accepts every machine, "" only this computer. */
  machine: string | null
  spaces: string[]
  /** Task key ("<space>/<stem>") → worktree path, when a session cwd does not identify it. */
  taskWorktrees: Record<string, string>
  /** "<space>/<tab>" → task key, for game-level tabs such as "lele-client". */
  pins: Record<string, string>
  /** Tasks-tab work item ("ZHY-144", "repo#12", "pr#12") → Herdr task ("mayou/144" or a full key). */
  workItemLinks: Record<string, string>
  /** Herdr space → default Linear team for "+ Linear issue"; any connected team can still be picked. */
  linearTargets: Record<string, TaskStagesLinearTarget>
  /** Regular-expression sources matched against the screen tail; empty uses the built-ins. */
  permissionPatterns: string[]
  screenLines: number
  /** Borca live board: run `hc events --json` and re-poll on each change. On unless false. */
  events: boolean
}

/** Read-only links from Herdr tasks to local git repos/worktrees (task-stages-git-link.ts). */
export type TaskStagesGitConfig = {
  /** On by default whenever task-stages is enabled; false turns every git read off. */
  enabled: boolean
  /** Task key ("mayou/brade", "mac-mini:mayou/brade") or space ("mayou") → local repo path. */
  repoPaths: Record<string, string>
}

export type TaskStagesConfig = {
  enabled: boolean
  stallMinutes: number
  pollSeconds: number
  stageIds: Record<TaskStage, string>
  checklist: { default: string; patterns: string[] }
  /** Notes files whose open "- [ ]" items mean a decision is waiting for Ben. */
  decisions: { patterns: string[] }
  dlRoot: string | null
  roles: RoleSuffixes
  /** Regular-expression sources; empty uses the engine's built-in approval phrases. */
  approvalPhrases: string[]
  herdr: TaskStagesHerdrConfig
  git: TaskStagesGitConfig
  /** Claude accounts Borca may route its own terminals to (task-stages-claude-account.ts). */
  claudeAccounts: Record<string, TaskStagesClaudeAccount>
  /** Repo/worktree path, Herdr space or project name → claudeAccounts key; unset = Default. */
  projectClaudeAccount: Record<string, string>
  /** Display-only Workspace board options, e.g. { hideFinishedAfterHours: 24 }. */
  board: TaskStagesBoardOptions
  /** Read-only phone board over Tailscale; off by default (docs/borca-live-board.md). */
  webBoard: TaskStagesWebBoardConfig
  /** Bots view registry: seeded defaults plus "bots" overrides (docs/borca-bots-view.md). */
  bots: TaskStagesBotsConfig
  /** Borca task store and the bots' task API; off by default (docs/borca-task-store.md). */
  taskStore: TaskStoreConfig
  /** Borca-managed Claude sessions (needs taskStore); off by default (docs/borca-terminals-pilot.md). */
  sessions: BorcaSessionsConfig
}

export const DEFAULT_TASK_STAGES_CONFIG: TaskStagesConfig = {
  enabled: false,
  stallMinutes: 10,
  pollSeconds: 10,
  stageIds: {
    plan: 'todo',
    build: 'in-progress',
    review: 'in-review',
    'needs-you': 'needs-you',
    done: 'completed'
  },
  checklist: {
    default: '.orca/steps.md',
    patterns: [
      '{dlRoot}/{game}-dev-notes/steps-{task}.md',
      '{dlRoot}/{game}-dev-notes/steps-{stem}.md'
    ]
  },
  decisions: { patterns: ['{dlRoot}/{game}-dev-notes/decisions-for-ben.md'] },
  dlRoot: null,
  roles: DEFAULT_ROLE_SUFFIXES,
  approvalPhrases: [],
  herdr: {
    enabled: false,
    herdrApp: DEFAULT_HERDR_APP_COMMAND,
    hc: DEFAULT_HC_COMMAND,
    commandPrefix: [],
    machine: null,
    spaces: [],
    taskWorktrees: {},
    pins: {},
    workItemLinks: {},
    linearTargets: {},
    permissionPatterns: [],
    screenLines: DEFAULT_HC_READ_LINES,
    events: true
  },
  git: { enabled: true, repoPaths: {} },
  claudeAccounts: {},
  projectClaudeAccount: {},
  board: { hideFinishedAfterHours: DEFAULT_HIDE_FINISHED_AFTER_HOURS },
  webBoard: DEFAULT_WEB_BOARD_CONFIG,
  bots: DEFAULT_BOTS_CONFIG,
  taskStore: DEFAULT_TASK_STORE_CONFIG,
  sessions: DEFAULT_BORCA_SESSIONS_CONFIG
}

type Raw = Record<string, unknown>

function asRecord(value: unknown): Raw | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null
}

function str(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback
}

function strList(value: unknown, fallback: string[]): string[] {
  return Array.isArray(value) && value.every((x) => typeof x === 'string')
    ? (value as string[])
    : fallback
}

function strMap(value: unknown): Record<string, string> {
  const raw = asRecord(value)
  if (!raw) {
    return {}
  }
  return Object.fromEntries(
    Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === 'string')
  )
}

function intInRange(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
    ? Math.round(value)
    : fallback
}

export function validRegexSources(sources: string[]): string[] {
  return sources.filter((source) => {
    try {
      new RegExp(source, 'i')
      return true
    } catch {
      return false
    }
  })
}

function normalizeStageIds(value: unknown): Record<TaskStage, string> {
  const raw = asRecord(value) ?? {}
  const d = DEFAULT_TASK_STAGES_CONFIG.stageIds
  return {
    plan: str(raw.plan, d.plan),
    build: str(raw.build, d.build),
    review: str(raw.review, d.review),
    'needs-you': str(raw['needs-you'] ?? raw.needsYou, d['needs-you']),
    done: str(raw.done, d.done)
  }
}

function normalizeHerdr(value: unknown): TaskStagesHerdrConfig {
  const raw = asRecord(value) ?? {}
  const d = DEFAULT_TASK_STAGES_CONFIG.herdr
  return {
    enabled: raw.enabled === true,
    herdrApp: str(raw.herdrApp, d.herdrApp),
    hc: str(raw.hc, d.hc),
    commandPrefix: strList(raw.commandPrefix, d.commandPrefix),
    machine: typeof raw.machine === 'string' ? raw.machine : null,
    spaces: strList(raw.spaces, d.spaces),
    taskWorktrees: strMap(raw.taskWorktrees),
    pins: strMap(raw.pins),
    workItemLinks: strMap(raw.workItemLinks),
    linearTargets: parseLinearTargets(raw.linearTargets),
    permissionPatterns: validRegexSources(strList(raw.permissionPatterns, [])),
    screenLines: intInRange(raw.screenLines, 1, 200, d.screenLines),
    events: raw.events !== false
  }
}

function normalizeGit(value: unknown): TaskStagesGitConfig {
  const raw = asRecord(value) ?? {}
  return {
    enabled: raw.enabled !== false,
    repoPaths: Object.fromEntries(
      Object.entries(strMap(raw.repoPaths)).filter(([, path]) => path.trim() !== '')
    )
  }
}

/** A year; anything longer is almost certainly a typo for "never", which is 0. */
const MAX_HIDE_FINISHED_AFTER_HOURS = 24 * 365

function normalizeBoard(value: unknown): TaskStagesBoardOptions {
  const raw = asRecord(value) ?? {}
  const hours = raw.hideFinishedAfterHours
  // Fractions are fine (0.5 = 30 minutes); negatives, strings and NaN fall back to the default.
  return {
    hideFinishedAfterHours:
      typeof hours === 'number' &&
      Number.isFinite(hours) &&
      hours >= 0 &&
      hours <= MAX_HIDE_FINISHED_AFTER_HOURS
        ? hours
        : DEFAULT_HIDE_FINISHED_AFTER_HOURS
  }
}

export function normalizeTaskStagesConfig(rawValue: unknown): TaskStagesConfig {
  const raw = asRecord(rawValue)
  if (!raw) {
    return DEFAULT_TASK_STAGES_CONFIG
  }
  const d = DEFAULT_TASK_STAGES_CONFIG
  const checklist = asRecord(raw.checklist) ?? {}
  const decisions = asRecord(raw.decisions) ?? {}
  const roles = asRecord(raw.roles) ?? {}
  return {
    enabled: raw.enabled === true,
    stallMinutes: intInRange(raw.stallMinutes, 1, 240, d.stallMinutes),
    pollSeconds: intInRange(raw.pollSeconds, 2, 120, d.pollSeconds),
    stageIds: normalizeStageIds(raw.stageIds),
    checklist: {
      default: str(checklist.default, d.checklist.default),
      patterns: strList(checklist.patterns, d.checklist.patterns)
    },
    decisions: { patterns: strList(decisions.patterns, d.decisions.patterns) },
    dlRoot: typeof raw.dlRoot === 'string' && raw.dlRoot.trim() !== '' ? raw.dlRoot : null,
    roles: {
      plan: strList(roles.plan, d.roles.plan),
      review: strList(roles.review, d.roles.review),
      build: strList(roles.build, d.roles.build)
    },
    approvalPhrases: validRegexSources(strList(raw.approvalPhrases, [])),
    herdr: normalizeHerdr(raw.herdr),
    git: normalizeGit(raw.git),
    claudeAccounts: parseClaudeAccounts(raw.claudeAccounts),
    projectClaudeAccount: parseProjectClaudeAccount(raw.projectClaudeAccount),
    board: normalizeBoard(raw.board),
    webBoard: normalizeWebBoardConfig(raw.webBoard),
    bots: parseBotsConfig(raw.bots),
    taskStore: normalizeTaskStoreConfig(raw.taskStore),
    sessions: normalizeBorcaSessionsConfig(raw.sessions, raw.claudeAccounts)
  }
}

export function taskStagesConfigPath(profileDir: string): string {
  return join(profileDir, TASK_STAGES_CONFIG_FILE)
}

export async function loadTaskStagesConfig(profileDir: string): Promise<TaskStagesConfig> {
  try {
    const text = await readFile(taskStagesConfigPath(profileDir), 'utf8')
    // Editors on Windows may save JSON with a BOM.
    return normalizeTaskStagesConfig(JSON.parse(text.replace(/^﻿/, '')))
  } catch {
    return DEFAULT_TASK_STAGES_CONFIG
  }
}

/** The snapshot's Bots view registry; this computer's Herdr name comes from config or the host name. */
export function snapshotBots(
  config: TaskStagesConfig,
  readHostname: () => string = hostname
): TaskStagesBots {
  let name: string | null = null
  try {
    name = readHostname()
  } catch {
    // No host name: the registry still works, local spaces match by unique space name.
  }
  return resolveTaskStagesBots(config.bots, name)
}
