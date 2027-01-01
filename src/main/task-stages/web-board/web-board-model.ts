import {
  boardHideAfterHours,
  boardHideReason,
  herdrCardPinned,
  type BoardHideReason
} from '../../../shared/task-stages/task-stages-board-hide'
import {
  DEFAULT_APPROVAL_PATTERNS,
  decideTaskFlag,
  decideTaskStage
} from '../../../shared/task-stages/task-stages-engine'
import {
  cardLiveProgress,
  type StepProgress
} from '../../../shared/task-stages/task-stages-live-progress'
import {
  TASK_STAGES,
  type SessionRole,
  type SessionState,
  type TaskFlag,
  type TaskStage,
  type TaskStagesSnapshot
} from '../../../shared/task-stages/task-stages-types'

/**
 * What the phone board shows: the Herdr cards of the desktop board with their stage, flag,
 * live progress and hide reason. Read-only data; no field here can trigger an action.
 */
export type WebBoardTab = {
  terminal: string
  tab: string
  role: SessionRole
  state: SessionState
  activity?: string
  since?: number
  turns?: number
}

export type WebBoardCard = {
  key: string
  game: string
  task: string
  /** Herdr machine; null = the desktop itself. */
  machine: string | null
  stage: TaskStage
  flag: TaskFlag
  /** Needs Ben: permission prompt, stalled, or in the Needs-you stage. Listed at the top. */
  attention: boolean
  /** The desktop board's "hide finished and idle" reason; the page's toggle shows them. */
  hidden: BoardHideReason | null
  state: SessionState | null
  activity: string | null
  since: number | null
  turns: number | null
  steps: StepProgress | null
  tabs: WebBoardTab[]
}

export type WebBoardView = {
  enabled: boolean
  /** Server clock when built, so the phone ticks elapsed times without trusting its own clock. */
  now: number
  generatedAt: number
  stages: { id: TaskStage; label: string }[]
  cards: WebBoardCard[]
}

const STAGE_LABELS: Record<TaskStage, string> = {
  plan: 'Plan',
  build: 'Build',
  review: 'Review',
  'needs-you': 'Needs you',
  done: 'Done'
}

function approvalPatterns(sources: readonly string[] | undefined): readonly RegExp[] {
  const out: RegExp[] = []
  for (const source of sources ?? []) {
    try {
      out.push(new RegExp(source, 'i'))
    } catch {
      // Main already drops invalid sources.
    }
  }
  return out.length > 0 ? out : DEFAULT_APPROVAL_PATTERNS
}

const clip = (value: string | undefined, max: number): string | undefined =>
  value ? value.slice(0, max) : undefined

/**
 * Keeps each card's last stage, like the desktop board does for Herdr-only cards, so stages only
 * move the way the engine allows. Worktree-linked cards use the same engine here; the desktop
 * board may differ while a worktree card's stored status disagrees.
 */
export class WebBoardModel {
  private stages = new Map<string, TaskStage>()

  build(snapshot: TaskStagesSnapshot | null, now: number): WebBoardView {
    const stages = TASK_STAGES.map((id) => ({ id, label: STAGE_LABELS[id] }))
    if (!snapshot?.enabled) {
      this.stages.clear()
      return { enabled: false, now, generatedAt: snapshot?.generatedAt ?? now, stages, cards: [] }
    }
    const patterns = approvalPatterns(snapshot.approvalPhrases)
    const hideOptions = {
      now,
      hideFinishedAfterHours: boardHideAfterHours(snapshot.board?.hideFinishedAfterHours)
    }
    const cards: WebBoardCard[] = []
    const seen = new Set<string>()
    for (const task of snapshot.tasks) {
      if (task.source !== 'herdr') {
        continue
      }
      seen.add(task.key)
      const override = snapshot.overrides[task.key] ?? null
      const stage = decideTaskStage({
        task,
        current: this.stages.get(task.key) ?? null,
        override,
        approvalPatterns: patterns
      }).stage
      this.stages.set(task.key, stage)
      const flag = decideTaskFlag({ task, now, stallMinutes: snapshot.stallMinutes })
      const tabs: WebBoardTab[] = task.sessions.map((s) => ({
        terminal: s.id,
        tab: s.name,
        role: s.role,
        state: s.state,
        ...(s.activity ? { activity: clip(s.activity, 200) } : {}),
        ...(s.stateSince !== undefined ? { since: s.stateSince } : {}),
        ...(s.turns !== undefined ? { turns: s.turns } : {})
      }))
      const progress = cardLiveProgress(
        tabs.map((t) => ({ ...t, stateSince: t.since })),
        task.checklist
      )
      cards.push({
        key: task.key,
        game: task.game,
        task: task.task,
        machine: task.machine ?? null,
        stage,
        flag,
        attention: flag?.kind === 'permission' || flag?.kind === 'stalled' || stage === 'needs-you',
        hidden: boardHideReason(
          {
            inDone: stage === 'done',
            pinned: herdrCardPinned(override),
            flag,
            sessions: task.sessions
          },
          hideOptions
        ),
        state: progress.state,
        activity: progress.activity,
        since: progress.since,
        turns: progress.turns,
        steps: progress.steps,
        tabs
      })
    }
    for (const key of this.stages.keys()) {
      if (!seen.has(key)) {
        this.stages.delete(key)
      }
    }
    return { enabled: true, now, generatedAt: snapshot.generatedAt, stages, cards }
  }
}

/** Terminals the phone may read output from: only ones on the board right now. */
export function webBoardTerminals(view: WebBoardView): Set<string> {
  return new Set(view.cards.flatMap((card) => card.tabs.map((tab) => tab.terminal)))
}
