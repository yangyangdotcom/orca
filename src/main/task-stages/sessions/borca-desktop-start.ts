import { readdir } from 'node:fs/promises'
import { errorMessage } from '#shared/errors/error-message'
import {
  checkSessionCwd,
  checkSessionMachine,
  resolveSessionAccount,
  splitRootPattern
} from '#shared/task-stages/sessions/borca-session-policy'
import {
  startBoardOf,
  startErrorKind,
  type BorcaStartBoard,
  type BorcaStartFolder,
  type BorcaStartOptions,
  type BorcaStartSessionResult,
  type StoreStartSessionArgs
} from '#shared/task-stages/sessions/borca-desktop-start'
import { botIdentity } from '#shared/task-stages/task-store/task-store-registry'
import type { StoreBoardData } from '#shared/task-stages/task-store/task-store-board'
import {
  isTaskStoreError,
  type StoreIdentity,
  type StoreTask
} from '#shared/task-stages/task-store/task-store-types'
import type { TaskStagesConfig } from '../task-stages-config'
import type { TaskStore } from '../task-store/task-store'
import { backendForBot } from './borca-sessions-config'
import { resolveRealRoots } from './borca-session-start'
import { checkTrustFolder } from './borca-session-trust'
import { DEFAULT_FS } from './borca-session-errors'
import type { BorcaSessionRuntime } from './borca-session-runtime'
import type { SessionRuntimeConfig, SessionStorePort } from './borca-session-types'
import { DEFAULT_ACCOUNT_PROBE } from './borca-session-account'

/**
 * "▶ Start session" on the desktop board (docs/borca-terminals-pilot.md, "Desktop buttons"): Ben
 * starts his own Claude session for a bot's task. It goes through the runtime's `start`, the same
 * path and policy as `borca-task session start` (machine, folder inside the roots, the project's
 * Claude account, model, --trust-folder rules), so it is recorded as `<task>-s<n>` and shows on
 * both boards with Jump / Reply / Close. On the central store it acts as admin; on a satellite it
 * acts for the lane's bot (the central store reserves for bots only), and a new task is made by
 * the central store through the machine token. Either way Ben is recorded as `admin@<machine>`
 * (the task, the session and their events), so the record says he started it from that
 * machine's desktop board; plain `admin` stays his admin token. Nothing here creates a folder,
 * repo or worktree.
 */

const ADMIN: StoreIdentity = { kind: 'admin' }
/** The folder list shows at most this many folders. */
export const MAX_START_FOLDERS = 400

export type FolderFs = {
  realpath: (path: string) => Promise<string>
  isDirectory: (path: string) => Promise<boolean>
  /** Names in a folder; [] when it cannot be read. */
  readdir: (path: string) => Promise<string[]>
}

export const DEFAULT_FOLDER_FS: FolderFs = {
  ...DEFAULT_FS,
  readdir: async (path) => {
    try {
      return await readdir(path)
    } catch {
      return []
    }
  }
}

export type DesktopStartDeps = {
  sessions: () => BorcaSessionRuntime | null
  /** The local task store (central or standalone); null on a satellite. */
  store: () => TaskStore | null
  /** Where session records go (the local store, or the satellite's link to the central store). */
  sessionStore: () => SessionStorePort | null
  config: () => SessionRuntimeConfig
  fs?: FolderFs
  homeDir?: () => string
}

const isWindowsPath = (path: string): boolean => /^[A-Za-z]:|\\/.test(path)

function joinPath(parent: string, name: string): string {
  return `${parent.replace(/[\\/]+$/, '')}/${name}`
}

/** Candidate folders of one root: a `name*` root's matching folders, a folder root and its children. */
async function rootCandidates(fs: FolderFs, root: string): Promise<string[]> {
  const pattern = splitRootPattern(root)
  const parent = pattern ? pattern.parent : root
  const fold = isWindowsPath(root)
  const names = (await fs.readdir(parent)).filter((name) => {
    if (name.startsWith('.')) {
      return false
    }
    if (!pattern) {
      return true
    }
    return fold
      ? name.toLowerCase().startsWith(pattern.prefix.toLowerCase())
      : name.startsWith(pattern.prefix)
  })
  return [...(pattern ? [] : [root]), ...names.map((name) => joinPath(parent, name))]
}

