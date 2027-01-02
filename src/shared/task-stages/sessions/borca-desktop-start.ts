import { asPlainRecord } from '../../validation/plain-record'

/**
 * "▶ Start session" on the Borca desktop board (docs/borca-terminals-pilot.md, "Desktop buttons"):
 * Ben opens his own Claude session for a bot's task, through the same start path and policy as
 * `borca-task session start`. Pure: the shapes main and the renderer share, the argument check,
 * and where a project's sessions can start (this machine, another machine, nowhere).
 */

/** One project as the Start session button sees it on this machine. */
export type BorcaStartProject =
  /** Sessions of this project start here; `herdrBots` keep Herdr (sessions.bots). */
  | { status: 'here'; models: string[]; herdrBots: string[] }
  /** This machine may not start them; they start on these machines' Borca. */
  | { status: 'elsewhere'; machines: string[] }
  /** No session policy for the project on this machine and no other machine known. */
  | { status: 'no-policy' }

/** Present in the board data only while sessions are on (sessions.enabled and the task store). */
export type BorcaStartBoard = {
  machine: string | null
  /** This Borca is a satellite: tasks are created on the central store, not here. */
  satellite: boolean
  projects: Record<string, BorcaStartProject>
}

export type BorcaStartBoardInput = {
  machine: string | null
  satellite: boolean
  /** sessions.projects of this machine's task-stages.json. */
  policies: Readonly<Record<string, { machines: readonly string[]; models: readonly string[] }>>
  /** Central only: taskStore.satellites (machine → projects it serves). */
  satellites: Readonly<Record<string, { projects: readonly string[] }>>
  /** Backend of each bot's new sessions (sessions.bots / defaultBackend). */
  backendOf: (bot: string) => 'borca' | 'herdr'
  /** The store projects on the board with their registry bots. */
  projects: readonly { project: string; bots: readonly string[] }[]
}

export function startBoardOf(input: BorcaStartBoardInput): BorcaStartBoard {
  const projects: Record<string, BorcaStartProject> = {}
  for (const { project, bots } of input.projects) {
    const policy = input.policies[project]
    if (policy && input.machine && policy.machines.includes(input.machine)) {
      projects[project] = {
        status: 'here',
        models: [...policy.models],
        herdrBots: bots.filter((b) => input.backendOf(b) === 'herdr')
      }
      continue
    }
    const elsewhere = new Set<string>((policy?.machines ?? []).filter((m) => m !== input.machine))
    for (const [machine, satellite] of Object.entries(input.satellites)) {
      if (satellite.projects.includes(project) && machine !== input.machine) {
        elsewhere.add(machine)
      }
    }
    projects[project] =
      elsewhere.size > 0
        ? { status: 'elsewhere', machines: [...elsewhere].sort() }
        : { status: 'no-policy' }
  }
  return { machine: input.machine, satellite: input.satellite, projects }
}

/** "macbook" → "MacBook", "desktop" → "DR4BFHS": the names Ben uses for the machines. */
export function machineLabel(machine: string): string {
  switch (machine) {
    case 'macbook':
      return 'MacBook'
    case 'desktop':
      return 'DR4BFHS'
    default:
      return machine
  }
}

/** What the button shows for one bot's lane or card; null = not shown (sessions off). */
export type StartButtonState =
  | { kind: 'enabled'; models: string[] }
  | { kind: 'elsewhere'; machines: string[] }
  | { kind: 'herdr' }
  | { kind: 'no-policy' }

export function startButtonState(
  board: BorcaStartBoard | undefined,
  project: string,
  bot: string
): StartButtonState | null {
  if (!board) {
    return null
  }
  const p = board.projects[project]
  if (!p) {
    return null
  }
  if (p.status === 'elsewhere') {
    return { kind: 'elsewhere', machines: p.machines }
  }
  if (p.status === 'no-policy') {
    return { kind: 'no-policy' }
  }
  return p.herdrBots.includes(bot) ? { kind: 'herdr' } : { kind: 'enabled', models: p.models }
}

// ─── Start options (when the form opens) ─────────────────────────────────────

/** An existing folder inside the project's roots on this machine (real path). */
export type BorcaStartFolder = {
  path: string
  /** "Trust this folder" is allowed here: strictly inside a root, not a home folder. */
  trustable: boolean
}

export type BorcaStartOptions =
  | {
      ok: true
      machine: string
      folders: BorcaStartFolder[]
      models: string[]
      /** claudeAccounts key the session runs under (shown, never chosen). */
      account: string
    }
  | { ok: false; error: string }

// ─── Start ───────────────────────────────────────────────────────────────────

export type StoreStartSessionArgs = {
  project: string
  /** The lane's bot (or the card's task owner): the session is started on its behalf. */
  bot: string
  /** An existing open task, or a new task with this title (created as Ben, owned by `bot`). */
  task: { id: string } | { newTitle: string; key: string }
  cwd: string
  model: string | null
  role: string
  trustFolder: boolean
  /** Idempotency key of the start (`ben-desktop-<uuid>`): the same key never starts twice. */
  key: string
}

