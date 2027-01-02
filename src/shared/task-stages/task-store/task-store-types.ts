import type { BotAvatarOverride } from '../task-stages-bot-avatar-core'
/**
 * Borca task store (docs/borca-task-store.md): the on-disk schema of one project's tasks.
 *
 * Plain JSON, one directory per project, so the data stays readable without Borca. Times are ISO
 * 8601 strings in UTC. Nothing here refers to another project: a task, link or event belongs to
 * exactly one project, and its id prefix says which.
 */

export const TASK_STORE_SCHEMA_VERSION = 1

export type StoreTaskState = 'open' | 'done' | 'cancelled'
export const STORE_TASK_STATES: readonly StoreTaskState[] = ['open', 'done', 'cancelled']

/** Stage of an open task; Done is the task state, not a stage. */
export type StoreTaskStage = 'plan' | 'build' | 'review' | 'needs-you'
export const STORE_TASK_STAGES: readonly StoreTaskStage[] = ['plan', 'build', 'review', 'needs-you']

export type StoreNote = { at: string; by: string; text: string }
export type StorePrLink = { url: string; addedAt: string; by: string }
export type StoreNeedsYou = { question: string; raisedAt: string; by: string }

/** A Herdr tab linked to a task. Only a link: Borca never opens, sends to or closes it. */
export type StoreHerdrLink = {
  backend: 'herdr'
  /** Herdr machine name, lower-case ("desktop", "mac-mini", "macbook"). */
  machine: string
  space: string
  /** Herdr terminal id on that machine, without the machine ("t3v"). */
  terminal: string
  /** Tab name when the bot gave it; used to re-find the tab if its terminal id changes. */
  tab: string | null
  /** plan, client, server, review, shell, … (free-form, lower-case). */
  role: string | null
  linkedAt: string
  by: string
}

/**
 * A Claude session Borca started for this task in one of its own terminals
 * (docs/borca-terminals-pilot.md). Herdr tabs stay plain links (StoreHerdrLink): Borca never starts
 * or types into those. The id is "<task>-s<n>" and is never reused within the task.
 */
export type StoreSession = {
  id: string
  /** Always "borca" for now; a recorded backend never changes. */
  backend: 'borca'
  /** Machine the terminal runs on (the Borca host's machine name). */
  machine: string
  /** Terminal title "<task>-<bot>-<slug>-<role>", e.g. ZHY-241-mayou-brade-client. */
  title: string
  role: string
  /** The bot whose lane and ping route the session belongs to (the task owner at start). */
  bot: string
  cwd: string
  model: string | null
  /** claudeAccounts key the session was started under (a reference, never a credential). */
  account: string
  /** Idempotency key of the start request. */
  key: string
  /** Orca terminal handle, once the terminal exists. */
  terminal: string | null
  /** Claude's own session id, once a hook reported it (for resume). */
  claudeSessionId: string | null
  status: 'starting' | 'running' | 'closed' | 'failed'
  startedAt: string
  closedAt: string | null
  /** Why it closed or failed ("closed by bot:mayou", "terminal exited", an error). */
  closeReason: string | null
  by: string
  /** `--trust-folder`: the cwd Borca pre-trusted in the session account's Claude config. */
  folderTrust?: StoreFolderTrust | null
}

export type StoreFolderTrust = {
  folder: string
  account: string
  /** The Claude config file written (the account's, on the session's machine). */
  configFile: string
  /** granted / unchanged (already trusted) / missing-config / locked / unreadable. */
  outcome: string
  at: string
  by: string
}

/** Where an imported task came from; the import is idempotent by workspace + issue id. */
export type StoreTaskImport = {
  source: 'linear'
  workspace: string
  issueId: string
  /** The Linear key as it was in Linear ("ZHY-81"). */
  key: string
  url: string | null
  /** Linear state name and type at import time ("In Review", "started"). */
  linearState: string
  importedAt: string
  /** Task revision right after the last import; a higher revision means Borca-side changes. */
  importedRevision: number
  labels: string[]
}

export type StoreTask = {
  /** "ZHY-241": the project prefix and a number from the project's counter (or the Linear key). */
  id: string
  project: string
  ownerBot: string
  /** Imported without a known bot: shown in the lead bot's lane until Ben reassigns it. */
  unassigned: boolean
  title: string
  description: string
  state: StoreTaskState
  stage: StoreTaskStage
  pinned: boolean
  needsYou: StoreNeedsYou | null
  notes: StoreNote[]
  prs: StorePrLink[]
  /** Other keys that resolve to this task, e.g. an old Linear key that differs from the id. */
  aliases: string[]
  links: StoreHerdrLink[]
  /** Borca-managed sessions (absent in files written before Phase 3, which means none). */
  sessions?: StoreSession[]
  createdAt: string
  updatedAt: string
  closedAt: string | null
  closingSummary: string | null
  createdBy: string
  revision: number
  import: StoreTaskImport | null
}

