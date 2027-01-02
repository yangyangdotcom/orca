import type {
  CreateLinearIssueForTaskArgs,
  CreateLinearIssueForTaskResult,
  HerdrInputResult,
  HerdrPermissionDecision,
  HerdrSendInputOptions,
  HerdrTabFocusResult,
  HerdrTabReadResult,
  ProjectClaudeAccountResult,
  ProjectClaudeAccountUpdate,
  TaskStage,
  TaskStagesLinearTeam,
  TaskStagesSnapshot,
  TaskStagesWorktreeRef
} from './task-stages-types'
import type {
  BorcaStoreActionResult,
  StoreAssignArgs,
  StoreCloseArgs,
  StoreCreateArgs
} from './sessions/borca-desktop-actions'
import type {
  BorcaStartOptions,
  BorcaStartSessionResult,
  StoreStartSessionArgs
} from './sessions/borca-desktop-start'

export const TASK_STAGES_IPC_CHANNELS = [
  'taskStages:snapshot',
  'taskStages:setOverride',
  'taskStages:setWorktrees',
  'taskStages:readHerdrTab',
  'taskStages:focusHerdrTab',
  'taskStages:sendHerdrInput',
  'taskStages:respondHerdrPermission',
  'taskStages:setProjectClaudeAccount',
  'taskStages:listLinearTeams',
  'taskStages:createLinearIssueForTask',
  'taskStages:storeCreateTask',
  'taskStages:storeCloseTask',
  'taskStages:storeAssignTask',
  'taskStages:borcaReadSession',
  'taskStages:borcaFocusSession',
  'taskStages:borcaSendSession',
  'taskStages:borcaStartOptions',
  'taskStages:borcaStartSession'
] as const
export const TASK_STAGES_CHANGED_CHANNEL = 'taskStages:changed'

/** Desktop only (window.api.taskStages). */
export type TaskStagesApi = {
  snapshot: () => Promise<TaskStagesSnapshot>
  setOverride: (cardKey: string, stage: TaskStage | null) => Promise<void>
  setWorktrees: (worktrees: TaskStagesWorktreeRef[]) => Promise<void>
  readHerdrTab: (terminal: string) => Promise<HerdrTabReadResult>
  focusHerdrTab: (terminal: string) => Promise<HerdrTabFocusResult>
  /** Types one line into a known Herdr tab and presses Enter (`hc send`, never --force). Local Herdr only. */
  sendHerdrInput: (
    terminal: string,
    text: string,
    options?: HerdrSendInputOptions
  ) => Promise<HerdrInputResult>
  /** Answers the permission dialog a known Herdr tab is showing (`hc keys`). Local Herdr only. */
  respondHerdrPermission: (
    terminal: string,
    decision: HerdrPermissionDecision
  ) => Promise<HerdrInputResult>
  /** Writes projectClaudeAccount in Borca's own task-stages.json only (never ~/.claude or a repo). */
  setProjectClaudeAccount: (
    update: ProjectClaudeAccountUpdate
  ) => Promise<ProjectClaudeAccountResult>
  /** Teams of every connected Linear workspace (Orca's Linear accounts); [] when none. */
  listLinearTeams: () => Promise<TaskStagesLinearTeam[]>
  /** Creates one ordinary Linear issue, then writes herdr.workItemLinks in task-stages.json only. */
  createLinearIssueForTask: (
    args: CreateLinearIssueForTaskArgs
  ) => Promise<CreateLinearIssueForTaskResult>
  /** Borca task store, as Ben (docs/borca-terminals-pilot.md): + New task, Mark done, Assign to bot. */
  storeCreateTask: (args: StoreCreateArgs) => Promise<BorcaStoreActionResult>
  storeCloseTask: (args: StoreCloseArgs) => Promise<BorcaStoreActionResult>
  storeAssignTask: (args: StoreAssignArgs) => Promise<BorcaStoreActionResult>
  /** Borca-managed session rows: last output, Jump to its Orca terminal, reply only if idle. */
  borcaReadSession: (sessionId: string) => Promise<HerdrTabReadResult>
  borcaFocusSession: (sessionId: string) => Promise<HerdrTabFocusResult>
  borcaSendSession: (sessionId: string, text: string) => Promise<HerdrInputResult>
  /** ▶ Start session: the project's folders (inside its roots here), models and account. */
  borcaStartOptions: (project: string) => Promise<BorcaStartOptions>
  /** ▶ Start session as Ben, through the same start path and policy as `session start`. */
  borcaStartSession: (args: StoreStartSessionArgs) => Promise<BorcaStartSessionResult>
  onChanged: (listener: (snapshot: TaskStagesSnapshot) => void) => () => void
}
