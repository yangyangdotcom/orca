import type { BorcaPingReason } from '#shared/task-stages/sessions/borca-session-ping'
import type { SessionAccount } from '#shared/task-stages/sessions/borca-session-policy'
import type { StoreSessionLive } from '#shared/task-stages/task-store/task-store-board'
import type { StoreSession, StoreTask } from '#shared/task-stages/task-store/task-store-types'
import type { TaskStagesConfig } from '../task-stages-config'
import type {
  FoundSession,
  ReserveSessionInput,
  SessionPatch
} from '#shared/task-stages/task-store/task-store-sessions'
import type { StoreIdentity, StoreRegistry } from '#shared/task-stages/task-store/task-store-types'
import type { BorcaSessionsConfig } from './borca-sessions-config'
import type { BorcaTerminalPort } from './borca-terminal-port'
import type { AccountProbe } from './borca-session-account'
import type { FolderTrustWriter } from './borca-session-trust'

/** Shapes shared by the Borca session runtime, its start checks and the task API. */

/**
 * Where session records live: the task store itself (the central Borca, or a single host), or a
 * satellite's link to the central store (docs/borca-rollout.md). TaskStore fits as it is.
 */
export type SessionStorePort = {
  readonly root: string
  get: (identity: StoreIdentity, taskId: string) => StoreTask | Promise<StoreTask>
  reserveSession: (
    identity: StoreIdentity,
    taskId: string,
    input: ReserveSessionInput
  ) => Promise<{ task: StoreTask; session: StoreSession; reused: boolean }>
  /** `queued`: a satellite could not reach the central store; the change is replayed later. */
  patchSession: (
    project: string,
    identity: StoreIdentity | null,
    sessionId: string,
    patch: SessionPatch
  ) => Promise<{ task: StoreTask; session: StoreSession; queued?: boolean }>
  getSession: (identity: StoreIdentity, sessionId: string) => FoundSession & { project: string }
  findSessionInProject: (project: string, sessionId: string) => FoundSession | null
  listSessions: (
    identity: StoreIdentity,
    options?: { task?: string; openOnly?: boolean; project?: string }
  ) => (FoundSession & { project: string })[]
  allOpenSessions: () => (FoundSession & { project: string })[]
  registryOf: (project: string) => StoreRegistry | null
  registries: () => StoreRegistry[]
  /**
   * Satellite only: Ben's new task from this machine's desktop board (▶ Start session with a new
   * title), made by the central store through the machine token and recorded as
   * `admin@<this machine>`. The key makes a retry return the same task.
   */
  createTaskForBen?: (input: {
    project: string
    ownerBot: string
    title: string
    key: string
  }) => Promise<{ task: StoreTask; created: boolean }>
}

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
  /**
   * Desktop only, never from the task API: the actor recorded when it is not the caller. Ben's
   * Start session on a satellite runs as the lane's bot (the satellite can only reserve for
   * bots) and records `admin@<machine>`.
   */
  actor?: string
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
  store: () => SessionStorePort | null
  /** Live state of a session another machine runs, as reported to this host (central only). */
  remoteLive?: (sessionId: string) => StoreSessionLive | null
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