/**
 * The existing folders a session of `project` may start in on this machine: each `name*` root's
 * matching folders and each folder root with its direct subfolders, kept only when the same cwd
 * check as a start passes on the real path. `trustable` says whether --trust-folder may trust it.
 */
export async function listStartFolders(args: {
  project: string
  roots: readonly string[]
  machine: string
  fs: FolderFs
  home: string
}): Promise<BorcaStartFolder[]> {
  const { project, roots, machine, fs, home } = args
  const realRoots = await resolveRealRoots(fs, roots)
  // Only the roots matter to the cwd check.
  const policy = {
    machines: [machine],
    roots: { [machine]: [...roots] },
    claudeAccount: null,
    allowedAccounts: [],
    models: []
  }
  const seen = new Map<string, BorcaStartFolder>()
  for (const root of roots) {
    for (const candidate of await rootCandidates(fs, root)) {
      if (seen.size >= MAX_START_FOLDERS) {
        break
      }
      let real: string
      try {
        real = await fs.realpath(candidate)
      } catch {
        continue
      }
      const key = isWindowsPath(real) ? real.toLowerCase() : real
      if (seen.has(key) || !(await fs.isDirectory(real))) {
        continue
      }
      if (checkSessionCwd(project, policy, machine, real, realRoots)) {
        continue
      }
      const trustable =
        checkTrustFolder({ project, machine, realCwd: real, realRoots }, home) === null
      seen.set(key, { path: real, trustable })
    }
  }
  return [...seen.values()].sort((a, b) => a.path.localeCompare(b.path))
}

const localMachine = (config: SessionRuntimeConfig): string | null =>
  config.sessions.machine ?? config.localMachine

/** How a desktop-board action of Ben's is recorded: `admin@<this machine>`. */
export const benActor = (config: SessionRuntimeConfig): string =>
  `admin@${localMachine(config) ?? 'this-machine'}`

/** The form's lists when it opens: folders, models and the account of the project here. */
export async function desktopStartOptions(
  deps: DesktopStartDeps,
  project: unknown
): Promise<BorcaStartOptions> {
  if (typeof project !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,31}$/.test(project)) {
    return { ok: false, error: 'invalid project' }
  }
  if (!deps.sessions()) {
    return { ok: false, error: 'Borca sessions are off (task-stages.json sessions.enabled)' }
  }
  const config = deps.config()
  const policy = config.sessions.projects[project]
  if (!policy) {
    return {
      ok: false,
      error: `project ${project} has no session policy on this machine (sessions.projects.${project})`
    }
  }
  const machine = localMachine(config)
  const refusal = checkSessionMachine(project, policy, machine)
  if (refusal || !machine) {
    return { ok: false, error: refusal?.message ?? 'this machine has no name' }
  }
  const account = resolveSessionAccount(project, policy, config.claudeAccounts)
  const folders = await listStartFolders({
    project,
    roots: policy.roots[machine] ?? [],
    machine,
    fs: deps.fs ?? DEFAULT_FOLDER_FS,
    home: (deps.homeDir ?? DEFAULT_ACCOUNT_PROBE.homeDir)()
  })
  return {
    ok: true,
    machine,
    folders,
    models: [...policy.models],
    // A refused account still shows the form: the start then answers account-refused.
    account: 'ok' in account ? (policy.claudeAccount ?? 'none') : account.key
  }
}

function failed(
  kind: Extract<BorcaStartSessionResult, { ok: false }>['kind'],
  error: string,
  createdTask?: string
): BorcaStartSessionResult {
  return {
    ok: false,
    kind,
    error: error.slice(0, 600),
    ...(createdTask ? { createdTask } : {}),
    // Only a key a failed record already holds needs a new one; a same-key retry is always safe.
    keepKey: kind !== 'failed-before'
  }
}