/** Why a start did not happen, in the words the form shows (docs/borca-rollout.md exit codes). */
export type BorcaStartErrorKind =
  | 'account-refused'
  | 'cwd-not-allowed'
  | 'trust-not-allowed'
  | 'machine-not-allowed'
  | 'model-not-allowed'
  | 'no-policy'
  | 'central-unreachable'
  | 'sessions-off'
  | 'use-herdr'
  | 'outcome-unknown'
  | 'failed-before'
  | 'invalid'
  | 'other'

export type BorcaStartSessionResult =
  | {
      ok: true
      task: string
      session: string
      title: string
      reused: boolean
      /** The new terminal tab was revealed (Jump). */
      focused: boolean
      warning?: string
    }
  | {
      ok: false
      kind: BorcaStartErrorKind
      error: string
      /** Set when a new task was created but its session did not start. */
      createdTask?: string
      /** The form keeps the same key for a retry (true when the outcome is unknown). */
      keepKey: boolean
    }

const PROJECT = /^[a-z0-9][a-z0-9_-]{0,31}$/
const BOT = /^[a-z0-9][a-z0-9_.-]{0,63}$/
const TASK = /^[A-Za-z][A-Za-z0-9]{1,9}-\d{1,7}$/
/** The desktop's keys: `ben-desktop-` and a UUID (the task API accepts any KEY-shaped key). */
export const DESKTOP_KEY = /^ben-desktop-[0-9a-f-]{8,64}$/
export const START_ROLE = /^[a-z][a-z0-9-]{0,31}$/
const MODEL = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/

export function parseStoreStartSessionArgs(
  value: unknown
): StoreStartSessionArgs | { error: string } {
  const raw = asPlainRecord(value)
  if (!raw || typeof raw.project !== 'string' || !PROJECT.test(raw.project)) {
    return { error: 'invalid project' }
  }
  if (typeof raw.bot !== 'string' || !BOT.test(raw.bot)) {
    return { error: 'invalid bot' }
  }
  const task = asPlainRecord(raw.task)
  let parsedTask: StoreStartSessionArgs['task']
  if (task && typeof task.id === 'string') {
    if (!TASK.test(task.id)) {
      return { error: 'invalid task id' }
    }
    parsedTask = { id: task.id }
  } else if (task && typeof task.newTitle === 'string') {
    const title = task.newTitle.trim()
    if (title === '' || title.length > 300 || /[\r\n]/.test(title)) {
      return { error: 'give the new task a one-line title (at most 300 characters)' }
    }
    if (typeof task.key !== 'string' || !DESKTOP_KEY.test(task.key)) {
      return { error: 'invalid task key' }
    }
    parsedTask = { newTitle: title, key: task.key }
  } else {
    return { error: 'pick a task or give a new task a title' }
  }
  if (typeof raw.cwd !== 'string' || raw.cwd.trim() === '' || raw.cwd.length > 1024) {
    return { error: 'pick a folder' }
  }
  const model = raw.model === null || raw.model === undefined || raw.model === '' ? null : raw.model
  if (model !== null && (typeof model !== 'string' || !MODEL.test(model))) {
    return { error: 'invalid model' }
  }
  if (typeof raw.role !== 'string' || !START_ROLE.test(raw.role)) {
    return { error: 'role must be lower-case letters, digits or -, e.g. ben, client, review' }
  }
  if (typeof raw.key !== 'string' || !DESKTOP_KEY.test(raw.key)) {
    return { error: 'invalid key' }
  }
  return {
    project: raw.project,
    bot: raw.bot,
    task: parsedTask,
    cwd: raw.cwd,
    model,
    role: raw.role,
    trustFolder: raw.trustFolder === true,
    key: raw.key
  }
}

/**
 * A store or runtime error (code, reason) as the form's kind. Exit codes as the CLI's:
 * 5 refused by policy, 6 unavailable, 8 Herdr, 10 outcome unknown, 11 central unreachable.
 */
export function startErrorKind(code: string, reason: unknown): BorcaStartErrorKind {
  if (code === 'forbidden' && typeof reason === 'string') {
    switch (reason) {
      case 'account-refused':
      case 'cwd-not-allowed':
      case 'trust-not-allowed':
      case 'machine-not-allowed':
      case 'model-not-allowed':
      case 'no-policy':
        return reason
    }
  }
  switch (code) {
    case 'central-unreachable':
      return 'central-unreachable'
    case 'unavailable':
      return 'sessions-off'
    case 'use-herdr':
      return 'use-herdr'
    case 'outcome-unknown':
      return 'outcome-unknown'
    case 'invalid':
      return 'invalid'
    default:
      return 'other'
  }
}
