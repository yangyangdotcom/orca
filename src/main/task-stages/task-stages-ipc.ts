import { app } from 'electron'
import type { IpcHandleRegistrar } from '../ipc/lazy-ipc-group'
import {
  TASK_STAGES_CHANGED_CHANNEL,
  type TASK_STAGES_IPC_CHANNELS
} from '../../shared/task-stages/task-stages-api'
import {
  isTaskStage,
  type TaskStagesSnapshot,
  type TaskStagesWorktreeRef
} from '../../shared/task-stages/task-stages-types'
import { writeFileAtomically } from '../filesystem/atomic-file-publication'
import { broadcastToAllWindows } from '../host/full-window-broadcast-port'
import { ensureActiveOrcaProfile } from '../orca-profiles/profile-index-store'
import { mainProcessState } from '../startup/main-process-state'
import { TaskStagesService } from './task-stages-service'
import { TaskStagesLive } from './task-stages-live'
import { WebBoardController } from './web-board/web-board-controller'
import { TaskStoreController } from './task-store/task-store-controller'
import { taskStoreSyncInput, withTaskStore } from './task-store/task-store-sync'
import { createBorcaSessions, type BorcaSessions } from './sessions/borca-sessions-wiring'
import { agentHookServer } from '../agent-hooks/server/agent-hook-server'
import { registerBorcaDesktopHandlers } from './sessions/borca-desktop-ipc'
import { withSessionStart } from './sessions/borca-desktop-start'
import type { StoreBoardData } from '#shared/task-stages/task-store/task-store-board'
import { respondHerdrPermission, sendHerdrInput } from './herdr-input-actions'
import { isHerdrPermissionDecision, parseSendHerdrInputArgs } from './herdr-input-commands'
import { parseProjectClaudeAccountUpdate } from '../../shared/task-stages/task-stages-claude-account'
import { setProjectClaudeAccountInProfile } from './task-stages-claude-account-file'
import { parseCreateLinearIssueArgs } from '../../shared/task-stages/task-stages-linear-targets'
import { loadTaskStagesConfig, taskStagesConfigPath } from './task-stages-config'
import {
  createLinearIssueForTask,
  herdrTaskLookup,
  listLinearTeamsForTaskStages,
  orcaLinearClient
} from './task-stages-linear-create'

const MAX_KEY_LENGTH = 512
const MAX_WORKTREES = 2000
const MAX_TERMINAL_ID_LENGTH = 130

let service: TaskStagesService | null = null
let storeBoard: () => StoreBoardData | undefined = () => undefined
let borcaSessions: BorcaSessions | null = null
let borcaStore: TaskStoreController | null = null

function activeProfileDirectory(): string {
  return (
    mainProcessState.activeOrcaProfile?.profileDirectory ??
    ensureActiveOrcaProfile().profileDirectory
  )
}

function getService(): TaskStagesService {
  if (service) {
    return service
  }
  // Borca live board: the Herdr event stream and the phone board follow the service's config and
  // end with the app (docs/borca-live-board.md).
  const profileDir = activeProfileDirectory()
  const live = new TaskStagesLive({
    requestPoll: () => service?.requestLivePoll(),
    log: (message) => console.warn(message),
    web: new WebBoardController({
      profileDir,
      // The same read-only hc read path the desktop card uses.
      readTab: (terminal) => getService().readHerdrTab(terminal),
      log: (message) => console.warn(message)
    })
  })
  // Borca task store and the bots' task API (docs/borca-task-store.md): off unless configured.
  // Its board data joins every snapshot here, so the Herdr poll itself stays unchanged.
  let lastHerdr: TaskStagesSnapshot | null = null
  // Desktop only: where each project's sessions can start (▶ Start session).
  const boardData = (): StoreBoardData | undefined => {
    const data = taskStore.boardData()
    return withSessionStart(data, sessions.startBoard(data))
  }
  const publish = (snapshot: TaskStagesSnapshot): void => {
    const full = withTaskStore(snapshot, boardData())
    broadcastToAllWindows(TASK_STAGES_CHANGED_CHANNEL, full)
    live.onSnapshot(full)
  }
  // Borca-managed sessions (docs/borca-terminals-pilot.md): off unless sessions.enabled.
  const sessions = createBorcaSessions({
    taskStore: () => taskStore,
    republish: () => {
      if (lastHerdr) {
        publish(lastHerdr)
      }
    },
    log: (message) => console.warn(message),
    orca: { runtime: () => mainProcessState.core.runtime, agentRows: agentHookServer }
  })
  const taskStore = new TaskStoreController({
    profileDir,
    log: (message) => console.warn(message),
    onChange: () => {
      if (lastHerdr) {
        publish(lastHerdr)
      }
    },
    sessions: () => sessions.active(),
    sessionLive: (id) => sessions.runtime.live(id),
    // Satellite (docs/borca-rollout.md): report this machine's sessions, re-attach after a sync.
    localLive: () => sessions.runtime.trackedLive(),
    onSatelliteSynced: () => void sessions.runtime.sync()
  })
  borcaSessions = sessions
  borcaStore = taskStore
  storeBoard = boardData
  const created = new TaskStagesService({
    profileDir,
    broadcast: (snapshot) => {
      lastHerdr = snapshot
      publish(snapshot)
    },
    writeFile: (path, contents) => writeFileAtomically(path, contents),
    warn: (message) => console.warn(message),
    onLiveConfig: (config) => {
      live.onConfig(config)
      void taskStore
        .sync(taskStoreSyncInput(config, () => lastHerdr))
        .then(() => sessions.onConfig(config))
    }
  })
  service = created
  app.once('will-quit', () => {
    created.stop()
    void live.dispose()
    sessions.dispose()
    void taskStore.stop()
  })
  return created
}