/** Starts Ben's session; `args` was checked by parseStoreStartSessionArgs. */
export async function startFromDesktop(
  deps: DesktopStartDeps,
  args: StoreStartSessionArgs
): Promise<BorcaStartSessionResult> {
  const runtime = deps.sessions()
  const sessionStore = deps.sessionStore()
  if (!runtime || !sessionStore) {
    return failed('sessions-off', 'Borca sessions are off (task-stages.json sessions.enabled)')
  }
  const config = deps.config()
  const local = deps.store()
  // Ben at this machine's desktop board, on both kinds of board: plain `admin` stays Ben's
  // admin token (CLI, task API), so the record says where he started it.
  const actor = benActor(config)
  let identity: StoreIdentity = ADMIN
  if (!local) {
    // Satellite: the central store reserves for bots only and checks the actor's machine.
    const registry = sessionStore.registryOf(args.project)
    const bot = registry ? botIdentity(registry, args.bot) : null
    if (!bot) {
      return failed('invalid', `@${args.bot} is not a bot of project ${args.project}`)
    }
    identity = bot
  }
  let taskId: string
  let createdTask: string | undefined
  try {
    if ('newTitle' in args.task) {
      const input = {
        key: args.task.key,
        title: args.task.newTitle,
        ownerBot: args.bot,
        project: args.project
      }
      let made: { task: StoreTask; created: boolean }
      if (local) {
        made = await local.create(
          ADMIN,
          { ...input, description: '', stage: 'plan', pinned: false },
          { actor }
        )
      } else if (sessionStore.createTaskForBen) {
        // The central store makes it (the only writer and id maker), through the machine token.
        made = await sessionStore.createTaskForBen(input)
      } else {
        return failed('invalid', 'this board cannot create tasks; pick an existing task')
      }
      taskId = made.task.id
      createdTask = made.created ? made.task.id : undefined
    } else {
      taskId = args.task.id
      if (local) {
        const task = local.get(ADMIN, taskId)
        if (task.project !== args.project || task.ownerBot !== args.bot) {
          return failed('invalid', `${taskId} is not a task of @${args.bot} in ${args.project}`)
        }
      }
    }
  } catch (error) {
    return failed(
      isTaskStoreError(error) ? startErrorKind(error.code, error.extra.reason) : 'other',
      errorMessage(error)
    )
  }
  try {
    const started = await runtime.start(identity, taskId, {
      key: args.key,
      role: args.role,
      cwd: args.cwd,
      model: args.model,
      prompt: null,
      slug: null,
      machine: null,
      backend: null,
      trustFolder: args.trustFolder,
      actor
    })
    const session = started.session
    if (started.reused && (session.status === 'failed' || session.status === 'closed')) {
      return failed(
        'failed-before',
        `${session.id} was already started with this key and is ${session.status}${session.closeReason ? ` (${session.closeReason})` : ''}; press Start again to use a new key`,
        createdTask
      )
    }
    let focused = false
    try {
      focused = await runtime.focus(ADMIN, session.id)
    } catch {
      focused = false
    }
    return {
      ok: true,
      task: taskId,
      session: session.id,
      title: session.title,
      reused: started.reused,
      focused,
      ...(started.warning ? { warning: started.warning } : {})
    }
  } catch (error) {
    const kind = isTaskStoreError(error) ? startErrorKind(error.code, error.extra.reason) : 'other'
    return failed(kind, errorMessage(error), createdTask)
  }
}

/**
 * Where each store project's sessions can start, for the board (undefined while sessions are
 * off, so the button is not shown). The central store also knows its satellites' projects, so a
 * MacBook project shows "Start it from the MacBook's Borca" on DR4BFHS.
 */
export function sessionStartBoard(
  config: TaskStagesConfig | null,
  runtime: SessionRuntimeConfig,
  data: StoreBoardData | undefined
): BorcaStartBoard | undefined {
  if (!config || !data || !runtime.enabled || !runtime.sessions.enabled) {
    return undefined
  }
  return startBoardOf({
    machine: localMachine(runtime),
    satellite: Boolean(data.mirror),
    policies: runtime.sessions.projects,
    satellites: config.taskStore.satellites,
    backendOf: (bot) => backendForBot(runtime.sessions, bot),
    projects: data.projects
      .filter((p) => p.status === 'ok')
      .map((p) => ({ project: p.project, bots: p.bots ?? [] }))
  })
}

/** The board data with the Start session info (task-stages-ipc.ts publishes this). */
export function withSessionStart(
  data: StoreBoardData | undefined,
  board: BorcaStartBoard | undefined
): StoreBoardData | undefined {
  return data && board ? { ...data, sessionStart: board } : data
}
