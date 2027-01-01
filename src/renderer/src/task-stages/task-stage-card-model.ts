import type { WorkspaceStatusDefinition } from '../../../shared/worktree/types'
import type { StoreBoardTask } from '#shared/task-stages/task-store/task-store-board'
import type { AgentStatusEntry } from '../../../shared/agent-status/contracts/agent-status-types'
import {
  DEFAULT_APPROVAL_PATTERNS,
  decideTaskFlag,
  decideTaskStage
} from '../../../shared/task-stages/task-stages-engine'
import {
  DEFAULT_ROLE_SUFFIXES,
  roleOfTabName,
  type RoleSuffixes
} from '../../../shared/task-stages/task-stages-roles'
import {
  TASK_STAGES,
  type ChecklistStep,
  type HerdrTabSummary,
  type SessionState,
  type TaskFlag,
  type TaskStage,
  type TaskStagePrLink,
  type TaskStageRepoStatus,
  type TaskStageSession,
  type TaskStageTaskSnapshot
} from '../../../shared/task-stages/task-stages-types'

export type ResolvedStageIds = Record<TaskStage, string | null>

const STAGE_LABELS: Record<TaskStage, readonly string[]> = {
  plan: ['plan'],
  build: ['build'],
  review: ['review'],
  'needs-you': ['needs you', 'needs-you'],
  done: ['done']
}

/** Configured id if that status exists; else the status labelled with the stage name; else null (never written). */
export function resolveStageStatusIds(
  stageIds: Record<TaskStage, string>,
  statuses: readonly WorkspaceStatusDefinition[]
): ResolvedStageIds {
  const ids = new Set(statuses.map((s) => s.id))
  const out = {} as ResolvedStageIds
  for (const stage of TASK_STAGES) {
    const configured = stageIds[stage]
    if (ids.has(configured)) {
      out[stage] = configured
      continue
    }
    const byLabel = statuses.find((s) => STAGE_LABELS[stage].includes(s.label.trim().toLowerCase()))
    out[stage] = byLabel?.id ?? null
  }
  return out
}

export function stageOfStatusId(statusId: string, resolved: ResolvedStageIds): TaskStage | null {
  return TASK_STAGES.find((stage) => resolved[stage] === statusId) ?? null
}

export function sessionStateOfAgentStatus(state: AgentStatusEntry['state']): SessionState {
  switch (state) {
    case 'working':
      return 'working'
    case 'blocked':
    case 'waiting':
      return 'permission'
    case 'done':
      return 'done'
    default:
      return 'unknown'
  }
}

export function orcaSessionOfAgentStatus(
  entry: AgentStatusEntry,
  tabName: string,
  roles: RoleSuffixes = DEFAULT_ROLE_SUFFIXES
): TaskStageSession {
  return {
    id: entry.paneKey,
    name: tabName,
    role: roleOfTabName(tabName, roles),
    state: sessionStateOfAgentStatus(entry.state),
    lastActivityAt: entry.evidenceObservedAt ?? entry.updatedAt,
    ...(entry.lastAssistantMessage ? { lastMessage: entry.lastAssistantMessage } : {})
  }
}

export function compileApprovalPatterns(sources: readonly string[] | undefined): readonly RegExp[] {
  if (!sources || sources.length === 0) {
    return DEFAULT_APPROVAL_PATTERNS
  }
  const out: RegExp[] = []
  for (const source of sources) {
    try {
      out.push(new RegExp(source, 'i'))
    } catch {
      // Main already drops invalid sources; ignore any that slip through.
    }
  }
  return out.length > 0 ? out : DEFAULT_APPROVAL_PATTERNS
}

export type TaskStageCardModel = {
  key: string
  worktreeId: string | null
  game: string
  /** Herdr machine; null = this computer, undefined = not a Herdr task. */
  machine?: string | null
  task: string
  tabNames: string[]
  /** Live per-tab state for the expandable Herdr card. */
  tabs: HerdrTabSummary[]
  stage: TaskStage
  reason: string
  /** Status the stage maps to; null when Ben's board has no column for it. */
  statusId: string | null
  /** True when the decision came from a real signal and may be written. */
  writable: boolean
  flag: TaskFlag
  steps: ChecklistStep[] | null
  override: TaskStage | null
  /** Linked local repo/worktree state (read-only, from main); absent when not linked. */
  repo?: TaskStageRepoStatus
  /** Matched GitHub PR; absent when none is known. */
  pr?: TaskStagePrLink
  /** Borca task store (docs/borca-task-store.md): the store task this card shows. */
  storeTask?: StoreBoardTask
  /** Store cards name their Bots view lane directly (owner bot, else the lead bot). */
  laneBot?: string | null
}

export function computeTaskStageCard(args: {
  task: TaskStageTaskSnapshot
  current: TaskStage | null
  override: TaskStage | null
  resolved: ResolvedStageIds
  now: number
  stallMinutes: number
  approvalPatterns: readonly RegExp[]
}): TaskStageCardModel {
  const { task, current, override, resolved } = args
  const decision = decideTaskStage({
    task,
    current,
    override,
    approvalPatterns: args.approvalPatterns
  })
  const changed = decision.stage !== current
  return {
    key: task.key,
    worktreeId: task.worktreeId ?? null,
    game: task.game,
    ...(task.machine !== undefined ? { machine: task.machine } : {}),
    task: task.task,
    tabNames: task.sessions.map((s) => s.name),
    tabs: task.sessions.map((s) => ({
      terminal: s.id,
      tab: s.name,
      role: s.role,
      state: s.state,
      ...(s.lastMessage ? { lastMessage: s.lastMessage.slice(0, 500) } : {}),
      ...(s.activity ? { activity: s.activity.slice(0, 200) } : {}),
      ...(s.stateSince !== undefined ? { stateSince: s.stateSince } : {}),
      ...(s.turns !== undefined ? { turns: s.turns } : {})
    })),
    stage: decision.stage,
    reason: decision.reason,
    statusId: resolved[decision.stage],
    writable: changed && decision.reason !== 'no signal' && resolved[decision.stage] !== null,
    flag: decideTaskFlag({ task, now: args.now, stallMinutes: args.stallMinutes }),
    steps: task.checklist,
    override,
    ...(task.repo ? { repo: task.repo } : {}),
    ...(task.pr ? { pr: task.pr } : {})
  }
}