/**
 * Borca: starts polling at launch when the phone board is on, so it works before (or without)
 * the Workspace board being opened. Does nothing when task-stages or webBoard is off.
 */
export async function startTaskStagesInBackground(): Promise<void> {
  const config = await loadTaskStagesConfig(activeProfileDirectory())
  if (config.enabled && (config.webBoard.enabled || config.taskStore.enabled)) {
    getService().start()
  }
}

const isShortString = (value: unknown, max = MAX_KEY_LENGTH): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= max

function parseWorktreeRefs(value: unknown): TaskStagesWorktreeRef[] {
  if (!Array.isArray(value)) {
    return []
  }
  return value
    .slice(0, MAX_WORKTREES)
    .filter(
      (w): w is TaskStagesWorktreeRef =>
        Boolean(w) &&
        isShortString(w.id) &&
        isShortString(w.path, 4096) &&
        typeof w.name === 'string' &&
        w.name.length <= MAX_KEY_LENGTH
    )
    .map((w) => ({ id: w.id, path: w.path, name: w.name }))
}

export function registerTaskStagesHandlers(
  ipc: IpcHandleRegistrar<(typeof TASK_STAGES_IPC_CHANNELS)[number]>
): void {
  // Borca desktop actions on store tasks and Borca sessions (Ben, acting as admin).
  registerBorcaDesktopHandlers(ipc, {
    store: () => {
      getService()
      return borcaStore?.store ?? null
    },
    sessions: () => borcaSessions?.active() ?? null,
    // ▶ Start session: the session records' store (a satellite's link too) and the policy.
    sessionStore: () => borcaStore?.sessionStore ?? null,
    sessionConfig: () => borcaSessions?.config() ?? null
  })
  ipc.handle('taskStages:snapshot', async () =>
    withTaskStore(await getService().getSnapshot(), storeBoard())
  )
  ipc.handle('taskStages:setOverride', async (_event, key: unknown, stage: unknown) => {
    if (!isShortString(key) || !(stage === null || isTaskStage(stage))) {
      throw new Error('invalid task-stage override')
    }
    await getService().setOverride(key, stage)
  })
  ipc.handle('taskStages:setWorktrees', async (_event, worktrees: unknown) => {
    await getService().setWorktrees(parseWorktreeRefs(worktrees))
  })
  ipc.handle('taskStages:readHerdrTab', (_event, terminal: unknown) =>
    isShortString(terminal, MAX_TERMINAL_ID_LENGTH)
      ? getService().readHerdrTab(terminal)
      : { ok: false, output: '', error: 'invalid terminal id' }
  )
  ipc.handle('taskStages:focusHerdrTab', (_event, terminal: unknown) =>
    isShortString(terminal, MAX_TERMINAL_ID_LENGTH)
      ? getService().focusHerdrTab(terminal)
      : { ok: false, error: 'invalid terminal id' }
  )
  ipc.handle(
    'taskStages:sendHerdrInput',
    (_event, terminal: unknown, text: unknown, options: unknown) => {
      const parsed = parseSendHerdrInputArgs(terminal, text, options)
      return 'error' in parsed
        ? { ok: false, error: parsed.error }
        : sendHerdrInput(getService().herdrInputDeps(), parsed.terminal, parsed.text, {
            submit: parsed.submit
          })
    }
  )
  ipc.handle('taskStages:respondHerdrPermission', (_event, terminal: unknown, decision: unknown) =>
    isShortString(terminal, MAX_TERMINAL_ID_LENGTH) && isHerdrPermissionDecision(decision)
      ? respondHerdrPermission(getService().herdrInputDeps(), terminal, decision)
      : { ok: false, error: 'invalid permission response' }
  )
  ipc.handle('taskStages:setProjectClaudeAccount', async (_event, update: unknown) => {
    const parsed = parseProjectClaudeAccountUpdate(update)
    if (!parsed) {
      return { ok: false, error: 'invalid Claude account change' }
    }
    // Writes only Borca's own task-stages.json, in the active profile folder.
    const result = await setProjectClaudeAccountInProfile(
      activeProfileDirectory(),
      parsed,
      (path, contents) => writeFileAtomically(path, contents)
    )
    if (result.ok) {
      await getService().configChanged()
    }
    return result
  })
  ipc.handle('taskStages:listLinearTeams', () =>
    listLinearTeamsForTaskStages(orcaLinearClient, (message) => console.warn(message))
  )
  ipc.handle('taskStages:createLinearIssueForTask', async (_event, args: unknown) => {
    const parsed = parseCreateLinearIssueArgs(args)
    if ('error' in parsed) {
      return { ok: false, code: 'invalid', error: parsed.error }
    }
    // Creates one Linear issue; the only local write is herdr.workItemLinks in task-stages.json.
    return createLinearIssueForTask(
      {
        linear: orcaLinearClient,
        lookup: herdrTaskLookup(() => getService().current()),
        configPath: taskStagesConfigPath(activeProfileDirectory()),
        writeFile: (path, contents) => writeFileAtomically(path, contents),
        refresh: () => getService().configChanged(),
        warn: (message) => console.warn(message)
      },
      parsed
    )
  })
}