/** tasks.json: the project's snapshot. events.jsonl holds every change in order. */
export type ProjectTaskFile = {
  schemaVersion: number
  project: string
  /** The next task number; only ever grows, so numbers are never reused. */
  nextNumber: number
  /** Sequence number of the newest event already folded into this snapshot. */
  lastEventSeq: number
  /** Idempotency key → task id, for task start --key. */
  idempotency: Record<string, string>
  /** "<workspace>:<issue id>" → task id, for the Linear import. */
  imports: Record<string, string>
  tasks: StoreTask[]
}

export type StoreEventType =
  | 'created'
  | 'updated'
  | 'closed'
  | 'cancelled'
  | 'reopened'
  | 'linked'
  | 'unlinked'
  | 'imported'
  | 'import-updated'
  | 'session-started'
  | 'session-updated'
  | 'session-closed'

/**
 * One line of events.jsonl. `after` is the whole task after the change, so replaying an event
 * newer than tasks.json needs no other state; `detail` is the short human-readable change.
 */
export type StoreEvent = {
  seq: number
  at: string
  actor: string
  project: string
  task: string
  type: StoreEventType
  revision: number
  detail: Record<string, unknown>
  after: StoreTask
  nextNumber: number
  idempotencyKey?: string
  importKey?: string
}

/** A project's registry.json: the project and its bots, maintained by Ben's setup. */
export type StoreRegistryBot = {
  id: string
  name: string
  /** "machine/space" entries (Herdr), lower-case machine. */
  spaces: { machine: string; space: string }[]
  herdrPrefix?: string
  /** Game names that identify this bot in issue titles (task-store-bot-aliases.ts). */
  aliases?: string[]
  /** Lane avatar (initials, #hex colour, bundled icon name or PNG data URI), validated on read. */
  avatar?: BotAvatarOverride
  /** Its Grok Bot id when `id` is a slug (metadata). */
  grokBotId?: string
}

export type StoreRegistry = {
  schemaVersion: number
  project: { id: string; name: string; prefix: string; leadBot: string }
  bots: StoreRegistryBot[]
}

/** Who is calling: a bot (scoped to its project; the lead bot sees the whole project) or Ben. */
export type StoreIdentity =
  | { kind: 'bot'; bot: string; project: string; lead: boolean }
  | { kind: 'admin' }

export function actorOf(identity: StoreIdentity): string {
  return identity.kind === 'admin' ? 'admin' : `bot:${identity.bot}`
}

/** Stable error codes shared by the store, the HTTP API and the CLI. */
export type StoreErrorCode =
  | 'invalid'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'revision-conflict'
  | 'invalid-state'
  | 'key-conflict'
  | 'unavailable'
  | 'too-large'
  | 'refused'
  | 'use-herdr'
  /** A session start may have left a terminal behind; do not fall back to Herdr. */
  | 'outcome-unknown'
  /** A satellite Borca could not reach the central store (docs/borca-rollout.md); CLI exit 11. */
  | 'central-unreachable'
  /** The session's terminal runs on another machine: run the command there; CLI exit 12. */
  | 'wrong-machine'

export class TaskStoreError extends Error {
  constructor(
    readonly code: StoreErrorCode,
    message: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(message)
    this.name = 'TaskStoreError'
  }
}

export function isTaskStoreError(value: unknown): value is TaskStoreError {
  return value instanceof TaskStoreError
}

/** HTTP status of each error code (also documented in docs/borca-task-store.md). */
export const STORE_ERROR_STATUS: Record<StoreErrorCode, number> = {
  invalid: 400,
  unauthorized: 401,
  forbidden: 403,
  'not-found': 404,
  'revision-conflict': 409,
  'invalid-state': 409,
  'key-conflict': 409,
  'too-large': 413,
  unavailable: 503,
  refused: 409,
  'use-herdr': 409,
  'outcome-unknown': 500,
  'central-unreachable': 503,
  'wrong-machine': 409
}

/** Size limits, in characters (UTF-16), checked before anything is written. */
export const STORE_LIMITS = {
  title: 300,
  description: 50_000,
  note: 20_000,
  summary: 20_000,
  needsYou: 5_000,
  url: 2_000,
  key: 128,
  notesPerTask: 2_000,
  prsPerTask: 50,
  linksPerTask: 32,
  aliasesPerTask: 20,
  sessionsPerTask: 50,
  sendText: 20_000
} as const
