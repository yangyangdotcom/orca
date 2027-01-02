import type { TaskStagesBots } from './task-stages-bots'
import type { StoreBoardData } from './task-store/task-store-board'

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
  /** Herdr `status.msg`: what the agent is doing right now (live board). */
  activity?: string
  /** Herdr `status_ms`: when the terminal entered its current state (epoch ms). */
  stateSince?: number
  /** Herdr `turn`: turns the agent has taken so far. */
  turns?: number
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
  /** Read-only git state of the task's local repo/worktree (main, task-stages-git-link.ts). */
  repo?: TaskStageRepoStatus | null
  /** GitHub PR matched in the renderer from data Orca already has; main never sets it. */
  pr?: TaskStagePrLink | null
}

/** How the repo/worktree of a Herdr task was found. */
export type TaskStageRepoSource = 'config' | 'worktree' | 'cwd' | 'folder'

export type TaskStageRepoStatus = {
  path: string
  /** Current branch; null when HEAD is detached. */
  branch: string | null
  /** Lines of `git status --porcelain` (changed, staged and untracked entries). */
  dirty: number
  /** Staged plus unstaged `git diff --shortstat` totals. */
  insertions: number
  deletions: number
  /** Commits ahead of / behind the upstream; null when no upstream is configured. */
  ahead: number | null
  behind: number | null
  source: TaskStageRepoSource
}

export type TaskStagePrState = 'open' | 'draft' | 'merged' | 'closed'
export type TaskStagePrChecks = 'passing' | 'failing' | 'pending' | null

export type TaskStagePrLink = {
  number: number
  title: string
  url: string
  state: TaskStagePrState
  checks: TaskStagePrChecks
  branch?: string
  /** ISO time GitHub last updated the PR, for picking the newest of several matches. */
  updatedAt?: string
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
  /** task-stages.json claudeAccounts / projectClaudeAccount, for the card's account picker. */
  claudeAccounts?: Record<string, { label: string; configDir: string }>
  projectClaudeAccount?: Record<string, string>
  /** herdr.linearTargets: Herdr space → default Linear team for "+ Linear issue". */
  linearTargets?: Record<string, TaskStagesLinearTarget>
  /** task-stages.json "board": display-only Workspace board options (board-hide-finished-model.ts). */
  board?: TaskStagesBoardOptions
  /** Borca Bots view: bot registry and this computer's Herdr machine (task-stages-bots.ts). */
  bots?: TaskStagesBots
  /** Borca task store (docs/borca-task-store.md); absent while taskStore.enabled is off. */
  taskStore?: StoreBoardData
}

/**
 * task-stages.json "board". hideFinishedAfterHours: hide a card whose terminals are all idle/done/
 * exited once its newest activity is this many hours old; 0 turns only that idle rule off (Done
 * cards still hide by default). Display-only: hidden cards are never closed or restaged.
 */
export type TaskStagesBoardOptions = { hideFinishedAfterHours: number }
export const DEFAULT_HIDE_FINISHED_AFTER_HOURS = 24

/** herdr.linearTargets entry: the team a space's new Linear issues default to. */
export type TaskStagesLinearTarget = { workspaceId?: string; teamKey: string }

/** A Linear team from any connected workspace, for the card's team picker. */
export type TaskStagesLinearTeam = {
  workspaceId: string
  workspaceName: string
  teamId: string
  teamKey: string
  teamName: string
}

/** Create one ordinary Linear issue and link it to a Herdr task in herdr.workItemLinks. */
export type CreateLinearIssueForTaskArgs = {
  /** Herdr card key, written verbatim as the workItemLinks value. */
  taskKey: string
  space: string
  title: string
  description?: string
  workspaceId: string
  teamId: string
}

export type CreateLinearIssueForTaskResult =
  | { ok: true; identifier: string; url: string; title: string }
  | {
      ok: false
      error: string
      /** already-linked: nothing was created; link-failed: the issue exists but is not linked. */
      code?: 'invalid' | 'disabled' | 'already-linked' | 'busy' | 'linear-failed' | 'link-failed'
      /** The issue that exists (already linked, or created but not linked); never create another. */
      identifier?: string
      url?: string
    }

/** A Claude account picker change: set (or with account null, remove) `key`, after dropping `clear`. */
export type ProjectClaudeAccountUpdate = { key: string; account: string | null; clear?: string[] }
export type ProjectClaudeAccountResult = { ok: boolean; error?: string }

/** A board worktree the renderer asks main to read checklists for. */
export type TaskStagesWorktreeRef = { id: string; path: string; name: string }

export type TaskFlag = {
  kind: 'permission' | 'stalled' | 'offline'
  minutes?: number
  /**
   * Borca: every prompt behind this `permission` flag is Claude's "Trust this folder?" dialog
   * (docs/borca-rollout.md, "Trust prompt"), so the badge reads "Trust folder?".
   */
  trust?: true
} | null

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
  /** Live board extras copied from TaskStageSession (Herdr only). */
  activity?: string
  stateSince?: number
  turns?: number
  /** Borca-managed session row (docs/borca-terminals-pilot.md); absent = a Herdr tab. */
  borca?: { session: string; state: string; machine?: string }
}

export type HerdrTabReadResult = { ok: boolean; output: string; error?: string }
export type HerdrTabFocusResult = { ok: boolean; error?: string }

/** Claude Code permission answers from a Herdr card: Yes, Yes for this session, or Esc (No). */
export type HerdrPermissionDecision = 'allow' | 'allow-session' | 'deny'
/** hc send always presses Enter after pasting; submit: false is refused. */
export type HerdrSendInputOptions = { submit?: boolean }
export type HerdrInputResult = { ok: boolean; error?: string }
