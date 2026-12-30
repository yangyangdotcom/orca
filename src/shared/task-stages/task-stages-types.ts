export type TaskStage = 'plan' | 'build' | 'review' | 'needs-you' | 'done'
export const TASK_STAGES: readonly TaskStage[] = ['plan', 'build', 'review', 'needs-you', 'done']

export type TaskRole = 'plan' | 'build' | 'review'
export type ChecklistStepState = 'todo' | 'in-progress' | 'done'
export type ChecklistStep = { label: string; state: ChecklistStepState }
export type SessionRole = TaskRole
export type SessionState = 'working' | 'permission' | 'idle' | 'done' | 'exited' | 'unknown'

export type TaskStageSession = {
  /** Orca pane key or Herdr terminal id. */
  id: string
  /** Tab name. */
  name: string
  role: TaskRole
  state: SessionState
  lastActivityAt: number | null
  lastMessage?: string
}

export type TaskStageTaskSnapshot = {
  /** "<game>/<task>" for Herdr ("<machine>:" prefixed off this computer), or the worktree id for Orca-only cards. */
  key: string
  game: string
  /** Herdr machine of a Herdr task; null = this computer, absent for Orca-only cards. */
  machine?: string | null
  task: string
  worktreePath: string | null
  /** Orca worktree this task was matched to by path, if any. */
  worktreeId?: string | null
  source?: 'herdr' | 'orca'
  sessions: TaskStageSession[]
  checklist: ChecklistStep[] | null
  checklistSource: 'file' | 'agent-todos' | null
  openDecisionForBen: boolean
  prMerged: boolean
  hostOnline: boolean
}

export type TaskStagesSnapshot = {
  enabled: boolean
  generatedAt: number
  stallMinutes: number
  stageIds: Record<TaskStage, string>
  tasks: TaskStageTaskSnapshot[]
  overrides: Record<string, TaskStage>
  /** Regular-expression sources for approval requests; empty uses the engine defaults. */
  approvalPhrases?: string[]
  /** Tab-name suffixes per role, so Orca tabs are classified like Herdr tabs. */
  roles?: { plan: string[]; review: string[]; build: string[] }
  /** herdr.workItemLinks: Tasks-tab work item → Herdr task, for the Tasks-tab matcher. */
  workItemLinks?: Record<string, string>
}

/** A board worktree the renderer asks main to read checklists for. */
export type TaskStagesWorktreeRef = { id: string; path: string; name: string }

export type TaskFlag = { kind: 'permission' | 'stalled' | 'offline'; minutes?: number } | null

export function isTaskStage(value: unknown): value is TaskStage {
  return typeof value === 'string' && (TASK_STAGES as readonly string[]).includes(value)
}

/** One Herdr tab on a card: enough to show live state and address the terminal for read/jump. */
export type HerdrTabSummary = {
  /** Real Herdr terminal id, machine-qualified for remote machines (e.g. mac-mini/t6). */
  terminal: string
  tab: string
  role: SessionRole
  state: SessionState
  lastMessage?: string
}

export type HerdrTabReadResult = { ok: boolean; output: string; error?: string }
export type HerdrTabFocusResult = { ok: boolean; error?: string }

/** Claude Code permission answers from a Herdr card: Yes, Yes for this session, or Esc (No). */
export type HerdrPermissionDecision = 'allow' | 'allow-session' | 'deny'
/** hc send always presses Enter after pasting; submit: false is refused. */
export type HerdrSendInputOptions = { submit?: boolean }
export type HerdrInputResult = { ok: boolean; error?: string }
