import type { BorcaPingReason } from '#shared/task-stages/sessions/borca-session-ping'
import type { SessionAccount } from '#shared/task-stages/sessions/borca-session-policy'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import type { StoreSession, StoreTask } from '#shared/task-stages/task-store/task-store-types'
import type { TaskStagesConfig } from '../task-stages-config'
import type { TaskStore } from '../task-store/task-store'
import type { BorcaSessionsConfig } from './borca-sessions-config'
import type { BorcaTerminalPort } from './borca-terminal-port'
import type { AccountProbe } from './borca-session-account'
import type { FolderTrustWriter } from './borca-session-trust'

/** Shapes shared by the Borca session runtime, its start checks and the task API. */

export type SessionRuntimeConfig = {
  /** task-stages itself is on. */
  enabled: boolean
  sessions: BorcaSessionsConfig
  /** Session accounts (claudeAccounts with Borca's extras: default login, projects, email). */
  claudeAccounts: Record<string, SessionAccount>
  /** Borca's per-project account routing; a mapping to another folder makes a start conflict. */
  routing: Pick<TaskStagesConfig, 'git' | 'herdr' | 'claudeAccounts' | 'projectClaudeAccount'>
  /** bots.localMachine or the host-name guess. */
  localMachine: string | null
}

export type StartSessionInput = {
  key: string
  role: string
  cwd: string
  model: string | null
  prompt: string | null
  slug: string | null
  machine: string | null
  backend: string | null
  /** Pre-trust the cwd in the project's Claude account (opt-in, docs/borca-rollout.md). */
  trustFolder: boolean
}

export type SessionView = {
  id: string
  task: string
  project: string
  backend: 'borca'
  bot: string
  title: string
  role: string
  machine: string
  cwd: string
  model: string | null
  account: string
  status: StoreSession['status']
  terminal: string | null
  claudeSessionId: string | null
  startedAt: string
  closedAt: string | null
  closeReason: string | null
  live: StoreSessionLive
  /** Set while the session waits on something only Ben answers (the folder-trust prompt). */
  blocked?: { reason: 'trust'; message: string }
  /** Set when the start pre-trusted the cwd (--trust-folder). */
  folderTrust?: StoreSession['folderTrust']
}

export type PingRequest = {
  project: string
  task: StoreTask
  session: StoreSession
  reason: BorcaPingReason
  notification: string
  lastMessage: string
  claudeSessionId: string
  at: number
  eventKey: string
}

export type SessionRuntimeDeps = {
  store: () => TaskStore | null
  config: () => SessionRuntimeConfig
  port: () => BorcaTerminalPort
  /** A managed session finished a turn, needs input, errored or exited (pings are opt-in). */
  ping?: (request: PingRequest) => void
  /** Board data changed (live state of a session). */
  onLiveChange?: () => void
  now?: () => number
  log?: (message: string) => void
  fs?: {
    realpath: (path: string) => Promise<string>
    isDirectory: (path: string) => Promise<boolean>
  }
  sleep?: (ms: number) => Promise<void>
  /** Where each account's Claude login lives and which login it is (tests inject a fake). */
  accounts?: AccountProbe
  /** --trust-folder's writer (Orca's Claude trust writer; tests inject a fake). */
  trustFolder?: FolderTrustWriter
  /** Poll interval for screen-only states (shell prompt, usage limit without a hook). */
  pollMs?: number
}
